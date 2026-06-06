import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollText } from "lucide-react";

import api from "../../../../../platform/frontend/src/lib/api";
import CompaniesPage from "../../../../../platform/frontend/src/modules/connectors/pages/CompaniesPage";

type Primitive = string | number | boolean | null;
type TableRow = Record<string, Primitive>;
type JsonRecord = Record<string, unknown>;

type GstFinancialYear = {
  id: number;
  name: string;
  is_active?: boolean;
  year_start?: string;
  year_end?: string;
};

type GstReturnPeriodOption = {
  value: string;
  label: string;
  month: number;
  year: number;
};

type GstContext = {
  workspaceId: number | null;
  clientId: number | null;
  workspaceName: string;
  clientName: string;
  entityGstinId: number | null;
  entityGstin: string;
  selectedGstin: string;
  activeFinancialYearId: number | null;
  financialYears: GstFinancialYear[];
};

type GstFilters = {
  financialYearId: string;
  setFinancialYearId: (value: string) => void;
  returnPeriod: string;
  setReturnPeriod: (value: string) => void;
  returnPeriodOptions: GstReturnPeriodOption[];
  startDate: string;
  setStartDate: (value: string) => void;
  endDate: string;
  setEndDate: (value: string) => void;
};

type Metric = {
  label: string;
  value: string;
};

type ListState = {
  loading: boolean;
  error: string;
};

type SummaryByModule = {
  gstr1: JsonRecord | null;
  einvoice: JsonRecord | null;
  gstr2b: JsonRecord | null;
};

const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";
const GST_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
const DEFAULT_GST_PAGE_SIZE: number = GST_PAGE_SIZE_OPTIONS[0];
const MONTH_LABELS_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toErrorMessage(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
  return detail?.detail || detail?.message || fallback;
}

function extractData(payload: unknown): unknown {
  if (!isRecord(payload)) return payload;
  if ("data" in payload) return payload.data;
  return payload;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toInteger(value: unknown): number | null {
  const parsed = toNumber(value);
  if (parsed === null) return null;
  return Number.isInteger(parsed) ? parsed : null;
}

function toText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function normalizeRunStatus(value: unknown, fallback = "queued"): string {
  return toText(value, fallback).trim().toLowerCase();
}

function normalizeCell(value: unknown): Primitive {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function toTableRows(value: unknown): TableRow[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) =>
      Object.fromEntries(Object.entries(item).map(([key, raw]) => [key, normalizeCell(raw)]))
    );
}

function toTableRow(value: unknown): TableRow | null {
  if (!isRecord(value)) return null;
  return Object.fromEntries(Object.entries(value).map(([key, raw]) => [key, normalizeCell(raw)]));
}

function getAtPath(root: unknown, path: string[]): unknown {
  let current: unknown = root;
  for (const part of path) {
    if (!isRecord(current) || !(part in current)) return undefined;
    current = current[part];
  }
  return current;
}

function humanize(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatMetricNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
}

function formatCell(value: Primitive): string {
  if (value === null || value === "") return "-";
  if (typeof value === "number") return formatMetricNumber(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

function formatLedgerAmountWithTwoDecimals(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function normalizeKeyToken(value: string): string {
  return toText(value, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeLiabilityRowsForDisplay(rows: TableRow[]): TableRow[] {
  const parseAmount = (value: Primitive) =>
    toNumber(typeof value === "string" ? value.replace(/[^0-9.,-]/g, "") : value) ?? 0;

  const pickValue = (row: TableRow, candidates: string[]): Primitive => {
    for (const key of candidates) {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        const value = row[key];
        if (value !== null && toText(value, "").trim() !== "") return value;
      }
    }
    const normalizedIndex = new Map<string, string>();
    Object.keys(row).forEach((key) => {
      const token = normalizeKeyToken(key);
      if (token && !normalizedIndex.has(token)) normalizedIndex.set(token, key);
    });
    for (const key of candidates) {
      const actual = normalizedIndex.get(normalizeKeyToken(key));
      if (!actual) continue;
      const value = row[actual];
      if (value !== null && toText(value, "").trim() !== "") return value;
    }
    return null;
  };

  let runningIntegrated = 0;
  let runningCentral = 0;
  let runningState = 0;
  let runningCess = 0;
  let runningTotal = 0;

  return rows.map((originalRow) => {
    const row: TableRow = { ...originalRow };
    const integratedValue = pickValue(row, ["Integrated tax (₹)", "Integrated tax (â‚¹)"]);
    const centralValue = pickValue(row, ["Central tax", "Central Tax"]);
    const stateValue = pickValue(row, ["State Tax", "State tax"]);
    const cessValue = pickValue(row, ["Cess", "CESS"]);
    const totalValue = pickValue(row, ["Total"]);
    const balanceIntegratedValue = pickValue(row, ["Balance Integrated tax (₹)", "Balance Integrated tax (â‚¹)", "Integrated tax balance"]);
    const balanceCentralValue = pickValue(row, ["Balance Central tax", "Central tax balance"]);
    const balanceStateValue = pickValue(row, ["Balance State Tax", "State tax balance"]);
    const balanceCessValue = pickValue(row, ["Balance Cess", "Cess balance"]);
    const balanceTotalValue = pickValue(row, ["Balance Total", "Total balance"]);

    row["Integrated tax (₹)"] = integratedValue;
    row["Central tax"] = centralValue;
    row["State Tax"] = stateValue;
    row["Cess"] = cessValue;
    row["Total"] = totalValue;

    const txType = toText(row["Transaction Type (Debit/Credit)"] ?? null, "").toLowerCase();
    const isCredit = txType.includes("credit");
    const direction = isCredit ? -1 : 1;

    const amountIntegrated = parseAmount(integratedValue);
    const amountCentral = parseAmount(centralValue);
    const amountState = parseAmount(stateValue);
    const amountCess = parseAmount(cessValue);
    const amountTotal = parseAmount(totalValue);

    const hasProvidedBalance =
      toText(balanceIntegratedValue, "").trim() !== ""
      || toText(balanceCentralValue, "").trim() !== ""
      || toText(balanceStateValue, "").trim() !== ""
      || toText(balanceCessValue, "").trim() !== ""
      || toText(balanceTotalValue, "").trim() !== "";

    if (hasProvidedBalance) {
      row["Balance Integrated tax (₹)"] = balanceIntegratedValue;
      row["Balance Central tax"] = balanceCentralValue;
      row["Balance State Tax"] = balanceStateValue;
      row["Balance Cess"] = balanceCessValue;
      row["Balance Total"] = balanceTotalValue;
      runningIntegrated = parseAmount(balanceIntegratedValue);
      runningCentral = parseAmount(balanceCentralValue);
      runningState = parseAmount(balanceStateValue);
      runningCess = parseAmount(balanceCessValue);
      runningTotal = parseAmount(balanceTotalValue);
    } else {
      runningIntegrated += direction * amountIntegrated;
      runningCentral += direction * amountCentral;
      runningState += direction * amountState;
      runningCess += direction * amountCess;
      runningTotal += direction * amountTotal;
      row["Balance Integrated tax (₹)"] = formatLedgerAmountWithTwoDecimals(runningIntegrated);
      row["Balance Central tax"] = formatLedgerAmountWithTwoDecimals(runningCentral);
      row["Balance State Tax"] = formatLedgerAmountWithTwoDecimals(runningState);
      row["Balance Cess"] = formatLedgerAmountWithTwoDecimals(runningCess);
      row["Balance Total"] = formatLedgerAmountWithTwoDecimals(runningTotal);
    }

    return row;
  });
}

type LedgerColumnSpec = {
  key: string;
  label: string;
  candidates: string[];
  fallbackIndex: number;
};

type LedgerTableView = {
  columns: string[];
  rows: TableRow[];
  labels: Record<string, string>;
  groupedCashHeader: boolean;
  groupedLiabilityHeader: boolean;
};

const CASH_LEDGER_BASE_SPECS: LedgerColumnSpec[] = [
  { key: "sr_no", label: "Sr.No", candidates: ["Sr.No", "Sr No", "SrNo"], fallbackIndex: 0 },
  {
    key: "date_of_deposit_debit",
    label: "Date of deposit/Debit",
    candidates: ["Date of deposit/Debit", "Date  of deposit/Debit", "Date of deposit Debit"],
    fallbackIndex: 1,
  },
  { key: "time_of_deposit", label: "Time of deposit", candidates: ["Time of deposit"], fallbackIndex: 2 },
  {
    key: "reporting_date_by_bank",
    label: "Reporting date (by bank)",
    candidates: ["Reporting date (by bank)", "Reporting date by bank"],
    fallbackIndex: 3,
  },
  { key: "reference_no", label: "Reference No.", candidates: ["Reference No.", "Reference No"], fallbackIndex: 4 },
  {
    key: "tax_period_if_applicable",
    label: "Tax Period, if applicable",
    candidates: ["Tax Period if applicable", "Tax Period, if applicable"],
    fallbackIndex: 5,
  },
  { key: "description", label: "Description", candidates: ["Description"], fallbackIndex: 6 },
  {
    key: "transaction_type",
    label: "Transaction Type (Debit/Credit)",
    candidates: ["Transaction Type (Debit/Credit)", "Transaction Type Debit/Credit", "Transaction Type"],
    fallbackIndex: 7,
  },
];

const CASH_LEDGER_AMOUNT_SPECS: LedgerColumnSpec[] = [
  {
    key: "amount_integrated_tax",
    label: "Integrated Tax",
    candidates: [
      "Integrated Tax Amount Debited / Credited - Total",
      "Integrated Tax Amount Debited / Credited Total",
      "Integrated Tax Amount Debited / Credited",
    ],
    fallbackIndex: 13,
  },
  {
    key: "amount_central_tax",
    label: "Central Tax",
    candidates: [
      "Central Tax Amount Debited / Credited - Total",
      "Central Tax Amount Debited / Credited Total",
      "Central Tax Amount Debited / Credited",
    ],
    fallbackIndex: 19,
  },
  {
    key: "amount_state_tax",
    label: "State Tax",
    candidates: [
      "State Tax Amount Debited / Credited - Total",
      "State Tax Amount Debited / Credited Total",
      "State Tax Amount Debited / Credited",
    ],
    fallbackIndex: 25,
  },
  {
    key: "amount_cess",
    label: "Cess",
    candidates: [
      "CESS Amount Debited / Credited - Total",
      "CESS Amount Debited / Credited Total",
      "CESS Amount Debited / Credited",
    ],
    fallbackIndex: 31,
  },
];

const CASH_LEDGER_BALANCE_SPECS: LedgerColumnSpec[] = [
  {
    key: "balance_integrated_tax",
    label: "Integrated Tax",
    candidates: ["Integrated Tax Balance - Total", "Integrated Tax Balance Total", "Integrated Tax Balance"],
    fallbackIndex: 37,
  },
  {
    key: "balance_central_tax",
    label: "Central Tax",
    candidates: ["Central Tax Balance - Total", "Central Tax Balance Total", "Central Tax Balance"],
    fallbackIndex: 43,
  },
  {
    key: "balance_state_tax",
    label: "State Tax",
    candidates: ["State Tax Balance - Total", "State Tax Balance Total", "State Tax Balance"],
    fallbackIndex: 49,
  },
  {
    key: "balance_cess",
    label: "Cess",
    candidates: ["CESS Balance - Total", "CESS Balance Total", "CESS Balance"],
    fallbackIndex: 55,
  },
];

const CASH_LEDGER_AMOUNT_TOTAL_COLUMN = "amount_total";
const CASH_LEDGER_BALANCE_TOTAL_COLUMN = "balance_total";

const CASH_LEDGER_BASE_COLUMN_KEYS = CASH_LEDGER_BASE_SPECS.map((item) => item.key);
const CASH_LEDGER_AMOUNT_COLUMN_KEYS = [...CASH_LEDGER_AMOUNT_SPECS.map((item) => item.key), CASH_LEDGER_AMOUNT_TOTAL_COLUMN];
const CASH_LEDGER_BALANCE_COLUMN_KEYS = [...CASH_LEDGER_BALANCE_SPECS.map((item) => item.key), CASH_LEDGER_BALANCE_TOTAL_COLUMN];

const LIABILITY_LEDGER_BASE_SPECS: LedgerColumnSpec[] = [
  { key: "liability_sr_no", label: "Sr.No", candidates: ["Sr.No", "Sr. No.", "Sr No", "SrNo"], fallbackIndex: 0 },
  { key: "liability_date", label: "Date", candidates: ["Date"], fallbackIndex: 1 },
  { key: "liability_reference_no", label: "Reference No.", candidates: ["Reference No.", "Reference No"], fallbackIndex: 2 },
  {
    key: "liability_ledger_used",
    label: "Ledger Used For Discharging Liability",
    candidates: ["Ledger Used For Discharging Liability", "Ledger used for discharging liability"],
    fallbackIndex: 3,
  },
  { key: "liability_description", label: "Description", candidates: ["Description"], fallbackIndex: 4 },
  {
    key: "liability_transaction_type",
    label: "Transaction Type (Debit / Credit)",
    candidates: ["Transaction Type (Debit / Credit)", "Transaction Type (Debit/Credit)", "Transaction Type Debit/Credit", "Transaction Type"],
    fallbackIndex: 5,
  },
];

type LiabilityLedgerColumnGroup = {
  amountLabel: string;
  balanceLabel: string;
  amountSpecs: LedgerColumnSpec[];
  balanceSpecs: LedgerColumnSpec[];
  amountTotalColumn: string;
  balanceTotalColumn: string;
  amountColumnKeys: string[];
  balanceColumnKeys: string[];
};

const LIABILITY_LEDGER_DETAIL_LABELS = ["Interest", "Penalty", "Fee", "Others"] as const;

function buildLiabilityLedgerColumnGroup(config: {
  keyPrefix: string;
  taxLabel: string;
  amountTaxCandidates: string[];
  balanceTaxCandidates: string[];
  amountFallbackIndex: number;
  balanceFallbackIndex: number;
}): LiabilityLedgerColumnGroup {
  const detailAmountSpecs = LIABILITY_LEDGER_DETAIL_LABELS.map((label) => ({
    key: `liability_${config.keyPrefix}_amount_${label.toLowerCase()}`,
    label,
    candidates: [
      `${config.taxLabel} Amount Debited/Credited - ${label}`,
      `${config.taxLabel} Amount Debited/Credited ${label}`,
      `${config.taxLabel} Amount Debited / Credited - ${label}`,
      `${config.taxLabel} Amount Debited / Credited ${label}`,
    ],
    fallbackIndex: -1,
  }));
  const detailBalanceSpecs = LIABILITY_LEDGER_DETAIL_LABELS.map((label) => ({
    key: `liability_${config.keyPrefix}_balance_${label.toLowerCase()}`,
    label,
    candidates: [
      `${config.taxLabel} Balance - ${label}`,
      `${config.taxLabel} Balance ${label}`,
    ],
    fallbackIndex: -1,
  }));
  const amountSpecs: LedgerColumnSpec[] = [
    {
      key: `liability_${config.keyPrefix}_amount_tax`,
      label: "Tax",
      candidates: config.amountTaxCandidates,
      fallbackIndex: config.amountFallbackIndex,
    },
    ...detailAmountSpecs,
  ];
  const balanceSpecs: LedgerColumnSpec[] = [
    {
      key: `liability_${config.keyPrefix}_balance_tax`,
      label: "Tax",
      candidates: config.balanceTaxCandidates,
      fallbackIndex: config.balanceFallbackIndex,
    },
    ...detailBalanceSpecs,
  ];
  const amountTotalColumn = `liability_${config.keyPrefix}_amount_total`;
  const balanceTotalColumn = `liability_${config.keyPrefix}_balance_total`;

  return {
    amountLabel: `${config.taxLabel} Amount Debited/Credited(₹)`,
    balanceLabel: `${config.taxLabel} Balance(₹)`,
    amountSpecs,
    balanceSpecs,
    amountTotalColumn,
    balanceTotalColumn,
    amountColumnKeys: [...amountSpecs.map((item) => item.key), amountTotalColumn],
    balanceColumnKeys: [...balanceSpecs.map((item) => item.key), balanceTotalColumn],
  };
}

const LIABILITY_LEDGER_BASE_COLUMN_KEYS = LIABILITY_LEDGER_BASE_SPECS.map((item) => item.key);
const LIABILITY_LEDGER_COLUMN_GROUPS: LiabilityLedgerColumnGroup[] = [
  buildLiabilityLedgerColumnGroup({
    keyPrefix: "integrated_tax",
    taxLabel: "Integrated Tax",
    amountTaxCandidates: [
      "Integrated Tax Amount Debited/Credited - Tax",
      "Integrated Tax Amount Debited/Credited Tax",
      "Integrated Tax Amount Debited / Credited - Tax",
      "Integrated Tax Amount Debited / Credited Tax",
      "Integrated tax (₹)",
      "Integrated tax (â‚¹)",
      "Integrated tax",
    ],
    balanceTaxCandidates: [
      "Integrated Tax Balance - Tax",
      "Integrated Tax Balance Tax",
      "Integrated tax balance - Tax",
      "Balance Integrated tax (₹)",
      "Balance Integrated tax (â‚¹)",
      "Integrated tax balance",
    ],
    amountFallbackIndex: 6,
    balanceFallbackIndex: 11,
  }),
  buildLiabilityLedgerColumnGroup({
    keyPrefix: "central_tax",
    taxLabel: "Central Tax",
    amountTaxCandidates: [
      "Central Tax Amount Debited/Credited - Tax",
      "Central Tax Amount Debited/Credited Tax",
      "Central Tax Amount Debited / Credited - Tax",
      "Central Tax Amount Debited / Credited Tax",
      "Central tax",
      "Central Tax",
    ],
    balanceTaxCandidates: [
      "Central Tax Balance - Tax",
      "Central Tax Balance Tax",
      "Central tax balance - Tax",
      "Balance Central tax",
      "Balance Central Tax",
      "Central tax balance",
    ],
    amountFallbackIndex: 7,
    balanceFallbackIndex: 12,
  }),
  buildLiabilityLedgerColumnGroup({
    keyPrefix: "state_tax",
    taxLabel: "State Tax",
    amountTaxCandidates: [
      "State Tax Amount Debited/Credited - Tax",
      "State Tax Amount Debited/Credited Tax",
      "State Tax Amount Debited / Credited - Tax",
      "State Tax Amount Debited / Credited Tax",
      "State Tax",
      "State tax",
    ],
    balanceTaxCandidates: [
      "State Tax Balance - Tax",
      "State Tax Balance Tax",
      "State tax balance - Tax",
      "Balance State Tax",
      "Balance State tax",
      "State tax balance",
    ],
    amountFallbackIndex: 8,
    balanceFallbackIndex: 13,
  }),
];
const LIABILITY_LEDGER_GROUPED_COLUMN_KEYS = LIABILITY_LEDGER_COLUMN_GROUPS.flatMap((group) => [
  ...group.amountColumnKeys,
  ...group.balanceColumnKeys,
]);
const LIABILITY_LEDGER_NUMERIC_COLUMN_KEYS = LIABILITY_LEDGER_GROUPED_COLUMN_KEYS;

function normalizeLedgerHeaderKey(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseLedgerNumeric(value: Primitive): number | null {
  if (value === null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = toText(value, "").trim();
  if (!text || text === "-" || text === "--") return null;
  const normalized = text.replace(/[^0-9.,-]/g, "").replace(/,/g, "");
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatLedgerComputedAmount(value: number): string {
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

function formatLedgerPortalAmount(value: Primitive): string {
  return formatLedgerComputedAmount(parseLedgerNumeric(value) ?? 0);
}

function readLedgerValueBySpec(row: TableRow, sourceColumns: string[], spec: LedgerColumnSpec): Primitive {
  const normalizedToActual = new Map<string, string>();
  sourceColumns.forEach((column) => {
    const normalized = normalizeLedgerHeaderKey(column);
    if (normalized && !normalizedToActual.has(normalized)) {
      normalizedToActual.set(normalized, column);
    }
  });

  for (const candidate of spec.candidates) {
    const normalizedCandidate = normalizeLedgerHeaderKey(candidate);
    if (!normalizedCandidate) continue;

    const exact = normalizedToActual.get(normalizedCandidate);
    if (exact && Object.prototype.hasOwnProperty.call(row, exact)) {
      return row[exact] ?? null;
    }

    for (const [normalized, actual] of normalizedToActual.entries()) {
      if (normalized.includes(normalizedCandidate) || normalizedCandidate.includes(normalized)) {
        if (Object.prototype.hasOwnProperty.call(row, actual)) {
          return row[actual] ?? null;
        }
      }
    }
  }

  const rowValues = sourceColumns.length ? sourceColumns.map((column) => row[column] ?? null) : Object.values(row);
  return spec.fallbackIndex >= 0 && spec.fallbackIndex < rowValues.length ? rowValues[spec.fallbackIndex] : null;
}

function readLedgerExactValueBySpec(row: TableRow, sourceColumns: string[], spec: LedgerColumnSpec): Primitive {
  const normalizedToActual = new Map<string, string>();
  sourceColumns.forEach((column) => {
    const normalized = normalizeLedgerHeaderKey(column);
    if (normalized && !normalizedToActual.has(normalized)) {
      normalizedToActual.set(normalized, column);
    }
  });

  for (const candidate of spec.candidates) {
    const actual = normalizedToActual.get(normalizeLedgerHeaderKey(candidate));
    if (actual && Object.prototype.hasOwnProperty.call(row, actual)) {
      return row[actual] ?? null;
    }
  }

  const rowValues = sourceColumns.length ? sourceColumns.map((column) => row[column] ?? null) : Object.values(row);
  return spec.fallbackIndex >= 0 && spec.fallbackIndex < rowValues.length ? rowValues[spec.fallbackIndex] : null;
}

function buildCashLedgerPortalView(sourceColumns: string[], sourceRows: TableRow[]): LedgerTableView {
  const labels: Record<string, string> = {};
  for (const spec of CASH_LEDGER_BASE_SPECS) labels[spec.key] = spec.label;
  for (const spec of CASH_LEDGER_AMOUNT_SPECS) labels[spec.key] = spec.label;
  for (const spec of CASH_LEDGER_BALANCE_SPECS) labels[spec.key] = spec.label;
  labels[CASH_LEDGER_AMOUNT_TOTAL_COLUMN] = "Total";
  labels[CASH_LEDGER_BALANCE_TOTAL_COLUMN] = "Total";

  const rows = sourceRows.map((row) => {
    const next: TableRow = {};

    CASH_LEDGER_BASE_SPECS.forEach((spec) => {
      next[spec.key] = readLedgerValueBySpec(row, sourceColumns, spec);
    });

    CASH_LEDGER_AMOUNT_SPECS.forEach((spec) => {
      next[spec.key] = readLedgerValueBySpec(row, sourceColumns, spec);
    });

    CASH_LEDGER_BALANCE_SPECS.forEach((spec) => {
      next[spec.key] = readLedgerValueBySpec(row, sourceColumns, spec);
    });

    const amountParts = CASH_LEDGER_AMOUNT_SPECS.map((spec) => parseLedgerNumeric(next[spec.key] ?? null)).filter(
      (value): value is number => value !== null
    );
    const balanceParts = CASH_LEDGER_BALANCE_SPECS.map((spec) => parseLedgerNumeric(next[spec.key] ?? null)).filter(
      (value): value is number => value !== null
    );
    next[CASH_LEDGER_AMOUNT_TOTAL_COLUMN] = amountParts.length ? formatLedgerComputedAmount(amountParts.reduce((sum, value) => sum + value, 0)) : null;
    next[CASH_LEDGER_BALANCE_TOTAL_COLUMN] = balanceParts.length
      ? formatLedgerComputedAmount(balanceParts.reduce((sum, value) => sum + value, 0))
      : null;

    return next;
  });

  return {
    columns: [...CASH_LEDGER_BASE_COLUMN_KEYS, ...CASH_LEDGER_AMOUNT_COLUMN_KEYS, ...CASH_LEDGER_BALANCE_COLUMN_KEYS],
    rows,
    labels,
    groupedCashHeader: true,
    groupedLiabilityHeader: false,
  };
}

function buildLiabilityLedgerPortalView(sourceColumns: string[], sourceRows: TableRow[]): LedgerTableView {
  const labels: Record<string, string> = {};
  for (const spec of LIABILITY_LEDGER_BASE_SPECS) labels[spec.key] = spec.label;
  for (const group of LIABILITY_LEDGER_COLUMN_GROUPS) {
    for (const spec of group.amountSpecs) labels[spec.key] = spec.label;
    for (const spec of group.balanceSpecs) labels[spec.key] = spec.label;
    labels[group.amountTotalColumn] = "Total";
    labels[group.balanceTotalColumn] = "Total";
  }

  const rows = sourceRows.map((row) => {
    const next: TableRow = {};

    LIABILITY_LEDGER_BASE_SPECS.forEach((spec) => {
      next[spec.key] = readLedgerExactValueBySpec(row, sourceColumns, spec);
    });

    LIABILITY_LEDGER_COLUMN_GROUPS.forEach((group) => {
      group.amountSpecs.forEach((spec) => {
        next[spec.key] = formatLedgerPortalAmount(readLedgerExactValueBySpec(row, sourceColumns, spec));
      });

      group.balanceSpecs.forEach((spec) => {
        next[spec.key] = formatLedgerPortalAmount(readLedgerExactValueBySpec(row, sourceColumns, spec));
      });

      const amountTotal = group.amountSpecs.reduce(
        (sum, spec) => sum + (parseLedgerNumeric(next[spec.key] ?? null) ?? 0),
        0,
      );
      const balanceTotal = group.balanceSpecs.reduce(
        (sum, spec) => sum + (parseLedgerNumeric(next[spec.key] ?? null) ?? 0),
        0,
      );
      next[group.amountTotalColumn] = formatLedgerComputedAmount(amountTotal);
      next[group.balanceTotalColumn] = formatLedgerComputedAmount(balanceTotal);
    });

    return next;
  });

  return {
    columns: [...LIABILITY_LEDGER_BASE_COLUMN_KEYS, ...LIABILITY_LEDGER_GROUPED_COLUMN_KEYS],
    rows,
    labels,
    groupedCashHeader: false,
    groupedLiabilityHeader: true,
  };
}

function buildLiabilityLedgerTotals(rows: TableRow[]): Record<string, number> {
  const totals = Object.fromEntries(LIABILITY_LEDGER_NUMERIC_COLUMN_KEYS.map((column) => [column, 0])) as Record<string, number>;
  rows.forEach((row) => {
    LIABILITY_LEDGER_NUMERIC_COLUMN_KEYS.forEach((column) => {
      totals[column] += parseLedgerNumeric(row[column] ?? null) ?? 0;
    });
  });
  return totals;
}

function buildLedgerTableView(ledgerType: "cash" | "credit" | "liability", sourceColumns: string[], sourceRows: TableRow[]): LedgerTableView {
  if (ledgerType === "cash" && sourceRows.length) {
    return buildCashLedgerPortalView(sourceColumns, sourceRows);
  }
  if (ledgerType === "liability" && sourceRows.length) {
    return buildLiabilityLedgerPortalView(sourceColumns, sourceRows);
  }
  const labels = Object.fromEntries(sourceColumns.map((column) => [column, column]));
  return {
    columns: sourceColumns,
    rows: sourceRows,
    labels,
    groupedCashHeader: false,
    groupedLiabilityHeader: false,
  };
}

function toFiniteNumber(value: unknown): number {
  const parsed = toNumber(value);
  return parsed ?? 0;
}

function isTaggedPairMatched(row: TableRow, sourcePrefix: "gstr1" | "gstr2b" | "einvoice"): boolean {
  const taxableDiff = Math.abs(toFiniteNumber(row[`${sourcePrefix}_taxable`]) - toFiniteNumber(row.books_taxable));
  const igstDiff = Math.abs(toFiniteNumber(row[`${sourcePrefix}_igst`]) - toFiniteNumber(row.books_igst));
  const cgstDiff = Math.abs(toFiniteNumber(row[`${sourcePrefix}_cgst`]) - toFiniteNumber(row.books_cgst));
  const sgstDiff = Math.abs(toFiniteNumber(row[`${sourcePrefix}_sgst`]) - toFiniteNumber(row.books_sgst));
  return taxableDiff + igstDiff + cgstDiff + sgstDiff <= 1;
}

function toTaggedRowFromReconciliationPair(pairLike: unknown, sourcePrefix: "gstr1" | "gstr2b" | "einvoice"): TableRow {
  const pair = isRecord(pairLike) ? pairLike : {};
  const source = isRecord(pair[sourcePrefix]) ? pair[sourcePrefix] : {};
  const books = isRecord(pair.books) ? pair.books : {};
  const differences = Array.isArray(pair.differences) ? pair.differences : [];

  const row: TableRow = {
    match_type: normalizeCell(pair.tag_type ?? "exact"),
    books_invoice: normalizeCell(books.invoice_number ?? null),
    books_date: normalizeCell(books.invoice_date ?? null),
    books_gstin: normalizeCell(books.customer_gstin ?? books.supplier_gstin ?? null),
    books_party: normalizeCell(books.customer_name ?? books.supplier_name ?? null),
    books_taxable: normalizeCell(books.taxable_value ?? null),
    books_igst: normalizeCell(books.igst ?? null),
    books_cgst: normalizeCell(books.cgst ?? null),
    books_sgst: normalizeCell(books.sgst ?? null),
    difference_count: differences.length,
  };

  row[`${sourcePrefix}_invoice`] = normalizeCell(source.invoice_number ?? null);
  row[`${sourcePrefix}_date`] = normalizeCell(source.invoice_date ?? null);
  row[`${sourcePrefix}_gstin`] = normalizeCell(source.receiver_gstin ?? source.supplier_gstin ?? null);
  row[`${sourcePrefix}_party`] = normalizeCell(source.receiver_name ?? source.supplier_name ?? null);
  row[`${sourcePrefix}_taxable`] = normalizeCell(source.taxable_value ?? null);
  row[`${sourcePrefix}_igst`] = normalizeCell(source.igst ?? null);
  row[`${sourcePrefix}_cgst`] = normalizeCell(source.cgst ?? null);
  row[`${sourcePrefix}_sgst`] = normalizeCell(source.sgst ?? null);
  return row;
}

function describeUntaggedRecord(row: TableRow, index: number): string {
  const invoice = toText(row.invoice_number ?? row.note_number ?? row.irn ?? row.document_number ?? null, "").trim();
  const party = toText(row.receiver_name ?? row.customer_name ?? row.supplier_name ?? null, "").trim();
  const amount = toText(row.invoice_value ?? row.taxable_value ?? null, "").trim();
  const base = invoice || `Row ${index + 1}`;
  if (party && amount) return `${base} - ${party} - ${amount}`;
  if (party) return `${base} - ${party}`;
  if (amount) return `${base} - ${amount}`;
  return base;
}

function toRecordArray(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is JsonRecord => isRecord(item));
}

function formatPeriodLabel(periodLike: unknown): string {
  const raw = toText(periodLike, "").replace(/[^0-9]/g, "");
  if (raw.length !== 6) return toText(periodLike, "-") || "-";
  const month = Number(raw.slice(0, 2));
  const year = raw.slice(4);
  if (!Number.isInteger(month) || month < 1 || month > 12) return raw;
  return `${MONTH_LABELS_SHORT[month - 1]}${year}`;
}

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(year, month - 1, day);
}

function normalizeFinancialYearLabel(value: string): string {
  const raw = toText(value, "").trim();
  if (!raw) return "";
  const match = /(\d{4})\D+(\d{2,4})/.exec(raw);
  if (!match) return raw;
  const startYear = Number(match[1]);
  if (!Number.isInteger(startYear)) return raw;
  const endRaw = match[2];
  const endFull = endRaw.length === 2 ? `${String(startYear).slice(0, 2)}${endRaw}` : endRaw;
  const endShort = endFull.slice(-2);
  return `${startYear}-${endShort}`;
}

function deriveFinancialYearFromDate(date: Date): string {
  const startYear = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}

function deriveFinancialYearFromRange(fromIso: string, toIso: string): string {
  const fromDate = parseIsoDate(fromIso);
  const toDate = parseIsoDate(toIso);
  if (fromDate && toDate) {
    const fromFy = deriveFinancialYearFromDate(fromDate);
    const toFy = deriveFinancialYearFromDate(toDate);
    return fromFy === toFy ? fromFy : `${fromFy} to ${toFy}`;
  }
  const singleDate = fromDate || toDate;
  return singleDate ? deriveFinancialYearFromDate(singleDate) : "";
}

function resolveFinancialYearBounds(year: GstFinancialYear): { start: Date; end: Date } | null {
  const startFromDate = year.year_start ? parseIsoDate(year.year_start) : null;
  const endFromDate = year.year_end ? parseIsoDate(year.year_end) : null;
  if (startFromDate && endFromDate) {
    return { start: startFromDate, end: endFromDate };
  }

  const nameMatch = /^(\d{4})-(\d{2})$/.exec(toText(year.name, "").trim());
  if (!nameMatch) return null;
  const startYear = Number(nameMatch[1]);
  const endTwoDigit = Number(nameMatch[2]);
  if (!Number.isInteger(startYear) || !Number.isInteger(endTwoDigit)) return null;
  const century = Math.floor(startYear / 100) * 100;
  let endYear = century + endTwoDigit;
  if (endYear < startYear) endYear += 100;
  return {
    start: new Date(startYear, 3, 1),
    end: new Date(endYear, 2, 31),
  };
}

function buildReturnPeriodOptions(year: GstFinancialYear): GstReturnPeriodOption[] {
  const bounds = resolveFinancialYearBounds(year);
  if (!bounds) return [];
  const start = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), 1);
  const end = new Date(bounds.end.getFullYear(), bounds.end.getMonth(), 1);
  if (start.getTime() > end.getTime()) return [];

  const options: GstReturnPeriodOption[] = [];
  const cursor = new Date(start);
  while (cursor.getTime() <= end.getTime()) {
    const month = cursor.getMonth() + 1;
    const yearNumber = cursor.getFullYear();
    const value = `${String(month).padStart(2, "0")}${yearNumber}`;
    options.push({
      value,
      label: `${MONTH_LABELS_SHORT[month - 1]}-${yearNumber} (${value})`,
      month,
      year: yearNumber,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return options;
}

function formatDateLabel(value: unknown): string {
  const text = toText(value, "").trim();
  if (!text) return "-";
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    .replace(/\s+/g, "-");
}

function formatMonthYearRange(fromIso: string, toIso: string): string {
  const fromDate = parseIsoDate(fromIso);
  const toDate = parseIsoDate(toIso);
  const formatMonthYear = (date: Date) => date.toLocaleDateString("en-US", { month: "short", year: "numeric" }).replace(/\s+/g, "-");
  if (fromDate && toDate) {
    const fromLabel = formatMonthYear(fromDate);
    const toLabel = formatMonthYear(toDate);
    return fromLabel === toLabel ? fromLabel : `${fromLabel} to ${toLabel}`;
  }
  if (fromDate) return formatMonthYear(fromDate);
  if (toDate) return formatMonthYear(toDate);
  return "-";
}

function normalizeLiabilityPeriodText(value: unknown): string {
  const normalized = toText(value, "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";

  const strictMatch = normalized.match(
    /Viewing details of electronic liability register for the tax period\s*-\s*[A-Za-z]{3}-\d{2}(?:\s*to\s*[A-Za-z]{3}-\d{2})?/i,
  );
  if (strictMatch?.[0]) {
    return strictMatch[0].trim();
  }

  const lower = normalized.toLowerCase();
  const anchor = "viewing details of electronic liability register for the tax period";
  const startIndex = lower.indexOf(anchor);
  if (startIndex < 0) return "";

  const sliced = normalized.slice(startIndex);
  const endTokens = [" Sr. No.", " Sr.No.", " Sr No.", " Note :", " BACK ", " SAVE AS PDF", " SAVE AS EXCEL"];
  let endIndex = sliced.length;
  for (const token of endTokens) {
    const idx = sliced.indexOf(token);
    if (idx >= 0) endIndex = Math.min(endIndex, idx);
  }

  const cleaned = sliced.slice(0, endIndex).trim();
  if (!cleaned) return "";
  if (cleaned.length > 180) return "";
  return cleaned;
}

function normalizeComplianceStatus(value: unknown, fallback: string): string {
  const status = toText(value, "").trim();
  if (!status) return fallback;
  const normalized = status.toLowerCase();
  if (["filed", "submitted", "done"].includes(normalized)) return "Filed";
  if (["available", "generated", "ready", "updated", "uploaded"].includes(normalized)) {
    if (normalized === "updated") return "Updated";
    if (normalized === "uploaded") return "Uploaded";
    return "Available";
  }
  if (["pending", "not filed", "notfiled", "due", "overdue"].includes(normalized)) return "Pending";
  if (["not available", "notavailable", "missing", "na", "n/a"].includes(normalized)) return "Not Available";
  return status;
}

function toComplianceListRows(source: unknown): TableRow[] {
  return toRecordArray(source).map((row, index) => {
    const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
    const gstr2b = isRecord(row.gstr2b) ? row.gstr2b : {};
    const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
    const booksData = isRecord(row.booksData) ? row.booksData : {};
    const dueDate = isRecord(row.dueDate) ? row.dueDate : {};
    return {
      sno: index + 1,
      return_period: formatPeriodLabel(row.returnPeriod ?? row.month ?? null),
      gstr1_status: normalizeComplianceStatus(gstr1.status, "Pending"),
      gstr1_arn: normalizeCell(gstr1.arn ?? "-"),
      gstr1_filed_date: formatDateLabel(gstr1.filedDate),
      gstr1_due_date: formatDateLabel(dueDate.gstr1),
      gstr2b_status: normalizeComplianceStatus(gstr2b.status, "Not Available"),
      gstr2b_generated_date: formatDateLabel(gstr2b.generatedDate),
      gstr3b_status: normalizeComplianceStatus(gstr3b.status, "Pending"),
      gstr3b_arn: normalizeCell(gstr3b.arn ?? "-"),
      gstr3b_filed_date: formatDateLabel(gstr3b.filedDate),
      gstr3b_due_date: formatDateLabel(dueDate.gstr3b),
      books_status: normalizeComplianceStatus(booksData.status, "Not Available"),
      books_sales_count: normalizeCell(booksData.salesCount ?? 0),
      books_purchases_count: normalizeCell(booksData.purchasesCount ?? 0),
      books_last_uploaded: formatDateLabel(booksData.lastUploadedAt),
    };
  });
}

function totalPagesFor(totalRows: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(totalRows / pageSize));
}

function TablePagination({
  page,
  pageSize,
  totalRows,
  onPageChange,
  onPageSizeChange,
  hideWhenSinglePage = false,
}: {
  page: number;
  pageSize: number;
  totalRows: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextPageSize: number) => void;
  hideWhenSinglePage?: boolean;
}) {
  if (totalRows <= 0) return null;
  const totalPages = totalPagesFor(totalRows, pageSize);
  if (hideWhenSinglePage && totalPages <= 1) return null;
  const startIndex = (page - 1) * pageSize + 1;
  const endIndex = Math.min(totalRows, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
      <div>
        Showing {formatMetricNumber(startIndex)}-{formatMetricNumber(endIndex)} of {formatMetricNumber(totalRows)}
      </div>
      <div className="flex items-center gap-2">
        <label className="inline-flex items-center gap-1">
          Page size
          <select
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2"
          >
            {GST_PAGE_SIZE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-50"
        >
          Previous
        </button>
        <span>
          Page {formatMetricNumber(page)} of {formatMetricNumber(totalPages)}
        </span>
        <button
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </div>
  );
}

function inferMetrics(source: unknown, max = 10): Metric[] {
  const metrics: Metric[] = [];

  function walk(value: unknown, prefix = "") {
    if (metrics.length >= max) return;
    if (!isRecord(value)) return;
    for (const [key, raw] of Object.entries(value)) {
      if (metrics.length >= max) return;
      const label = prefix ? `${prefix} ${humanize(key)}` : humanize(key);
      const numeric = toNumber(raw);
      if (numeric !== null) {
        metrics.push({ label, value: formatMetricNumber(numeric) });
        continue;
      }
      if (typeof raw === "boolean") {
        metrics.push({ label, value: raw ? "Yes" : "No" });
        continue;
      }
      if (isRecord(raw)) {
        walk(raw, label);
      }
    }
  }

  walk(source);
  return metrics;
}

function parseContext(raw: unknown): GstContext {
  const payload = extractData(raw);
  const record = isRecord(payload) ? payload : {};

  const workspace = isRecord(record.workspace) ? record.workspace : {};
  const client = isRecord(record.client) ? record.client : {};

  const yearsRaw = Array.isArray(record.financialYears) ? record.financialYears : [];
  const financialYears: GstFinancialYear[] = yearsRaw
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) => ({
      id: toInteger(item.id) ?? 0,
      name: toText(item.name, ""),
      is_active: Boolean(item.is_active),
      year_start: toText(item.year_start, ""),
      year_end: toText(item.year_end, ""),
    }))
    .filter((item) => item.id > 0);

  const activeId = toInteger(record.activeFinancialYearId);

  return {
    workspaceId: toInteger(record.workspaceId),
    clientId: toInteger(record.clientId),
    workspaceName: toText(workspace.name, ""),
    clientName: toText(client.name, ""),
    entityGstinId: toInteger(record.entityGstinId ?? record.entity_gstin_id ?? client.entity_gstin_id),
    entityGstin: toText(record.entityGstin ?? record.entity_gstin ?? client.entity_gstin, ""),
    selectedGstin: toText(record.selectedGstin ?? record.selected_gstin ?? client.selected_gstin ?? client.gstin, ""),
    activeFinancialYearId: activeId,
    financialYears,
  };
}

function useGstContext() {
  const [context, setContext] = useState<GstContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/compliance/gst/platform/context");
      setContext(parseContext(response.data));
    } catch (error: unknown) {
      setContext(null);
      setError(toErrorMessage(error, "Failed to load GST platform context."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const handleCompanyChange = () => {
      void refresh();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    };
  }, [refresh]);

  return { context, loading, error, refresh };
}

function useGstFilters(context: GstContext | null): GstFilters {
  const [financialYearId, setFinancialYearId] = useState("");
  const [returnPeriod, setReturnPeriod] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  useEffect(() => {
    if (!context) return;
    const availableIds = new Set(context.financialYears.map((year) => String(year.id)));
    const preferred = context.activeFinancialYearId
      ? String(context.activeFinancialYearId)
      : context.financialYears[0]
        ? String(context.financialYears[0].id)
        : "";

    if (!financialYearId && preferred) {
      setFinancialYearId(preferred);
      return;
    }
    if (financialYearId && !availableIds.has(financialYearId) && preferred) {
      setFinancialYearId(preferred);
    }
  }, [context, financialYearId]);

  const returnPeriodOptions = useMemo(() => {
    if (!context || !financialYearId) return [];
    const selectedYear = context.financialYears.find((year) => String(year.id) === financialYearId);
    if (!selectedYear) return [];
    return buildReturnPeriodOptions(selectedYear);
  }, [context, financialYearId]);

  useEffect(() => {
    if (returnPeriodOptions.length === 0) {
      if (returnPeriod) setReturnPeriod("");
      return;
    }
    if (returnPeriodOptions.some((option) => option.value === returnPeriod)) return;
    const latestPeriod = returnPeriodOptions[returnPeriodOptions.length - 1]?.value || "";
    if (latestPeriod && latestPeriod !== returnPeriod) {
      setReturnPeriod(latestPeriod);
    }
  }, [returnPeriod, returnPeriodOptions]);

  return useMemo(
    () => ({
      financialYearId,
      setFinancialYearId,
      returnPeriod,
      setReturnPeriod,
      returnPeriodOptions,
      startDate,
      setStartDate,
      endDate,
      setEndDate,
    }),
    [financialYearId, returnPeriod, returnPeriodOptions, startDate, endDate]
  );
}

function useGstScope() {
  const contextState = useGstContext();
  const filters = useGstFilters(contextState.context);
  return { ...contextState, filters };
}

function buildParams(filters: GstFilters, options?: { withPeriod?: boolean; withRange?: boolean }) {
  const withPeriod = options?.withPeriod ?? true;
  const withRange = options?.withRange ?? true;
  const params: Record<string, string> = {};
  if (filters.financialYearId) params.financialYearId = filters.financialYearId;
  if (withPeriod && filters.returnPeriod) params.returnPeriod = filters.returnPeriod;
  if (withRange) {
    if (filters.startDate) params.start_date = filters.startDate;
    if (filters.endDate) params.end_date = filters.endDate;
  }
  return params;
}

function Section({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {subtitle ? <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p> : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function Header({
  title,
  subtitle,
  context,
  contextLoading,
  contextError,
  onRefreshContext,
  showContextTags = true,
  children,
}: {
  title: string;
  subtitle: string;
  context: GstContext | null;
  contextLoading: boolean;
  contextError: string;
  onRefreshContext: () => Promise<void>;
  showContextTags?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>
        <button
          onClick={() => void onRefreshContext()}
          disabled={contextLoading}
          className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {contextLoading ? "Refreshing..." : "Refresh Context"}
        </button>
      </div>
      {showContextTags ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
          <ContextTag label="Workspace" value={context?.workspaceName || "-"} />
          <ContextTag label="Client" value={context?.clientName || "-"} />
          <ContextTag label="Workspace ID" value={context?.workspaceId ? String(context.workspaceId) : "-"} />
          <ContextTag label="Client ID" value={context?.clientId ? String(context.clientId) : "-"} />
        </div>
      ) : null}
      {contextError ? <ErrorMessage message={contextError} /> : null}
      {children}
    </div>
  );
}

function ContextTag({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-medium text-slate-800 mt-0.5">{value}</p>
    </div>
  );
}

function ErrorMessage({ message }: { message: string }) {
  if (!message) return null;
  return <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{message}</div>;
}

function FilterPanel({
  filters,
  financialYears,
  showRange = true,
  showPeriod = true,
  onRefresh,
  refreshing,
}: {
  filters: GstFilters;
  financialYears: GstFinancialYear[];
  showRange?: boolean;
  showPeriod?: boolean;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1">Financial Year</label>
        <select
          value={filters.financialYearId}
          onChange={(event) => filters.setFinancialYearId(event.target.value)}
          className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]"
        >
          <option value="">Select FY</option>
          {financialYears.map((year) => (
            <option key={year.id} value={year.id}>
              {year.name}
              {year.is_active ? " (Active)" : ""}
            </option>
          ))}
        </select>
      </div>
      {showPeriod ? (
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Return Period</label>
          <select
            value={filters.returnPeriod}
            onChange={(event) => filters.setReturnPeriod(event.target.value)}
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px]"
            disabled={!filters.financialYearId || filters.returnPeriodOptions.length === 0}
          >
            <option value="">{filters.financialYearId ? "Select Period" : "Select FY first"}</option>
            {filters.returnPeriodOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {showRange ? (
        <>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Start Date</label>
            <input
              type="date"
              value={filters.startDate}
              onChange={(event) => filters.setStartDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">End Date</label>
            <input
              type="date"
              value={filters.endDate}
              onChange={(event) => filters.setEndDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
        </>
      ) : null}
      <button
        onClick={onRefresh}
        disabled={refreshing}
        className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {refreshing ? "Refreshing..." : "Refresh Data"}
      </button>
    </div>
  );
}

function MetricGrid({ metrics }: { metrics: Metric[] }) {
  if (metrics.length === 0) return <p className="text-sm text-slate-500">No summary metrics available.</p>;
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {metrics.map((metric) => (
        <div key={metric.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{metric.label}</p>
          <p className="text-sm font-semibold text-slate-900 mt-1">{metric.value}</p>
        </div>
      ))}
    </div>
  );
}

function DataTable({
  rows,
  emptyMessage,
  maxColumns = 14,
}: {
  rows: TableRow[];
  emptyMessage: string;
  maxColumns?: number;
}) {
  const columns = useMemo(() => {
    const set = new Set<string>();
    rows.slice(0, 25).forEach((row) => {
      Object.keys(row).forEach((key) => {
        if (set.size < maxColumns) set.add(key);
      });
    });
    return Array.from(set);
  }, [rows, maxColumns]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const totalPages = totalPagesFor(rows.length, pageSize);
  const safePage = Math.min(page, totalPages);
  useEffect(() => {
    if (safePage !== page) setPage(safePage);
  }, [page, safePage]);
  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, safePage, pageSize]);

  if (!rows.length) {
    return <p className="text-sm text-slate-500">{emptyMessage}</p>;
  }
  if (!columns.length) {
    return <p className="text-sm text-slate-500">Records were returned but no displayable columns were found.</p>;
  }

  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <div className="overflow-auto">
        <table className="min-w-full text-xs whitespace-nowrap">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {columns.map((column) => (
                <th key={column} className="text-left px-3 py-2 font-semibold whitespace-nowrap">
                  {humanize(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, index) => (
              <tr key={`${index}-${columns[0] || "row"}`} className="border-t border-slate-100">
                {columns.map((column) => {
                  const raw = row[column] ?? null;
                  const text = formatCell(raw);
                  return (
                    <td key={column} className="px-3 py-2 text-slate-700 align-top">
                      <span className="inline-block" title={text}>
                        {text.length > 160 ? `${text.slice(0, 160)}...` : text}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TablePagination
        page={safePage}
        pageSize={pageSize}
        totalRows={rows.length}
        hideWhenSinglePage
        onPageChange={setPage}
        onPageSizeChange={(nextPageSize) => {
          setPageSize(nextPageSize);
          setPage(1);
        }}
      />
    </div>
  );
}

function useListState() {
  const [state, setState] = useState<ListState>({ loading: false, error: "" });
  const start = useCallback(() => {
    setState((previous) => {
      if (previous.loading && !previous.error) return previous;
      return { loading: true, error: "" };
    });
  }, []);

  const fail = useCallback((error: string) => {
    setState({ loading: false, error });
  }, []);

  const done = useCallback(() => {
    setState((previous) => {
      if (!previous.loading && !previous.error) return previous;
      return { loading: false, error: "" };
    });
  }, []);

  const stableRef = useRef<{
    state: ListState;
    start: () => void;
    fail: (error: string) => void;
    done: () => void;
  }>({
    state,
    start,
    fail,
    done,
  });

  stableRef.current.state = state;
  return stableRef.current;
}

function DatasetPage({
  title,
  subtitle,
  endpoint,
  onDeletePeriod,
}: {
  title: string;
  subtitle: string;
  endpoint: string;
  onDeletePeriod?: (clientId: number, returnPeriod: string, filters: GstFilters) => Promise<void>;
}) {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [actionMessage, setActionMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setActionMessage("");
    try {
      const response = await api.get(`/compliance/gst/${endpoint}/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      const recordsRaw = getAtPath(payload, ["records"]);
      const summaryRaw = getAtPath(payload, ["summary"]);
      const totalRaw = getAtPath(payload, ["total"]);
      setRows(toTableRows(recordsRaw));
      setSummary(summaryRaw ?? null);
      setTotal(toInteger(totalRaw));
      list.done();
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      list.fail(toErrorMessage(error, `Failed to load ${title} data.`));
    }
  }, [context?.clientId, endpoint, filters, list, title]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => inferMetrics(summary), [summary]);

  const handleDelete = async () => {
    if (!context?.clientId || !filters.returnPeriod || !onDeletePeriod) return;
    if (!window.confirm(`Delete period ${filters.returnPeriod} data from ${title}?`)) return;
    try {
      await onDeletePeriod(context.clientId, filters.returnPeriod, filters);
      setActionMessage(`Deleted data for period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setActionMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={title}
        subtitle={subtitle}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {actionMessage ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700">
          {actionMessage}
        </div>
      ) : null}

      <Section
        title={`${title} Summary`}
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Summary from sidecar API"}
        actions={
          onDeletePeriod ? (
            <button
              onClick={() => void handleDelete()}
              disabled={!filters.returnPeriod || list.state.loading}
              className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
            >
              Delete Selected Period
            </button>
          ) : null
        }
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title={`${title} Records`} subtitle="Live rows returned by sidecar API">
        <DataTable
          rows={rows}
          emptyMessage={list.state.loading ? "Loading records..." : "No records found for selected filters."}
        />
      </Section>
    </div>
  );
}

export function GstDashboardPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [dashboardView, setDashboardView] = useState<"client" | "overall">("client");
  const [dashboard, setDashboard] = useState<JsonRecord | null>(null);
  const [overallClients, setOverallClients] = useState<TableRow[]>([]);
  const [complianceRows, setComplianceRows] = useState<JsonRecord[]>([]);
  const [complianceListRows, setComplianceListRows] = useState<TableRow[]>([]);
  const inFlightRef = useRef(false);
  const lastLoadAtRef = useRef(0);
  const lastQueryKeyRef = useRef("");

  const load = useCallback(async (force = false) => {
    if (!context?.clientId || !filters.financialYearId) return;
    const queryKey = JSON.stringify({
      clientId: context.clientId,
      workspaceId: context.workspaceId || null,
      financialYearId: filters.financialYearId,
      returnPeriod: filters.returnPeriod || "",
      startDate: filters.startDate || "",
      endDate: filters.endDate || "",
    });
    const now = Date.now();
    if (!force) {
      if (inFlightRef.current) return;
      // Guard only duplicate requests for the exact same query within a short window.
      if (queryKey === lastQueryKeyRef.current && now - lastLoadAtRef.current < 5000) return;
    }

    inFlightRef.current = true;
    lastLoadAtRef.current = now;
    lastQueryKeyRef.current = queryKey;
    list.start();
    try {
      const dashboardReq = api.get(`/compliance/gst/reports/dashboard/${context.clientId}`, {
        params: {
          financialYearId: filters.financialYearId,
          returnPeriod: filters.returnPeriod || undefined,
        },
      });
      const complianceReq = api.get(`/compliance/gst/reports/compliance/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: false }),
      });
      const overallReq = context.workspaceId
        ? api.get(`/compliance/gst/reports/dashboard-overall/${context.workspaceId}`)
        : Promise.resolve({ data: null });

      const [dashboardRes, overallRes, complianceRes] = await Promise.all([dashboardReq, overallReq, complianceReq]);
      const dashboardData = extractData(dashboardRes.data);
      const overallData = extractData(overallRes.data);
      const complianceData = extractData(complianceRes.data);
      const complianceStatus = toRecordArray(getAtPath(complianceData, ["complianceStatus"]));
      complianceStatus.sort((left, right) => {
        const leftPeriod = parseReturnPeriodValue(toText(left.returnPeriod ?? left.month ?? "", ""));
        const rightPeriod = parseReturnPeriodValue(toText(right.returnPeriod ?? right.month ?? "", ""));
        if (leftPeriod < 0 && rightPeriod < 0) return 0;
        if (leftPeriod < 0) return 1;
        if (rightPeriod < 0) return -1;
        return leftPeriod - rightPeriod;
      });
      setDashboard(isRecord(dashboardData) ? dashboardData : null);
      setOverallClients(toTableRows(getAtPath(overallData, ["clients"])));
      setComplianceRows(complianceStatus);
      setComplianceListRows(toComplianceListRows(complianceStatus));
      list.done();
    } catch (error: unknown) {
      setDashboard(null);
      setOverallClients([]);
      setComplianceRows([]);
      setComplianceListRows([]);
      list.fail(toErrorMessage(error, "Failed to load GST dashboard."));
    } finally {
      inFlightRef.current = false;
    }
  }, [context?.clientId, context?.workspaceId, filters.endDate, filters.financialYearId, filters.returnPeriod, filters.startDate, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => inferMetrics(dashboard), [dashboard]);
  const statusRowDefs = useMemo(
    () => [
      {
        key: "gstr1",
        label: "GSTR-1",
        getStatus: (row: JsonRecord) => {
          const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
          return normalizeComplianceStatus(gstr1.status, "Pending");
        },
      },
      {
        key: "gstr3b",
        label: "GSTR-3B",
        getStatus: (row: JsonRecord) => {
          const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
          return normalizeComplianceStatus(gstr3b.status, "Pending");
        },
      },
      {
        key: "gstr2b",
        label: "GSTR-2B",
        getStatus: (row: JsonRecord) => {
          const gstr2b = isRecord(row.gstr2b) ? row.gstr2b : {};
          return normalizeComplianceStatus(gstr2b.status, "Not Available");
        },
      },
      {
        key: "sales",
        label: "Sales (Books)",
        getStatus: (row: JsonRecord) => {
          const booksData = isRecord(row.booksData) ? row.booksData : {};
          const count = toNumber(booksData.salesCount);
          return count && count > 0 ? "Updated" : "Pending";
        },
      },
      {
        key: "purchases",
        label: "Purchases (Books)",
        getStatus: (row: JsonRecord) => {
          const booksData = isRecord(row.booksData) ? row.booksData : {};
          const count = toNumber(booksData.purchasesCount);
          return count && count > 0 ? "Updated" : "Pending";
        },
      },
    ],
    []
  );

  const dateRowDefs = useMemo(
    () => [
      {
        key: "gstr1",
        label: "GSTR-1",
        getFiledDate: (row: JsonRecord) => {
          const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
          return gstr1.filedDate;
        },
        getDueDate: (row: JsonRecord) => {
          const dueDate = isRecord(row.dueDate) ? row.dueDate : {};
          return dueDate.gstr1;
        },
        getArn: (row: JsonRecord) => {
          const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
          return toText(gstr1.arn, "-") || "-";
        },
      },
      {
        key: "gstr3b",
        label: "GSTR-3B",
        getFiledDate: (row: JsonRecord) => {
          const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
          return gstr3b.filedDate;
        },
        getDueDate: (row: JsonRecord) => {
          const dueDate = isRecord(row.dueDate) ? row.dueDate : {};
          return dueDate.gstr3b;
        },
        getArn: (row: JsonRecord) => {
          const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
          return toText(gstr3b.arn, "-") || "-";
        },
      },
    ],
    []
  );

  const statusPillClass = (status: string) => {
    const normalized = status.toLowerCase();
    if (normalized === "filed" || normalized === "available" || normalized === "uploaded" || normalized === "updated") {
      return "bg-emerald-100 text-emerald-700 border-emerald-200";
    }
    if (normalized === "pending") {
      return "bg-amber-100 text-amber-700 border-amber-200";
    }
    return "bg-slate-100 text-slate-700 border-slate-200";
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Dashboard"
        subtitle="Compliance and reconciliation snapshot for selected entity."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showPeriod
          showRange={false}
          onRefresh={() => void load(true)}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}

      <Section title="Dashboard Views" subtitle="Client-level compliance and workspace-level analysis">
        <TabStrip
          tabs={[
            { key: "client", label: "Client Dashboard", count: complianceRows.length },
            { key: "overall", label: "Overall Analysis", count: overallClients.length },
          ]}
          activeKey={dashboardView}
          onChange={(key) => setDashboardView(key as "client" | "overall")}
        />
      </Section>

      {dashboardView === "client" ? (
        <div className="space-y-4">
          <Section title="Entity Dashboard Metrics" subtitle="Pulled from `/reports/dashboard/:clientId`">
            <MetricGrid metrics={metrics} />
          </Section>

          <Section title="Compliance Status Matrix" subtitle="Monthly filing and books status overview">
            {complianceRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                      {complianceRows.map((row, index) => (
                        <th key={`${toText(row.returnPeriod ?? row.month ?? index, String(index))}`} className="px-3 py-2 text-center font-semibold">
                          {formatPeriodLabel(row.returnPeriod ?? row.month ?? null)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {statusRowDefs.map((def) => (
                      <tr key={def.key} className="border-t border-slate-100">
                        <td className="px-3 py-2 font-semibold text-slate-800">{def.label}</td>
                        {complianceRows.map((row, index) => {
                          const status = def.getStatus(row);
                          return (
                            <td key={`${def.key}-${index}`} className="px-3 py-2 text-center">
                              <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${statusPillClass(status)}`}>
                                {status}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {list.state.loading ? "Loading compliance status..." : "No compliance status data for selected financial year."}
              </p>
            )}
          </Section>

          <Section title="Filing Dates and ARN" subtitle="Period-wise filing dates, due dates, and ARN references">
            {complianceRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                      {complianceRows.map((row, index) => (
                        <th key={`${toText(row.returnPeriod ?? row.month ?? index, String(index))}`} className="px-3 py-2 text-center font-semibold">
                          {formatPeriodLabel(row.returnPeriod ?? row.month ?? null)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {dateRowDefs.map((def) => (
                      <tr key={def.key} className="border-t border-slate-100 align-top">
                        <td className="px-3 py-2 font-semibold text-slate-800">{def.label}</td>
                        {complianceRows.map((row, index) => (
                          <td key={`${def.key}-${index}`} className="px-3 py-2 text-center">
                            <div className="space-y-0.5">
                              <div>Filed: {formatDateLabel(def.getFiledDate(row))}</div>
                              <div>Due: {formatDateLabel(def.getDueDate(row))}</div>
                              <div title={def.getArn(row)}>ARN: {def.getArn(row)}</div>
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {list.state.loading ? "Loading filing data..." : "No filing date data for selected financial year."}
              </p>
            )}
          </Section>

          <Section title="Compliance List" subtitle="Detailed list with status, ARN, and filed dates">
            <DataTable
              rows={complianceListRows}
              emptyMessage={list.state.loading ? "Loading compliance list..." : "No compliance list rows available."}
            />
          </Section>
        </div>
      ) : null}

      {dashboardView === "overall" ? (
        <Section title="Workspace Client Coverage" subtitle="Pulled from `/reports/dashboard-overall/:workspaceId`">
          <DataTable
            rows={overallClients}
            emptyMessage={list.state.loading ? "Loading workspace dashboard..." : "No workspace-level data available."}
          />
        </Section>
      ) : null}
    </div>
  );
}

export function GstClientsPage() {
  return <CompaniesPage />;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium text-slate-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

type ImportKind = "gstr1" | "gstr2b" | "gstr3b" | "einvoice" | "books_sales" | "books_purchases";

type Gstr2bDocType = {
  key: string;
  label: string;
  rejected?: boolean;
  docType?: string;
};

type BooksCategoryKey = "matched" | "conflict" | "missing_in_upload" | "new";

type BooksBatchSummary = {
  matched_count?: number;
  conflict_count?: number;
  missing_count?: number;
  new_count?: number;
  total_rows?: number;
  batch_code?: string;
  module?: "sales" | "purchases";
  status?: string;
};

type BooksDryRunPreview = {
  willInsert?: number;
  willUpdate?: number;
  willIgnore?: number;
  willFlag?: number;
  totals?: {
    insert?: number;
    update?: number;
    ignore?: number;
  };
};

type BooksApplyResult = {
  inserted?: number;
  updated?: number;
  ignored?: number;
  flagged?: number;
};

const GSTN_LOGIN_URL = "https://services.gst.gov.in/services/login";

const GSTR2B_DOC_TYPES: Gstr2bDocType[] = [
  { key: "B2B", label: "B2B" },
  { key: "B2BA", label: "B2BA" },
  { key: "CDNR", label: "CDNR" },
  { key: "CDNRA", label: "CDNRA" },
  { key: "ECO", label: "ECO" },
  { key: "ECOA", label: "ECOA" },
  { key: "ISD", label: "ISD" },
  { key: "ISDA", label: "ISDA" },
  { key: "IMPG", label: "IMPG" },
  { key: "IMPGA", label: "IMPGA" },
  { key: "IMPGSEZ", label: "IMPGSEZ" },
  { key: "IMPGSEZA", label: "IMPGSEZA" },
  { key: "B2B-ITCR", label: "B2B-ITCR" },
  { key: "B2BA-ITCR", label: "B2BA-ITCR" },
  { key: "DNR", label: "DNR" },
  { key: "DNRA", label: "DNRA" },
  { key: "B2B_REJ", label: "B2B (Rejected)", rejected: true, docType: "B2B" },
  { key: "B2BA_REJ", label: "B2BA (Rejected)", rejected: true, docType: "B2BA" },
  { key: "CDNR_REJ", label: "CDNR (Rejected)", rejected: true, docType: "CDNR" },
  { key: "CDNRA_REJ", label: "CDNRA (Rejected)", rejected: true, docType: "CDNRA" },
  { key: "ECO_REJ", label: "ECO (Rejected)", rejected: true, docType: "ECO" },
  { key: "ECOA_REJ", label: "ECOA (Rejected)", rejected: true, docType: "ECOA" },
  { key: "ISD_REJ", label: "ISD (Rejected)", rejected: true, docType: "ISD" },
  { key: "ISDA_REJ", label: "ISDA (Rejected)", rejected: true, docType: "ISDA" },
];

const BOOKS_CATEGORIES: Array<{ key: BooksCategoryKey; label: string }> = [
  { key: "matched", label: "Matched" },
  { key: "conflict", label: "Conflict" },
  { key: "missing_in_upload", label: "Missing in Upload" },
  { key: "new", label: "New" },
];

const BOOKS_DECISION_OPTIONS: Record<BooksCategoryKey, Array<{ value: string; label: string }>> = {
  matched: [{ value: "pending", label: "No Action Needed" }],
  conflict: [
    { value: "pending", label: "Pending Review" },
    { value: "accept_uploaded", label: "Accept Uploaded" },
    { value: "keep_existing", label: "Keep Existing" },
    { value: "mark_duplicate", label: "Mark Duplicate" },
    { value: "hold", label: "Hold" },
  ],
  missing_in_upload: [
    { value: "pending", label: "Pending" },
    { value: "keep", label: "Keep As-Is" },
    { value: "mark_cancelled", label: "Mark Cancelled" },
    { value: "pending_verification", label: "Pending Verification" },
    { value: "flag_audit", label: "Flag Audit" },
  ],
  new: [
    { value: "import", label: "Import" },
    { value: "skip", label: "Skip" },
    { value: "hold", label: "Hold" },
  ],
};

function getFilenameFromDisposition(disposition?: string | null, fallback = "download.bin") {
  if (!disposition) return fallback;
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) return decodeURIComponent(utfMatch[1].trim());
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallback;
}

function downloadBlob(content: BlobPart, filename: string, contentType?: string) {
  const blob = new Blob([content], { type: contentType || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function parseImportMessage(responseData: unknown, fallback: string) {
  const root = isRecord(responseData) ? responseData : {};
  const nested = extractData(responseData);
  const nestedRecord = isRecord(nested) ? nested : {};
  return toText(root.message, "") || toText(nestedRecord.message, "") || fallback;
}

function fileExtension(name: string) {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function isJsonFile(file: File) {
  return fileExtension(file.name) === ".json";
}

function statusBadgeClass(status: string) {
  const normalized = status.toLowerCase();
  if (normalized.includes("error") || normalized.includes("reject") || normalized.includes("fail")) {
    return "bg-red-100 text-red-700 border-red-200";
  }
  if (normalized.includes("pending") || normalized.includes("process")) {
    return "bg-amber-100 text-amber-700 border-amber-200";
  }
  if (normalized.includes("success") || normalized.includes("complete") || normalized.includes("import")) {
    return "bg-emerald-100 text-emerald-700 border-emerald-200";
  }
  return "bg-slate-100 text-slate-700 border-slate-200";
}

function getGstr1TabRows(rows: TableRow[]) {
  const normalizeType = (value: Primitive) => toText(value, "").toUpperCase().replace(/\s+/g, " ").trim();
  const normalizeGstin = (value: Primitive) => toText(value, "").toUpperCase().trim();
  const noteType = (value: Primitive) => normalizeType(value);
  const isNote = (row: TableRow) => {
    const t = normalizeType(row.invoice_type ?? null);
    return (
      t.includes("CDNR") ||
      t.includes("CDNUR") ||
      noteType(row.note_type ?? null).includes("CREDIT") ||
      noteType(row.note_type ?? null).includes("DEBIT")
    );
  };

  const hasGstin = (row: TableRow) =>
    Boolean(normalizeGstin(row.receiver_gstin ?? row.party_gstin ?? null));

  const b2b = rows.filter((row) => normalizeType(row.invoice_type ?? null).startsWith("B2B") && !isNote(row));
  const b2c = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return (t === "B2C" || t === "B2CS" || t === "B2CL") && !isNote(row);
  });
  const cdnr = rows.filter((row) => isNote(row) && hasGstin(row));
  const cdnur = rows.filter((row) => isNote(row) && !hasGstin(row));
  const exp = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return t === "EXP" || t.includes("EXPORT");
  });
  const atAdj = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return t === "AT" || t === "ATADJ";
  });
  const hsn = rows.filter((row) => normalizeType(row.invoice_type ?? null) === "HSN");

  return [
    { key: "all", label: "All", rows },
    { key: "b2b", label: "B2B", rows: b2b },
    { key: "b2c", label: "B2C", rows: b2c },
    { key: "cdnr", label: "CDNR", rows: cdnr },
    { key: "cdnur", label: "CDNUR", rows: cdnur },
    { key: "exp", label: "EXP", rows: exp },
    { key: "atadj", label: "AT/ATADJ", rows: atAdj },
    { key: "hsn", label: "HSN", rows: hsn },
  ];
}

function getEinvoiceTabRows(rows: TableRow[]) {
  const normalizeType = (value: Primitive) => toText(value, "").toUpperCase().trim();
  const b2b = rows.filter((row) => {
    const type = normalizeType(row.document_type ?? row.invoice_type ?? null);
    return !["CDNR", "CDNUR", "EXP"].includes(type);
  });
  const cdnr = rows.filter((row) => normalizeType(row.document_type ?? row.invoice_type ?? null) === "CDNR");
  const cdnur = rows.filter((row) => normalizeType(row.document_type ?? row.invoice_type ?? null) === "CDNUR");
  const exp = rows.filter((row) => normalizeType(row.document_type ?? row.invoice_type ?? null) === "EXP");

  return [
    { key: "all", label: "All", rows },
    { key: "b2b", label: "B2B/SEZ/DE", rows: b2b },
    { key: "cdnr", label: "CDNR", rows: cdnr },
    { key: "cdnur", label: "CDNUR", rows: cdnur },
    { key: "exp", label: "EXP", rows: exp },
  ];
}

function filterGstr2bByDocType(rows: TableRow[], config: Gstr2bDocType) {
  const docType = toText(config.docType ?? config.key, "").toUpperCase();
  return rows.filter((row) => {
    const rowDocType = toText(row.document_type ?? null, "").toUpperCase();
    const rejected = Boolean(row.is_rejected);
    if (config.rejected) {
      return rowDocType === docType && rejected;
    }
    return rowDocType === docType && !rejected;
  });
}

function parseReturnPeriodValue(period: string): number {
  const clean = period.replace(/[^0-9]/g, "");
  if (clean.length !== 6) return -1;
  const month = Number(clean.slice(0, 2));
  const year = Number(clean.slice(2));
  if (!Number.isInteger(month) || month < 1 || month > 12) return -1;
  if (!Number.isInteger(year) || year < 1900) return -1;
  return year * 100 + month;
}

function openExternal(url: string) {
  try {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function toCsvCell(value: Primitive) {
  const text = value === null ? "" : String(value);
  if (text.includes(",") || text.includes("\"") || text.includes("\n")) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function downloadRowsAsCsv(filename: string, rows: TableRow[]) {
  if (!rows.length) return;
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row).forEach((key) => set.add(key));
      return set;
    }, new Set<string>())
  );
  const header = columns.join(",");
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row[column] ?? null)).join(","))
    .join("\n");
  const csv = `${header}\n${body}`;
  downloadBlob(csv, filename, "text/csv;charset=utf-8;");
}

type DatasetView = {
  key: string;
  label: string;
  rows: TableRow[];
};

function collectReportDatasets(value: unknown, path: string[] = [], depth = 0): DatasetView[] {
  if (depth > 4 || value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const include = value.length === 0 || isRecord(value[0]);
    if (!include || path.length === 0) return [];
    return [
      {
        key: path.join("."),
        label: humanize(path[path.length - 1]),
        rows: toTableRows(value),
      },
    ];
  }
  if (!isRecord(value)) return [];
  const datasets: DatasetView[] = [];
  Object.entries(value).forEach(([key, child]) => {
    datasets.push(...collectReportDatasets(child, [...path, key], depth + 1));
  });
  return datasets;
}

function MessageBanner({ message, type = "info" }: { message: string; type?: "success" | "error" | "info" }) {
  if (!message) return null;
  const cls =
    type === "error"
      ? "bg-red-50 border-red-200 text-red-700"
      : type === "success"
        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
        : "bg-sky-50 border-sky-200 text-sky-700";
  return <div className={`rounded-lg border px-3 py-2 text-xs ${cls}`}>{message}</div>;
}

function TabStrip({
  tabs,
  activeKey,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; count: number }>;
  activeKey: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          onClick={() => onChange(tab.key)}
          className={`h-8 px-3 rounded-lg border text-xs font-medium ${
            activeKey === tab.key
              ? "bg-primary-600 border-primary-600 text-white"
              : "border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          {tab.label} ({formatMetricNumber(tab.count)})
        </button>
      ))}
    </div>
  );
}

function PeriodDeleteButton({
  disabled,
  onDelete,
}: {
  disabled: boolean;
  onDelete: () => void;
}) {
  return (
    <button
      onClick={onDelete}
      disabled={disabled}
      className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
    >
      Delete Selected Period
    </button>
  );
}

export function GstGstr1Page() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("all");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr1/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      setRows(toTableRows(getAtPath(payload, ["records"])));
      setSummary(getAtPath(payload, ["summary"]) ?? null);
      setTotal(toInteger(getAtPath(payload, ["total"])));
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-1 data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const tabs = useMemo(() => getGstr1TabRows(rows), [rows]);
  const currentRows = useMemo(
    () => tabs.find((tab) => tab.key === activeTab)?.rows ?? rows,
    [activeTab, rows, tabs]
  );
  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const triggerUpload = () => {
    fileInputRef.current?.click();
  };

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }

    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr1/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-1 file imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-1 file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-1 data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr1/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted GSTR-1 period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-1"
        subtitle="JSON/Excel import, period cleanup, and section-wise views."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={triggerUpload}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import JSON / Excel"}
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`gstr1_${filters.returnPeriod || "all"}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section
        title="Summary"
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Aggregated GST values"}
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Sections" subtitle="View data by return section">
        <div className="space-y-3">
          <TabStrip
            tabs={tabs.map((tab) => ({ key: tab.key, label: tab.label, count: tab.rows.length }))}
            activeKey={activeTab}
            onChange={setActiveTab}
          />
          <DataTable rows={currentRows} emptyMessage={loading ? "Loading records..." : "No records found."} />
        </div>
      </Section>
    </div>
  );
}

export function GstGstr2bPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadRequestRef = useRef(0);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [supplierSummary, setSupplierSummary] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("B2B");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setErrorMessage("");
    try {
      const params = buildParams(filters, { withPeriod: true, withRange: true });
      const dataRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}`, { params });
      if (requestId !== loadRequestRef.current) return;

      const payload = extractData(dataRes.data);
      let resolvedRows = toTableRows(getAtPath(payload, ["records"]));
      let resolvedSummary: unknown = getAtPath(payload, ["summary"]) ?? null;
      let resolvedTotal = toInteger(getAtPath(payload, ["total"]));

      let resolvedSuppliers: TableRow[] = [];
      try {
        const supplierRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}/supplier-summary`, { params });
        if (requestId !== loadRequestRef.current) return;
        resolvedSuppliers = toTableRows(getAtPath(extractData(supplierRes.data), ["suppliers"]));
      } catch {
        resolvedSuppliers = [];
      }

      if (resolvedRows.length === 0 && filters.financialYearId && !filters.returnPeriod) {
        const fallbackParams = buildParams(filters, { withPeriod: false, withRange: false });
        const fallbackDataRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}`, { params: fallbackParams });
        if (requestId !== loadRequestRef.current) return;

        const fallbackPayload = extractData(fallbackDataRes.data);
        const fallbackRows = toTableRows(getAtPath(fallbackPayload, ["records"]));
        if (fallbackRows.length > 0) {
          resolvedRows = fallbackRows;
          resolvedSummary = getAtPath(fallbackPayload, ["summary"]) ?? null;
          resolvedTotal = toInteger(getAtPath(fallbackPayload, ["total"]));
          try {
            const fallbackSupplierRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}/supplier-summary`, { params: fallbackParams });
            if (requestId !== loadRequestRef.current) return;
            resolvedSuppliers = toTableRows(getAtPath(extractData(fallbackSupplierRes.data), ["suppliers"]));
          } catch {
            resolvedSuppliers = [];
          }
        }
      }

      setRows(resolvedRows);
      setSummary(resolvedSummary);
      setTotal(resolvedTotal);
      setSupplierSummary(resolvedSuppliers);
    } catch (error: unknown) {
      if (requestId !== loadRequestRef.current) return;
      setRows([]);
      setSupplierSummary([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-2B data."));
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
      }
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeConfig = useMemo(
    () => GSTR2B_DOC_TYPES.find((item) => item.key === activeTab) || GSTR2B_DOC_TYPES[0],
    [activeTab]
  );
  const currentRows = useMemo(() => filterGstr2bByDocType(rows, activeConfig), [activeConfig, rows]);
  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr2b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      const periodChanged = Boolean(detectedPeriod && json && detectedPeriod !== filters.returnPeriod);
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-2B file imported successfully."));
      if (!periodChanged) {
        await load();
      }
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-2B file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-2B data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr2b/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted GSTR-2B period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-2B"
        subtitle="Document-type tabs, supplier summary, and JSON/Excel imports."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import JSON / Excel"}
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`gstr2b_${activeConfig.key}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section
        title="Summary"
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Aggregated document totals"}
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Document Types" subtitle="All 24 standard + rejected views">
        <div className="space-y-3">
          <TabStrip
            tabs={GSTR2B_DOC_TYPES.map((item) => ({
              key: item.key,
              label: item.label,
              count: filterGstr2bByDocType(rows, item).length,
            }))}
            activeKey={activeConfig.key}
            onChange={setActiveTab}
          />
          <DataTable rows={currentRows} emptyMessage={loading ? "Loading records..." : "No records for this document type."} />
        </div>
      </Section>

      <Section title="Supplier Summary" subtitle="Top suppliers by taxable value and ITC">
        <DataTable rows={supplierSummary} emptyMessage={loading ? "Loading suppliers..." : "No supplier summary found."} />
      </Section>
    </div>
  );
}

type Gstr3bPortalRow = {
  label: string;
  cells: Array<string | null>;
  tone?: "normal" | "muted" | "strong";
};

const GSTR3B_AMOUNT_FORMATTER = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatGstr3bAmount(value: number): string {
  return GSTR3B_AMOUNT_FORMATTER.format(value);
}

function getGstr3bNumber(record: TableRow | null | undefined, field: string): number {
  if (!record) return 0;
  return toNumber(record[field] ?? null) ?? 0;
}

function Gstr3bPortalTable({
  columns,
  rows,
  record,
}: {
  columns: string[];
  rows: Gstr3bPortalRow[];
  record: TableRow | null;
}) {
  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <div className="overflow-auto">
        <table className="min-w-full text-xs whitespace-nowrap">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-3 py-2 font-semibold whitespace-nowrap min-w-[340px]">Nature of Supplies</th>
              {columns.map((column) => (
                <th key={column} className="text-right px-3 py-2 font-semibold whitespace-nowrap">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => {
              const isStrong = row.tone === "strong";
              const rowClass = row.tone === "muted" ? "bg-slate-50" : row.tone === "strong" ? "bg-sky-50" : "";
              return (
                <tr key={`${row.label}-${rowIndex}`} className={`border-t border-slate-100 ${rowClass}`}>
                  <td className={`px-3 py-2 text-slate-700 whitespace-nowrap ${isStrong ? "font-semibold text-slate-900" : ""}`}>
                    {row.label}
                  </td>
                  {row.cells.map((field, index) => (
                    <td
                      key={`${row.label}-${rowIndex}-${index}`}
                      className={`px-3 py-2 text-right whitespace-nowrap ${isStrong ? "font-semibold text-slate-900" : "text-slate-700"}`}
                    >
                      {field ? formatGstr3bAmount(getGstr3bNumber(record, field)) : "-"}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Gstr3bMonthlyMatrix({
  title,
  rows,
  months,
  recordsByPeriod,
}: {
  title: string;
  rows: Array<{ label: string; field: string }>;
  months: Array<{ period: string; label: string }>;
  recordsByPeriod: Record<string, TableRow>;
}) {
  if (!months.length) {
    return <p className="text-sm text-slate-500">No month-on-month records found for selected financial year.</p>;
  }
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-700">{title}</p>
      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-auto">
          <table className="min-w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2 font-semibold whitespace-nowrap min-w-[320px]">Particulars</th>
                {months.map((month) => (
                  <th key={month.period} className="text-right px-3 py-2 font-semibold whitespace-nowrap min-w-[92px]">
                    {month.label}
                  </th>
                ))}
                <th className="text-right px-3 py-2 font-semibold whitespace-nowrap bg-sky-50 min-w-[108px]">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const monthValues = months.map((month) => getGstr3bNumber(recordsByPeriod[month.period], row.field));
                const total = monthValues.reduce((sum, value) => sum + value, 0);
                return (
                  <tr key={row.field} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{row.label}</td>
                    {monthValues.map((value, index) => (
                      <td key={`${row.field}-${index}`} className="px-3 py-2 text-right text-slate-700 whitespace-nowrap">
                        {formatGstr3bAmount(value)}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right font-semibold text-slate-900 whitespace-nowrap bg-sky-50">
                      {formatGstr3bAmount(total)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function GstGstr3bPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [monthlyPeriods, setMonthlyPeriods] = useState<TableRow[]>([]);
  const [monthlyRecordsByPeriod, setMonthlyRecordsByPeriod] = useState<Record<string, TableRow>>({});
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [actioning, setActioning] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [viewMode, setViewMode] = useState<"single" | "monthly">("single");

  const selectedRecord = useMemo(
    () => rows.find((row) => toText(row.return_period ?? null, "") === filters.returnPeriod) || rows[0] || null,
    [filters.returnPeriod, rows]
  );

  const monthColumns = useMemo(() => {
    return monthlyPeriods
      .map((month) => ({
        period: toText(month.period ?? null, ""),
        label: toText(month.label ?? null, ""),
      }))
      .filter((month) => Boolean(month.period));
  }, [monthlyPeriods]);

  const itcAvailableTotals = useMemo(
    () => ({
      igst:
        getGstr3bNumber(selectedRecord, "itc_import_goods_igst") +
        getGstr3bNumber(selectedRecord, "itc_import_services_igst") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_igst") +
        getGstr3bNumber(selectedRecord, "itc_isd_igst") +
        getGstr3bNumber(selectedRecord, "itc_other_igst"),
      cgst:
        getGstr3bNumber(selectedRecord, "itc_import_goods_cgst") +
        getGstr3bNumber(selectedRecord, "itc_import_services_cgst") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_cgst") +
        getGstr3bNumber(selectedRecord, "itc_isd_cgst") +
        getGstr3bNumber(selectedRecord, "itc_other_cgst"),
      sgst:
        getGstr3bNumber(selectedRecord, "itc_import_goods_sgst") +
        getGstr3bNumber(selectedRecord, "itc_import_services_sgst") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_sgst") +
        getGstr3bNumber(selectedRecord, "itc_isd_sgst") +
        getGstr3bNumber(selectedRecord, "itc_other_sgst"),
      cess:
        getGstr3bNumber(selectedRecord, "itc_import_goods_cess") +
        getGstr3bNumber(selectedRecord, "itc_import_services_cess") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_cess") +
        getGstr3bNumber(selectedRecord, "itc_isd_cess") +
        getGstr3bNumber(selectedRecord, "itc_other_cess"),
    }),
    [selectedRecord]
  );

  const itcReversedTotals = useMemo(
    () => ({
      igst: getGstr3bNumber(selectedRecord, "itc_reversed_igst") + getGstr3bNumber(selectedRecord, "itc_reversed_other_igst"),
      cgst: getGstr3bNumber(selectedRecord, "itc_reversed_cgst") + getGstr3bNumber(selectedRecord, "itc_reversed_other_cgst"),
      sgst: getGstr3bNumber(selectedRecord, "itc_reversed_sgst") + getGstr3bNumber(selectedRecord, "itc_reversed_other_sgst"),
      cess: getGstr3bNumber(selectedRecord, "itc_reversed_cess") + getGstr3bNumber(selectedRecord, "itc_reversed_other_cess"),
    }),
    [selectedRecord]
  );

  const taxSummary = useMemo(
    () => ({
      payable:
        getGstr3bNumber(selectedRecord, "tax_payable_igst") +
        getGstr3bNumber(selectedRecord, "tax_payable_cgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_sgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_cess") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_igst") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_cgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_sgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_cess"),
      paidViaItc:
        getGstr3bNumber(selectedRecord, "tax_paid_itc_igst") +
        getGstr3bNumber(selectedRecord, "tax_paid_itc_cgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_itc_sgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_itc_cess"),
      paidInCash:
        getGstr3bNumber(selectedRecord, "tax_paid_cash_igst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_cgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_sgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_cess") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_igst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_cgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_sgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_cess"),
      interestAndLateFee:
        getGstr3bNumber(selectedRecord, "interest_igst") +
        getGstr3bNumber(selectedRecord, "interest_cgst") +
        getGstr3bNumber(selectedRecord, "interest_sgst") +
        getGstr3bNumber(selectedRecord, "interest_cess") +
        getGstr3bNumber(selectedRecord, "late_fee_cgst") +
        getGstr3bNumber(selectedRecord, "late_fee_sgst"),
    }),
    [selectedRecord]
  );

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const params = buildParams(filters, { withPeriod: true, withRange: true });
      const [recordsRes, monthlyRes] = await Promise.all([
        api.get(`/compliance/gst/gstr3b/client/${context.clientId}`, { params }),
        filters.financialYearId
          ? api.get(`/compliance/gst/gstr3b/monthly-consolidated/${context.clientId}`, {
              params: { financialYearId: filters.financialYearId },
            })
          : Promise.resolve({ data: null }),
      ]);
      const recordsPayload = extractData(recordsRes.data);
      const monthlyPayload = extractData(monthlyRes.data);
      setRows(toTableRows(getAtPath(recordsPayload, ["records"])));
      const months = toTableRows(getAtPath(monthlyPayload, ["months"]));
      setMonthlyPeriods(months);
      const recordsByPeriod = getAtPath(monthlyPayload, ["records"]);
      const mappedByPeriod: Record<string, TableRow> = {};
      if (isRecord(recordsByPeriod)) {
        Object.entries(recordsByPeriod).forEach(([period, value]) => {
          const normalized = toTableRow(value);
          if (normalized) {
            mappedByPeriod[period] = normalized;
          }
        });
      }
      setMonthlyRecordsByPeriod(mappedByPeriod);
    } catch (error: unknown) {
      setRows([]);
      setMonthlyPeriods([]);
      setMonthlyRecordsByPeriod({});
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-3B data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const uploadPdf = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("Select financial year and entity before import.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr3b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["detected", "period"]), "");
      if (detectedPeriod) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-3B imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-3B PDF."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const toggleFreeze = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    setActioning(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post(`/compliance/gst/gstr3b/toggle-freeze/${context.clientId}/${filters.returnPeriod}`);
      setMessage(parseImportMessage(response.data, "Freeze status updated."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update freeze status."));
    } finally {
      setActioning(false);
    }
  };

  const exportSingleMonth = async () => {
    if (!context?.clientId || !filters.financialYearId || !filters.returnPeriod) return;
    setActioning(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr3b/export/single/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId, returnPeriod: filters.returnPeriod },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `GSTR3B_${filters.returnPeriod}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export single month."));
    } finally {
      setActioning(false);
    }
  };

  const exportMonthly = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setActioning(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr3b/export/monthly/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `GSTR3B_Monthly_${filters.financialYearId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export monthly workbook."));
    } finally {
      setActioning(false);
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-3B for period ${filters.returnPeriod}?`)) return;
    setActioning(true);
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr3b/${context.clientId}/${filters.returnPeriod}`);
      setMessage(`Deleted GSTR-3B period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    } finally {
      setActioning(false);
    }
  };

  const selectedMetrics = useMemo(() => inferMetrics(selectedRecord, 16), [selectedRecord]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-3B"
        subtitle="PDF import, freeze/unfreeze, and single/monthly exports."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            showRange
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import 3B PDF"}
          </button>
          <button
            onClick={() => void toggleFreeze()}
            disabled={!filters.returnPeriod || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {actioning ? "Working..." : "Toggle Freeze"}
          </button>
          <button
            onClick={() => void exportSingleMonth()}
            disabled={!filters.returnPeriod || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Single
          </button>
          <button
            onClick={() => void exportMonthly()}
            disabled={!filters.financialYearId || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Monthly
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || actioning} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            className="hidden"
            onChange={(event) => void uploadPdf(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Selected Period Snapshot" subtitle={`Portal view for period ${filters.returnPeriod || "-"}`}>
        <div className="space-y-3">
          <MetricGrid metrics={selectedMetrics} />
          <TabStrip
            tabs={[
              { key: "single", label: "Single Month Portal", count: selectedRecord ? 1 : 0 },
              { key: "monthly", label: "Month on Month Portal", count: monthColumns.length },
            ]}
            activeKey={viewMode}
            onChange={(key) => setViewMode(key === "monthly" ? "monthly" : "single")}
          />
        </div>
      </Section>

      {viewMode === "single" ? (
        !selectedRecord ? (
          <Section title="Portal Layout" subtitle={`No saved GSTR-3B record found for period ${filters.returnPeriod || "-"}`}>
            <p className="text-sm text-slate-500">
              Import a GSTR-3B PDF or select a period that already has saved data.
            </p>
          </Section>
        ) : (
          <>
          <Section title="3.1 Outward and Reverse Charge" subtitle="Details of outward supplies and inward supplies liable to reverse charge">
            <Gstr3bPortalTable
              columns={["Taxable Value", "IGST", "CGST", "SGST/UTGST", "CESS"]}
              record={selectedRecord}
              rows={[
                {
                  label: "(a) Outward taxable supplies (other than zero rated, nil rated and exempted)",
                  cells: [
                    "outward_taxable_value",
                    "outward_taxable_igst",
                    "outward_taxable_cgst",
                    "outward_taxable_sgst",
                    "outward_taxable_cess",
                  ],
                },
                {
                  label: "(b) Outward taxable supplies (zero rated)",
                  cells: ["outward_zero_rated_value", "outward_zero_rated_igst", null, null, null],
                },
                {
                  label: "(c) Other outward supplies (nil rated, exempted)",
                  cells: [
                    "outward_nil_rated_value",
                    "outward_nil_rated_igst",
                    "outward_nil_rated_cgst",
                    "outward_nil_rated_sgst",
                    "outward_nil_rated_cess",
                  ],
                },
                {
                  label: "(d) Inward supplies (liable to reverse charge)",
                  cells: [
                    "inward_reverse_charge_value",
                    "inward_reverse_charge_igst",
                    "inward_reverse_charge_cgst",
                    "inward_reverse_charge_sgst",
                    "inward_reverse_charge_cess",
                  ],
                  tone: "muted",
                },
                {
                  label: "(e) Non-GST outward supplies",
                  cells: ["non_gst_outward", null, null, null, null],
                },
              ]}
            />
          </Section>

          <Section title="3.1.1 Supplies u/s 9(5)" subtitle="Supplies notified under section 9(5)">
            <Gstr3bPortalTable
              columns={["Taxable Value", "IGST", "CGST", "SGST/UTGST", "CESS"]}
              record={selectedRecord}
              rows={[
                {
                  label: "(i) Taxable supplies on which electronic commerce operator pays tax u/s 9(5)",
                  cells: ["eco_taxable_value_i", "eco_igst_i", "eco_cgst_i", "eco_sgst_i", "eco_cess_i"],
                },
                {
                  label: "(ii) Taxable supplies made by registered person through ECO",
                  cells: ["eco_taxable_value_ii", "eco_igst_ii", "eco_cgst_ii", "eco_sgst_ii", "eco_cess_ii"],
                },
              ]}
            />
          </Section>

          <Section title="3.2 Inter-State Supplies" subtitle="Supplies to unregistered persons, composition dealers and UIN holders">
            <Gstr3bPortalTable
              columns={["Taxable Value", "IGST"]}
              record={selectedRecord}
              rows={[
                { label: "Supplies to Unregistered Persons", cells: ["interstate_unreg_taxable", "interstate_unreg_igst"] },
                { label: "Supplies to Composition Dealers", cells: ["interstate_comp_taxable", "interstate_comp_igst"] },
                { label: "Supplies to UIN Holders", cells: ["interstate_uin_taxable", "interstate_uin_igst"] },
              ]}
            />
          </Section>

          <Section title="4. Eligible ITC" subtitle="Portal-style ITC sections (A), (B), (C), (D)">
            <Gstr3bPortalTable
              columns={["IGST", "CGST", "SGST/UTGST", "CESS"]}
              record={selectedRecord}
              rows={[
                { label: "(A) ITC Available (whether in full or part)", cells: [null, null, null, null], tone: "strong" },
                { label: "(1) Import of goods", cells: ["itc_import_goods_igst", "itc_import_goods_cgst", "itc_import_goods_sgst", "itc_import_goods_cess"] },
                { label: "(2) Import of services", cells: ["itc_import_services_igst", "itc_import_services_cgst", "itc_import_services_sgst", "itc_import_services_cess"] },
                {
                  label: "(3) Inward supplies liable to reverse charge (other than 1 & 2 above)",
                  cells: ["itc_reverse_charge_igst", "itc_reverse_charge_cgst", "itc_reverse_charge_sgst", "itc_reverse_charge_cess"],
                },
                { label: "(4) Inward supplies from ISD", cells: ["itc_isd_igst", "itc_isd_cgst", "itc_isd_sgst", "itc_isd_cess"] },
                { label: "(5) All other ITC", cells: ["itc_other_igst", "itc_other_cgst", "itc_other_sgst", "itc_other_cess"] },
                { label: "(A) ITC Available (Total of 1 to 5)", cells: ["itc_igst", "itc_cgst", "itc_sgst", "itc_cess"], tone: "strong" },
                { label: "(B) ITC Reversed", cells: [null, null, null, null], tone: "strong" },
                { label: "(1) As per rules 42 & 43", cells: ["itc_reversed_igst", "itc_reversed_cgst", "itc_reversed_sgst", "itc_reversed_cess"] },
                { label: "(2) Others", cells: ["itc_reversed_other_igst", "itc_reversed_other_cgst", "itc_reversed_other_sgst", "itc_reversed_other_cess"] },
                { label: "(C) Net ITC Available (A) - (B)", cells: ["itc_net_igst", "itc_net_cgst", "itc_net_sgst", "itc_net_cess"], tone: "strong" },
                { label: "(D) Ineligible ITC", cells: [null, null, null, null], tone: "strong" },
                { label: "(1) As per section 17(5)", cells: ["itc_ineligible_igst", "itc_ineligible_cgst", "itc_ineligible_sgst", "itc_ineligible_cess"] },
                { label: "(2) Others", cells: ["itc_ineligible_other_igst", "itc_ineligible_other_cgst", "itc_ineligible_other_sgst", "itc_ineligible_other_cess"] },
              ]}
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">ITC Available (A)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(itcAvailableTotals.igst + itcAvailableTotals.cgst + itcAvailableTotals.sgst + itcAvailableTotals.cess)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">ITC Reversed (B)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(itcReversedTotals.igst + itcReversedTotals.cgst + itcReversedTotals.sgst + itcReversedTotals.cess)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Net ITC (C)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(
                    getGstr3bNumber(selectedRecord, "itc_net_igst") +
                      getGstr3bNumber(selectedRecord, "itc_net_cgst") +
                      getGstr3bNumber(selectedRecord, "itc_net_sgst") +
                      getGstr3bNumber(selectedRecord, "itc_net_cess")
                  )}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Ineligible ITC (D)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(
                    getGstr3bNumber(selectedRecord, "itc_ineligible_igst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_cgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_sgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_cess") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_igst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_cgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_sgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_cess")
                  )}
                </p>
              </div>
            </div>
          </Section>

          <Section title="5. Exempt / Nil / Non-GST Inward Supplies" subtitle="Inter-state and intra-state values">
            <Gstr3bPortalTable
              columns={["Inter-State Supplies", "Intra-State Supplies"]}
              record={selectedRecord}
              rows={[
                {
                  label: "From a supplier under composition scheme, exempt and nil-rated supply",
                  cells: ["exempt_inter", "exempt_intra"],
                },
                { label: "Non-GST inward supplies", cells: ["non_gst_inter", "non_gst_intra"] },
              ]}
            />
          </Section>

          <Section title="6.1 Payment of Tax" subtitle="Official portal layout: payable, ITC utilisation, cash, interest, and late fee">
            <Gstr3bPortalTable
              columns={["Tax Payable", "ITC-IGST", "ITC-CGST", "ITC-SGST", "ITC-CESS", "Tax paid in Cash", "Interest", "Late Fee"]}
              record={selectedRecord}
              rows={[
                { label: "(A) Other than reverse charge", cells: [null, null, null, null, null, null, null, null], tone: "strong" },
                {
                  label: "Integrated tax",
                  cells: ["tax_payable_igst", null, null, null, null, "tax_paid_cash_igst", "interest_igst", null],
                },
                {
                  label: "Central tax",
                  cells: ["tax_payable_cgst", null, "tax_paid_itc_cgst", null, null, "tax_paid_cash_cgst", "interest_cgst", "late_fee_cgst"],
                },
                {
                  label: "State/UT tax",
                  cells: ["tax_payable_sgst", null, null, "tax_paid_itc_sgst", null, "tax_paid_cash_sgst", "interest_sgst", "late_fee_sgst"],
                },
                {
                  label: "Cess",
                  cells: ["tax_payable_cess", null, null, null, "tax_paid_itc_cess", "tax_paid_cash_cess", "interest_cess", null],
                },
                { label: "(B) Reverse charge and supplies made u/s 9(5)", cells: [null, null, null, null, null, null, null, null], tone: "strong" },
                { label: "Integrated tax", cells: ["tax_payable_rcm_igst", null, null, null, null, "tax_paid_cash_rcm_igst", null, null] },
                { label: "Central tax", cells: ["tax_payable_rcm_cgst", null, null, null, null, "tax_paid_cash_rcm_cgst", null, null] },
                { label: "State/UT tax", cells: ["tax_payable_rcm_sgst", null, null, null, null, "tax_paid_cash_rcm_sgst", null, null] },
                { label: "Cess", cells: ["tax_payable_rcm_cess", null, null, null, null, "tax_paid_cash_rcm_cess", null, null] },
              ]}
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Total Tax Payable</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.payable)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Paid through ITC</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.paidViaItc)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Paid in Cash</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.paidInCash)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Interest + Late Fee</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.interestAndLateFee)}</p>
              </div>
            </div>
          </Section>
          </>
        )
      ) : (
        <>
          <Section title="3.1 Month on Month" subtitle="Outward and reverse-charge trend by month">
            <Gstr3bMonthlyMatrix
              title="3.1 Outward Supplies and RCM"
              months={monthColumns}
              recordsByPeriod={monthlyRecordsByPeriod}
              rows={[
                {
                  label: "(a) Outward taxable supplies - Taxable Value",
                  field: "outward_taxable_value",
                },
                {
                  label: "(a) Outward taxable supplies - IGST",
                  field: "outward_taxable_igst",
                },
                {
                  label: "(a) Outward taxable supplies - CGST",
                  field: "outward_taxable_cgst",
                },
                {
                  label: "(a) Outward taxable supplies - SGST/UTGST",
                  field: "outward_taxable_sgst",
                },
                {
                  label: "(b) Zero rated supplies - Taxable Value",
                  field: "outward_zero_rated_value",
                },
                {
                  label: "(d) Inward reverse charge - Taxable Value",
                  field: "inward_reverse_charge_value",
                },
                {
                  label: "(d) Inward reverse charge - IGST",
                  field: "inward_reverse_charge_igst",
                },
              ]}
            />
          </Section>

          <Section title="4. ITC Month on Month" subtitle="Available, reversed and net ITC trend">
            <Gstr3bMonthlyMatrix
              title="4. Eligible ITC"
              months={monthColumns}
              recordsByPeriod={monthlyRecordsByPeriod}
              rows={[
                { label: "(A) ITC Available - IGST", field: "itc_igst" },
                { label: "(A) ITC Available - CGST", field: "itc_cgst" },
                { label: "(A) ITC Available - SGST", field: "itc_sgst" },
                { label: "(A) ITC Available - CESS", field: "itc_cess" },
                { label: "(B) ITC Reversed - IGST", field: "itc_reversed_igst" },
                { label: "(B) ITC Reversed - CGST", field: "itc_reversed_cgst" },
                { label: "(B) ITC Reversed - SGST", field: "itc_reversed_sgst" },
                { label: "(C) Net ITC - IGST", field: "itc_net_igst" },
                { label: "(C) Net ITC - CGST", field: "itc_net_cgst" },
                { label: "(C) Net ITC - SGST", field: "itc_net_sgst" },
              ]}
            />
          </Section>

          <Section title="6.1 Payment Month on Month" subtitle="Payable vs cash/ITC utilisation trend">
            <Gstr3bMonthlyMatrix
              title="6.1 Payment of Tax"
              months={monthColumns}
              recordsByPeriod={monthlyRecordsByPeriod}
              rows={[
                { label: "Tax Payable - IGST", field: "tax_payable_igst" },
                { label: "Tax Payable - CGST", field: "tax_payable_cgst" },
                { label: "Tax Payable - SGST", field: "tax_payable_sgst" },
                { label: "Tax Payable - CESS", field: "tax_payable_cess" },
                { label: "Tax paid through ITC - IGST", field: "tax_paid_itc_igst" },
                { label: "Tax paid through ITC - CGST", field: "tax_paid_itc_cgst" },
                { label: "Tax paid through ITC - SGST", field: "tax_paid_itc_sgst" },
                { label: "Tax paid through ITC - CESS", field: "tax_paid_itc_cess" },
                { label: "Tax paid in Cash - IGST", field: "tax_paid_cash_igst" },
                { label: "Tax paid in Cash - CGST", field: "tax_paid_cash_cgst" },
                { label: "Tax paid in Cash - SGST", field: "tax_paid_cash_sgst" },
                { label: "Tax paid in Cash - CESS", field: "tax_paid_cash_cess" },
              ]}
            />
          </Section>
        </>
      )}

      <Section title="Saved Returns" subtitle="All returns for selected filters">
        <DataTable rows={rows} emptyMessage={loading ? "Loading returns..." : "No GSTR-3B records found."} />
      </Section>

      <Section title="Month-on-Month Coverage" subtitle="Financial year periods available for consolidation">
        <DataTable rows={monthlyPeriods} emptyMessage={loading ? "Loading months..." : "No monthly coverage available."} />
      </Section>
    </div>
  );
}

type EinvoiceQuarterValue = "Q1" | "Q2" | "Q3" | "Q4";

type EinvoiceDownloadRecord = {
  quarter: string;
  month: string;
  return_type: string;
  format: string;
  status: string;
  file_path: string;
  file_name: string;
  download_date: string;
  message: string;
};

type EinvoiceRuntimeLogEntry = {
  at: string;
  message: string;
};

type EinvoiceAutomationRun = {
  id: string;
  status: string;
  progress: number;
  messages: string[];
  log_entries: EinvoiceRuntimeLogEntry[];
  downloaded_files: string[];
  download_records: EinvoiceDownloadRecord[];
  company_name: string;
  financial_year: string;
  return_type: string;
  error: string;
  automation_kind: string;
  created_at: string;
  updated_at: string;
  tracker: {
    current_quarter?: string;
    current_month?: string;
    current_return_type?: string;
    downloaded_files_count?: number;
    failed_downloads_count?: number;
  };
};

type EinvoiceHistoryRow = {
  run_id: string;
  financial_year: string;
  quarter: string;
  month: string;
  download_date: string;
  file_name: string;
  status: string;
  file_path: string;
  message: string;
};

const EINVOICE_QUARTER_OPTIONS: Array<{ value: EinvoiceQuarterValue; label: string }> = [
  { value: "Q1", label: "Quarter 1 (Apr - Jun)" },
  { value: "Q2", label: "Quarter 2 (Jul - Sep)" },
  { value: "Q3", label: "Quarter 3 (Oct - Dec)" },
  { value: "Q4", label: "Quarter 4 (Jan - Mar)" },
];

function normalizeEinvoiceRun(raw: unknown): EinvoiceAutomationRun {
  const row = isRecord(raw) ? raw : {};
  const records = Array.isArray(row.download_records) ? row.download_records : [];
  const messages = Array.isArray(row.messages) ? row.messages.map((item) => toText(item, "")).filter(Boolean) : [];
  const runtimeLogs = Array.isArray(row.log_entries)
    ? row.log_entries
        .map((item) => {
          const entry = isRecord(item) ? item : {};
          return {
            at: toText(entry.at, ""),
            message: toText(entry.message, ""),
          };
        })
        .filter((item) => item.message)
    : [];
  const downloadedFiles = Array.isArray(row.downloaded_files)
    ? row.downloaded_files.map((item) => toText(item, "")).filter(Boolean)
    : [];
  const trackerRow = isRecord(row.tracker) ? row.tracker : {};
  return {
    id: toText(row.id, ""),
    status: normalizeRunStatus(row.status, "queued"),
    progress: Math.max(0, Math.min(100, toInteger(row.progress) ?? 0)),
    messages,
    log_entries: runtimeLogs.length
      ? runtimeLogs
      : messages.map((message) => ({
          at: toText(row.updated_at, "") || toText(row.created_at, ""),
          message,
        })),
    downloaded_files: downloadedFiles,
    download_records: records.map((item) => {
      const record = isRecord(item) ? item : {};
      return {
        quarter: toText(record.quarter, "-"),
        month: toText(record.month, "-"),
        return_type: toText(record.return_type, "EINVOICE"),
        format: toText(record.format, "EXCEL"),
        status: toText(record.status, "-"),
        file_path: toText(record.file_path, ""),
        file_name: toText(record.file_name, ""),
        download_date: toText(record.download_date, ""),
        message: toText(record.message, ""),
      };
    }),
    company_name: toText(row.company_name, ""),
    financial_year: toText(row.financial_year, ""),
    return_type: toText(row.return_type, "EINVOICE"),
    error: toText(row.error, ""),
    automation_kind: toText(row.automation_kind, ""),
    created_at: toText(row.created_at, ""),
    updated_at: toText(row.updated_at, ""),
    tracker: {
      current_quarter: toText(trackerRow.current_quarter, ""),
      current_month: toText(trackerRow.current_month, ""),
      current_return_type: toText(trackerRow.current_return_type, ""),
      downloaded_files_count: toInteger(trackerRow.downloaded_files_count) ?? 0,
      failed_downloads_count: toInteger(trackerRow.failed_downloads_count) ?? 0,
    },
  };
}

function formatEinvoiceQuarterLabel(value: string): string {
  const token = toText(value, "").toUpperCase();
  const match = EINVOICE_QUARTER_OPTIONS.find((item) => item.value === token);
  return match ? match.label : value || "-";
}

function normalizeFinancialYearToken(value: string): string {
  const raw = toText(value, "").trim();
  const match = /(\d{4})\D+(\d{2,4})/.exec(raw);
  if (!match) return raw.toLowerCase();
  const startYear = match[1];
  const endRaw = match[2];
  const endYear = endRaw.length === 2 ? `${startYear.slice(0, 2)}${endRaw}` : endRaw;
  return `${startYear}-${endYear.slice(-2)}`.toLowerCase();
}

function fileNameFromPath(filePath: string): string {
  return toText(filePath, "").split(/[\\/]/).filter(Boolean).pop() || "";
}

function formatRuntimeLogTime(value: string): string {
  const raw = toText(value, "").trim();
  if (!raw) return "-";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleTimeString();
}

export function GstEinvoicePage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [selectedQuarter, setSelectedQuarter] = useState<EinvoiceQuarterValue>("Q1");
  const [run, setRun] = useState<EinvoiceAutomationRun | null>(null);
  const [activeRunId, setActiveRunId] = useState("");
  const [historyRows, setHistoryRows] = useState<EinvoiceHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [logsOpen, setLogsOpen] = useState(false);

  const selectedYear = useMemo(
    () => context?.financialYears.find((year) => String(year.id) === filters.financialYearId) || null,
    [context?.financialYears, filters.financialYearId]
  );
  const selectedYearLabel = useMemo(() => {
    if (!selectedYear) return "";
    return toText(selectedYear.name, "").trim() || toText(selectedYear.id, "");
  }, [selectedYear]);
  const selectedYearToken = useMemo(() => normalizeFinancialYearToken(selectedYearLabel), [selectedYearLabel]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const response = await api.get("/compliance/gst/automation/history", {
        params: { include_all_users: 1 },
      });
      const runs = Array.isArray(response.data)
        ? response.data.map((item) => normalizeEinvoiceRun(item)).filter((item) => {
            if (toText(item.automation_kind, "").toLowerCase() === "einvoice") return true;
            if (toText(item.return_type, "").toUpperCase() === "EINVOICE") return true;
            return item.download_records.some((record) => toText(record.return_type, "").toUpperCase() === "EINVOICE");
          })
        : [];

      const rows = runs
        .flatMap((item) => {
          const records = item.download_records.length
            ? item.download_records
            : item.downloaded_files.map((filePath) => ({
                quarter: "-",
                month: "-",
                return_type: "EINVOICE",
                format: "EXCEL",
                status: item.status || "-",
                file_path: filePath,
                file_name: fileNameFromPath(filePath),
                download_date: item.updated_at || item.created_at,
                message: "",
              }));
          return records.map((record) => ({
            run_id: item.id,
            financial_year: item.financial_year,
            quarter: record.quarter || "-",
            month: record.month || "-",
            download_date: record.download_date || item.updated_at || item.created_at,
            file_name: record.file_name || fileNameFromPath(record.file_path || ""),
            status: record.status || "-",
            file_path: record.file_path || "",
            message: record.message || "",
          }));
        })
        .sort((a, b) => new Date(b.download_date).getTime() - new Date(a.download_date).getTime());

      setHistoryRows(rows);
    } catch (error: unknown) {
      setHistoryRows([]);
      setErrorMessage(toErrorMessage(error, "Failed to load E-Invoice download history."));
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (!activeRunId) return;
    let cancelled = false;
    const terminalStatuses = new Set(["completed", "failed"]);

    const poll = async () => {
      try {
        const response = await api.get(`/compliance/gst/automation/einvoice/runs/${activeRunId}`);
        if (cancelled) return;
        const nextRun = normalizeEinvoiceRun(response.data);
        setRun(nextRun);
        const nextStatus = toText(nextRun.status, "").toLowerCase();
        if (nextStatus === "opening") {
          const updatedAt = Date.parse(nextRun.updated_at || nextRun.created_at || "");
          if (Number.isFinite(updatedAt) && Date.now() - updatedAt > 90000) {
            setActiveRunId("");
            setErrorMessage("GST Portal did not open within 90 seconds. Click Search to retry.");
            return;
          }
        }
        if (terminalStatuses.has(nextStatus)) {
          setActiveRunId("");
          void loadHistory();
          if (nextStatus === "completed") {
            setMessage("E-Invoice automation completed.");
          } else {
            setErrorMessage(nextRun.error || "E-Invoice automation failed.");
          }
        }
      } catch (error: unknown) {
        if (cancelled) return;
        setActiveRunId("");
        setErrorMessage(toErrorMessage(error, "Failed to fetch E-Invoice automation status."));
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeRunId, loadHistory]);

  const filteredHistoryRows = useMemo(
    () =>
      historyRows.filter((row) => {
        const fyMatch = selectedYearToken
          ? normalizeFinancialYearToken(row.financial_year) === selectedYearToken
          : true;
        const quarterToken = toText(row.quarter, "").toUpperCase();
        const quarterMatch = quarterToken ? quarterToken === selectedQuarter : true;
        return fyMatch && quarterMatch;
      }),
    [historyRows, selectedQuarter, selectedYearToken]
  );

  const latestLog = run?.log_entries?.length
    ? run.log_entries[run.log_entries.length - 1]?.message || ""
    : run?.messages?.length
    ? run.messages[run.messages.length - 1]
    : "";

  const startAutomation = async () => {
    setMessage("");
    setErrorMessage("");
    setRun(null);
    setActiveRunId("");
    setLogsOpen(false);
    if (!context?.clientId) {
      setErrorMessage("Select a client in GST workspace before running E-Invoice automation.");
      return;
    }
    if (!filters.financialYearId || !selectedYearLabel) {
      setErrorMessage("Select Financial Year from workspace configuration.");
      return;
    }

    setStarting(true);
    try {
      const response = await api.post(
        "/compliance/gst/automation/einvoice/fetch",
        {
          financial_year_id: toInteger(filters.financialYearId),
          financial_year: selectedYearLabel,
          quarter: selectedQuarter,
        },
        {
          params: {
            company_id: context.clientId,
          },
        }
      );
      const nextRun = normalizeEinvoiceRun(response.data);
      setRun(nextRun);
      setActiveRunId(nextRun.id);
      setMessage("Automation started. Enter CAPTCHA and click Login in GST portal to continue.");
    } catch (error: unknown) {
      const statusCode = Number((error as { response?: { status?: number } })?.response?.status || 0);
      if (statusCode === 401) {
        setErrorMessage("Session expired or unauthorized. Please login again and retry E-Invoice Search.");
        return;
      }
      setErrorMessage(toErrorMessage(error, "Failed to start E-Invoice automation."));
    } finally {
      setStarting(false);
    }
  };

  const openDownloadedFile = async (filePath: string) => {
    try {
      const response = await api.get("/compliance/gst/automation/files", {
        params: { file_path: filePath },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Unable to open downloaded file."));
    }
  };

  const downloadFile = async (filePath: string) => {
    try {
      const response = await api.get("/compliance/gst/automation/files", {
        params: { file_path: filePath },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileNameFromPath(filePath) || "einvoice.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Unable to download file."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="E-Invoice"
        subtitle="Select Financial Year and Quarter, then run GST portal automation."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
        showContextTags={false}
      >
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Financial Year</label>
              <select
                value={filters.financialYearId}
                onChange={(event) => filters.setFinancialYearId(event.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                disabled={!context?.financialYears?.length}
              >
                <option value="">{context?.financialYears?.length ? "Select FY" : "No Financial Years"}</option>
                {(context?.financialYears || []).map((year) => (
                  <option key={year.id} value={String(year.id)}>
                    {year.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Quarter</label>
              <select
                value={selectedQuarter}
                onChange={(event) => setSelectedQuarter(event.target.value as EinvoiceQuarterValue)}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
              >
                {EINVOICE_QUARTER_OPTIONS.map((quarter) => (
                  <option key={quarter.value} value={quarter.value}>
                    {quarter.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void startAutomation()}
                disabled={starting || Boolean(activeRunId) || !filters.financialYearId}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {starting ? "Starting..." : activeRunId ? "Running..." : "Search"}
              </button>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">Period is handled automatically from selected quarter (no manual period input).</p>
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      {run ? (
        <Section
          title="Automation Progress"
          subtitle={`Status: ${run.status || "-"} (${run.progress}%)`}
          actions={
            <button
              type="button"
              onClick={() => setLogsOpen((prev) => !prev)}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
              title="View Logs"
            >
              <ScrollText className="h-3.5 w-3.5" />
              Logs
            </button>
          }
        >
          <div className="space-y-3">
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-primary-600 transition-all" style={{ width: `${run.progress}%` }} />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 px-3 py-2">
                <p className="text-[11px] text-slate-500">Current Quarter</p>
                <p className="text-xs font-semibold text-slate-800">{formatEinvoiceQuarterLabel(toText(run.tracker.current_quarter, selectedQuarter))}</p>
              </div>
              <div className="rounded-lg border border-slate-200 px-3 py-2">
                <p className="text-[11px] text-slate-500">Current Month</p>
                <p className="text-xs font-semibold text-slate-800">{toText(run.tracker.current_month, "-") || "-"}</p>
              </div>
              <div className="rounded-lg border border-slate-200 px-3 py-2">
                <p className="text-[11px] text-slate-500">Downloaded / Failed</p>
                <p className="text-xs font-semibold text-slate-800">
                  {(toInteger(run.tracker.downloaded_files_count) ?? 0)} / {(toInteger(run.tracker.failed_downloads_count) ?? 0)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Run ID: {run.id || "-"} | Started: {run.created_at ? new Date(run.created_at).toLocaleString() : "-"}
            </p>
            {latestLog ? <p className="text-xs text-slate-600">{latestLog}</p> : null}
            {logsOpen ? (
              <div className="border border-slate-200 rounded-lg overflow-hidden max-w-2xl">
                <div className="max-h-56 overflow-auto">
                  <div className="sticky top-0 z-10 px-3 py-2 border-b border-slate-200 bg-slate-50">
                    <p className="text-xs font-semibold text-slate-800">Automation Logs</p>
                  </div>
                  {run.log_entries.length ? (
                    <div className="divide-y divide-slate-100">
                      {run.log_entries.map((entry, index) => (
                        <div key={`${index}-${entry.at}-${entry.message}`} className="px-3 py-2 text-xs text-slate-700">
                          <span className="font-semibold text-slate-500 mr-1">{index + 1}.</span>
                          <span className="text-slate-500 mr-2">[{formatRuntimeLogTime(entry.at)}]</span>
                          {entry.message}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="px-3 py-3 text-xs text-slate-500">No logs available.</p>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      <Section
        title="Downloaded Files"
        subtitle="Financial Year, quarter, month-wise E-Invoice download records."
        actions={
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={historyLoading}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {historyLoading ? "Refreshing..." : "Refresh"}
          </button>
        }
      >
        {historyLoading ? <p className="text-xs text-slate-500">Loading history...</p> : null}
        {!historyLoading && !filteredHistoryRows.length ? (
          <p className="text-xs text-slate-500">No E-Invoice downloads found for selected Financial Year and Quarter.</p>
        ) : null}
        {filteredHistoryRows.length ? (
          <div className="overflow-auto border border-slate-200 rounded-lg">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Financial Year</th>
                  <th className="text-left px-3 py-2 font-semibold">Quarter</th>
                  <th className="text-left px-3 py-2 font-semibold">Month</th>
                  <th className="text-left px-3 py-2 font-semibold">Download Date</th>
                  <th className="text-left px-3 py-2 font-semibold">File Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Download Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistoryRows.map((row, index) => (
                  <tr key={`${row.run_id}-${row.file_path}-${index}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-700">{row.financial_year || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{formatEinvoiceQuarterLabel(row.quarter)}</td>
                    <td className="px-3 py-2 text-slate-700">{row.month || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.download_date ? new Date(row.download_date).toLocaleString() : "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.file_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.status || "-"}</td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {row.file_path ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void openDownloadedFile(row.file_path)}
                              className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => void downloadFile(row.file_path)}
                              className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            >
                              Download
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400">{row.message || "-"}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Section>
    </div>
  );
}

function BooksImportWizardModal({
  open,
  module,
  context,
  filters,
  onClose,
  onApplied,
}: {
  open: boolean;
  module: "sales" | "purchases";
  context: GstContext | null;
  filters: GstFilters;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeStep, setActiveStep] = useState(0);
  const [importMode, setImportMode] = useState("strict");
  const [periodType, setPeriodType] = useState<"month" | "range">("month");
  const [returnPeriod, setReturnPeriod] = useState(filters.returnPeriod);
  const [startDate, setStartDate] = useState(filters.startDate);
  const [endDate, setEndDate] = useState(filters.endDate);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [batchId, setBatchId] = useState<number | null>(null);
  const [batchSummary, setBatchSummary] = useState<BooksBatchSummary | null>(null);
  const [activeCategory, setActiveCategory] = useState<BooksCategoryKey>("matched");
  const [records, setRecords] = useState<TableRow[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState("");
  const [showOnlyIssues, setShowOnlyIssues] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [decision, setDecision] = useState("pending");
  const [decisionReason, setDecisionReason] = useState("");
  const [dryRun, setDryRun] = useState<BooksDryRunPreview | null>(null);
  const [applyResult, setApplyResult] = useState<BooksApplyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!open) {
      setActiveStep(0);
      setImportMode("strict");
      setPeriodType("month");
      setReturnPeriod(filters.returnPeriod);
      setStartDate(filters.startDate);
      setEndDate(filters.endDate);
      setSelectedFile(null);
      setBatchId(null);
      setBatchSummary(null);
      setActiveCategory("matched");
      setRecords([]);
      setTotalRecords(0);
      setPage(1);
      setPageSize(20);
      setSearch("");
      setShowOnlyIssues(false);
      setSelectedIds(new Set());
      setDecision("pending");
      setDecisionReason("");
      setDryRun(null);
      setApplyResult(null);
      setLoading(false);
      setMessage("");
      setErrorMessage("");
    }
  }, [filters.endDate, filters.returnPeriod, filters.startDate, open]);

  useEffect(() => {
    const options = BOOKS_DECISION_OPTIONS[activeCategory] || [];
    const first = options[0]?.value || "pending";
    setDecision(first);
    setSelectedIds(new Set());
  }, [activeCategory]);

  const loadBatchSummary = useCallback(async () => {
    if (!batchId) return;
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}`);
      const payload = extractData(response.data);
      setBatchSummary((isRecord(payload) ? payload : {}) as BooksBatchSummary);
    } catch {
      // ignore summary refresh failures
    }
  }, [batchId]);

  const loadReviewRecords = useCallback(async () => {
    if (!batchId || activeStep < 2) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const missingMode = activeCategory === "missing_in_upload";
      const endpoint = missingMode
        ? `/compliance/gst/books-import/batch/${batchId}/missing`
        : `/compliance/gst/books-import/batch/${batchId}/staged`;
      const params: Record<string, unknown> = {
        page,
        limit: pageSize,
      };
      if (!missingMode) {
        params.category = activeCategory;
        if (showOnlyIssues) params.showOnlyIssues = true;
      }
      if (search) params.search = search;
      const response = await api.get(endpoint, { params });
      const payload = extractData(response.data);
      setRecords(toTableRows(getAtPath(payload, ["records"])));
      setTotalRecords(toInteger(getAtPath(payload, ["total"])) ?? 0);
    } catch (error: unknown) {
      setRecords([]);
      setTotalRecords(0);
      setErrorMessage(toErrorMessage(error, "Failed to load review records."));
    } finally {
      setLoading(false);
    }
  }, [activeCategory, activeStep, batchId, page, pageSize, search, showOnlyIssues]);

  useEffect(() => {
    void loadReviewRecords();
  }, [loadReviewRecords]);

  const stageUpload = async () => {
    if (!selectedFile || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("File, entity, and financial year are required.");
      return;
    }
    const body = new FormData();
    body.append("file", selectedFile);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    body.append("module", module);
    body.append("importMode", importMode);
    body.append("periodType", periodType);
    if (periodType === "month" && returnPeriod) body.append("returnPeriod", returnPeriod);
    if (periodType === "range" && startDate) body.append("startDate", startDate);
    if (periodType === "range" && endDate) body.append("endDate", endDate);

    setLoading(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.post("/compliance/gst/books-import/upload", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const batch = isRecord(payload) ? payload : {};
      const id = toInteger(batch.batchId);
      if (!id) {
        throw new Error("Batch ID missing in response.");
      }
      setBatchId(id);
      setBatchSummary({
        matched_count: toInteger(batch.matched) || 0,
        conflict_count: toInteger(batch.conflicts) || 0,
        missing_count: toInteger(batch.missingInUpload) || 0,
        new_count: toInteger(batch.newRecords) || 0,
        total_rows: toInteger(batch.totalRows) || 0,
        module,
      });
      setMessage(parseImportMessage(response.data, "File staged successfully."));
      setActiveStep(2);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to stage upload."));
    } finally {
      setLoading(false);
    }
  };

  const applyDecision = async () => {
    if (!batchId || selectedIds.size === 0) {
      setErrorMessage("Select at least one row.");
      return;
    }
    setLoading(true);
    setErrorMessage("");
    try {
      await api.put(`/compliance/gst/books-import/batch/${batchId}/decision`, {
        recordIds: Array.from(selectedIds),
        decision,
        reason: decisionReason || undefined,
        isMissing: activeCategory === "missing_in_upload",
      });
      setMessage(`Updated ${selectedIds.size} row(s) to '${decision}'.`);
      setSelectedIds(new Set());
      await loadReviewRecords();
      await loadBatchSummary();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update decision."));
    } finally {
      setLoading(false);
    }
  };

  const previewApply = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/dry-run`);
      const payload = extractData(response.data);
      const preview = getAtPath(payload, ["preview"]);
      setDryRun((isRecord(preview) ? preview : {}) as BooksDryRunPreview);
      setActiveStep(3);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to generate preview."));
    } finally {
      setLoading(false);
    }
  };

  const applyImport = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.post(`/compliance/gst/books-import/batch/${batchId}/apply`);
      const payload = extractData(response.data);
      setApplyResult((isRecord(payload) ? payload : {}) as BooksApplyResult);
      setMessage(parseImportMessage(response.data, "Import applied successfully."));
      await loadBatchSummary();
      await onApplied();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to apply import."));
    } finally {
      setLoading(false);
    }
  };

  const downloadConflicts = async () => {
    if (!batchId) return;
    setLoading(true);
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-conflicts`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `conflicts_batch_${batchId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export conflicts."));
    } finally {
      setLoading(false);
    }
  };

  const categoryCount = (category: BooksCategoryKey) => {
    if (!batchSummary) return 0;
    if (category === "matched") return batchSummary.matched_count || 0;
    if (category === "conflict") return batchSummary.conflict_count || 0;
    if (category === "missing_in_upload") return batchSummary.missing_count || 0;
    return batchSummary.new_count || 0;
  };

  const toggleRowSelection = (id: number) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div
        className="w-full overflow-hidden bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col"
        style={{ maxWidth: "72rem", maxHeight: "90vh" }}
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Books Import Wizard ({module})</h3>
            <p className="text-xs text-slate-500">
              Step {activeStep + 1} of 4 {batchSummary?.batch_code ? `â€¢ ${batchSummary.batch_code}` : ""}
            </p>
          </div>
          <button
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>

        <div className="p-4 space-y-3" style={{ overflowY: "auto", overflowX: "hidden" }}>
          <div className="flex items-center gap-2">
            {["Setup", "Upload", "Review", "Apply"].map((step, index) => (
              <div
                key={step}
                className={`h-8 px-3 rounded-full text-xs font-medium border ${
                  activeStep === index
                    ? "bg-primary-600 text-white border-primary-600"
                    : index < activeStep
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-50 text-slate-500 border-slate-200"
                }`}
              >
                {step}
              </div>
            ))}
          </div>

          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          {activeStep === 0 ? (
            <Section title="Import Setup" subtitle="Choose period scope and import behavior">
              <div className="grid md:grid-cols-3 gap-3">
                <Field label="Import Mode">
                  <select
                    value={importMode}
                    onChange={(event) => setImportMode(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                  >
                    <option value="strict">Strict</option>
                    <option value="relaxed">Relaxed</option>
                  </select>
                </Field>
                <Field label="Period Type">
                  <select
                    value={periodType}
                    onChange={(event) => setPeriodType(event.target.value as "month" | "range")}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                  >
                    <option value="month">Month</option>
                    <option value="range">Range</option>
                  </select>
                </Field>
                {periodType === "month" ? (
                  <Field label="Return Period">
                    <select
                      value={returnPeriod}
                      onChange={(event) => setReturnPeriod(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      disabled={filters.returnPeriodOptions.length === 0}
                    >
                      <option value="">Select Period</option>
                      {filters.returnPeriodOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : (
                  <>
                    <Field label="Start Date">
                      <input
                        type="date"
                        value={startDate}
                        onChange={(event) => setStartDate(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      />
                    </Field>
                    <Field label="End Date">
                      <input
                        type="date"
                        value={endDate}
                        onChange={(event) => setEndDate(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      />
                    </Field>
                  </>
                )}
              </div>
              <div className="pt-2">
                <button
                  onClick={() => setActiveStep(1)}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
                >
                  Continue
                </button>
              </div>
            </Section>
          ) : null}

          {activeStep === 1 ? (
            <Section title="Upload File" subtitle="Upload Excel/CSV and stage records for validation">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    {selectedFile ? `Selected: ${selectedFile.name}` : "Select File"}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    accept=".xlsx,.xls,.csv"
                    onChange={(event) => setSelectedFile(event.target.files?.[0] || null)}
                  />
                  <button
                    onClick={() => void stageUpload()}
                    disabled={!selectedFile || loading}
                    className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                  >
                    {loading ? "Staging..." : "Stage Upload"}
                  </button>
                  <button
                    onClick={() => setActiveStep(0)}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Back
                  </button>
                </div>
              </div>
            </Section>
          ) : null}

          {activeStep === 2 ? (
            <div className="space-y-3">
              <Section title="Batch Summary" subtitle="Matched, conflict, missing, and new counts">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  {BOOKS_CATEGORIES.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setActiveCategory(item.key)}
                      className={`rounded-lg border px-3 py-2 text-left ${
                        activeCategory === item.key
                          ? "border-primary-600 bg-primary-50"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <p className="text-[11px] uppercase tracking-wide text-slate-500">{item.label}</p>
                      <p className="text-sm font-semibold text-slate-900 mt-1">{formatMetricNumber(categoryCount(item.key))}</p>
                    </button>
                  ))}
                </div>
              </Section>

              <Section
                title="Review Records"
                subtitle={`${activeCategory.replace(/_/g, " ")} â€¢ Page ${page}`}
                actions={
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void downloadConflicts()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Export Conflicts
                    </button>
                    <button
                      onClick={() => void previewApply()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
                    >
                      Dry Run Preview
                    </button>
                  </div>
                }
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Search">
                      <input
                        type="text"
                        value={search}
                        onChange={(event) => {
                          setSearch(event.target.value);
                          setPage(1);
                        }}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                      />
                    </Field>
                    <Field label="Decision">
                      <select
                        value={decision}
                        onChange={(event) => setDecision(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                      >
                        {(BOOKS_DECISION_OPTIONS[activeCategory] || []).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Reason (Optional)">
                      <input
                        type="text"
                        value={decisionReason}
                        onChange={(event) => setDecisionReason(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                      />
                    </Field>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 pb-2">
                      <input
                        type="checkbox"
                        checked={showOnlyIssues}
                        onChange={(event) => setShowOnlyIssues(event.target.checked)}
                        disabled={activeCategory === "missing_in_upload"}
                      />
                      Show only issues
                    </label>
                    <button
                      onClick={() => void applyDecision()}
                      disabled={selectedIds.size === 0 || loading}
                      className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                    >
                      Apply to {selectedIds.size || 0} Row(s)
                    </button>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div
                      className="w-full pb-2"
                      style={{
                        maxHeight: "42vh",
                        minHeight: "18rem",
                        overflowX: "auto",
                        overflowY: "auto",
                      }}
                    >
                    <table className="min-w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-2 py-2 text-left">
                            <input
                              type="checkbox"
                              checked={records.length > 0 && records.every((row) => selectedIds.has(toInteger(row.id) || -1))}
                              onChange={(event) => {
                                if (event.target.checked) {
                                  const ids = records
                                    .map((row) => toInteger(row.id))
                                    .filter((id): id is number => id !== null);
                                  setSelectedIds(new Set(ids));
                                } else {
                                  setSelectedIds(new Set());
                                }
                              }}
                            />
                          </th>
                          {Array.from<string>(
                            records.slice(0, 20).reduce((set, row) => {
                              Object.keys(row).forEach((key) => {
                                if (set.size < 9 && key !== "validation_errors" && key !== "validation_warnings") {
                                  set.add(key);
                                }
                              });
                              return set;
                            }, new Set<string>())
                          ).map((column) => (
                            <th key={column} className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                              {humanize(column)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {records.map((row, index) => {
                          const rowId = toInteger(row.id);
                          const checked = rowId ? selectedIds.has(rowId) : false;
                          const columns = Array.from<string>(
                            records.slice(0, 20).reduce((set, item) => {
                              Object.keys(item).forEach((key) => {
                                if (set.size < 9 && key !== "validation_errors" && key !== "validation_warnings") {
                                  set.add(key);
                                }
                              });
                              return set;
                            }, new Set<string>())
                          );
                          return (
                            <tr key={`${index}-${rowId || "x"}`} className="border-t border-slate-100">
                              <td className="px-2 py-2">
                                <input
                                  type="checkbox"
                                  disabled={!rowId}
                                  checked={checked}
                                  onChange={() => rowId && toggleRowSelection(rowId)}
                                />
                              </td>
                              {columns.map((column) => (
                                <td key={column} className="px-2 py-2 align-top">
                                  <span className="inline-block">{formatCell(row[column] ?? null)}</span>
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <div>
                      Showing {records.length} of {formatMetricNumber(totalRecords)}
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1">
                        Page size
                        <select
                          value={pageSize}
                          onChange={(event) => {
                            setPageSize(Number(event.target.value));
                            setPage(1);
                          }}
                          className="h-8 rounded-lg border border-slate-200 px-2"
                        >
                          <option value={20}>20</option>
                          <option value={50}>50</option>
                          <option value={100}>100</option>
                        </select>
                      </label>
                      <button
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                        disabled={page <= 1}
                        className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Previous
                      </button>
                      <button
                        onClick={() => setPage((current) => (current * pageSize >= totalRecords ? current : current + 1))}
                        disabled={page * pageSize >= totalRecords}
                        className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </Section>
            </div>
          ) : null}

          {activeStep === 3 ? (
            <Section title="Apply Import" subtitle="Review preview and commit decisions">
              <div className="space-y-3">
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <ContextTag label="Insert" value={formatMetricNumber(dryRun?.willInsert || 0)} />
                  <ContextTag label="Update" value={formatMetricNumber(dryRun?.willUpdate || 0)} />
                  <ContextTag label="Ignore" value={formatMetricNumber(dryRun?.willIgnore || 0)} />
                  <ContextTag label="Flag" value={formatMetricNumber(dryRun?.willFlag || 0)} />
                </div>
                {applyResult ? (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <ContextTag label="Inserted" value={formatMetricNumber(applyResult.inserted || 0)} />
                    <ContextTag label="Updated" value={formatMetricNumber(applyResult.updated || 0)} />
                    <ContextTag label="Ignored" value={formatMetricNumber(applyResult.ignored || 0)} />
                    <ContextTag label="Flagged" value={formatMetricNumber(applyResult.flagged || 0)} />
                  </div>
                ) : null}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveStep(2)}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Back to Review
                  </button>
                  <button
                    onClick={() => void applyImport()}
                    disabled={loading || Boolean(applyResult)}
                    className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                  >
                    {loading ? "Applying..." : applyResult ? "Applied" : "Apply Import"}
                  </button>
                </div>
              </div>
            </Section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function BooksPage({
  title,
  endpoint,
  deleteEndpoint,
}: {
  title: string;
  endpoint: "sales" | "purchases";
  deleteEndpoint: "sales" | "purchases";
}) {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [batches, setBatches] = useState<TableRow[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<TableRow | null>(null);
  const [batchPage, setBatchPage] = useState(1);
  const [batchPageSize, setBatchPageSize] = useState(DEFAULT_GST_PAGE_SIZE);

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/${endpoint}/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const data = extractData(response.data);
      setRows(toTableRows(getAtPath(data, ["records"])));
      setSummary(getAtPath(data, ["summary"]) ?? null);
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setErrorMessage(toErrorMessage(error, `Failed to load ${title}.`));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, endpoint, filters, title]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadBatches = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setBatchesLoading(true);
    try {
      const response = await api.get("/compliance/gst/books-import/batches", {
        params: {
          clientId: context.clientId,
          financialYearId: filters.financialYearId,
          module: endpoint,
          limit: 30,
        },
      });
      setBatches(toTableRows(extractData(response.data)));
    } catch (error: unknown) {
      setBatches([]);
      setErrorMessage(toErrorMessage(error, "Failed to load import batch history."));
    } finally {
      setBatchesLoading(false);
    }
  }, [context?.clientId, endpoint, filters.financialYearId]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);
  const batchTotalPages = totalPagesFor(batches.length, batchPageSize);
  const safeBatchPage = Math.min(batchPage, batchTotalPages);
  useEffect(() => {
    if (safeBatchPage !== batchPage) setBatchPage(safeBatchPage);
  }, [batchPage, safeBatchPage]);
  const visibleBatches = useMemo(() => {
    const start = (safeBatchPage - 1) * batchPageSize;
    return batches.slice(start, start + batchPageSize);
  }, [batches, safeBatchPage, batchPageSize]);

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete ${title} period ${filters.returnPeriod}?`)) return;
    try {
      await api.delete(`/compliance/gst/books/${deleteEndpoint}/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted period ${filters.returnPeriod}.`);
      setErrorMessage("");
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const downloadTemplate = async () => {
    try {
      const response = await api.get(`/compliance/gst/books-import/template/${endpoint}`, { responseType: "blob" });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `books_${endpoint}_template.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download template."));
    }
  };

  const openBatch = async (batchId: number) => {
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}`);
      const detail = extractData(response.data);
      setSelectedBatch(isRecord(detail) ? (Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, normalizeCell(v)])) as TableRow) : null);
    } catch (error: unknown) {
      setSelectedBatch(null);
      setErrorMessage(toErrorMessage(error, "Failed to load batch details."));
    }
  };

  const rollbackBatch = async (batchId: number) => {
    if (!window.confirm("Rollback this completed batch?")) return;
    try {
      await api.post(`/compliance/gst/books-import/batch/${batchId}/rollback`);
      setMessage("Batch rolled back.");
      await load();
      await loadBatches();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to rollback batch."));
    }
  };

  const deleteBatch = async (batchId: number) => {
    if (!window.confirm("Delete this batch?")) return;
    try {
      await api.delete(`/compliance/gst/books-import/batch/${batchId}`);
      setMessage("Batch deleted.");
      if (toInteger(selectedBatch?.id ?? null) === batchId) {
        setSelectedBatch(null);
      }
      await loadBatches();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to delete batch."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={title}
        subtitle={`${title} with staged import validation and categorization workflow.`}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => setWizardOpen(true)}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
          >
            Import with Validation
          </button>
          <button
            onClick={() => void downloadTemplate()}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
          >
            Download Template
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`books_${endpoint}_${filters.returnPeriod || "all"}.csv`, rows)}
            disabled={!rows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title={`${title} Summary`} subtitle="Aggregated from current filter selection">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title={`${title} Records`} subtitle="Live rows from sidecar">
        <DataTable rows={rows} emptyMessage={loading ? "Loading records..." : "No records found."} />
      </Section>

      <Section
        title="Import Batch History"
        subtitle="Batch list, rollback, delete, and details"
        actions={
          <button
            onClick={() => void loadBatches()}
            disabled={batchesLoading}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {batchesLoading ? "Refreshing..." : "Refresh Batches"}
          </button>
        }
      >
        {batches.length ? (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-auto">
              <table className="min-w-full text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-2 text-left font-semibold">Batch</th>
                    <th className="px-2 py-2 text-left font-semibold">Status</th>
                    <th className="px-2 py-2 text-left font-semibold">Rows</th>
                    <th className="px-2 py-2 text-left font-semibold">Inserted</th>
                    <th className="px-2 py-2 text-left font-semibold">Updated</th>
                    <th className="px-2 py-2 text-left font-semibold">Created</th>
                    <th className="px-2 py-2 text-left font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleBatches.map((batch, index) => {
                    const batchId = toInteger(batch.id);
                    const status = toText(batch.status ?? null, "unknown");
                    return (
                      <tr key={`${batchId || index}`} className="border-t border-slate-100">
                        <td className="px-2 py-2">{formatCell(batch.batch_code ?? batch.id ?? null)}</td>
                        <td className="px-2 py-2">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded border ${statusBadgeClass(status)}`}>
                            {status}
                          </span>
                        </td>
                        <td className="px-2 py-2">{formatCell(batch.total_rows ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.inserted_count ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.updated_count ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.created_at ?? null)}</td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => batchId && void openBatch(batchId)}
                              className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                            >
                              Details
                            </button>
                            <button
                              onClick={() => batchId && void rollbackBatch(batchId)}
                              disabled={status !== "completed"}
                              className="h-7 px-2 rounded border border-amber-200 text-amber-700 hover:bg-amber-50 disabled:opacity-40"
                            >
                              Rollback
                            </button>
                            <button
                              onClick={() => batchId && void deleteBatch(batchId)}
                              className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={safeBatchPage}
              pageSize={batchPageSize}
              totalRows={batches.length}
              hideWhenSinglePage
              onPageChange={setBatchPage}
              onPageSizeChange={(nextPageSize) => {
                setBatchPageSize(nextPageSize);
                setBatchPage(1);
              }}
            />
          </div>
        ) : (
          <p className="text-sm text-slate-500">{batchesLoading ? "Loading batch history..." : "No batches found."}</p>
        )}
      </Section>

      {selectedBatch ? (
        <Section title="Selected Batch Details" subtitle="Latest opened batch">
          <DataTable rows={[selectedBatch]} emptyMessage="No batch selected." />
        </Section>
      ) : null}

      <BooksImportWizardModal
        open={wizardOpen}
        module={endpoint}
        context={context}
        filters={filters}
        onClose={() => setWizardOpen(false)}
        onApplied={async () => {
          await load();
          await loadBatches();
        }}
      />
    </div>
  );
}

export function GstBooksSalesPage() {
  return <BooksPage title="Books Sales" endpoint="sales" deleteEndpoint="sales" />;
}

export function GstBooksPurchasesPage() {
  return <BooksPage title="Books Purchases" endpoint="purchases" deleteEndpoint="purchases" />;
}

type ReconciliationTaggingMode = "sales" | "purchases" | "einvoice";
type ReconciliationTaggingTabKey = "tagged-matched" | "tagged-mismatched" | "untagged";

function ReconciliationTaggingModal({
  open,
  mode,
  context,
  filters,
  onClose,
  onTaggingComplete,
}: {
  open: boolean;
  mode: ReconciliationTaggingMode;
  context: GstContext | null;
  filters: GstFilters;
  onClose: () => void;
  onTaggingComplete: () => Promise<void>;
}) {
  const [activeTab, setActiveTab] = useState<ReconciliationTaggingTabKey>("tagged-matched");
  const [loading, setLoading] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [message, setMessage] = useState("");
  const [taggedMatchedRows, setTaggedMatchedRows] = useState<TableRow[]>([]);
  const [taggedMismatchedRows, setTaggedMismatchedRows] = useState<TableRow[]>([]);
  const [untaggedSourceRows, setUntaggedSourceRows] = useState<TableRow[]>([]);
  const [untaggedBooksRows, setUntaggedBooksRows] = useState<TableRow[]>([]);
  const [manualSourceId, setManualSourceId] = useState("");
  const [manualBooksId, setManualBooksId] = useState("");

  const config = useMemo(() => {
    if (mode === "sales") {
      return {
        sourcePrefix: "gstr1" as const,
        sourceLabel: "GSTR-1",
        booksLabel: "Books Sales",
        untaggedSourceParam: "gstr1",
        untaggedEndpoint: "/compliance/gst/tagging/gstr1-books/untagged",
        taggedEndpoint: "/compliance/gst/tagging/gstr1-books/tagged",
        manualEndpoint: "/compliance/gst/tagging/gstr1-books/manual",
      };
    }
    if (mode === "purchases") {
      return {
        sourcePrefix: "gstr2b" as const,
        sourceLabel: "GSTR-2B",
        booksLabel: "Books Purchases",
        untaggedSourceParam: "gstr2b",
        untaggedEndpoint: "/compliance/gst/tagging/gstr2b-purchases/untagged",
        taggedEndpoint: "/compliance/gst/tagging/gstr2b-purchases/tagged",
        manualEndpoint: "/compliance/gst/tagging/gstr2b-purchases/manual",
      };
    }
    return {
      sourcePrefix: "einvoice" as const,
      sourceLabel: "E-Invoice",
      booksLabel: "Books Sales",
      untaggedSourceParam: "einvoice",
      untaggedEndpoint: "/compliance/gst/tagging/einvoice-books/untagged",
      taggedEndpoint: null,
      manualEndpoint: "/compliance/gst/tagging/einvoice-books/manual",
    };
  }, [mode]);

  const load = useCallback(async () => {
    if (!open || !context?.clientId || !filters.financialYearId) return;
    const clientId = context.clientId;
    setLoading(true);
    setErrorMessage("");
    try {
      const sharedParams = buildParams(filters, { withPeriod: true, withRange: true });

      const [untaggedSourceRes, untaggedBooksRes] = await Promise.all([
        api.get(`${config.untaggedEndpoint}/${clientId}`, {
          params: { ...sharedParams, source: config.untaggedSourceParam },
        }),
        api.get(`${config.untaggedEndpoint}/${clientId}`, {
          params: { ...sharedParams, source: "books" },
        }),
      ]);

      setUntaggedSourceRows(toTableRows(getAtPath(extractData(untaggedSourceRes.data), ["records"])));
      setUntaggedBooksRows(toTableRows(getAtPath(extractData(untaggedBooksRes.data), ["records"])));

      if (config.taggedEndpoint) {
        const taggedRes = await api.get(`${config.taggedEndpoint}/${clientId}`, { params: sharedParams });
        const taggedRows = toTableRows(getAtPath(extractData(taggedRes.data), ["records"]));
        setTaggedMatchedRows(taggedRows.filter((row) => isTaggedPairMatched(row, config.sourcePrefix)));
        setTaggedMismatchedRows(taggedRows.filter((row) => !isTaggedPairMatched(row, config.sourcePrefix)));
      } else {
        const recoRes = await api.get(`/compliance/gst/reconciliation/einvoice/${clientId}`, {
          params: buildParams(filters, { withPeriod: true, withRange: true }),
        });
        const recoData = extractData(recoRes.data);
        const taggedMatchedPairs = toRecordArray(getAtPath(recoData, ["matched"])).filter(
          (row) => Boolean(toText(row.tag_type, "").trim())
        );
        const taggedMismatchedPairs = toRecordArray(getAtPath(recoData, ["mismatched"])).filter(
          (row) => Boolean(toText(row.tag_type, "").trim())
        );
        setTaggedMatchedRows(
          taggedMatchedPairs.map((row) => toTaggedRowFromReconciliationPair(row, config.sourcePrefix))
        );
        setTaggedMismatchedRows(
          taggedMismatchedPairs.map((row) => toTaggedRowFromReconciliationPair(row, config.sourcePrefix))
        );
      }
    } catch (error: unknown) {
      setTaggedMatchedRows([]);
      setTaggedMismatchedRows([]);
      setUntaggedSourceRows([]);
      setUntaggedBooksRows([]);
      setErrorMessage(toErrorMessage(error, "Failed to load tagging window data."));
    } finally {
      setLoading(false);
    }
  }, [config, context?.clientId, filters, open]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!open) {
      setActiveTab("tagged-matched");
      setLoading(false);
      setManualBusy(false);
      setErrorMessage("");
      setMessage("");
      setTaggedMatchedRows([]);
      setTaggedMismatchedRows([]);
      setUntaggedSourceRows([]);
      setUntaggedBooksRows([]);
      setManualSourceId("");
      setManualBooksId("");
    }
  }, [open]);

  const sourceOptions = useMemo(() => untaggedSourceRows.slice(0, 300), [untaggedSourceRows]);
  const booksOptions = useMemo(() => untaggedBooksRows.slice(0, 300), [untaggedBooksRows]);

  const createManualTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const sourceId = Number(manualSourceId);
    const booksId = Number(manualBooksId);
    if (!sourceId || !booksId) {
      setErrorMessage("Select both source and books rows for manual tagging.");
      return;
    }

    const payload: Record<string, unknown> = {
      clientId: context.clientId,
      financialYearId: Number(filters.financialYearId),
    };
    if (mode === "sales") {
      payload.gstr1Id = sourceId;
      payload.booksSalesId = booksId;
    } else if (mode === "purchases") {
      payload.gstr2bId = sourceId;
      payload.booksPurchasesId = booksId;
    } else {
      payload.einvoiceId = sourceId;
      payload.booksSalesId = booksId;
    }

    setManualBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      await api.post(config.manualEndpoint, payload);
      setMessage("Manual tag created.");
      setManualSourceId("");
      setManualBooksId("");
      await load();
      await onTaggingComplete();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to create manual tag."));
    } finally {
      setManualBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="w-full max-w-6xl max-h-[90vh] overflow-hidden bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{config.sourceLabel} vs {config.booksLabel} Tagging</h3>
            <p className="text-xs text-slate-500">Tagged matching, mismatch, and untagged manual mapping</p>
          </div>
          <button
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-auto">
          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          <TabStrip
            tabs={[
              { key: "tagged-matched", label: "Tagged & Matching", count: taggedMatchedRows.length },
              { key: "tagged-mismatched", label: "Tagged but Mismatch", count: taggedMismatchedRows.length },
              { key: "untagged", label: "Untagged", count: untaggedSourceRows.length + untaggedBooksRows.length },
            ]}
            activeKey={activeTab}
            onChange={(key) => setActiveTab(key as ReconciliationTaggingTabKey)}
          />

          {activeTab === "tagged-matched" ? (
            <Section title="Tagged & Matching" subtitle="Confirmed tags with matching tax values">
              <DataTable
                rows={taggedMatchedRows}
                emptyMessage={loading ? "Loading tagged matching rows..." : "No tagged matching rows found."}
              />
            </Section>
          ) : null}

          {activeTab === "tagged-mismatched" ? (
            <Section title="Tagged but Mismatch" subtitle="Confirmed tags where values still differ">
              <DataTable
                rows={taggedMismatchedRows}
                emptyMessage={loading ? "Loading tagged mismatch rows..." : "No tagged mismatch rows found."}
              />
            </Section>
          ) : null}

          {activeTab === "untagged" ? (
            <div className="space-y-4">
              <Section title="Manual Tagging" subtitle="Pick one source row and one books row, then tag">
                <div className="grid lg:grid-cols-2 gap-3">
                  <Field label={`${config.sourceLabel} Untagged (first 300 rows)`}>
                    <select
                      value={manualSourceId}
                      onChange={(event) => setManualSourceId(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                    >
                      <option value="">Select source row</option>
                      {sourceOptions.map((row, index) => {
                        const rowId = toInteger(row.id);
                        return (
                          <option key={`${rowId || index}`} value={rowId || ""}>
                            {describeUntaggedRecord(row, index)}
                          </option>
                        );
                      })}
                    </select>
                  </Field>
                  <Field label={`${config.booksLabel} Untagged (first 300 rows)`}>
                    <select
                      value={manualBooksId}
                      onChange={(event) => setManualBooksId(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                    >
                      <option value="">Select books row</option>
                      {booksOptions.map((row, index) => {
                        const rowId = toInteger(row.id);
                        return (
                          <option key={`${rowId || index}`} value={rowId || ""}>
                            {describeUntaggedRecord(row, index)}
                          </option>
                        );
                      })}
                    </select>
                  </Field>
                </div>
                <div className="pt-2">
                  <button
                    onClick={() => void createManualTag()}
                    disabled={manualBusy}
                    className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
                  >
                    {manualBusy ? "Tagging..." : "Create Manual Tag"}
                  </button>
                </div>
              </Section>

              <Section title={`${config.sourceLabel} Untagged Records`} subtitle="Source-side rows without tags">
                <DataTable
                  rows={untaggedSourceRows}
                  emptyMessage={loading ? "Loading source untagged rows..." : "No source untagged rows found."}
                />
              </Section>

              <Section title={`${config.booksLabel} Untagged Records`} subtitle="Books-side rows without tags">
                <DataTable
                  rows={untaggedBooksRows}
                  emptyMessage={loading ? "Loading books untagged rows..." : "No books untagged rows found."}
                />
              </Section>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function GstReconciliationPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [mode, setMode] = useState<"sales" | "purchases" | "einvoice" | "gstr3b">("sales");
  const [taggingOpen, setTaggingOpen] = useState(false);
  const [summary, setSummary] = useState<unknown>(null);
  const [sections, setSections] = useState<Array<{ key: string; rows: TableRow[] }>>([]);
  const [selectedSection, setSelectedSection] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    list.start();
    try {
      const endpoint = `/compliance/gst/reconciliation/${mode}/${context.clientId}`;
      const response = await api.get(endpoint, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const data = extractData(response.data);

      const builtSections: Array<{ key: string; rows: TableRow[] }> = [];
      if (mode === "sales") {
        builtSections.push({ key: "matched", rows: toTableRows(getAtPath(data, ["matched"])) });
        builtSections.push({ key: "mismatched", rows: toTableRows(getAtPath(data, ["mismatched"])) });
        builtSections.push({ key: "missingInGstr1", rows: toTableRows(getAtPath(data, ["missingInGstr1"])) });
        builtSections.push({ key: "missingInBooks", rows: toTableRows(getAtPath(data, ["missingInBooks"])) });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else if (mode === "purchases") {
        builtSections.push({ key: "matched", rows: toTableRows(getAtPath(data, ["matched"])) });
        builtSections.push({ key: "mismatched", rows: toTableRows(getAtPath(data, ["mismatched"])) });
        builtSections.push({ key: "missingIn2B", rows: toTableRows(getAtPath(data, ["missingIn2B"])) });
        builtSections.push({ key: "missingInBooks", rows: toTableRows(getAtPath(data, ["missingInBooks"])) });
        builtSections.push({ key: "itcMismatches", rows: toTableRows(getAtPath(data, ["itcMismatches"])) });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else if (mode === "einvoice") {
        builtSections.push({ key: "matched", rows: toTableRows(getAtPath(data, ["matched"])) });
        builtSections.push({ key: "mismatched", rows: toTableRows(getAtPath(data, ["mismatched"])) });
        builtSections.push({ key: "missingInEinvoice", rows: toTableRows(getAtPath(data, ["missingInEinvoice"])) });
        builtSections.push({ key: "missingInBooks", rows: toTableRows(getAtPath(data, ["missingInBooks"])) });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else {
        builtSections.push({ key: "gstr1Summary", rows: toTableRows(getAtPath(data, ["gstr1Summary"])) });
        builtSections.push({ key: "gstr2bSummary", rows: toTableRows(getAtPath(data, ["gstr2bSummary"])) });
        builtSections.push({
          key: "outwardComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "outwardSupplies", "comparisons"])),
        });
        builtSections.push({
          key: "itcComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "itcComparison", "comparisons"])),
        });
        builtSections.push({
          key: "taxLiabilityComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "taxLiability", "comparisons"])),
        });
        setSummary(getAtPath(data, ["reconciliation"]) ?? null);
      }

      const nonEmpty = builtSections.filter((section) => section.rows.length > 0);
      setSections(nonEmpty.length ? nonEmpty : builtSections.slice(0, 1));
      setSelectedSection((current) => {
        if (nonEmpty.some((item) => item.key === current)) return current;
        const fallback = nonEmpty[0]?.key || builtSections[0]?.key || "";
        return fallback;
      });
      list.done();
    } catch (error: unknown) {
      setSummary(null);
      setSections([]);
      setSelectedSection("");
      list.fail(toErrorMessage(error, "Failed to load reconciliation data."));
    }
  }, [context?.clientId, filters, list, mode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (mode === "gstr3b" && taggingOpen) setTaggingOpen(false);
  }, [mode, taggingOpen]);

  const selectedRows = useMemo(() => {
    return sections.find((section) => section.key === selectedSection)?.rows || [];
  }, [sections, selectedSection]);

  const metrics = useMemo(() => inferMetrics(summary), [summary]);
  const activeModeCount = useMemo(() => sections.reduce((count, section) => count + section.rows.length, 0), [sections]);
  const modeTabs = useMemo(
    () => [
      { key: "sales", label: "Sales vs GSTR-1", count: mode === "sales" ? activeModeCount : 0 },
      { key: "einvoice", label: "E-Invoice vs Sales", count: mode === "einvoice" ? activeModeCount : 0 },
      { key: "purchases", label: "ITC vs GSTR-2B", count: mode === "purchases" ? activeModeCount : 0 },
      { key: "gstr3b", label: "GSTR-3B Control", count: mode === "gstr3b" ? activeModeCount : 0 },
    ],
    [activeModeCount, mode]
  );

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Reconciliation"
        subtitle="Compare returns and books with live sidecar APIs."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="space-y-2">
          <TabStrip
            tabs={modeTabs}
            activeKey={mode}
            onChange={(key) => setMode(key as "sales" | "purchases" | "einvoice" | "gstr3b")}
          />
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={list.state.loading}
          />
        </div>
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}

      <Section title="Summary" subtitle="Computed reconciliation status">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section
        title="Reconciliation Details"
        subtitle="Matched/mismatched and exception buckets"
        actions={
          mode !== "gstr3b" ? (
            <button
              onClick={() => setTaggingOpen(true)}
              className="h-8 px-3 rounded-lg border border-primary-200 text-primary-700 text-xs font-medium hover:bg-primary-50"
            >
              Open Tagging Window
            </button>
          ) : undefined
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {sections.map((section) => (
              <button
                key={section.key}
                onClick={() => setSelectedSection(section.key)}
                className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
                  selectedSection === section.key
                    ? "bg-primary-600 border-primary-600 text-white"
                    : "border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                {humanize(section.key)} ({section.rows.length})
              </button>
            ))}
          </div>
          <DataTable
            rows={selectedRows}
            emptyMessage={list.state.loading ? "Loading..." : "No reconciliation rows found for selected filters."}
          />
        </div>
      </Section>

      {mode !== "gstr3b" ? (
        <ReconciliationTaggingModal
          open={taggingOpen}
          mode={mode as ReconciliationTaggingMode}
          context={context}
          filters={filters}
          onClose={() => setTaggingOpen(false)}
          onTaggingComplete={load}
        />
      ) : null}
    </div>
  );
}

export function GstReportsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const overview = useListState();
  const explorer = useListState();
  const [totals, setTotals] = useState<unknown>(null);
  const [complianceSummary, setComplianceSummary] = useState<unknown>(null);
  const [complianceStatusRows, setComplianceStatusRows] = useState<TableRow[]>([]);
  const [periods, setPeriods] = useState<TableRow[]>([]);
  const [pendingActions, setPendingActions] = useState<TableRow[]>([]);
  const [view, setView] = useState<"overview" | "advanced" | "core" | "operational" | "filing" | "compliance-list">(
    "overview"
  );

  const [advancedGroup, setAdvancedGroup] = useState("outward");
  const [coreGroup, setCoreGroup] = useState("gstr1-books");
  const [operationalGroup, setOperationalGroup] = useState("action-lists");
  const [selectedReportKey, setSelectedReportKey] = useState("customer-variance");
  const [reportPayload, setReportPayload] = useState<unknown>(null);
  const [reportDatasets, setReportDatasets] = useState<DatasetView[]>([]);
  const [activeReportDataset, setActiveReportDataset] = useState("");
  const [reportMessage, setReportMessage] = useState("");

  const [filingType, setFilingType] = useState<"gstr1" | "gstr3b">("gstr1");
  const [filingPayload, setFilingPayload] = useState<unknown>(null);
  const [filingDatasets, setFilingDatasets] = useState<DatasetView[]>([]);
  const [activeFilingDataset, setActiveFilingDataset] = useState("");
  const [filingDrillRows, setFilingDrillRows] = useState<TableRow[]>([]);
  const [filingBusy, setFilingBusy] = useState(false);
  const [filingMessage, setFilingMessage] = useState("");
  const [filingError, setFilingError] = useState("");
  const [drillSchedule, setDrillSchedule] = useState("b2b");
  const [drillTable, setDrillTable] = useState("3.1");
  const [drillSection, setDrillSection] = useState("");
  const [drillGstin, setDrillGstin] = useState("");
  const [drillHsn, setDrillHsn] = useState("");
  const [drillRate, setDrillRate] = useState("");

  const advancedGroups = useMemo(
    () => ({
      outward: [
        { key: "customer-variance", label: "Customer Variance", endpoint: "/compliance/gst/advanced-reports/outward/customer-variance" },
        { key: "invoice-gaps", label: "Invoice Gaps", endpoint: "/compliance/gst/advanced-reports/outward/invoice-gaps" },
        { key: "rate-summary", label: "Rate Summary", endpoint: "/compliance/gst/advanced-reports/outward/rate-summary" },
        { key: "tax-head-variance", label: "Tax Head Variance", endpoint: "/compliance/gst/advanced-reports/outward/tax-head-variance" },
        { key: "hsn-mismatch", label: "HSN Mismatch", endpoint: "/compliance/gst/advanced-reports/outward/hsn-mismatch" },
        { key: "credit-notes", label: "Credit Notes", endpoint: "/compliance/gst/advanced-reports/outward/credit-notes" },
        { key: "rounding-diffs", label: "Rounding Diffs", endpoint: "/compliance/gst/advanced-reports/outward/rounding-diffs" },
        { key: "pos-mismatch", label: "POS Mismatch", endpoint: "/compliance/gst/advanced-reports/outward/pos-mismatch" },
      ],
      gstr3b: [
        { key: "liability-variance", label: "Liability Variance", endpoint: "/compliance/gst/advanced-reports/gstr3b/liability-variance" },
        { key: "tax-utilisation", label: "Tax Utilisation", endpoint: "/compliance/gst/advanced-reports/gstr3b/tax-utilisation" },
        { key: "trend", label: "Trend", endpoint: "/compliance/gst/advanced-reports/gstr3b/trend" },
      ],
      inward: [
        { key: "vendor-scorecard", label: "Vendor Scorecard", endpoint: "/compliance/gst/advanced-reports/inward/vendor-scorecard" },
        { key: "itc-at-risk", label: "ITC At Risk", endpoint: "/compliance/gst/advanced-reports/inward/itc-at-risk" },
        { key: "duplicate-itc", label: "Duplicate ITC", endpoint: "/compliance/gst/advanced-reports/inward/duplicate-itc" },
        { key: "vendor-gstin-mismatch", label: "Vendor GSTIN Mismatch", endpoint: "/compliance/gst/advanced-reports/inward/vendor-gstin-mismatch" },
      ],
      "itc-control": [
        {
          key: "available-vs-claimed",
          label: "Available vs Claimed",
          endpoint: "/compliance/gst/advanced-reports/itc-control/available-vs-claimed",
        },
        { key: "heatmap", label: "Heatmap", endpoint: "/compliance/gst/advanced-reports/itc-control/heatmap" },
      ],
      audit: [
        { key: "three-way-outward", label: "Three-way Outward", endpoint: "/compliance/gst/advanced-reports/audit/three-way-outward" },
        { key: "three-way-inward", label: "Three-way Inward", endpoint: "/compliance/gst/advanced-reports/audit/three-way-inward" },
        { key: "duplicate-outward", label: "Duplicate Outward", endpoint: "/compliance/gst/advanced-reports/audit/duplicate-outward" },
        { key: "unusual-patterns", label: "Unusual Patterns", endpoint: "/compliance/gst/advanced-reports/audit/unusual-patterns" },
        { key: "gstin-validity", label: "GSTIN Validity", endpoint: "/compliance/gst/advanced-reports/audit/gstin-validity" },
      ],
    }),
    []
  );

  const coreGroups = useMemo(
    () => ({
      "gstr1-books": [
        { key: "missing-in-gstr1", label: "Missing in GSTR-1", endpoint: "/compliance/gst/core-reports/gstr1-books/missing-in-gstr1" },
        { key: "missing-in-books", label: "Missing in Books", endpoint: "/compliance/gst/core-reports/gstr1-books/missing-in-books" },
        { key: "value-mismatch", label: "Value Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/value-mismatch" },
        { key: "pos-mismatch", label: "POS Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/pos-mismatch" },
        { key: "tax-type-mismatch", label: "Tax Type Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/tax-type-mismatch" },
        { key: "rate-mismatch", label: "Rate Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/rate-mismatch" },
        { key: "date-mismatch", label: "Date Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/date-mismatch" },
        { key: "cdn-mismatch", label: "CDN Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/cdn-mismatch" },
        { key: "b2b-b2c-mismatch", label: "B2B/B2C Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/b2b-b2c-mismatch" },
        { key: "hsn-summary", label: "HSN Summary", endpoint: "/compliance/gst/core-reports/gstr1-books/hsn-summary" },
      ],
      "gstr3b-gstr1": [
        { key: "liability-variance", label: "Liability Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/liability-variance" },
        { key: "rate-wise", label: "Rate-wise", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/rate-wise" },
        { key: "section-wise", label: "Section-wise", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/section-wise" },
        { key: "top-variance", label: "Top Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/top-variance" },
      ],
      "gstr2b-books": [
        { key: "missing-in-2b", label: "Missing in 2B", endpoint: "/compliance/gst/core-reports/gstr2b-books/missing-in-2b" },
        { key: "missing-in-books", label: "Missing in Books", endpoint: "/compliance/gst/core-reports/gstr2b-books/missing-in-books" },
        { key: "amount-mismatch", label: "Amount Mismatch", endpoint: "/compliance/gst/core-reports/gstr2b-books/amount-mismatch" },
        { key: "supplier-missing", label: "Supplier Missing", endpoint: "/compliance/gst/core-reports/gstr2b-books/supplier-missing" },
        { key: "itc-ageing", label: "ITC Ageing", endpoint: "/compliance/gst/core-reports/gstr2b-books/itc-ageing" },
      ],
      "gstr3b-gstr2b": [
        { key: "itc-comparison", label: "ITC Comparison", endpoint: "/compliance/gst/core-reports/gstr3b-gstr2b/itc-comparison" },
        { key: "vendor-variance", label: "Vendor Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr2b/vendor-variance" },
      ],
      "books-gstr3b": [
        { key: "output-comparison", label: "Output Comparison", endpoint: "/compliance/gst/core-reports/books-gstr3b/output-comparison" },
        { key: "net-payable", label: "Net Payable", endpoint: "/compliance/gst/core-reports/books-gstr3b/net-payable" },
      ],
    }),
    []
  );

  const operationalGroups = useMemo(
    () => ({
      "action-lists": [
        { key: "vendor-followup", label: "Vendor Follow-up", endpoint: "/compliance/gst/operational-reports/vendor-followup" },
        { key: "customer-followup", label: "Customer Follow-up", endpoint: "/compliance/gst/operational-reports/customer-followup" },
        { key: "invoice-errors", label: "Invoice Errors", endpoint: "/compliance/gst/operational-reports/invoice-errors" },
        { key: "audit-trail", label: "Audit Trail", endpoint: "/compliance/gst/operational-reports/audit-trail" },
      ],
      dashboard: [
        { key: "health-score", label: "Health Score", endpoint: "/compliance/gst/operational-reports/dashboard/health-score" },
        { key: "monthly-trend", label: "Monthly Trend", endpoint: "/compliance/gst/operational-reports/dashboard/monthly-trend" },
        { key: "top-vendors-gaps", label: "Top Vendor Gaps", endpoint: "/compliance/gst/operational-reports/dashboard/top-vendors-gaps" },
        { key: "top-customers-gaps", label: "Top Customer Gaps", endpoint: "/compliance/gst/operational-reports/dashboard/top-customers-gaps" },
      ],
    }),
    []
  );

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    overview.start();
    setTotals(null);
    setComplianceSummary(null);
    setComplianceStatusRows([]);
    setPeriods([]);
    setPendingActions([]);
    try {
      const [recoRes, complianceRes] = await Promise.all([
        api.get(`/compliance/gst/reports/reconciliation-summary/${context.clientId}`, {
          params: buildParams(filters, { withPeriod: true, withRange: true }),
        }),
        api.get(`/compliance/gst/reports/compliance/${context.clientId}`, {
          params: buildParams(filters, { withPeriod: true, withRange: true }),
        }),
      ]);

      const recoData = extractData(recoRes.data);
      const complianceData = extractData(complianceRes.data);

      setTotals(getAtPath(recoData, ["totals"]) ?? null);
      setComplianceSummary(getAtPath(complianceData, ["summary"]) ?? null);
      setComplianceStatusRows(toComplianceListRows(getAtPath(complianceData, ["complianceStatus"])));
      setPeriods(toTableRows(getAtPath(recoData, ["periods"])));
      setPendingActions(toTableRows(getAtPath(complianceData, ["pendingActions"])));
      overview.done();
    } catch (error: unknown) {
      setTotals(null);
      setComplianceSummary(null);
      setComplianceStatusRows([]);
      setPeriods([]);
      setPendingActions([]);
      overview.fail(toErrorMessage(error, "Failed to load reports data."));
    }
  }, [context?.clientId, filters, overview]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentAdvancedReports = advancedGroups[advancedGroup as keyof typeof advancedGroups] || [];
  const currentCoreReports = coreGroups[coreGroup as keyof typeof coreGroups] || [];
  const currentOperationalReports = operationalGroups[operationalGroup as keyof typeof operationalGroups] || [];

  useEffect(() => {
    if (view === "advanced") {
      const first = currentAdvancedReports[0];
      if (first && !currentAdvancedReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    } else if (view === "core") {
      const first = currentCoreReports[0];
      if (first && !currentCoreReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    } else if (view === "operational") {
      const first = currentOperationalReports[0];
      if (first && !currentOperationalReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    }
  }, [currentAdvancedReports, currentCoreReports, currentOperationalReports, selectedReportKey, view]);

  const selectedReport = useMemo(() => {
    if (view === "advanced") return currentAdvancedReports.find((item) => item.key === selectedReportKey) || null;
    if (view === "core") return currentCoreReports.find((item) => item.key === selectedReportKey) || null;
    if (view === "operational") return currentOperationalReports.find((item) => item.key === selectedReportKey) || null;
    return null;
  }, [currentAdvancedReports, currentCoreReports, currentOperationalReports, selectedReportKey, view]);

  const runSelectedReport = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId || !selectedReport) return;
    explorer.start();
    setReportMessage("");
    setReportPayload(null);
    setReportDatasets([]);
    setActiveReportDataset("");
    try {
      const response = await api.get(`${selectedReport.endpoint}/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      const datasets = collectReportDatasets(payload);
      setReportPayload(payload);
      setReportDatasets(datasets);
      setActiveReportDataset((current) => {
        if (datasets.some((item) => item.key === current)) return current;
        return datasets[0]?.key || "";
      });
      explorer.done();
      setReportMessage(`Loaded ${selectedReport.label}.`);
    } catch (error: unknown) {
      setReportPayload(null);
      setReportDatasets([]);
      setActiveReportDataset("");
      explorer.fail(toErrorMessage(error, `Failed to load ${selectedReport.label}.`));
    }
  }, [context?.clientId, explorer, filters, selectedReport]);

  useEffect(() => {
    if (view !== "advanced" && view !== "core" && view !== "operational") return;
    if (!selectedReport) return;
    void runSelectedReport();
  }, [runSelectedReport, selectedReport, view]);

  const loadFiling = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setFilingBusy(true);
    setFilingError("");
    setFilingMessage("");
    setFilingPayload(null);
    setFilingDatasets([]);
    setActiveFilingDataset("");
    setFilingDrillRows([]);
    try {
      const endpoint =
        filingType === "gstr1"
          ? `/compliance/gst/reports/gstr1-filing/${context.clientId}`
          : `/compliance/gst/reports/gstr3b-filing/${context.clientId}`;
      const params: Record<string, string> = { financialYearId: filters.financialYearId };
      if (filters.returnPeriod) params.returnPeriod = filters.returnPeriod;
      else if (filters.startDate && filters.endDate) {
        params.start_date = filters.startDate;
        params.end_date = filters.endDate;
      }
      const response = await api.get(endpoint, { params });
      const payload = extractData(response.data);
      const datasets = collectReportDatasets(payload).filter((item) => !item.key.startsWith("_raw"));
      setFilingPayload(payload);
      setFilingDatasets(datasets);
      setActiveFilingDataset((current) => {
        if (datasets.some((item) => item.key === current)) return current;
        return datasets[0]?.key || "";
      });
      setFilingDrillRows([]);
      setFilingMessage(`Loaded ${filingType.toUpperCase()} filing view.`);
    } catch (error: unknown) {
      setFilingPayload(null);
      setFilingDatasets([]);
      setActiveFilingDataset("");
      setFilingDrillRows([]);
      setFilingError(toErrorMessage(error, "Failed to load filing report."));
    } finally {
      setFilingBusy(false);
    }
  }, [context?.clientId, filingType, filters.endDate, filters.financialYearId, filters.returnPeriod, filters.startDate]);

  useEffect(() => {
    if (view !== "filing") return;
    void loadFiling();
  }, [loadFiling, view]);

  const loadFilingDrilldown = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!filters.returnPeriod) {
      setFilingError("Return period is required for drilldown.");
      return;
    }
    setFilingBusy(true);
    setFilingError("");
    try {
      if (filingType === "gstr1") {
        const response = await api.get(`/compliance/gst/reports/gstr1-filing/${context.clientId}/drilldown`, {
          params: {
            financialYearId: filters.financialYearId,
            returnPeriod: filters.returnPeriod,
            schedule: drillSchedule,
            gstin: drillGstin || undefined,
            hsn: drillHsn || undefined,
            rate: drillRate || undefined,
          },
        });
        setFilingDrillRows(toTableRows(getAtPath(extractData(response.data), ["records"])));
      } else {
        const response = await api.get(`/compliance/gst/reports/gstr3b-filing/${context.clientId}/drilldown`, {
          params: {
            financialYearId: filters.financialYearId,
            returnPeriod: filters.returnPeriod,
            table: drillTable,
            section: drillSection || undefined,
          },
        });
        setFilingDrillRows(toTableRows(getAtPath(extractData(response.data), ["records"])));
      }
      setFilingMessage("Drilldown loaded.");
    } catch (error: unknown) {
      setFilingDrillRows([]);
      setFilingError(toErrorMessage(error, "Failed to load drilldown."));
    } finally {
      setFilingBusy(false);
    }
  };

  const metrics = useMemo(() => [...inferMetrics(totals, 6), ...inferMetrics(complianceSummary, 6)], [totals, complianceSummary]);
  const selectedReportRows = useMemo(
    () => reportDatasets.find((item) => item.key === activeReportDataset)?.rows ?? [],
    [activeReportDataset, reportDatasets]
  );
  const selectedFilingRows = useMemo(
    () => filingDatasets.find((item) => item.key === activeFilingDataset)?.rows ?? [],
    [activeFilingDataset, filingDatasets]
  );
  const reportMetrics = useMemo(() => inferMetrics(reportPayload, 16), [reportPayload]);
  const filingMetrics = useMemo(() => inferMetrics(filingPayload, 16), [filingPayload]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Reports"
        subtitle="Overview, advanced/core/operational reports, and filing drilldowns."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange
          onRefresh={() => void load()}
          refreshing={overview.state.loading}
        />
      </Header>

      <Section title="Report Suites" subtitle="Choose report family">
        <TabStrip
          tabs={[
            { key: "overview", label: "Overview", count: periods.length },
            { key: "compliance-list", label: "Compliance List", count: complianceStatusRows.length },
            { key: "advanced", label: "Advanced", count: reportDatasets.length },
            { key: "core", label: "Core", count: reportDatasets.length },
            { key: "operational", label: "Operational", count: reportDatasets.length },
            { key: "filing", label: "Filing", count: filingDatasets.length },
          ]}
          activeKey={view}
          onChange={(key) => setView(key as "overview" | "advanced" | "core" | "operational" | "filing" | "compliance-list")}
        />
      </Section>

      {view === "overview" ? (
        <div className="space-y-4">
          {overview.state.error ? <ErrorMessage message={overview.state.error} /> : null}
          <Section title="Report Metrics" subtitle="Combined totals from reconciliation and compliance reports">
            <MetricGrid metrics={metrics} />
          </Section>
          <Section title="Period Totals" subtitle="From `/reports/reconciliation-summary/:clientId`">
            <DataTable
              rows={periods}
              emptyMessage={overview.state.loading ? "Loading period totals..." : "No period totals found."}
            />
          </Section>
          <Section title="Pending Actions" subtitle="From `/reports/compliance/:clientId`">
            <DataTable
              rows={pendingActions}
              emptyMessage={overview.state.loading ? "Loading pending actions..." : "No pending actions."}
            />
          </Section>
        </div>
      ) : null}

      {view === "compliance-list" ? (
        <div className="space-y-4">
          {overview.state.error ? <ErrorMessage message={overview.state.error} /> : null}
          <Section
            title="Compliance Filing List"
            subtitle="Filed status, ARN references, due dates, and filed dates by return period"
          >
            <DataTable
              rows={complianceStatusRows}
              emptyMessage={overview.state.loading ? "Loading compliance filing list..." : "No compliance filing rows found."}
            />
          </Section>
        </div>
      ) : null}

      {view === "advanced" || view === "core" || view === "operational" ? (
        <div className="space-y-4">
          {explorer.state.error ? <ErrorMessage message={explorer.state.error} /> : null}
          <MessageBanner message={reportMessage} type="success" />
          <Section title="Explorer" subtitle="Select group and report endpoint">
            <div className="flex flex-wrap items-end gap-2">
              {view === "advanced" ? (
                <Field label="Group">
                  <select
                    value={advancedGroup}
                    onChange={(event) => setAdvancedGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="outward">Outward</option>
                    <option value="gstr3b">GSTR-3B Control</option>
                    <option value="inward">Inward</option>
                    <option value="itc-control">ITC Control</option>
                    <option value="audit">Audit</option>
                  </select>
                </Field>
              ) : null}
              {view === "core" ? (
                <Field label="Group">
                  <select
                    value={coreGroup}
                    onChange={(event) => setCoreGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="gstr1-books">GSTR1 vs Books</option>
                    <option value="gstr3b-gstr1">GSTR3B vs GSTR1</option>
                    <option value="gstr2b-books">GSTR2B vs Books</option>
                    <option value="gstr3b-gstr2b">GSTR3B vs GSTR2B</option>
                    <option value="books-gstr3b">Books vs GSTR3B</option>
                  </select>
                </Field>
              ) : null}
              {view === "operational" ? (
                <Field label="Group">
                  <select
                    value={operationalGroup}
                    onChange={(event) => setOperationalGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="action-lists">Action Lists</option>
                    <option value="dashboard">Dashboard</option>
                  </select>
                </Field>
              ) : null}
              <Field label="Report">
                <select
                  value={selectedReportKey}
                  onChange={(event) => setSelectedReportKey(event.target.value)}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[280px]"
                >
                  {(view === "advanced" ? currentAdvancedReports : view === "core" ? currentCoreReports : currentOperationalReports).map(
                    (item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    )
                  )}
                </select>
              </Field>
              <button
                onClick={() => void runSelectedReport()}
                disabled={explorer.state.loading}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {explorer.state.loading ? "Loading..." : "Load Report"}
              </button>
            </div>
          </Section>
          <Section title="Metrics" subtitle="Inferred metrics from response payload">
            <MetricGrid metrics={reportMetrics} />
          </Section>
          <Section title="Datasets" subtitle="Rows extracted from endpoint response">
            {reportDatasets.length ? (
              <div className="space-y-3">
                <TabStrip
                  tabs={reportDatasets.map((dataset) => ({
                    key: dataset.key,
                    label: dataset.label,
                    count: dataset.rows.length,
                  }))}
                  activeKey={activeReportDataset}
                  onChange={setActiveReportDataset}
                />
                <DataTable
                  rows={selectedReportRows}
                  emptyMessage={explorer.state.loading ? "Loading dataset..." : "No rows available for selected dataset."}
                />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Load a report to view datasets.</p>
            )}
          </Section>
        </div>
      ) : null}

      {view === "filing" ? (
        <div className="space-y-4">
          <MessageBanner message={filingError} type="error" />
          <MessageBanner message={filingMessage} type="success" />
          <Section title="Filing Views" subtitle="GSTR-1 filing and GSTR-3B filing screens">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Filing Type">
                <select
                  value={filingType}
                  onChange={(event) => setFilingType(event.target.value as "gstr1" | "gstr3b")}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                >
                  <option value="gstr1">GSTR-1 Filing</option>
                  <option value="gstr3b">GSTR-3B Filing</option>
                </select>
              </Field>
              <button
                onClick={() => void loadFiling()}
                disabled={filingBusy}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {filingBusy ? "Loading..." : "Load Filing"}
              </button>
            </div>
          </Section>
          <Section title="Filing Metrics" subtitle="Inferred from filing payload">
            <MetricGrid metrics={filingMetrics} />
          </Section>
          <Section title="Filing Datasets" subtitle="Schedules/tables extracted from response">
            {filingDatasets.length ? (
              <div className="space-y-3">
                <TabStrip
                  tabs={filingDatasets.map((dataset) => ({
                    key: dataset.key,
                    label: dataset.label,
                    count: dataset.rows.length,
                  }))}
                  activeKey={activeFilingDataset}
                  onChange={setActiveFilingDataset}
                />
                <DataTable
                  rows={selectedFilingRows}
                  emptyMessage={filingBusy ? "Loading..." : "No filing rows available for selected dataset."}
                />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Load filing data to inspect schedules/tables.</p>
            )}
          </Section>
          <Section title="Drilldown" subtitle="Filing drilldown endpoints">
            <div className="space-y-3">
              {filingType === "gstr1" ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Schedule">
                    <select
                      value={drillSchedule}
                      onChange={(event) => setDrillSchedule(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    >
                      <option value="b2b">B2B</option>
                      <option value="b2cLarge">B2C Large</option>
                      <option value="b2cSmall">B2C Small</option>
                      <option value="cdnr">CDNR</option>
                      <option value="cdnur">CDNUR</option>
                      <option value="exports">Exports</option>
                      <option value="nilRated">Nil Rated</option>
                      <option value="hsn">HSN</option>
                    </select>
                  </Field>
                  <Field label="GSTIN (optional)">
                    <input
                      type="text"
                      value={drillGstin}
                      onChange={(event) => setDrillGstin(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    />
                  </Field>
                  <Field label="HSN (optional)">
                    <input
                      type="text"
                      value={drillHsn}
                      onChange={(event) => setDrillHsn(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[140px]"
                    />
                  </Field>
                  <Field label="Rate (optional)">
                    <input
                      type="text"
                      value={drillRate}
                      onChange={(event) => setDrillRate(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[120px]"
                    />
                  </Field>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Table">
                    <select
                      value={drillTable}
                      onChange={(event) => setDrillTable(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]"
                    >
                      <option value="3.1">Table 3.1</option>
                      <option value="3.2">Table 3.2</option>
                      <option value="4">Table 4</option>
                    </select>
                  </Field>
                  <Field label="Section (optional)">
                    <input
                      type="text"
                      value={drillSection}
                      onChange={(event) => setDrillSection(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    />
                  </Field>
                </div>
              )}
              <button
                onClick={() => void loadFilingDrilldown()}
                disabled={filingBusy}
                className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {filingBusy ? "Loading Drilldown..." : "Load Drilldown"}
              </button>
              <DataTable rows={filingDrillRows} emptyMessage={filingBusy ? "Loading drilldown..." : "No drilldown rows loaded."} />
            </div>
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export function GstTaggingPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [module, setModule] = useState<"gstr1" | "gstr2b" | "einvoice">("gstr1");
  const [taggingView, setTaggingView] = useState<"tagged-matched" | "tagged-mismatch" | "untagged">("tagged-matched");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [message, setMessage] = useState("");
  const [summaries, setSummaries] = useState<SummaryByModule>({
    gstr1: null,
    einvoice: null,
    gstr2b: null,
  });
  const [untaggedByModule, setUntaggedByModule] = useState<
    Record<"gstr1" | "gstr2b" | "einvoice", { source: TableRow[]; books: TableRow[] }>
  >({
    gstr1: { source: [], books: [] },
    gstr2b: { source: [], books: [] },
    einvoice: { source: [], books: [] },
  });
  const [taggedBucketsByModule, setTaggedBucketsByModule] = useState<
    Record<"gstr1" | "gstr2b" | "einvoice", { matched: TableRow[]; mismatched: TableRow[] }>
  >({
    gstr1: { matched: [], mismatched: [] },
    gstr2b: { matched: [], mismatched: [] },
    einvoice: { matched: [], mismatched: [] },
  });
  const [manualSelect, setManualSelect] = useState<
    Record<"gstr1" | "gstr2b" | "einvoice", { sourceId: string; booksId: string }>
  >({
    gstr1: { sourceId: "", booksId: "" },
    gstr2b: { sourceId: "", booksId: "" },
    einvoice: { sourceId: "", booksId: "" },
  });

  const moduleConfig = useMemo(() => {
    if (module === "gstr1") {
      return {
        label: "GSTR-1 to Books Sales",
        sourceLabel: "GSTR-1",
        booksLabel: "Books Sales",
        sourcePrefix: "gstr1" as const,
        manualEndpoint: "/compliance/gst/tagging/gstr1-books/manual",
        autoTagEndpoint: "/compliance/gst/tagging/gstr1-books/auto-tag",
        restoreEndpoint: "/compliance/gst/tagging/gstr1-books/restore-tags",
      };
    }
    if (module === "gstr2b") {
      return {
        label: "GSTR-2B to Books Purchases",
        sourceLabel: "GSTR-2B",
        booksLabel: "Books Purchases",
        sourcePrefix: "gstr2b" as const,
        manualEndpoint: "/compliance/gst/tagging/gstr2b-purchases/manual",
        autoTagEndpoint: "/compliance/gst/tagging/gstr2b-purchases/auto-tag",
        restoreEndpoint: "/compliance/gst/tagging/gstr2b-purchases/restore-tags",
      };
    }
    return {
      label: "E-Invoice to Books Sales",
      sourceLabel: "E-Invoice",
      booksLabel: "Books Sales",
      sourcePrefix: "einvoice" as const,
      manualEndpoint: "/compliance/gst/tagging/einvoice-books/manual",
      autoTagEndpoint: "/compliance/gst/tagging/einvoice-books/auto-tag",
      restoreEndpoint: "",
    };
  }, [module]);

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const clientId = context.clientId;
    const fy = Number(filters.financialYearId);
    setLoading(true);
    setErrorMessage("");
    try {
      const sharedPeriodParams = buildParams(filters, { withPeriod: true, withRange: true });

      const [g1Summary, g2Summary, eSummary] = await Promise.all([
        api.get(`/compliance/gst/tagging/gstr1-books/summary/${clientId}`, { params: sharedPeriodParams }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/summary/${clientId}`, { params: sharedPeriodParams }),
        api.get(`/compliance/gst/tagging/einvoice-books/summary/${clientId}`, { params: sharedPeriodParams }),
      ]);

      const [g1UntaggedSource, g1UntaggedBooks, g2UntaggedSource, g2UntaggedBooks, eUntaggedSource, eUntaggedBooks] =
        await Promise.all([
          api.get(`/compliance/gst/tagging/gstr1-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "gstr1" },
          }),
          api.get(`/compliance/gst/tagging/gstr1-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "books" },
          }),
          api.get(`/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "gstr2b" },
          }),
          api.get(`/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "books" },
          }),
          api.get(`/compliance/gst/tagging/einvoice-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "einvoice" },
          }),
          api.get(`/compliance/gst/tagging/einvoice-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "books" },
          }),
        ]);

      const [taggedG1Res, taggedG2Res, einvoiceRecoRes] = await Promise.all([
        api.get(`/compliance/gst/tagging/gstr1-books/tagged/${clientId}`, {
          params: { ...sharedPeriodParams, financialYearId: fy },
        }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/tagged/${clientId}`, {
          params: { ...sharedPeriodParams, financialYearId: fy },
        }),
        api.get(`/compliance/gst/reconciliation/einvoice/${clientId}`, {
          params: buildParams(filters, { withPeriod: true, withRange: true }),
        }),
      ]);

      const taggedGstr1Rows = toTableRows(getAtPath(extractData(taggedG1Res.data), ["records"]));
      const taggedGstr2bRows = toTableRows(getAtPath(extractData(taggedG2Res.data), ["records"]));

      const einvoiceRecoData = extractData(einvoiceRecoRes.data);
      const einvoiceTaggedMatched = toRecordArray(getAtPath(einvoiceRecoData, ["matched"]))
        .filter((row) => Boolean(toText(row.tag_type, "").trim()))
        .map((row) => toTaggedRowFromReconciliationPair(row, "einvoice"));
      const einvoiceTaggedMismatch = toRecordArray(getAtPath(einvoiceRecoData, ["mismatched"]))
        .filter((row) => Boolean(toText(row.tag_type, "").trim()))
        .map((row) => toTaggedRowFromReconciliationPair(row, "einvoice"));

      setSummaries({
        gstr1: isRecord(extractData(g1Summary.data)) ? (extractData(g1Summary.data) as JsonRecord) : null,
        gstr2b: isRecord(extractData(g2Summary.data)) ? (extractData(g2Summary.data) as JsonRecord) : null,
        einvoice: isRecord(extractData(eSummary.data)) ? (extractData(eSummary.data) as JsonRecord) : null,
      });

      setUntaggedByModule({
        gstr1: {
          source: toTableRows(getAtPath(extractData(g1UntaggedSource.data), ["records"])),
          books: toTableRows(getAtPath(extractData(g1UntaggedBooks.data), ["records"])),
        },
        gstr2b: {
          source: toTableRows(getAtPath(extractData(g2UntaggedSource.data), ["records"])),
          books: toTableRows(getAtPath(extractData(g2UntaggedBooks.data), ["records"])),
        },
        einvoice: {
          source: toTableRows(getAtPath(extractData(eUntaggedSource.data), ["records"])),
          books: toTableRows(getAtPath(extractData(eUntaggedBooks.data), ["records"])),
        },
      });

      setTaggedBucketsByModule({
        gstr1: {
          matched: taggedGstr1Rows.filter((row) => isTaggedPairMatched(row, "gstr1")),
          mismatched: taggedGstr1Rows.filter((row) => !isTaggedPairMatched(row, "gstr1")),
        },
        gstr2b: {
          matched: taggedGstr2bRows.filter((row) => isTaggedPairMatched(row, "gstr2b")),
          mismatched: taggedGstr2bRows.filter((row) => !isTaggedPairMatched(row, "gstr2b")),
        },
        einvoice: {
          matched: einvoiceTaggedMatched,
          mismatched: einvoiceTaggedMismatch,
        },
      });
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to load tagging data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAutoTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    try {
      setErrorMessage("");
      setMessage("");
      await api.post(`${moduleConfig.autoTagEndpoint}/${context.clientId}`, {
        financialYearId: Number(filters.financialYearId),
        returnPeriod: filters.returnPeriod || undefined,
      });
      setMessage(`Auto-tag completed for ${moduleConfig.sourceLabel}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Auto-tag failed."));
    }
  };

  const restoreTags = async () => {
    if (!context?.clientId || !filters.financialYearId || !moduleConfig.restoreEndpoint) return;
    try {
      setErrorMessage("");
      setMessage("");
      const response = await api.post(`${moduleConfig.restoreEndpoint}/${context.clientId}`, {
        financialYearId: Number(filters.financialYearId),
      });
      const restored = toInteger(getAtPath(extractData(response.data), ["restoredTags"])) ?? 0;
      setMessage(`Restored ${restored} ${moduleConfig.sourceLabel} tags.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Restore tags failed."));
    }
  };

  const manualTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const selected = manualSelect[module];
    const sourceId = Number(selected.sourceId);
    const booksId = Number(selected.booksId);
    if (!sourceId || !booksId) {
      setErrorMessage("Select both source and books rows for manual tag.");
      return;
    }

    const payload: Record<string, unknown> = {
      clientId: context.clientId,
      financialYearId: Number(filters.financialYearId),
    };
    if (module === "gstr1") {
      payload.gstr1Id = sourceId;
      payload.booksSalesId = booksId;
    } else if (module === "gstr2b") {
      payload.gstr2bId = sourceId;
      payload.booksPurchasesId = booksId;
    } else {
      payload.einvoiceId = sourceId;
      payload.booksSalesId = booksId;
    }

    try {
      setErrorMessage("");
      setMessage("");
      await api.post(moduleConfig.manualEndpoint, payload);
      setMessage("Manual tag created.");
      setManualSelect((current) => ({ ...current, [module]: { sourceId: "", booksId: "" } }));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Manual tag failed."));
    }
  };

  const moduleMetrics = {
    gstr1: useMemo(() => inferMetrics(summaries.gstr1, 12), [summaries.gstr1]),
    gstr2b: useMemo(() => inferMetrics(summaries.gstr2b, 12), [summaries.gstr2b]),
    einvoice: useMemo(() => inferMetrics(summaries.einvoice, 12), [summaries.einvoice]),
  };

  const currentTaggedMatched = taggedBucketsByModule[module].matched;
  const currentTaggedMismatch = taggedBucketsByModule[module].mismatched;
  const currentUntagged = untaggedByModule[module];
  const currentManual = manualSelect[module];
  const sourceOptions = currentUntagged.source.slice(0, 300);
  const booksOptions = currentUntagged.books.slice(0, 300);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Tagging"
        subtitle="Tagging redesigned with focused matched/mismatch/untagged flows."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={loading}
        />
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Modules" subtitle="Choose reconciliation pair for tagging">
        <TabStrip
          tabs={[
            {
              key: "gstr1",
              label: "GSTR-1 to Books",
              count: taggedBucketsByModule.gstr1.matched.length + taggedBucketsByModule.gstr1.mismatched.length,
            },
            {
              key: "gstr2b",
              label: "GSTR-2B to Purchases",
              count: taggedBucketsByModule.gstr2b.matched.length + taggedBucketsByModule.gstr2b.mismatched.length,
            },
            {
              key: "einvoice",
              label: "E-Invoice to Books",
              count: taggedBucketsByModule.einvoice.matched.length + taggedBucketsByModule.einvoice.mismatched.length,
            },
          ]}
          activeKey={module}
          onChange={(key) => {
            setModule(key as "gstr1" | "gstr2b" | "einvoice");
            setTaggingView("tagged-matched");
          }}
        />
      </Section>

      <Section
        title={moduleConfig.label}
        subtitle="Auto-tagging and summary for selected module"
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void runAutoTag()}
              className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
            >
              Auto Tag
            </button>
            {moduleConfig.restoreEndpoint ? (
              <button
                onClick={() => void restoreTags()}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
              >
                Restore Tags
              </button>
            ) : null}
          </div>
        }
      >
        <MetricGrid metrics={moduleMetrics[module]} />
      </Section>

      <Section title="Tagging Views" subtitle="Tagged and untagged workflow">
        <TabStrip
          tabs={[
            { key: "tagged-matched", label: "Tagged & Matched", count: currentTaggedMatched.length },
            { key: "tagged-mismatch", label: "Tagged but Mismatch", count: currentTaggedMismatch.length },
            { key: "untagged", label: "Untagged", count: currentUntagged.source.length + currentUntagged.books.length },
          ]}
          activeKey={taggingView}
          onChange={(key) => setTaggingView(key as "tagged-matched" | "tagged-mismatch" | "untagged")}
        />
      </Section>

      {taggingView === "tagged-matched" ? (
        <Section title="Tagged & Matched" subtitle="Tagged records with matching tax values">
          <DataTable
            rows={currentTaggedMatched}
            emptyMessage={loading ? "Loading tagged matched rows..." : "No tagged matched rows found."}
          />
        </Section>
      ) : null}

      {taggingView === "tagged-mismatch" ? (
        <Section title="Tagged but Mismatch" subtitle="Tagged records with value mismatch">
          <DataTable
            rows={currentTaggedMismatch}
            emptyMessage={loading ? "Loading tagged mismatched rows..." : "No tagged mismatched rows found."}
          />
        </Section>
      ) : null}

      {taggingView === "untagged" ? (
        <div className="space-y-4">
          <Section title="Manual Tagging" subtitle="Select one source and one books row to create manual tag">
            <div className="grid lg:grid-cols-2 gap-3">
              <Field label={`${moduleConfig.sourceLabel} Untagged (first 300)`}>
                <select
                  value={currentManual.sourceId}
                  onChange={(event) =>
                    setManualSelect((current) => ({
                      ...current,
                      [module]: { ...current[module], sourceId: event.target.value },
                    }))
                  }
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                >
                  <option value="">Select source record</option>
                  {sourceOptions.map((row, index) => {
                    const rowId = toInteger(row.id);
                    return (
                      <option key={`${rowId || index}`} value={rowId || ""}>
                        {describeUntaggedRecord(row, index)}
                      </option>
                    );
                  })}
                </select>
              </Field>
              <Field label={`${moduleConfig.booksLabel} Untagged (first 300)`}>
                <select
                  value={currentManual.booksId}
                  onChange={(event) =>
                    setManualSelect((current) => ({
                      ...current,
                      [module]: { ...current[module], booksId: event.target.value },
                    }))
                  }
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                >
                  <option value="">Select books record</option>
                  {booksOptions.map((row, index) => {
                    const rowId = toInteger(row.id);
                    return (
                      <option key={`${rowId || index}`} value={rowId || ""}>
                        {describeUntaggedRecord(row, index)}
                      </option>
                    );
                  })}
                </select>
              </Field>
            </div>
            <div className="pt-2">
              <button
                onClick={() => void manualTag()}
                className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
              >
                Create Manual Tag
              </button>
            </div>
          </Section>

          <Section title={`${moduleConfig.sourceLabel} Untagged`} subtitle="Source-side records not tagged yet">
            <DataTable
              rows={currentUntagged.source}
              emptyMessage={loading ? "Loading source untagged rows..." : "No source untagged rows found."}
            />
          </Section>

          <Section title={`${moduleConfig.booksLabel} Untagged`} subtitle="Books-side records not tagged yet">
            <DataTable
              rows={currentUntagged.books}
              emptyMessage={loading ? "Loading books untagged rows..." : "No books untagged rows found."}
            />
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export function GstUploadsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [page, setPage] = useState(1);
  const [uploads, setUploads] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedUploadId, setSelectedUploadId] = useState<number | null>(null);
  const [selectedUpload, setSelectedUpload] = useState<TableRow | null>(null);
  const [validations, setValidations] = useState<TableRow[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/uploads/client/${context.clientId}`, {
        params: {
          ...buildParams(filters, { withPeriod: true, withRange: false }),
          page,
          pageSize: 50,
        },
      });
      const data = extractData(response.data);
      setUploads(toTableRows(getAtPath(data, ["uploads"])));
      setSummary(getAtPath(data, ["summary"]) ?? null);
      const pages = toInteger(getAtPath(data, ["pagination", "totalPages"])) ?? 1;
      setTotalPages(Math.max(pages, 1));
      list.done();
    } catch (error: unknown) {
      setUploads([]);
      setSummary(null);
      setTotalPages(1);
      list.fail(toErrorMessage(error, "Failed to load uploads."));
    }
  }, [context?.clientId, filters, list, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadUploadDetails = useCallback(async (uploadId: number) => {
    try {
      const response = await api.get(`/compliance/gst/uploads/${uploadId}`);
      const data = extractData(response.data);
      const uploadRaw = getAtPath(data, ["upload"]);
      const uploadRecord = isRecord(uploadRaw)
        ? (Object.fromEntries(Object.entries(uploadRaw).map(([key, value]) => [key, normalizeCell(value)])) as TableRow)
        : null;
      setSelectedUpload(uploadRecord);
      setValidations(toTableRows(getAtPath(data, ["validations"])));
      setSelectedUploadId(uploadId);
    } catch (error: unknown) {
      setSelectedUpload(null);
      setValidations([]);
      setSelectedUploadId(null);
      setErrorMessage(toErrorMessage(error, "Failed to load upload details."));
    }
  }, []);

  const downloadUpload = async (uploadId: number) => {
    try {
      const response = await api.get(`/compliance/gst/uploads/${uploadId}/download`, { responseType: "blob" });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `upload_${uploadId}`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download uploaded file."));
    }
  };

  const reprocessUpload = async (uploadId: number) => {
    try {
      await api.patch(`/compliance/gst/uploads/${uploadId}/status`, { status: "processing" });
      setMessage("Upload marked for reprocess.");
      await load();
      await loadUploadDetails(uploadId);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to mark upload for reprocess."));
    }
  };

  const deleteUpload = async (uploadId: number) => {
    if (!window.confirm("Delete this upload record?")) return;
    try {
      await api.delete(`/compliance/gst/uploads/${uploadId}`);
      setMessage("Upload deleted.");
      if (selectedUploadId === uploadId) {
        setSelectedUpload(null);
        setValidations([]);
        setSelectedUploadId(null);
      }
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to delete upload."));
    }
  };

  const metrics = useMemo(() => inferMetrics(summary, 8), [summary]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Uploads"
        subtitle="Upload audit trail and processing status."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Upload Summary" subtitle="Processed/error/pending counts">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section
        title="Uploads"
        subtitle={`Page ${page} of ${totalPages}`}
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        }
      >
        {uploads.length ? (
          <div className="overflow-auto border border-slate-200 rounded-lg">
            <table className="min-w-full text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-2 text-left font-semibold">ID</th>
                  <th className="px-2 py-2 text-left font-semibold">File</th>
                  <th className="px-2 py-2 text-left font-semibold">Type</th>
                  <th className="px-2 py-2 text-left font-semibold">Status</th>
                  <th className="px-2 py-2 text-left font-semibold">Created</th>
                  <th className="px-2 py-2 text-left font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {uploads.map((row, index) => {
                  const uploadId = toInteger(row.id);
                  const status = toText(row.status ?? null, "unknown");
                  return (
                    <tr key={`${uploadId || index}`} className="border-t border-slate-100">
                      <td className="px-2 py-2">{formatCell(uploadId)}</td>
                      <td className="px-2 py-2">{formatCell(row.original_filename ?? row.file_name ?? null)}</td>
                      <td className="px-2 py-2">{formatCell(row.upload_type ?? null)}</td>
                      <td className="px-2 py-2">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded border ${statusBadgeClass(status)}`}>
                          {status}
                        </span>
                      </td>
                      <td className="px-2 py-2">{formatCell(row.created_at ?? null)}</td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => uploadId && void loadUploadDetails(uploadId)}
                            className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            Details
                          </button>
                          <button
                            onClick={() => uploadId && void downloadUpload(uploadId)}
                            className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            Download
                          </button>
                          <button
                            onClick={() => uploadId && void reprocessUpload(uploadId)}
                            className="h-7 px-2 rounded border border-amber-200 text-amber-700 hover:bg-amber-50"
                          >
                            Reprocess
                          </button>
                          <button
                            onClick={() => uploadId && void deleteUpload(uploadId)}
                            className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">{list.state.loading ? "Loading uploads..." : "No uploads found for selected filters."}</p>
        )}
      </Section>

      {selectedUpload ? (
        <>
          <Section title={`Upload #${selectedUploadId || ""} Details`} subtitle="Metadata and processing details">
            <DataTable rows={[selectedUpload]} emptyMessage="No upload selected." />
          </Section>
          <Section title="Validation Errors" subtitle="Row-level validations from upload pipeline">
            <DataTable
              rows={validations}
              emptyMessage={list.state.loading ? "Loading validations..." : "No validation errors recorded."}
            />
          </Section>
        </>
      ) : null}
    </div>
  );
}

export function GstLedgersPage() {
  type LedgerTabKey = "cash" | "credit" | "liability";
  type LedgerRun = {
    id: string;
    status: string;
    progress: number;
    messages: string[];
    error: string;
    ledger_type: LedgerTabKey;
    from_date: string;
    to_date: string;
    from_financial_year: string;
    from_month: string;
    to_financial_year: string;
    to_month: string;
    financial_year: string;
    ledger_row_count: number;
    ledger_pdf_file: string;
    ledger_excel_file: string;
    ledger_period_label: string;
    ledger_period_text: string;
    ledger_metadata_file: string;
  };
  type LedgerRunDataPayload = {
    rows: TableRow[];
    columns: string[];
    pdfFile: string;
    excelFile: string;
    periodLabel: string;
    periodText: string;
    rowCount: number;
  };
  type LiabilityFileAction = "view_pdf" | "download_pdf" | "view_excel" | "download_excel";
  type LedgerSavedReport = {
    run: LedgerRun;
    rows: TableRow[];
    columns: string[];
    pdfFile: string;
    excelFile: string;
    periodLabel: string;
    periodText: string;
    rowCount: number;
    error?: string;
  };
  type GstPortalCredentials = {
    username: string;
    password: string;
    updatedAt: string;
  };
  type GstPortalCredentialsResponse = {
    configured?: boolean;
    username?: string;
    password?: string;
    updated_at?: string;
    updatedAt?: string;
  };
  type AutomationMode = "portal_window" | "in_app_captcha";
  type GstCaptchaSessionResponse = {
    success?: boolean;
    sessionId?: string;
    status?: string;
    message?: string;
    messages?: unknown[];
    error?: string;
    warning?: string;
    captchaImage?: string;
    captchaInvalid?: boolean;
    runId?: string;
    usernameStatus?: string;
    passwordStatus?: string;
    gstin?: string;
  };
  type SortDirection = "asc" | "desc";

  const LEDGER_TAB_LABELS: Record<LedgerTabKey, string> = {
    cash: "Electronic Cash Ledger Reports",
    credit: "Electronic Credit Ledger Reports",
    liability: "Electronic Liability Register",
  };
  const LIABILITY_MONTH_OPTIONS = [
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
    "January",
    "February",
    "March",
  ];
  const LIABILITY_TRANSACTION_FILTERS = ["All", "Debit", "Credit"] as const;
  const GST_PORTAL_CREDENTIALS_KEY = "gst_portal_login_credentials";
  const { context: ledgerContext, loading: ledgerContextLoading, error: ledgerContextError } = useGstContext();
  const liabilityContextFinancialYearOptions = useMemo(() => {
    const normalized: string[] = (ledgerContext?.financialYears || [])
      .map((year) => normalizeFinancialYearLabel(toText(year.name, "").trim()))
      .filter((value) => value.length > 0);
    const unique: string[] = Array.from(new Set<string>(normalized));
    unique.sort((left, right) => {
      const leftMatch = /^(\d{4})-(\d{2})$/.exec(left);
      const rightMatch = /^(\d{4})-(\d{2})$/.exec(right);
      const leftStart = leftMatch ? Number(leftMatch[1]) : Number.MIN_SAFE_INTEGER;
      const rightStart = rightMatch ? Number(rightMatch[1]) : Number.MIN_SAFE_INTEGER;
      if (leftStart !== rightStart) return rightStart - leftStart;
      return right.localeCompare(left);
    });
    return unique;
  }, [ledgerContext?.financialYears]);
  const preferredLiabilityFinancialYear = useMemo(() => {
    const years = ledgerContext?.financialYears || [];
    const activeId = ledgerContext?.activeFinancialYearId ?? null;
    const activeYear = activeId ? years.find((year) => year.id === activeId) : null;
    const activeLabel = activeYear ? normalizeFinancialYearLabel(toText(activeYear.name, "").trim()) : "";
    if (activeLabel && liabilityContextFinancialYearOptions.includes(activeLabel)) return activeLabel;
    return liabilityContextFinancialYearOptions[0] || "";
  }, [ledgerContext?.activeFinancialYearId, ledgerContext?.financialYears, liabilityContextFinancialYearOptions]);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [activeTab, setActiveTab] = useState<LedgerTabKey>("cash");
  const [fromDateByTab, setFromDateByTab] = useState<Record<LedgerTabKey, string>>({
    cash: todayIso,
    credit: todayIso,
    liability: todayIso,
  });
  const [toDateByTab, setToDateByTab] = useState<Record<LedgerTabKey, string>>({
    cash: todayIso,
    credit: todayIso,
    liability: todayIso,
  });
  const [runByTab, setRunByTab] = useState<Record<LedgerTabKey, LedgerRun | null>>({
    cash: null,
    credit: null,
    liability: null,
  });
  const [runningByTab, setRunningByTab] = useState<Record<LedgerTabKey, boolean>>({
    cash: false,
    credit: false,
    liability: false,
  });
  const [messageByTab, setMessageByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [errorByTab, setErrorByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [rowsByTab, setRowsByTab] = useState<Record<LedgerTabKey, TableRow[]>>({
    cash: [],
    credit: [],
    liability: [],
  });
  const [columnsByTab, setColumnsByTab] = useState<Record<LedgerTabKey, string[]>>({
    cash: [],
    credit: [],
    liability: [],
  });
  const [savedReportsByTab, setSavedReportsByTab] = useState<Record<LedgerTabKey, LedgerSavedReport[]>>({
    cash: [],
    credit: [],
    liability: [],
  });
  const liabilityFinancialYearOptions = useMemo(() => {
    const candidates: string[] = [...liabilityContextFinancialYearOptions];
    const collect = (raw: unknown) => {
      const normalized = normalizeFinancialYearLabel(toText(raw, "").trim());
      if (normalized) candidates.push(normalized);
    };

    collect(runByTab.liability?.from_financial_year);
    collect(runByTab.liability?.to_financial_year);
    for (const report of savedReportsByTab.liability) {
      collect(report.run.from_financial_year);
      collect(report.run.to_financial_year);
    }

    if (!candidates.length) {
      const current = deriveFinancialYearFromDate(new Date());
      const match = /^(\d{4})-(\d{2})$/.exec(current);
      if (match) {
        const currentStartYear = Number(match[1]);
        for (let offset = 0; offset < 4; offset += 1) {
          const startYear = currentStartYear - offset;
          candidates.push(`${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`);
        }
      } else {
        candidates.push(current);
      }
    }

    const unique = Array.from(new Set(candidates));
    unique.sort((left, right) => {
      const leftMatch = /^(\d{4})-(\d{2})$/.exec(left);
      const rightMatch = /^(\d{4})-(\d{2})$/.exec(right);
      const leftStart = leftMatch ? Number(leftMatch[1]) : Number.MIN_SAFE_INTEGER;
      const rightStart = rightMatch ? Number(rightMatch[1]) : Number.MIN_SAFE_INTEGER;
      if (leftStart !== rightStart) return rightStart - leftStart;
      return right.localeCompare(left);
    });
    return unique;
  }, [
    liabilityContextFinancialYearOptions,
    runByTab.liability?.from_financial_year,
    runByTab.liability?.to_financial_year,
    savedReportsByTab.liability,
  ]);
  const [searchByTab, setSearchByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [sortKeyByTab, setSortKeyByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [sortDirectionByTab, setSortDirectionByTab] = useState<Record<LedgerTabKey, SortDirection>>({
    cash: "asc",
    credit: "asc",
    liability: "asc",
  });
  const [pageByTab, setPageByTab] = useState<Record<LedgerTabKey, number>>({
    cash: 1,
    credit: 1,
    liability: 1,
  });
  const [pageSizeByTab, setPageSizeByTab] = useState<Record<LedgerTabKey, number>>({
    cash: DEFAULT_GST_PAGE_SIZE,
    credit: DEFAULT_GST_PAGE_SIZE,
    liability: DEFAULT_GST_PAGE_SIZE,
  });
  const [logsOpenByTab, setLogsOpenByTab] = useState<Record<LedgerTabKey, boolean>>({
    cash: false,
    credit: false,
    liability: false,
  });
  const [sessionLogsByTab, setSessionLogsByTab] = useState<Record<LedgerTabKey, string[]>>({
    cash: [],
    credit: [],
    liability: [],
  });
  const [automationModeByTab, setAutomationModeByTab] = useState<Record<LedgerTabKey, AutomationMode>>({
    cash: "portal_window",
    credit: "portal_window",
    liability: "portal_window",
  });
  const [captchaSessionByTab, setCaptchaSessionByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [captchaImageByTab, setCaptchaImageByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [captchaInputByTab, setCaptchaInputByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [captchaGstinByTab, setCaptchaGstinByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [captchaBusyByTab, setCaptchaBusyByTab] = useState<Record<LedgerTabKey, boolean>>({
    cash: false,
    credit: false,
    liability: false,
  });
  const [captchaErrorByTab, setCaptchaErrorByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "",
    credit: "",
    liability: "",
  });
  const [captchaLogsByTab, setCaptchaLogsByTab] = useState<Record<LedgerTabKey, string[]>>({
    cash: [],
    credit: [],
    liability: [],
  });
  const [captchaUsernameStatusByTab, setCaptchaUsernameStatusByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "Unknown",
    credit: "Unknown",
    liability: "Unknown",
  });
  const [captchaPasswordStatusByTab, setCaptchaPasswordStatusByTab] = useState<Record<LedgerTabKey, string>>({
    cash: "Unknown",
    credit: "Unknown",
    liability: "Unknown",
  });
  const [liabilityFromFinancialYear, setLiabilityFromFinancialYear] = useState<string>("");
  const [liabilityFromMonth, setLiabilityFromMonth] = useState<string>(LIABILITY_MONTH_OPTIONS[0]);
  const [liabilityToFinancialYear, setLiabilityToFinancialYear] = useState<string>("");
  const [liabilityToMonth, setLiabilityToMonth] = useState<string>(LIABILITY_MONTH_OPTIONS[11]);
  const liabilityPeriodManuallySelectedRef = useRef(false);
  const [liabilityTransactionFilter, setLiabilityTransactionFilter] = useState<(typeof LIABILITY_TRANSACTION_FILTERS)[number]>("All");
  const [transactionFilterByTab, setTransactionFilterByTab] = useState<
    Record<LedgerTabKey, (typeof LIABILITY_TRANSACTION_FILTERS)[number]>
  >({
    cash: "All",
    credit: "All",
    liability: "All",
  });
  const [excelPreview, setExcelPreview] = useState<{
    open: boolean;
    title: string;
    headers: string[];
    rows: string[][];
    error: string;
  }>({
    open: false,
    title: "",
    headers: [],
    rows: [],
    error: "",
  });
  const [selectedLiabilityActionByReport, setSelectedLiabilityActionByReport] = useState<Record<string, LiabilityFileAction | "">>({});

  useEffect(() => {
    if (!liabilityFinancialYearOptions.length) {
      setLiabilityFromFinancialYear("");
      setLiabilityToFinancialYear("");
      return;
    }
    const fallback = preferredLiabilityFinancialYear || liabilityFinancialYearOptions[0];
    setLiabilityFromFinancialYear((prev) => (prev && liabilityFinancialYearOptions.includes(prev) ? prev : fallback));
    setLiabilityToFinancialYear((prev) => (prev && liabilityFinancialYearOptions.includes(prev) ? prev : fallback));
  }, [liabilityFinancialYearOptions, preferredLiabilityFinancialYear]);

  const normalizeLedgerRun = (raw: unknown): LedgerRun => {
    const row = isRecord(raw) ? raw : {};
    const rawType = toText(row.ledger_type, "").toLowerCase();
    const returnType = toText(row.return_type, "").toLowerCase();
    const inferredType = rawType || returnType;
    const ledgerType: LedgerTabKey = inferredType.includes("liability") ? "liability" : inferredType.includes("credit") ? "credit" : "cash";
    const messages = Array.isArray(row.messages) ? row.messages.map((item) => toText(item, "")).filter(Boolean) : [];
    return {
      id: toText(row.id, ""),
      status: normalizeRunStatus(row.status, "queued"),
      progress: Math.max(0, Math.min(100, toNumber(row.progress) ?? 0)),
      messages,
      error: toText(row.error, ""),
      ledger_type: ledgerType,
      from_date: toText(row.from_date, ""),
      to_date: toText(row.to_date, ""),
      from_financial_year: toText(row.from_financial_year, ""),
      from_month: toText(row.from_month, ""),
      to_financial_year: toText(row.to_financial_year, ""),
      to_month: toText(row.to_month, ""),
      financial_year: toText(row.financial_year, ""),
      ledger_row_count: Math.max(0, toInteger(row.ledger_row_count) ?? 0),
      ledger_pdf_file: toText(row.ledger_pdf_file, ""),
      ledger_excel_file: toText(row.ledger_excel_file, ""),
      ledger_period_label: toText(row.ledger_period_label, ""),
      ledger_period_text: toText(row.ledger_period_text, ""),
      ledger_metadata_file: toText(row.ledger_metadata_file, ""),
    };
  };

  const readSavedCredentials = (): GstPortalCredentials | null => {
    try {
      const raw = localStorage.getItem(GST_PORTAL_CREDENTIALS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<GstPortalCredentials>;
      const username = toText(parsed.username, "").trim();
      const password = toText(parsed.password, "");
      if (!username || !password) return null;
      return {
        username,
        password,
        updatedAt: toText(parsed.updatedAt, new Date().toISOString()),
      };
    } catch {
      return null;
    }
  };

  const normalizeServerCredentials = (raw: unknown): GstPortalCredentials | null => {
    const row = raw && typeof raw === "object" ? (raw as GstPortalCredentialsResponse) : null;
    if (!row) return null;
    const username = toText(row.username, "").trim();
    const password = toText(row.password, "");
    if (!username || !password) return null;
    return {
      username,
      password,
      updatedAt: toText(row.updated_at ?? row.updatedAt, new Date().toISOString()),
    };
  };

  const loadCredentials = async (): Promise<GstPortalCredentials | null> => {
    try {
      const response = await api.get<GstPortalCredentialsResponse>("/compliance/gst/automation/credentials");
      const normalized = normalizeServerCredentials(response.data);
      if (normalized?.username && normalized.password) {
        localStorage.setItem(GST_PORTAL_CREDENTIALS_KEY, JSON.stringify(normalized));
        return normalized;
      }
    } catch {
      // fallback to local cache
    }
    return readSavedCredentials();
  };

  const fetchLedgerRunData = useCallback(async (runId: string): Promise<LedgerRunDataPayload> => {
    const response = await api.get(`/compliance/gst/automation/ledgers/runs/${runId}/data`, {
      params: {
        include_all_users: 1,
      },
    });
    const payload = isRecord(response.data) ? response.data : {};
    const rows = toTableRows(payload.rows);
    const explicitColumns = Array.isArray(payload.columns) ? payload.columns.map((item) => toText(item, "").trim()).filter(Boolean) : [];
    const inferredColumns =
      explicitColumns.length > 0
        ? explicitColumns
        : rows.length > 0
          ? Object.keys(rows[0])
          : [];
    return {
      rows,
      columns: inferredColumns,
      pdfFile: toText(payload.pdf_file, ""),
      excelFile: toText(payload.excel_file, ""),
      periodLabel: toText(payload.period_label, ""),
      periodText: toText(payload.period_text, ""),
      rowCount: Math.max(rows.length, toInteger(payload.row_count) ?? 0),
    };
  }, []);

  const loadLedgerRunData = useCallback(
    async (tab: LedgerTabKey, runId: string) => {
      try {
        const { rows, columns, rowCount } = await fetchLedgerRunData(runId);
        setRowsByTab((prev) => ({ ...prev, [tab]: rows }));
        setColumnsByTab((prev) => ({ ...prev, [tab]: columns }));
        setPageByTab((prev) => ({ ...prev, [tab]: 1 }));
        setMessageByTab((prev) => ({
          ...prev,
          [tab]: rowCount
            ? `Loaded ${rowCount} rows for ${LEDGER_TAB_LABELS[tab]}.`
            : `No rows returned for ${LEDGER_TAB_LABELS[tab]}.`,
        }));
        return { rows, columns, rowCount };
      } catch (error: unknown) {
        setErrorByTab((prev) => ({ ...prev, [tab]: toErrorMessage(error, "Failed to load ledger data.") }));
        return null;
      }
    },
    [fetchLedgerRunData],
  );

  const loadSavedReportsForTab = useCallback(
    async (tab: LedgerTabKey): Promise<boolean> => {
      const normalizeCompletedRuns = (rawRuns: unknown[]): LedgerRun[] =>
        rawRuns
          .filter((raw): raw is JsonRecord => isRecord(raw))
          .filter((raw) => toText(raw.automation_kind, "").toLowerCase() === "ledgers")
          .map((raw) => normalizeLedgerRun(raw))
          .filter(
            (run) =>
              Boolean(run.id) &&
              toText(run.status, "").toLowerCase() === "completed" &&
              run.ledger_type === tab,
          );
      const dedupeRunsById = (runs: LedgerRun[]): LedgerRun[] => {
        const seen = new Set<string>();
        const unique: LedgerRun[] = [];
        for (const run of runs) {
          const key = toText(run.id, "").trim();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          unique.push(run);
        }
        return unique;
      };
      const dedupeReportsForTab = (items: LedgerSavedReport[]): LedgerSavedReport[] => {
        if (tab !== "liability") return items;
        const seen = new Set<string>();
        const unique: LedgerSavedReport[] = [];
        for (const report of items) {
          const fromFy = toText(report.run.from_financial_year, "").trim().toLowerCase();
          const fromMonth = toText(report.run.from_month, "").trim().toLowerCase();
          const toFy = toText(report.run.to_financial_year, "").trim().toLowerCase();
          const toMonth = toText(report.run.to_month, "").trim().toLowerCase();
          const periodLabel = toText(report.periodLabel || report.run.ledger_period_label, "").trim().toLowerCase();
          const periodText = normalizeLiabilityPeriodText(
            toText(report.periodText || report.run.ledger_period_text, "").trim(),
          ).toLowerCase();
          const rowCount = Math.max(report.rowCount || 0, report.rows.length || 0);
          const signature = [fromFy, fromMonth, toFy, toMonth, periodLabel, periodText, String(rowCount)].join("|");
          if (seen.has(signature)) continue;
          seen.add(signature);
          unique.push(report);
        }
        return unique;
      };

      try {
        const response = await api.get("/compliance/gst/automation/history", {
          params: {
            include_all_users: 1,
          },
        });
        const allHistoryRuns = Array.isArray(response.data) ? response.data : [];
        const completedRuns = dedupeRunsById(normalizeCompletedRuns(allHistoryRuns));

        if (!completedRuns.length) {
          // Keep previously loaded reports in memory when history temporarily
          // returns empty, so tables do not disappear between refreshes.
          setSavedReportsByTab((prev) => {
            if ((prev[tab] || []).length > 0) return prev;
            return { ...prev, [tab]: [] };
          });
          return false;
        }

        const reports: LedgerSavedReport[] = [];
        for (const run of completedRuns) {
          try {
            const { rows, columns, pdfFile, excelFile, periodLabel, periodText, rowCount } = await fetchLedgerRunData(run.id);
            reports.push({ run, rows, columns, pdfFile, excelFile, periodLabel, periodText, rowCount });
          } catch (error: unknown) {
            reports.push({
              run,
              rows: [],
              columns: [],
              pdfFile: "",
              excelFile: "",
              periodLabel: "",
              periodText: "",
              rowCount: 0,
              error: toErrorMessage(error, `Saved data not available for run ${run.id}.`),
            });
          }
        }
        const uniqueReports = dedupeReportsForTab(reports);

        setSavedReportsByTab((prev) => ({ ...prev, [tab]: uniqueReports }));
        const latestReport = uniqueReports[0];
        if (latestReport) {
          setRunByTab((prev) => {
            const activeRun = prev[tab];
            if (!activeRun || activeRun.status === "completed" || activeRun.status === "failed") {
              return { ...prev, [tab]: latestReport.run };
            }
            return prev;
          });
          if (latestReport.run.from_date) {
            setFromDateByTab((prev) => ({ ...prev, [tab]: latestReport.run.from_date }));
          }
          if (latestReport.run.to_date) {
            setToDateByTab((prev) => ({ ...prev, [tab]: latestReport.run.to_date }));
          }
          if (tab === "liability") {
            if (!liabilityPeriodManuallySelectedRef.current) {
              setLiabilityFromFinancialYear(latestReport.run.from_financial_year || preferredLiabilityFinancialYear || "");
              setLiabilityFromMonth(latestReport.run.from_month || LIABILITY_MONTH_OPTIONS[0]);
              setLiabilityToFinancialYear(latestReport.run.to_financial_year || preferredLiabilityFinancialYear || "");
              setLiabilityToMonth(latestReport.run.to_month || LIABILITY_MONTH_OPTIONS[11]);
            }
          }
          setRowsByTab((prev) => ({ ...prev, [tab]: latestReport.rows }));
          setColumnsByTab((prev) => ({ ...prev, [tab]: latestReport.columns }));
          setPageByTab((prev) => ({ ...prev, [tab]: 1 }));
        }
        setMessageByTab((prev) => ({
          ...prev,
          [tab]: `Loaded ${uniqueReports.length} saved report${uniqueReports.length === 1 ? "" : "s"} for ${LEDGER_TAB_LABELS[tab]} (selected scope, all saved users).`,
        }));
        return uniqueReports.length > 0;
      } catch (error: unknown) {
        setErrorByTab((prev) => ({ ...prev, [tab]: toErrorMessage(error, "Failed to load saved ledger reports.") }));
        return false;
      }
    },
    [fetchLedgerRunData, preferredLiabilityFinancialYear],
  );

  const appendCaptchaLogsForTab = useCallback((tab: LedgerTabKey, lines: unknown) => {
    const normalized = Array.isArray(lines)
      ? lines.map((item) => toText(item, "").trim()).filter(Boolean)
      : [];
    if (!normalized.length) return;
    setCaptchaLogsByTab((prev) => {
      const current = prev[tab] || [];
      const seen = new Set<string>(current);
      const merged = [...current];
      for (const line of normalized) {
        if (seen.has(line)) continue;
        seen.add(line);
        merged.push(line);
      }
      return { ...prev, [tab]: merged };
    });
  }, []);

  const resolveLedgerSubWorkflow = useCallback((tab: LedgerTabKey): string => {
    if (tab === "cash") return "electronic-cash-ledger";
    if (tab === "credit") return "electronic-credit-ledger";
    return "electronic-liability-register";
  }, []);

  const buildLedgerCaptchaPayload = useCallback(
    (tab: LedgerTabKey): Record<string, unknown> => {
      if (tab === "liability") {
        return {
          ledger_type: "liability",
          fromFinancialYear: liabilityFromFinancialYear,
          fromMonth: liabilityFromMonth,
          toFinancialYear: liabilityToFinancialYear,
          toMonth: liabilityToMonth,
          from_financial_year: liabilityFromFinancialYear,
          from_month: liabilityFromMonth,
          to_financial_year: liabilityToFinancialYear,
          to_month: liabilityToMonth,
        };
      }
      return {
        ledger_type: tab,
        from_date: fromDateByTab[tab],
        to_date: toDateByTab[tab],
      };
    },
    [
      fromDateByTab,
      toDateByTab,
      liabilityFromFinancialYear,
      liabilityFromMonth,
      liabilityToFinancialYear,
      liabilityToMonth,
    ],
  );

  const startLedgerCaptchaSession = useCallback(
    async (tab: LedgerTabKey) => {
      const selectedCompanyIdRaw = localStorage.getItem("selected_company_id");
      const selectedCompanyId = selectedCompanyIdRaw ? Number(selectedCompanyIdRaw) : null;
      setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: true }));
      setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaLogsByTab((prev) => ({
        ...prev,
        [tab]: ["Preparing GST login session", "Filling saved username and password"],
      }));
      try {
        const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/start-captcha", {
          clientId: Number.isInteger(selectedCompanyId) && (selectedCompanyId || 0) > 0 ? selectedCompanyId : undefined,
          workflow: "ledgers",
          subWorkflow: resolveLedgerSubWorkflow(tab),
        });
        const nextSessionId = toText(response.data?.sessionId, "");
        if (!nextSessionId) throw new Error("Captcha session was not created.");
        setCaptchaSessionByTab((prev) => ({ ...prev, [tab]: nextSessionId }));
        setCaptchaImageByTab((prev) => ({ ...prev, [tab]: toText(response.data?.captchaImage, "") }));
        setCaptchaGstinByTab((prev) => ({ ...prev, [tab]: toText(response.data?.gstin, "") }));
        setCaptchaUsernameStatusByTab((prev) => ({ ...prev, [tab]: toText(response.data?.usernameStatus, "Unknown") }));
        setCaptchaPasswordStatusByTab((prev) => ({ ...prev, [tab]: toText(response.data?.passwordStatus, "Unknown") }));
        appendCaptchaLogsForTab(tab, response.data?.messages);
        const nextError = toText(response.data?.error, "");
        if (nextError) {
          setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: nextError }));
          setErrorByTab((prev) => ({ ...prev, [tab]: nextError }));
        } else {
          setMessageByTab((prev) => ({ ...prev, [tab]: "Captcha loaded. Enter captcha and click GO." }));
        }
      } catch (error: unknown) {
        const message = toErrorMessage(error, "Failed to load GST captcha.");
        setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: message }));
        setErrorByTab((prev) => ({ ...prev, [tab]: message }));
      } finally {
        setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: false }));
      }
    },
    [appendCaptchaLogsForTab, resolveLedgerSubWorkflow],
  );

  const refreshLedgerCaptchaSession = useCallback(
    async (tab: LedgerTabKey) => {
      const sessionId = captchaSessionByTab[tab];
      if (!sessionId) {
        await startLedgerCaptchaSession(tab);
        return;
      }
      setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: true }));
      setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: "" }));
      try {
        const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/refresh-captcha", { sessionId });
        const nextImage = toText(response.data?.captchaImage, "");
        if (nextImage) {
          setCaptchaImageByTab((prev) => ({ ...prev, [tab]: nextImage }));
        }
        setCaptchaInputByTab((prev) => ({ ...prev, [tab]: "" }));
        appendCaptchaLogsForTab(tab, ["Captcha refreshed", ...(Array.isArray(response.data?.messages) ? response.data?.messages : [])]);
      } catch (error: unknown) {
        const message = toErrorMessage(error, "Failed to refresh GST captcha.");
        setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: message }));
        setErrorByTab((prev) => ({ ...prev, [tab]: message }));
      } finally {
        setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: false }));
      }
    },
    [appendCaptchaLogsForTab, captchaSessionByTab, startLedgerCaptchaSession],
  );

  const cancelLedgerCaptchaSession = useCallback(async (tab: LedgerTabKey) => {
    const sessionId = captchaSessionByTab[tab];
    if (!sessionId) return;
    setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: true }));
    try {
      await api.post("/compliance/gst/session/cancel", { sessionId });
    } catch {
      // Best-effort cancellation.
    } finally {
      setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: false }));
      setCaptchaSessionByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaImageByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaInputByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaGstinByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaLogsByTab((prev) => ({ ...prev, [tab]: [] }));
      setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaUsernameStatusByTab((prev) => ({ ...prev, [tab]: "Unknown" }));
      setCaptchaPasswordStatusByTab((prev) => ({ ...prev, [tab]: "Unknown" }));
    }
  }, [captchaSessionByTab]);

  const startLedgerAutomation = async (tab: LedgerTabKey) => {
    const fromDate = fromDateByTab[tab];
    const toDate = toDateByTab[tab];
    if (tab !== "liability") {
      if (!fromDate || !toDate) {
        setErrorByTab((prev) => ({ ...prev, [tab]: "Select From Date and To Date." }));
        return;
      }
      if (fromDate > toDate) {
        setErrorByTab((prev) => ({ ...prev, [tab]: "From Date cannot be greater than To Date." }));
        return;
      }
    } else {
      if (!liabilityFinancialYearOptions.length) {
        setErrorByTab((prev) => ({ ...prev, [tab]: "No financial years are configured for the selected workspace/company." }));
        return;
      }
      if (!liabilityFromFinancialYear || !liabilityFromMonth || !liabilityToFinancialYear || !liabilityToMonth) {
        setErrorByTab((prev) => ({ ...prev, [tab]: "Financial Year and Month are mandatory for From and To period." }));
        return;
      }
      const monthOrder = new Map(LIABILITY_MONTH_OPTIONS.map((month, idx) => [month.toLowerCase(), idx]));
      const parseFyStart = (value: string) => {
        const match = /(\d{4})/.exec(value || "");
        return match ? Number(match[1]) : Number.NaN;
      };
      const fromYear = parseFyStart(liabilityFromFinancialYear);
      const toYear = parseFyStart(liabilityToFinancialYear);
      const fromMonthIndex = monthOrder.get(liabilityFromMonth.toLowerCase()) ?? -1;
      const toMonthIndex = monthOrder.get(liabilityToMonth.toLowerCase()) ?? -1;
      if (!Number.isFinite(fromYear) || !Number.isFinite(toYear) || fromMonthIndex < 0 || toMonthIndex < 0) {
        setErrorByTab((prev) => ({ ...prev, [tab]: "Invalid period selected." }));
        return;
      }
      const fromKey = fromYear * 12 + fromMonthIndex;
      const toKey = toYear * 12 + toMonthIndex;
      if (fromKey > toKey) {
        setErrorByTab((prev) => ({ ...prev, [tab]: "From period should not be after To period." }));
        return;
      }
    }

    if (automationModeByTab[tab] === "in_app_captcha") {
      const sessionId = captchaSessionByTab[tab];
      if (!sessionId) {
        await startLedgerCaptchaSession(tab);
        return;
      }
      const captchaValue = toText(captchaInputByTab[tab], "").trim();
      if (!captchaValue) {
        const message = "Enter GST captcha.";
        setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: message }));
        setErrorByTab((prev) => ({ ...prev, [tab]: message }));
        return;
      }
      setRunningByTab((prev) => ({ ...prev, [tab]: true }));
      setErrorByTab((prev) => ({ ...prev, [tab]: "" }));
      setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: true }));
      setMessageByTab((prev) => ({ ...prev, [tab]: "Submitting captcha..." }));
      appendCaptchaLogsForTab(tab, ["Submitting captcha", "Running selected workflow"]);
      try {
        const selectedCompanyIdRaw = localStorage.getItem("selected_company_id");
        const selectedCompanyId = selectedCompanyIdRaw ? Number(selectedCompanyIdRaw) : null;
        const submitResponse = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/submit-captcha-and-run", {
          sessionId,
          clientId: Number.isInteger(selectedCompanyId) && (selectedCompanyId || 0) > 0 ? selectedCompanyId : undefined,
          captcha: captchaValue,
          workflow: "ledgers",
          subWorkflow: resolveLedgerSubWorkflow(tab),
          payload: buildLedgerCaptchaPayload(tab),
        });
        appendCaptchaLogsForTab(tab, submitResponse.data?.messages);
        const invalidCaptcha = Boolean(submitResponse.data?.captchaInvalid);
        if (invalidCaptcha || submitResponse.data?.success === false) {
          const nextImage = toText(submitResponse.data?.captchaImage, "");
          if (nextImage) {
            setCaptchaImageByTab((prev) => ({ ...prev, [tab]: nextImage }));
          }
          const message = toText(submitResponse.data?.message, "Invalid captcha. Please refresh captcha and try again.");
          setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: message }));
          setErrorByTab((prev) => ({ ...prev, [tab]: message }));
          setRunningByTab((prev) => ({ ...prev, [tab]: false }));
          return;
        }
        const runId = toText(submitResponse.data?.runId, "");
        if (!runId) {
          throw new Error("Workflow did not return run id.");
        }
        const runResponse = await api.get(`/compliance/gst/automation/ledgers/runs/${runId}`);
        const run = normalizeLedgerRun(runResponse.data);
        setRunByTab((prev) => ({ ...prev, [tab]: run }));
        const runFinancialYear = normalizeFinancialYearLabel(run.financial_year) || deriveFinancialYearFromRange(run.from_date, run.to_date) || "-";
        const runContextLogs =
          tab === "liability"
            ? [
                `From: ${run.from_month || liabilityFromMonth} ${run.from_financial_year || liabilityFromFinancialYear}`,
                `To: ${run.to_month || liabilityToMonth} ${run.to_financial_year || liabilityToFinancialYear}`,
                "Running selected workflow",
              ]
            : [
                `Financial Year: ${runFinancialYear}`,
                `From Date: ${formatDateLabel(run.from_date || fromDateByTab[tab])}`,
                `To Date: ${formatDateLabel(run.to_date || toDateByTab[tab])}`,
              ];
        setSessionLogsByTab((prev) => ({ ...prev, [tab]: [...runContextLogs, ...run.messages] }));
        setCaptchaErrorByTab((prev) => ({ ...prev, [tab]: "" }));
        setCaptchaInputByTab((prev) => ({ ...prev, [tab]: "" }));
        setCaptchaSessionByTab((prev) => ({ ...prev, [tab]: "" }));
      } catch (error: unknown) {
        setRunningByTab((prev) => ({ ...prev, [tab]: false }));
        setErrorByTab((prev) => ({ ...prev, [tab]: toErrorMessage(error, "Failed to submit captcha and start workflow.") }));
      } finally {
        setCaptchaBusyByTab((prev) => ({ ...prev, [tab]: false }));
      }
      return;
    }

    setRunningByTab((prev) => ({ ...prev, [tab]: true }));
    setErrorByTab((prev) => ({ ...prev, [tab]: "" }));
    setMessageByTab((prev) => ({ ...prev, [tab]: "Opening GST portal..." }));
    const requestedFinancialYear = deriveFinancialYearFromRange(fromDate, toDate) || "-";
    const requestedContextLogs = [
      tab === "liability"
        ? `From: ${liabilityFromMonth} ${liabilityFromFinancialYear}`
        : `Financial Year: ${requestedFinancialYear}`,
      tab === "liability"
        ? `To: ${liabilityToMonth} ${liabilityToFinancialYear}`
        : `From Date: ${formatDateLabel(fromDate)}`,
      tab === "liability" ? "Opening GST portal" : `To Date: ${formatDateLabel(toDate)}`,
      tab === "liability" ? "Filling login credentials" : "Starting ledger automation...",
    ];
    setSessionLogsByTab((prev) => ({ ...prev, [tab]: requestedContextLogs }));

    try {
      let runPayload: unknown;
      if (tab === "liability") {
        const response = await api.post(`/compliance/gst/ledgers/electronic-liability-register/fetch`, {
          clientId: "",
          fromFinancialYear: liabilityFromFinancialYear,
          fromMonth: liabilityFromMonth,
          toFinancialYear: liabilityToFinancialYear,
          toMonth: liabilityToMonth,
        });
        const starter = isRecord(response.data) ? response.data : {};
        const runId = toText(starter.runId, "").trim();
        if (!runId) {
          throw new Error("Liability fetch runId missing from server response.");
        }
        const runResponse = await api.get(`/compliance/gst/ledgers/electronic-liability-register/runs/${runId}`);
        runPayload = runResponse.data;
      } else {
        const response = await api.post(`/compliance/gst/automation/ledgers/fetch`, {
          ledger_type: tab,
          from_date: fromDate,
          to_date: toDate,
          username: "",
          password: "",
          gstin: "",
          company_name: "",
        });
        runPayload = response.data;
      }
      const run = normalizeLedgerRun(runPayload);
      setRunByTab((prev) => ({ ...prev, [tab]: run }));
      const runFinancialYear = normalizeFinancialYearLabel(run.financial_year) || requestedFinancialYear;
      const runContextLogs = [
        tab === "liability"
          ? `From: ${run.from_month || liabilityFromMonth} ${run.from_financial_year || liabilityFromFinancialYear}`
          : `Financial Year: ${runFinancialYear}`,
        tab === "liability"
          ? `To: ${run.to_month || liabilityToMonth} ${run.to_financial_year || liabilityToFinancialYear}`
          : `From Date: ${formatDateLabel(run.from_date || fromDate)}`,
        tab === "liability"
          ? "Waiting for captcha/manual login"
          : `To Date: ${formatDateLabel(run.to_date || toDate)}`,
      ];
      setSessionLogsByTab((prev) => ({ ...prev, [tab]: [...runContextLogs, ...run.messages] }));
    } catch (error: unknown) {
      setRunningByTab((prev) => ({ ...prev, [tab]: false }));
      setErrorByTab((prev) => ({ ...prev, [tab]: toErrorMessage(error, "Failed to start ledger automation.") }));
      setSessionLogsByTab((prev) => ({ ...prev, [tab]: [] }));
    }
  };

  const clearLedgerScopeState = useCallback(() => {
    liabilityPeriodManuallySelectedRef.current = false;
    setRunByTab({ cash: null, credit: null, liability: null });
    setRunningByTab({ cash: false, credit: false, liability: false });
    setMessageByTab({ cash: "", credit: "", liability: "" });
    setErrorByTab({ cash: "", credit: "", liability: "" });
    setRowsByTab({ cash: [], credit: [], liability: [] });
    setColumnsByTab({ cash: [], credit: [], liability: [] });
    setSavedReportsByTab({ cash: [], credit: [], liability: [] });
    setSessionLogsByTab({ cash: [], credit: [], liability: [] });
    setCaptchaSessionByTab({ cash: "", credit: "", liability: "" });
    setCaptchaImageByTab({ cash: "", credit: "", liability: "" });
    setCaptchaInputByTab({ cash: "", credit: "", liability: "" });
    setCaptchaGstinByTab({ cash: "", credit: "", liability: "" });
    setCaptchaBusyByTab({ cash: false, credit: false, liability: false });
    setCaptchaErrorByTab({ cash: "", credit: "", liability: "" });
    setCaptchaLogsByTab({ cash: [], credit: [], liability: [] });
    setCaptchaUsernameStatusByTab({ cash: "Unknown", credit: "Unknown", liability: "Unknown" });
    setCaptchaPasswordStatusByTab({ cash: "Unknown", credit: "Unknown", liability: "Unknown" });
    setPageByTab({ cash: 1, credit: 1, liability: 1 });
    setTransactionFilterByTab({ cash: "All", credit: "All", liability: "All" });
    setSelectedLiabilityActionByReport({});
  }, []);

  const restoreSavedReports = useCallback(async () => {
    clearLedgerScopeState();
    await loadSavedReportsForTab("cash");
    await loadSavedReportsForTab("credit");
    await loadSavedReportsForTab("liability");
  }, [clearLedgerScopeState, loadSavedReportsForTab]);

  useEffect(() => {
    const tabsNeedingPoll = (["cash", "credit", "liability"] as LedgerTabKey[]).filter((tab) => {
      const run = runByTab[tab];
      return Boolean(run?.id && run.status !== "completed" && run.status !== "failed");
    });
    if (!tabsNeedingPoll.length) return;

    const timers = tabsNeedingPoll.map((tab) =>
      window.setInterval(async () => {
        const run = runByTab[tab];
        if (!run?.id) return;
        try {
          const response = await api.get(`/compliance/gst/automation/ledgers/runs/${run.id}`);
          const nextRun = normalizeLedgerRun(response.data);
          setRunByTab((prev) => ({ ...prev, [tab]: nextRun }));
          const pollFinancialYear = normalizeFinancialYearLabel(nextRun.financial_year) || deriveFinancialYearFromRange(nextRun.from_date, nextRun.to_date) || "-";
          const pollContextLogs = [
            `Financial Year: ${pollFinancialYear}`,
            `From Date: ${formatDateLabel(nextRun.from_date)}`,
            `To Date: ${formatDateLabel(nextRun.to_date)}`,
          ];
          if (nextRun.status === "completed") {
            setRunningByTab((prev) => ({ ...prev, [tab]: false }));
            setMessageByTab((prev) => ({ ...prev, [tab]: "Ledger automation completed. Loading table data..." }));
            setSessionLogsByTab((prev) => ({ ...prev, [tab]: [] }));
            const restored = await loadSavedReportsForTab(tab);
            if (!restored && nextRun.id) {
              await loadLedgerRunData(tab, nextRun.id);
            }
          } else if (nextRun.status === "failed") {
            setRunningByTab((prev) => ({ ...prev, [tab]: false }));
            setErrorByTab((prev) => ({ ...prev, [tab]: nextRun.error || "Ledger automation failed." }));
            setSessionLogsByTab((prev) => ({ ...prev, [tab]: [...pollContextLogs, ...nextRun.messages] }));
          } else {
            setSessionLogsByTab((prev) => ({ ...prev, [tab]: [...pollContextLogs, ...nextRun.messages] }));
            const latestMessage = nextRun.messages[nextRun.messages.length - 1] || "";
            if (latestMessage) {
              setMessageByTab((prev) => ({ ...prev, [tab]: latestMessage }));
            }
          }
        } catch (error: unknown) {
          const errorMessage = toErrorMessage(error, "Failed to fetch ledger automation status.");
          setRunByTab((prev) => {
            const currentRun = prev[tab];
            if (!currentRun) return prev;
            return {
              ...prev,
              [tab]: {
                ...currentRun,
                status: "failed",
                progress: 100,
                error: errorMessage,
              },
            };
          });
          setRunningByTab((prev) => ({ ...prev, [tab]: false }));
          setErrorByTab((prev) => ({ ...prev, [tab]: errorMessage }));
        }
      }, 3000),
    );

    return () => {
      timers.forEach((timer) => window.clearInterval(timer));
    };
  }, [
    runByTab.cash?.id,
    runByTab.cash?.status,
    runByTab.credit?.id,
    runByTab.credit?.status,
    runByTab.liability?.id,
    runByTab.liability?.status,
    loadSavedReportsForTab,
    loadLedgerRunData,
  ]);

  useEffect(() => {
    void restoreSavedReports();
  }, [restoreSavedReports]);

  useEffect(() => {
    const handleCompanyChange = () => {
      void restoreSavedReports();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    };
  }, [restoreSavedReports]);

  useEffect(() => {
    (["cash", "credit", "liability"] as LedgerTabKey[]).forEach((tab) => {
      if (automationModeByTab[tab] === "in_app_captcha") return;
      if (!captchaSessionByTab[tab]) return;
      void cancelLedgerCaptchaSession(tab);
    });
  }, [
    automationModeByTab.cash,
    automationModeByTab.credit,
    automationModeByTab.liability,
    captchaSessionByTab.cash,
    captchaSessionByTab.credit,
    captchaSessionByTab.liability,
  ]);

  const savedReports = savedReportsByTab[activeTab];
  const latestSavedReport = savedReports[0] ?? null;
  const rows = latestSavedReport?.rows ?? rowsByTab[activeTab];
  const columns = latestSavedReport?.columns ?? columnsByTab[activeTab];
  const ledgerView = useMemo(() => buildLedgerTableView(activeTab, columns, rows), [activeTab, columns, rows]);
  const tableRows =
    activeTab === "liability" ? normalizeLiabilityRowsForDisplay(ledgerView.rows) : ledgerView.rows;
  const tableColumns = ledgerView.columns;
  const tableLabels = ledgerView.labels;
  const groupedCashHeader = ledgerView.groupedCashHeader;
  const groupedLiabilityHeader = ledgerView.groupedLiabilityHeader;
  const normalizeLedgerKey = useCallback((value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, ""), []);
  const parseTransactionTypeValue = useCallback((value: unknown): string => {
    const raw = toText(value, "").trim().toLowerCase();
    if (!raw) return "";
    if (/\bdebit\b/.test(raw) || /\bdr\b/.test(raw) || /^d$/.test(raw)) return "debit";
    if (/\bcredit\b/.test(raw) || /\bcr\b/.test(raw) || /^c$/.test(raw)) return "credit";
    return raw;
  }, []);
  const getReferenceNoText = useCallback((row: TableRow): string => {
    return toText(
      row["liability_reference_no"] ??
      row["reference_no"] ??
      row["Reference No."] ??
      row["Reference No"] ??
      row["Reference number"] ??
      row["Reference Number"] ??
      null,
      "",
    )
      .trim()
      .toLowerCase();
  }, []);
  const getTransactionTypeText = useCallback((row: TableRow): string => {
    const directValue =
      row["liability_transaction_type"] ??
      row["transaction_type"] ??
      row["Transaction Type (Debit/Credit)"] ??
      row["Transaction Type Debit/Credit"] ??
      row["Transaction Type"] ??
      null;
    const parsedDirect = parseTransactionTypeValue(directValue);
    if (parsedDirect) return parsedDirect;

    const candidateKeys = new Set([
      "transactiontype",
      "transactiontypedebitcredit",
      "transactiontypecreditdebit",
      "drcr",
      "crdr",
      "debitcredit",
      "creditdebit",
      "entrytype",
      "typeoftransaction",
      "transfertype",
    ]);
    for (const [key, value] of Object.entries(row)) {
      const normalizedKey = normalizeLedgerKey(key);
      if (
        candidateKeys.has(normalizedKey) ||
        normalizedKey.includes("transactiontype") ||
        normalizedKey.includes("debitcredit") ||
        normalizedKey.includes("creditdebit") ||
        normalizedKey.includes("drcr") ||
        normalizedKey.includes("crdr")
      ) {
        const parsed = parseTransactionTypeValue(value);
        if (parsed) return parsed;
      }
    }
    return "";
  }, [normalizeLedgerKey, parseTransactionTypeValue]);
  const rawSearchText = searchByTab[activeTab].trim();
  const normalizedReportSearchText = rawSearchText.replace(/\s+/g, " ");
  const reportSearchMatch =
    activeTab === "liability"
      ? null
      : /^report\s*#?\s*(\d+)$/i.exec(normalizedReportSearchText) || /^r\s*(\d+)$/i.exec(normalizedReportSearchText);
  const reportSearchNumber = reportSearchMatch ? Number(reportSearchMatch[1]) : null;
  const reportSearchIndex =
    reportSearchNumber !== null && Number.isInteger(reportSearchNumber) && reportSearchNumber > 0 ? reportSearchNumber - 1 : null;
  const isReportSelectorSearch = activeTab !== "liability" && reportSearchIndex !== null;
  const searchText = isReportSelectorSearch ? "" : rawSearchText.toLowerCase();
  const sortKey = sortKeyByTab[activeTab];
  const sortDirection = sortDirectionByTab[activeTab];
  const page = pageByTab[activeTab];
  const pageSize = pageSizeByTab[activeTab];
  const run = runByTab[activeTab];
  const isRunning = runningByTab[activeTab];
  const activeAutomationMode = automationModeByTab[activeTab];
  const activeCaptchaSessionId = captchaSessionByTab[activeTab];
  const activeCaptchaImage = captchaImageByTab[activeTab];
  const activeCaptchaInput = captchaInputByTab[activeTab];
  const activeCaptchaGstin = captchaGstinByTab[activeTab];
  const activeCaptchaBusy = captchaBusyByTab[activeTab];
  const activeCaptchaError = captchaErrorByTab[activeTab];
  const activeCaptchaLogs = captchaLogsByTab[activeTab];
  const activeCaptchaUsernameStatus = captchaUsernameStatusByTab[activeTab];
  const activeCaptchaPasswordStatus = captchaPasswordStatusByTab[activeTab];
  const isLogsOpen = logsOpenByTab[activeTab];
  const activeSessionLogs = sessionLogsByTab[activeTab];
  const visibleSavedReports = useMemo(() => {
    if (reportSearchIndex === null) {
      return savedReports.map((report, index) => ({ report, originalIndex: index }));
    }
    if (reportSearchIndex < 0 || reportSearchIndex >= savedReports.length) {
      return [] as Array<{ report: LedgerSavedReport; originalIndex: number }>;
    }
    return [{ report: savedReports[reportSearchIndex], originalIndex: reportSearchIndex }];
  }, [savedReports, reportSearchIndex]);
  const reportSearchNotFound = isReportSelectorSearch && visibleSavedReports.length === 0;
  const financialYearByTab = useMemo<Record<LedgerTabKey, string>>(() => {
    const resolveForTab = (tab: LedgerTabKey): string => {
      if (tab === "liability") {
        const fromToken = `${liabilityFromFinancialYear} ${liabilityFromMonth}`.trim();
        const toToken = `${liabilityToFinancialYear} ${liabilityToMonth}`.trim();
        return fromToken && toToken ? `${fromToken} to ${toToken}` : fromToken || toToken || "-";
      }
      const runFinancialYear = normalizeFinancialYearLabel(toText(runByTab[tab]?.financial_year ?? "", ""));
      if (runFinancialYear) return runFinancialYear;
      return deriveFinancialYearFromRange(fromDateByTab[tab], toDateByTab[tab]);
    };
    return {
      cash: resolveForTab("cash"),
      credit: resolveForTab("credit"),
      liability: resolveForTab("liability"),
    };
  }, [
    runByTab.cash?.financial_year,
    runByTab.credit?.financial_year,
    runByTab.liability?.financial_year,
    fromDateByTab.cash,
    fromDateByTab.credit,
    fromDateByTab.liability,
    toDateByTab.cash,
    toDateByTab.credit,
    toDateByTab.liability,
    liabilityFromFinancialYear,
    liabilityFromMonth,
    liabilityToFinancialYear,
    liabilityToMonth,
  ]);

  const filteredRows = useMemo(() => {
    if (activeTab === "liability") {
      let next = tableRows;
      if (searchText) {
        next = next.filter((row) => getReferenceNoText(row).includes(searchText));
      }
      if (liabilityTransactionFilter !== "All") {
        next = next.filter((row) => getTransactionTypeText(row).includes(liabilityTransactionFilter.toLowerCase()));
      }
      return next;
    }
    let next = tableRows;
    if (searchText) {
      next = next.filter((row) => getReferenceNoText(row).includes(searchText));
    }
    const txFilter = transactionFilterByTab[activeTab];
    if (txFilter !== "All") {
      next = next.filter((row) => {
        const txText = getTransactionTypeText(row);
        if (!txText) return true;
        return txText.includes(txFilter.toLowerCase());
      });
    }
    return next;
  }, [
    tableRows,
    searchText,
    activeTab,
    liabilityTransactionFilter,
    transactionFilterByTab,
    getReferenceNoText,
    getTransactionTypeText,
  ]);

  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;
    const next = [...filteredRows];
    next.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const an = toNumber(av);
      const bn = toNumber(bv);
      if (an !== null && bn !== null) {
        return sortDirection === "asc" ? an - bn : bn - an;
      }
      const as = toText(av, "").toLowerCase();
      const bs = toText(bv, "").toLowerCase();
      if (as === bs) return 0;
      return sortDirection === "asc" ? (as > bs ? 1 : -1) : (as > bs ? -1 : 1);
    });
    return next;
  }, [filteredRows, sortKey, sortDirection]);

  const totalPages = totalPagesFor(sortedRows.length, pageSize);
  const safePage = Math.min(page, totalPages);
  useEffect(() => {
    if (safePage !== page) {
      setPageByTab((prev) => ({ ...prev, [activeTab]: safePage }));
    }
  }, [safePage, page, activeTab]);

  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [safePage, pageSize, sortedRows]);
  const liabilityPeriodTextRaw =
    toText(latestSavedReport?.periodText ?? null, "").trim()
    || toText(run?.ledger_period_text ?? null, "").trim()
    || "";
  const liabilityPeriodText = normalizeLiabilityPeriodText(liabilityPeriodTextRaw);
  const liabilityPeriodLabel =
    toText(latestSavedReport?.periodLabel ?? null, "").trim()
    || toText(run?.ledger_period_label ?? null, "").trim()
    || "";
  const liabilityReportYearLabel = useMemo(() => {
    const runFromFy = toText(latestSavedReport?.run.from_financial_year ?? run?.from_financial_year ?? null, "").trim();
    const runToFy = toText(latestSavedReport?.run.to_financial_year ?? run?.to_financial_year ?? null, "").trim();
    const fromFy = liabilityFromFinancialYear || runFromFy;
    const toFy = liabilityToFinancialYear || runToFy;
    if (fromFy && toFy) return fromFy === toFy ? fromFy : `${fromFy} to ${toFy}`;
    return fromFy || toFy || "-";
  }, [
    latestSavedReport?.run.from_financial_year,
    latestSavedReport?.run.to_financial_year,
    run?.from_financial_year,
    run?.to_financial_year,
    liabilityFromFinancialYear,
    liabilityToFinancialYear,
  ]);
  const liabilityPdfPath = toText(latestSavedReport?.pdfFile ?? null, "").trim() || toText(run?.ledger_pdf_file ?? null, "").trim();
  const liabilityExcelPath = toText(latestSavedReport?.excelFile ?? null, "").trim() || toText(run?.ledger_excel_file ?? null, "").trim();
  const liabilityPdfUnavailable = !liabilityPdfPath;
  const liabilityFilesUnavailable = !liabilityPdfPath && !liabilityExcelPath;
  const liabilityTotals = useMemo(() => {
    return buildLiabilityLedgerTotals(sortedRows);
  }, [sortedRows]);

  const handleSort = (column: string) => {
    if (sortKey === column) {
      setSortDirectionByTab((prev) => ({ ...prev, [activeTab]: prev[activeTab] === "asc" ? "desc" : "asc" }));
      return;
    }
    setSortKeyByTab((prev) => ({ ...prev, [activeTab]: column }));
    setSortDirectionByTab((prev) => ({ ...prev, [activeTab]: "asc" }));
  };

  const fileNameFromPath = (value: string) => {
    const normalized = toText(value, "");
    const parts = normalized.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || "download.bin";
  };

  const viewAutomationFile = async (filePath: string) => {
    const trimmed = toText(filePath, "").trim();
    if (!trimmed) return;
    try {
      const normalizedName = fileNameFromPath(trimmed).toLowerCase();
      const isExcelFile = normalizedName.endsWith(".xlsx") || normalizedName.endsWith(".xls") || normalizedName.endsWith(".csv");
      if (isExcelFile) {
        setExcelPreview({ open: false, title: "", headers: [], rows: [], error: "" });
        let opened = false;
        try {
          await api.post(`/compliance/gst/automation/files/open`, null, {
            params: { file_path: trimmed },
          });
          opened = true;
        } catch {
          opened = false;
        }
        if (!opened) {
          const normalizedPath = trimmed.replace(/\\/g, "/");
          const localFileUri = `file://${/^[a-zA-Z]:\//.test(normalizedPath) ? "/" : ""}${encodeURI(normalizedPath)}`;
          const excelProtocolUri = `ms-excel:ofe|u|${localFileUri}`;
          try {
            window.location.href = excelProtocolUri;
            opened = true;
          } catch {
            opened = false;
          }
        }
        if (!opened) {
          throw new Error("Unable to open Excel file automatically. Please use Download Excel.");
        }
        setMessageByTab((prev) => ({ ...prev, [activeTab]: `Opening Excel: ${fileNameFromPath(trimmed)}` }));
        return;
      }

      const previewWindow = window.open("", "_blank");
      if (previewWindow) {
        previewWindow.document.title = "Opening report...";
        previewWindow.document.body.innerHTML = "<p style='font-family: sans-serif; padding: 16px;'>Loading report...</p>";
      }
      const response = await api.get(`/compliance/gst/automation/files`, {
        params: { file_path: trimmed, disposition: "inline" },
        responseType: "blob",
      });
      const contentType = (response.headers as Record<string, string>)["content-type"] || "application/octet-stream";
      const blob = new Blob([response.data], { type: contentType });
      const objectUrl = URL.createObjectURL(blob);
      if (previewWindow) {
        previewWindow.location.href = objectUrl;
      } else {
        window.open(objectUrl, "_blank", "noopener,noreferrer");
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 120000);
    } catch (error: unknown) {
      setErrorByTab((prev) => ({ ...prev, [activeTab]: toErrorMessage(error, "Unable to open file.") }));
    }
  };

  const downloadAutomationFile = async (filePath: string) => {
    const trimmed = toText(filePath, "").trim();
    if (!trimmed) return;
    try {
      const response = await api.get(`/compliance/gst/automation/files`, {
        params: { file_path: trimmed },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        fileNameFromPath(trimmed),
      );
      const contentType = (response.headers as Record<string, string>)["content-type"] || "application/octet-stream";
      downloadBlob(response.data, filename, contentType);
    } catch (error: unknown) {
      setErrorByTab((prev) => ({ ...prev, [activeTab]: toErrorMessage(error, "Unable to download file.") }));
    }
  };

  const getLiabilityActionButtonClass = (reportKey: string, action: LiabilityFileAction) => {
    const isActive = selectedLiabilityActionByReport[reportKey] === action;
    return `h-8 px-3 rounded-lg border text-xs transition disabled:opacity-50 ${
      isActive
        ? "border-primary-500 bg-primary-600 text-white hover:bg-primary-700"
        : "border-slate-200 text-slate-700 hover:bg-slate-50"
    }`;
  };

  const handleLiabilityFileAction = async (
    reportKey: string,
    action: LiabilityFileAction,
    filePath: string,
  ) => {
    const trimmed = toText(filePath, "").trim();
    if (!trimmed) {
      setErrorByTab((prev) => ({ ...prev, [activeTab]: "Selected report file is not available." }));
      return;
    }
    setSelectedLiabilityActionByReport((prev) => ({ ...prev, [reportKey]: action }));
    if (action === "view_pdf" || action === "view_excel") {
      await viewAutomationFile(trimmed);
      return;
    }
    await downloadAutomationFile(trimmed);
  };

  const refreshTable = async () => {
    const currentRun = runByTab[activeTab];
    if (currentRun?.id && currentRun.status !== "completed" && currentRun.status !== "failed") {
      await loadLedgerRunData(activeTab, currentRun.id);
      return;
    }
    const restored = await loadSavedReportsForTab(activeTab);
    if (!restored && currentRun?.id) {
      const directLoaded = await loadLedgerRunData(activeTab, currentRun.id);
      if (directLoaded) return;
    }
    if (!restored) {
      setMessageByTab((prev) => ({
        ...prev,
        [activeTab]: `No saved ${LEDGER_TAB_LABELS[activeTab]} found. Click GO to fetch data.`,
      }));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Section title="Ledgers" subtitle="GST portal styled ledger automation and data view.">
        <div className="space-y-4">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {(["cash", "credit", "liability"] as LedgerTabKey[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`shrink-0 min-w-[280px] rounded-lg border px-4 py-3 text-left transition ${
                  activeTab === tab
                    ? "bg-primary-50 border-primary-500 text-primary-800"
                    : "border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <p className="text-sm font-semibold whitespace-nowrap">{LEDGER_TAB_LABELS[tab]}</p>
              </button>
            ))}
          </div>

          {activeTab === "liability" ? (
            <div className="space-y-3">
              {ledgerContextLoading ? <p className="text-xs text-slate-500">Loading financial years from workspace...</p> : null}
              {!ledgerContextLoading && !liabilityFinancialYearOptions.length ? (
                <p className="text-xs text-amber-700">No financial years found in selected workspace/company settings.</p>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-slate-700 mb-2">FROM DATE</p>
                  <div className="space-y-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-500 mb-1 whitespace-nowrap">Financial Year</label>
                      <select
                        value={liabilityFromFinancialYear}
                        onChange={(event) => {
                          liabilityPeriodManuallySelectedRef.current = true;
                          setLiabilityFromFinancialYear(event.target.value);
                        }}
                        disabled={!liabilityFinancialYearOptions.length}
                        className="h-9 !w-full min-w-0 rounded-lg border border-slate-200 px-3 pr-8 text-sm"
                      >
                        {!liabilityFinancialYearOptions.length ? <option value="">No Financial Years</option> : null}
                        {liabilityFinancialYearOptions.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-500 mb-1 whitespace-nowrap">Month</label>
                      <select
                        value={liabilityFromMonth}
                        onChange={(event) => {
                          liabilityPeriodManuallySelectedRef.current = true;
                          setLiabilityFromMonth(event.target.value);
                        }}
                        className="h-9 !w-full min-w-0 rounded-lg border border-slate-200 px-3 pr-8 text-sm"
                      >
                        {LIABILITY_MONTH_OPTIONS.map((month) => (
                          <option key={month} value={month}>
                            {month}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-slate-700 mb-2">TO DATE</p>
                  <div className="space-y-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-500 mb-1 whitespace-nowrap">Financial Year</label>
                      <select
                        value={liabilityToFinancialYear}
                        onChange={(event) => {
                          liabilityPeriodManuallySelectedRef.current = true;
                          setLiabilityToFinancialYear(event.target.value);
                        }}
                        disabled={!liabilityFinancialYearOptions.length}
                        className="h-9 !w-full min-w-0 rounded-lg border border-slate-200 px-3 pr-8 text-sm"
                      >
                        {!liabilityFinancialYearOptions.length ? <option value="">No Financial Years</option> : null}
                        {liabilityFinancialYearOptions.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-500 mb-1 whitespace-nowrap">Month</label>
                      <select
                        value={liabilityToMonth}
                        onChange={(event) => {
                          liabilityPeriodManuallySelectedRef.current = true;
                          setLiabilityToMonth(event.target.value);
                        }}
                        className="h-9 !w-full min-w-0 rounded-lg border border-slate-200 px-3 pr-8 text-sm"
                      >
                        {LIABILITY_MONTH_OPTIONS.map((month) => (
                          <option key={month} value={month}>
                            {month}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
              <div className="max-w-xs">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Automation Mode</label>
                <select
                  value={activeAutomationMode}
                  onChange={(event) =>
                    setAutomationModeByTab((prev) => ({
                      ...prev,
                      [activeTab]: event.target.value as AutomationMode,
                    }))
                  }
                  disabled={isRunning || activeCaptchaBusy}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="portal_window">Open GST Portal Window</option>
                  <option value="in_app_captcha">In-App Captcha Panel</option>
                </select>
              </div>
              {activeAutomationMode === "in_app_captcha" ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700">GST Login Captcha</p>
                      <p className="text-[11px] text-slate-600">
                        GSTIN selected: {activeCaptchaGstin || "Auto from selected company/GSTIN scope"}
                      </p>
                      <p className="text-[11px] text-slate-600">Username status: {activeCaptchaUsernameStatus}</p>
                      <p className="text-[11px] text-slate-600">Password status: {activeCaptchaPasswordStatus}</p>
                      <div className="h-20 w-52 overflow-hidden rounded border border-slate-200 bg-white flex items-center justify-center">
                        {activeCaptchaImage ? (
                          <img src={activeCaptchaImage} alt="GST captcha" className="max-h-full max-w-full object-contain" />
                        ) : (
                          <span className="text-[11px] text-slate-500">Captcha not loaded</span>
                        )}
                      </div>
                      <input
                        value={activeCaptchaInput}
                        onChange={(event) =>
                          setCaptchaInputByTab((prev) => ({
                            ...prev,
                            [activeTab]: event.target.value,
                          }))
                        }
                        placeholder="Enter GST captcha"
                        className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void startLedgerAutomation(activeTab)}
                          disabled={isRunning || activeCaptchaBusy || !activeCaptchaSessionId || !activeCaptchaInput.trim()}
                          className="h-8 px-3 rounded-lg bg-primary-600 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-60"
                        >
                          Submit
                        </button>
                        <button
                          onClick={() => void refreshLedgerCaptchaSession(activeTab)}
                          disabled={activeCaptchaBusy}
                          className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-white disabled:opacity-60"
                        >
                          Refresh Captcha
                        </button>
                        <button
                          onClick={() => void cancelLedgerCaptchaSession(activeTab)}
                          disabled={!activeCaptchaSessionId || activeCaptchaBusy}
                          className="h-8 px-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                        >
                          Cancel Session
                        </button>
                      </div>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-700 mb-2">Status Log</p>
                      <div className="h-40 overflow-auto rounded border border-slate-200 bg-white p-2">
                        {activeCaptchaLogs.length ? (
                          activeCaptchaLogs.map((line, idx) => (
                            <p key={`${idx}-${line}`} className="mb-1 text-[11px] leading-4 text-slate-700 last:mb-0">
                              {line}
                            </p>
                          ))
                        ) : (
                          <p className="text-[11px] text-slate-500">Preparing GST login session logs will appear here.</p>
                        )}
                      </div>
                    </div>
                  </div>
                  {activeCaptchaError ? <p className="mt-2 text-xs text-rose-700">{activeCaptchaError}</p> : null}
                </div>
              ) : null}
              <div className="flex flex-wrap items-end gap-2">
                <button
                  onClick={() => void startLedgerAutomation(activeTab)}
                  disabled={isRunning || activeCaptchaBusy || ledgerContextLoading || !liabilityFinancialYearOptions.length}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
                >
                  {isRunning
                    ? "Running..."
                    : activeCaptchaBusy
                      ? "Processing..."
                      : activeAutomationMode === "in_app_captcha" && !activeCaptchaSessionId
                        ? "Load Captcha"
                        : "GO"}
                </button>
                <button
                  onClick={() => void refreshTable()}
                  disabled={isRunning}
                  className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Refresh / Fetch Again
                </button>
                <button
                  onClick={() => downloadRowsAsCsv(`electronic_liability_register_${liabilityFromFinancialYear}_${liabilityToFinancialYear}.csv`, sortedRows)}
                  disabled={!sortedRows.length}
                  className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Export CSV
                </button>
                <div className="ml-auto min-w-[220px]">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Search by Reference No.</label>
                  <input
                    type="text"
                    value={searchByTab[activeTab]}
                    onChange={(event) => {
                      setSearchByTab((prev) => ({ ...prev, [activeTab]: event.target.value }));
                      setPageByTab((prev) => ({ ...prev, [activeTab]: 1 }));
                    }}
                    placeholder="Type Reference No."
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                  />
                </div>
                <div className="min-w-[200px]">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Transaction Type</label>
                  <select
                    value={liabilityTransactionFilter}
                    onChange={(event) => setLiabilityTransactionFilter(event.target.value as (typeof LIABILITY_TRANSACTION_FILTERS)[number])}
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                  >
                    {LIABILITY_TRANSACTION_FILTERS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="max-w-xs">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Automation Mode</label>
                <select
                  value={activeAutomationMode}
                  onChange={(event) =>
                    setAutomationModeByTab((prev) => ({
                      ...prev,
                      [activeTab]: event.target.value as AutomationMode,
                    }))
                  }
                  disabled={isRunning || activeCaptchaBusy}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="portal_window">Open GST Portal Window</option>
                  <option value="in_app_captcha">In-App Captcha Panel</option>
                </select>
              </div>
              {activeAutomationMode === "in_app_captcha" ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700">GST Login Captcha</p>
                      <p className="text-[11px] text-slate-600">
                        GSTIN selected: {activeCaptchaGstin || "Auto from selected company/GSTIN scope"}
                      </p>
                      <p className="text-[11px] text-slate-600">Username status: {activeCaptchaUsernameStatus}</p>
                      <p className="text-[11px] text-slate-600">Password status: {activeCaptchaPasswordStatus}</p>
                      <div className="h-20 w-52 overflow-hidden rounded border border-slate-200 bg-white flex items-center justify-center">
                        {activeCaptchaImage ? (
                          <img src={activeCaptchaImage} alt="GST captcha" className="max-h-full max-w-full object-contain" />
                        ) : (
                          <span className="text-[11px] text-slate-500">Captcha not loaded</span>
                        )}
                      </div>
                      <input
                        value={activeCaptchaInput}
                        onChange={(event) =>
                          setCaptchaInputByTab((prev) => ({
                            ...prev,
                            [activeTab]: event.target.value,
                          }))
                        }
                        placeholder="Enter GST captcha"
                        className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void startLedgerAutomation(activeTab)}
                          disabled={isRunning || activeCaptchaBusy || !activeCaptchaSessionId || !activeCaptchaInput.trim()}
                          className="h-8 px-3 rounded-lg bg-primary-600 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-60"
                        >
                          Submit
                        </button>
                        <button
                          onClick={() => void refreshLedgerCaptchaSession(activeTab)}
                          disabled={activeCaptchaBusy}
                          className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-white disabled:opacity-60"
                        >
                          Refresh Captcha
                        </button>
                        <button
                          onClick={() => void cancelLedgerCaptchaSession(activeTab)}
                          disabled={!activeCaptchaSessionId || activeCaptchaBusy}
                          className="h-8 px-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                        >
                          Cancel Session
                        </button>
                      </div>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-700 mb-2">Status Log</p>
                      <div className="h-40 overflow-auto rounded border border-slate-200 bg-white p-2">
                        {activeCaptchaLogs.length ? (
                          activeCaptchaLogs.map((line, idx) => (
                            <p key={`${idx}-${line}`} className="mb-1 text-[11px] leading-4 text-slate-700 last:mb-0">
                              {line}
                            </p>
                          ))
                        ) : (
                          <p className="text-[11px] text-slate-500">Preparing GST login session logs will appear here.</p>
                        )}
                      </div>
                    </div>
                  </div>
                  {activeCaptchaError ? <p className="mt-2 text-xs text-rose-700">{activeCaptchaError}</p> : null}
                </div>
              ) : null}
              <div className="flex flex-wrap items-end gap-2">
                <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={fromDateByTab[activeTab]}
                  onChange={(event) => setFromDateByTab((prev) => ({ ...prev, [activeTab]: event.target.value }))}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[170px]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={toDateByTab[activeTab]}
                  onChange={(event) => setToDateByTab((prev) => ({ ...prev, [activeTab]: event.target.value }))}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[170px]"
                />
              </div>
              <button
                onClick={() => void startLedgerAutomation(activeTab)}
                disabled={isRunning || activeCaptchaBusy}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {isRunning
                  ? "Running..."
                  : activeCaptchaBusy
                    ? "Processing..."
                    : activeAutomationMode === "in_app_captcha" && !activeCaptchaSessionId
                      ? "Load Captcha"
                      : "GO"}
              </button>
              <button
                onClick={() => void refreshTable()}
                disabled={isRunning}
                className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Refresh
              </button>
              <button
                onClick={() => downloadRowsAsCsv(`${activeTab}_ledger_${fromDateByTab[activeTab]}_${toDateByTab[activeTab]}.csv`, sortedRows)}
                disabled={!sortedRows.length}
                className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Export
              </button>
              <div className="ml-auto min-w-[220px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Search by Reference No.</label>
                <input
                  type="text"
                  value={searchByTab[activeTab]}
                  onChange={(event) => {
                    setSearchByTab((prev) => ({ ...prev, [activeTab]: event.target.value }));
                    setPageByTab((prev) => ({ ...prev, [activeTab]: 1 }));
                  }}
                  placeholder="Type Reference No. or report1"
                  className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                />
              </div>
              <div className="min-w-[200px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Transaction Type</label>
                <select
                  value={transactionFilterByTab[activeTab]}
                  onChange={(event) =>
                    setTransactionFilterByTab((prev) => ({
                      ...prev,
                      [activeTab]: event.target.value as (typeof LIABILITY_TRANSACTION_FILTERS)[number],
                    }))
                  }
                  className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                >
                  {LIABILITY_TRANSACTION_FILTERS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            </div>
          )}
        </div>
      </Section>

      <MessageBanner message={activeTab === "liability" ? ledgerContextError : ""} type="error" />
      <MessageBanner message={errorByTab[activeTab]} type="error" />
      <MessageBanner message={messageByTab[activeTab]} type="success" />

      {run ? (
        <Section
          title="Automation Progress"
          subtitle={`Status: ${humanize(run.status)} (${run.progress}%)`}
          actions={
            <button
              onClick={() => setLogsOpenByTab((prev) => ({ ...prev, [activeTab]: !prev[activeTab] }))}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
              title="View automation logs"
            >
              <ScrollText className="h-3.5 w-3.5" />
              Logs
            </button>
          }
        >
          <div className="space-y-2">
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-primary-600 transition-all" style={{ width: `${Math.max(0, Math.min(100, run.progress))}%` }} />
            </div>
            <p className="text-xs text-slate-600">
              {activeSessionLogs.length ? activeSessionLogs[activeSessionLogs.length - 1] : run.messages.length ? run.messages[run.messages.length - 1] : "Preparing automation..."}
            </p>
            {isLogsOpen ? (
              <div className="mt-3 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900">Automation Logs</h3>
                  <button
                    onClick={() => setLogsOpenByTab((prev) => ({ ...prev, [activeTab]: false }))}
                    className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-700 hover:bg-white"
                  >
                    Close
                  </button>
                </div>
                <div className="p-3 max-h-64 overflow-auto">
                  {activeSessionLogs.length ? (
                    <div className="space-y-2">
                      {activeSessionLogs.map((entry, index) => (
                        <div key={`${index}-${entry}`} className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                          <span className="font-semibold text-slate-500 mr-1">{index + 1}.</span>
                          {entry}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">No logs available.</p>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      <Section title={LEDGER_TAB_LABELS[activeTab]}>
        {activeTab === "liability" ? (
          <div className="space-y-3">
            {excelPreview.open ? (
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-700">Excel Report Preview</p>
                    <p className="text-[11px] text-slate-600">{excelPreview.title}</p>
                  </div>
                  <button
                    onClick={() =>
                      setExcelPreview({
                        open: false,
                        title: "",
                        headers: [],
                        rows: [],
                        error: "",
                      })
                    }
                    className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-700 hover:bg-white"
                  >
                    Close
                  </button>
                </div>
                {excelPreview.error ? (
                  <p className="px-3 py-2 text-xs text-amber-700 bg-amber-50 border-b border-amber-200">{excelPreview.error}</p>
                ) : null}
                {!excelPreview.headers.length ? (
                  <p className="px-3 py-2 text-xs text-slate-500">No columns available in this Excel report.</p>
                ) : (
                  <div className="overflow-auto max-h-[420px]">
                    <table className="min-w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          {excelPreview.headers.map((header, index) => (
                            <th key={`${header}-${index}`} className="sticky top-0 z-10 bg-slate-50 text-left px-3 py-2 font-semibold">
                              {header}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {excelPreview.rows.length ? (
                          excelPreview.rows.map((row, rowIndex) => (
                            <tr key={`excel-preview-row-${rowIndex}`} className="border-t border-slate-100">
                              {excelPreview.headers.map((_, colIndex) => (
                                <td key={`excel-preview-cell-${rowIndex}-${colIndex}`} className="px-3 py-2 text-slate-700 align-top">
                                  {toText(row[colIndex] ?? "", "") || "-"}
                                </td>
                              ))}
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td className="px-3 py-2 text-slate-500" colSpan={excelPreview.headers.length}>
                              No data rows found in this Excel report.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : null}
            {!savedReports.length ? (
              <>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-xs font-semibold text-slate-700">Report1</p>
                  <p className="text-xs text-slate-600">Financial Year: {liabilityReportYearLabel}</p>
                </div>
                {liabilityPeriodText ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    {liabilityPeriodText}
                  </div>
                ) : liabilityPeriodLabel ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    Selected Period: {liabilityPeriodLabel}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const reportKey = "report1";
                    return (
                      <>
                  <button
                    type="button"
                    onClick={() => void handleLiabilityFileAction(reportKey, "view_pdf", liabilityPdfPath)}
                    disabled={!liabilityPdfPath}
                    className={getLiabilityActionButtonClass(reportKey, "view_pdf")}
                  >
                    View PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLiabilityFileAction(reportKey, "download_pdf", liabilityPdfPath)}
                    disabled={!liabilityPdfPath}
                    className={getLiabilityActionButtonClass(reportKey, "download_pdf")}
                  >
                    Download PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLiabilityFileAction(reportKey, "view_excel", liabilityExcelPath)}
                    disabled={!liabilityExcelPath}
                    className={getLiabilityActionButtonClass(reportKey, "view_excel")}
                  >
                    View Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLiabilityFileAction(reportKey, "download_excel", liabilityExcelPath)}
                    disabled={!liabilityExcelPath}
                    className={getLiabilityActionButtonClass(reportKey, "download_excel")}
                  >
                    Download Excel
                  </button>
                      </>
                    );
                  })()}
                </div>
                {liabilityPdfUnavailable && !liabilityFilesUnavailable ? (
                  <p className="text-xs text-amber-700">
                    Original portal PDF is unavailable for this report. Click GO to regenerate it from GST Portal.
                  </p>
                ) : null}
                {liabilityFilesUnavailable ? (
                  <p className="text-xs text-amber-700">
                    Saved file links are unavailable for this report in the current workspace. Click GO to regenerate PDF/Excel files.
                  </p>
                ) : null}
                {!sortedRows.length ? (
                  <p className="text-sm text-slate-500">No saved Electronic Liability Register rows available. Click GO to fetch data.</p>
                ) : (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="overflow-auto max-h-[560px]">
                      <table className="min-w-full text-xs whitespace-nowrap">
                        <thead className="bg-slate-50 text-slate-600">
                          {groupedLiabilityHeader ? (
                            <>
                              <tr>
                                {LIABILITY_LEDGER_BASE_COLUMN_KEYS.map((column) => (
                                  <th
                                    key={column}
                                    rowSpan={2}
                                    onClick={() => handleSort(column)}
                                    className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                    title="Click to sort"
                                  >
                                    {tableLabels[column] || column}
                                    {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                  </th>
                                ))}
                                {LIABILITY_LEDGER_COLUMN_GROUPS.flatMap((group) => [
                                  <th key={`${group.amountLabel}-current`} colSpan={group.amountColumnKeys.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                                    {group.amountLabel}
                                  </th>,
                                  <th key={`${group.balanceLabel}-current`} colSpan={group.balanceColumnKeys.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                                    {group.balanceLabel}
                                  </th>,
                                ])}
                              </tr>
                              <tr>
                                {LIABILITY_LEDGER_GROUPED_COLUMN_KEYS.map((column) => (
                                  <th
                                    key={column}
                                    onClick={() => handleSort(column)}
                                    className="sticky z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                    style={{ top: "33px" }}
                                    title="Click to sort"
                                  >
                                    {tableLabels[column] || column}
                                    {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                  </th>
                                ))}
                              </tr>
                            </>
                          ) : (
                            <tr>
                              {tableColumns.map((column) => (
                                <th
                                  key={column}
                                  onClick={() => handleSort(column)}
                                  className="sticky top-0 z-10 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                  title="Click to sort"
                                >
                                  {tableLabels[column] || column}
                                  {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                </th>
                              ))}
                            </tr>
                          )}
                        </thead>
                        <tbody>
                          {visibleRows.map((row, rowIndex) => (
                            <tr key={`liability-row-${rowIndex}`} className="border-t border-slate-100">
                              {tableColumns.map((column) => {
                                const text = formatCell(row[column] ?? null);
                                return (
                                  <td key={column} className="px-3 py-2 text-slate-700 align-top">
                                    <span className="inline-block" title={text}>
                                      {text.length > 200 ? `${text.slice(0, 200)}...` : text}
                                    </span>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                          {groupedLiabilityHeader ? (
                            <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-800">
                              <td className="px-3 py-2" colSpan={LIABILITY_LEDGER_BASE_COLUMN_KEYS.length}>
                                Total
                              </td>
                              {LIABILITY_LEDGER_GROUPED_COLUMN_KEYS.map((column) => (
                                <td key={column} className="px-3 py-2">
                                  {formatMetricNumber(liabilityTotals[column] ?? 0)}
                                </td>
                              ))}
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                    <TablePagination
                      page={safePage}
                      pageSize={pageSize}
                      totalRows={sortedRows.length}
                      onPageChange={(nextPage) => setPageByTab((prev) => ({ ...prev, [activeTab]: nextPage }))}
                      onPageSizeChange={(nextPageSize) => {
                        setPageSizeByTab((prev) => ({ ...prev, [activeTab]: nextPageSize }));
                        setPageByTab((prev) => ({ ...prev, [activeTab]: 1 }));
                      }}
                    />
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-4">
                {visibleSavedReports.map(({ report, originalIndex }) => {
                  const reportView = buildLedgerTableView("liability", report.columns, report.rows);
                  const reportRows = normalizeLiabilityRowsForDisplay(reportView.rows);
                  const reportColumns = reportView.columns;
                  const reportLabels = reportView.labels;
                  const reportGroupedLiabilityHeader = reportView.groupedLiabilityHeader;
                  const reportFromFy = toText(report.run.from_financial_year, "").trim();
                  const reportToFy = toText(report.run.to_financial_year, "").trim();
                  const reportYearLabel = reportFromFy && reportToFy ? (reportFromFy === reportToFy ? reportFromFy : `${reportFromFy} to ${reportToFy}`) : reportFromFy || reportToFy || "-";
                  const reportPeriodTextRaw =
                    toText(report.periodText ?? null, "").trim()
                    || toText(report.run.ledger_period_text ?? null, "").trim()
                    || "";
                  const reportPeriodText = normalizeLiabilityPeriodText(reportPeriodTextRaw);
                  const reportPeriodLabel =
                    toText(report.periodLabel ?? null, "").trim()
                    || toText(report.run.ledger_period_label ?? null, "").trim()
                    || "";
                  const reportPdfPath = toText(report.pdfFile ?? null, "").trim() || toText(report.run.ledger_pdf_file ?? null, "").trim();
                  const reportExcelPath = toText(report.excelFile ?? null, "").trim() || toText(report.run.ledger_excel_file ?? null, "").trim();
                  const reportPdfUnavailable = !reportPdfPath;
                  const reportFilesUnavailable = !reportPdfPath && !reportExcelPath;
                  const reportRowsFiltered = reportRows
                    .filter((row) =>
                      !searchText ? true : getReferenceNoText(row).includes(searchText),
                    )
                    .filter((row) =>
                      liabilityTransactionFilter === "All"
                        ? true
                        : getTransactionTypeText(row).includes(liabilityTransactionFilter.toLowerCase()),
                    );
                  const reportRowsSorted = !sortKey
                    ? reportRowsFiltered
                    : [...reportRowsFiltered].sort((a, b) => {
                        const av = a[sortKey];
                        const bv = b[sortKey];
                        const an = toNumber(av);
                        const bn = toNumber(bv);
                        if (an !== null && bn !== null) {
                          return sortDirection === "asc" ? an - bn : bn - an;
                        }
                        const as = toText(av, "").toLowerCase();
                        const bs = toText(bv, "").toLowerCase();
                        if (as === bs) return 0;
                        return sortDirection === "asc" ? (as > bs ? 1 : -1) : (as > bs ? -1 : 1);
                      });
                  const reportTotals = buildLiabilityLedgerTotals(reportRowsSorted);

                  return (
                    <div key={report.run.id || `liability-saved-report-${originalIndex}`} className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200">
                        <p className="text-xs font-semibold text-slate-700">Report{originalIndex + 1}</p>
                        <p className="text-xs text-slate-600">
                          Financial Year: {reportYearLabel} | From Date: {formatDateLabel(report.run.from_date)} | To Date: {formatDateLabel(report.run.to_date)}
                        </p>
                      </div>
                      {reportPeriodText ? (
                        <div className="px-3 py-2 border-b border-slate-200 text-xs text-slate-700 bg-slate-50">
                          {reportPeriodText}
                        </div>
                      ) : reportPeriodLabel ? (
                        <div className="px-3 py-2 border-b border-slate-200 text-xs text-slate-700 bg-slate-50">
                          Selected Period: {reportPeriodLabel}
                        </div>
                      ) : null}
                      <div className="px-3 py-2 border-b border-slate-200 flex flex-wrap items-center gap-2">
                        {(() => {
                          const reportKey = report.run.id || `report${originalIndex + 1}`;
                          return (
                            <>
                        <button
                          type="button"
                          onClick={() => void handleLiabilityFileAction(reportKey, "view_pdf", reportPdfPath)}
                          disabled={!reportPdfPath}
                          className={getLiabilityActionButtonClass(reportKey, "view_pdf")}
                        >
                          View PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleLiabilityFileAction(reportKey, "download_pdf", reportPdfPath)}
                          disabled={!reportPdfPath}
                          className={getLiabilityActionButtonClass(reportKey, "download_pdf")}
                        >
                          Download PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleLiabilityFileAction(reportKey, "view_excel", reportExcelPath)}
                          disabled={!reportExcelPath}
                          className={getLiabilityActionButtonClass(reportKey, "view_excel")}
                        >
                          View Excel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleLiabilityFileAction(reportKey, "download_excel", reportExcelPath)}
                          disabled={!reportExcelPath}
                          className={getLiabilityActionButtonClass(reportKey, "download_excel")}
                        >
                          Download Excel
                        </button>
                            </>
                          );
                        })()}
                      </div>
                      {reportPdfUnavailable && !reportFilesUnavailable ? (
                        <p className="px-3 py-2 text-xs text-amber-700 border-b border-slate-200 bg-amber-50">
                          Original portal PDF is unavailable for this report. Click GO to regenerate it from GST Portal.
                        </p>
                      ) : null}
                      {reportFilesUnavailable ? (
                        <p className="px-3 py-2 text-xs text-amber-700 border-b border-slate-200 bg-amber-50">
                          Saved file links are unavailable for this report in the current workspace. Click GO to regenerate PDF/Excel files.
                        </p>
                      ) : null}
                      {!reportRowsSorted.length ? (
                        <p className="px-3 py-3 text-sm text-slate-500">No rows available for this saved report.</p>
                      ) : (
                        <div className="overflow-auto max-h-[560px]">
                          <table className="min-w-full text-xs whitespace-nowrap">
                            <thead className="bg-slate-50 text-slate-600">
                              {reportGroupedLiabilityHeader ? (
                                <>
                                  <tr>
                                    {LIABILITY_LEDGER_BASE_COLUMN_KEYS.map((column) => (
                                      <th
                                        key={column}
                                        rowSpan={2}
                                        onClick={() => handleSort(column)}
                                        className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                        title="Click to sort"
                                      >
                                        {reportLabels[column] || column}
                                        {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                      </th>
                                    ))}
                                    {LIABILITY_LEDGER_COLUMN_GROUPS.flatMap((group) => [
                                      <th key={`${group.amountLabel}-saved-${originalIndex}`} colSpan={group.amountColumnKeys.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                                        {group.amountLabel}
                                      </th>,
                                      <th key={`${group.balanceLabel}-saved-${originalIndex}`} colSpan={group.balanceColumnKeys.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                                        {group.balanceLabel}
                                      </th>,
                                    ])}
                                  </tr>
                                  <tr>
                                    {LIABILITY_LEDGER_GROUPED_COLUMN_KEYS.map((column) => (
                                      <th
                                        key={column}
                                        onClick={() => handleSort(column)}
                                        className="sticky z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                        style={{ top: "33px" }}
                                        title="Click to sort"
                                      >
                                        {reportLabels[column] || column}
                                        {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                      </th>
                                    ))}
                                  </tr>
                                </>
                              ) : (
                                <tr>
                                  {reportColumns.map((column) => (
                                    <th
                                      key={column}
                                      onClick={() => handleSort(column)}
                                      className="sticky top-0 z-10 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                      title="Click to sort"
                                    >
                                      {reportLabels[column] || column}
                                      {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                    </th>
                                  ))}
                                </tr>
                              )}
                            </thead>
                            <tbody>
                              {reportRowsSorted.map((row, rowIndex) => (
                                <tr key={`${report.run.id || originalIndex}-liability-row-${rowIndex}`} className="border-t border-slate-100">
                                  {reportColumns.map((column) => {
                                    const text = formatCell(row[column] ?? null);
                                    return (
                                      <td key={column} className="px-3 py-2 text-slate-700 align-top">
                                        <span className="inline-block" title={text}>
                                          {text.length > 200 ? `${text.slice(0, 200)}...` : text}
                                        </span>
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                              {reportGroupedLiabilityHeader ? (
                                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-800">
                                  <td className="px-3 py-2" colSpan={LIABILITY_LEDGER_BASE_COLUMN_KEYS.length}>
                                    Total
                                  </td>
                                  {LIABILITY_LEDGER_GROUPED_COLUMN_KEYS.map((column) => (
                                    <td key={column} className="px-3 py-2">
                                      {formatMetricNumber(reportTotals[column] ?? 0)}
                                    </td>
                                  ))}
                                </tr>
                              ) : null}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : !savedReports.length ? (
          !tableColumns.length || !sortedRows.length ? (
            <p className="text-sm text-slate-500">No saved ledger data available. Click Refresh to load saved reports or click GO.</p>
          ) : (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200">
                <p className="text-xs font-semibold text-slate-700">Current Loaded Data</p>
                <p className="text-xs text-slate-600">Financial Year: {financialYearByTab[activeTab]}</p>
              </div>
              <div className="overflow-auto max-h-[560px]">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    {groupedCashHeader ? (
                      <>
                        <tr>
                          {CASH_LEDGER_BASE_COLUMN_KEYS.map((column) => (
                            <th
                              key={column}
                              rowSpan={2}
                              onClick={() => handleSort(column)}
                              className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                              title="Click to sort"
                            >
                              {tableLabels[column] || column}
                              {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                            </th>
                          ))}
                          <th colSpan={CASH_LEDGER_AMOUNT_COLUMN_KEYS.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                            Amount debited / credited (₹)
                          </th>
                          <th colSpan={CASH_LEDGER_BALANCE_COLUMN_KEYS.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                            Balance (₹)
                          </th>
                        </tr>
                        <tr>
                          {[...CASH_LEDGER_AMOUNT_COLUMN_KEYS, ...CASH_LEDGER_BALANCE_COLUMN_KEYS].map((column) => (
                            <th
                              key={column}
                              onClick={() => handleSort(column)}
                              className="sticky z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                              style={{ top: "33px" }}
                              title="Click to sort"
                            >
                              {tableLabels[column] || column}
                              {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                            </th>
                          ))}
                        </tr>
                      </>
                    ) : (
                      <tr>
                        {tableColumns.map((column) => (
                          <th
                            key={column}
                            onClick={() => handleSort(column)}
                            className="sticky top-0 z-10 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                            title="Click to sort"
                          >
                            {tableLabels[column] || column}
                            {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                          </th>
                        ))}
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {visibleRows.map((row, rowIndex) => (
                      <tr key={`live-${activeTab}-${rowIndex}-${tableColumns[0] || "row"}`} className="border-t border-slate-100">
                        {tableColumns.map((column) => {
                          const text = formatCell(row[column] ?? null);
                          return (
                            <td key={column} className="px-3 py-2 text-slate-700 align-top">
                              <span className="inline-block" title={text}>
                                {text.length > 200 ? `${text.slice(0, 200)}...` : text}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={safePage}
                pageSize={pageSize}
                totalRows={sortedRows.length}
                onPageChange={(nextPage) => setPageByTab((prev) => ({ ...prev, [activeTab]: nextPage }))}
                onPageSizeChange={(nextPageSize) => {
                  setPageSizeByTab((prev) => ({ ...prev, [activeTab]: nextPageSize }));
                  setPageByTab((prev) => ({ ...prev, [activeTab]: 1 }));
                }}
              />
            </div>
          )
        ) : reportSearchNotFound ? (
          <p className="text-sm text-slate-500">
            Report {reportSearchNumber} not found. Type a valid report number like <span className="font-medium">report1</span>.
          </p>
        ) : (
          <div className="space-y-4">
            {visibleSavedReports.map(({ report, originalIndex }) => {
              const reportView = buildLedgerTableView(activeTab, report.columns, report.rows);
              const reportColumns = reportView.columns;
              const reportLabels = reportView.labels;
              const reportGroupedCashHeader = reportView.groupedCashHeader;
              const reportFinancialYear =
                normalizeFinancialYearLabel(toText(report.run.financial_year, "")) ||
                deriveFinancialYearFromRange(report.run.from_date, report.run.to_date) ||
                "-";
              const reportRowsFiltered = !searchText
                ? reportView.rows
                : reportView.rows.filter((row) => getReferenceNoText(row).includes(searchText));
              const reportTxFilter = transactionFilterByTab[activeTab];
              const reportRowsFilteredByTransaction =
                reportTxFilter === "All"
                  ? reportRowsFiltered
                  : reportRowsFiltered.filter((row) => {
                      const txText = getTransactionTypeText(row);
                      if (!txText) return true;
                      return txText.includes(reportTxFilter.toLowerCase());
                    });
              const reportRowsSorted = !sortKey
                ? reportRowsFilteredByTransaction
                : [...reportRowsFilteredByTransaction].sort((a, b) => {
                    const av = a[sortKey];
                    const bv = b[sortKey];
                    const an = toNumber(av);
                    const bn = toNumber(bv);
                    if (an !== null && bn !== null) {
                      return sortDirection === "asc" ? an - bn : bn - an;
                    }
                    const as = toText(av, "").toLowerCase();
                    const bs = toText(bv, "").toLowerCase();
                    if (as === bs) return 0;
                    return sortDirection === "asc" ? (as > bs ? 1 : -1) : (as > bs ? -1 : 1);
                  });
              const monthRangeLabel = formatMonthYearRange(report.run.from_date, report.run.to_date);

              return (
                <div key={report.run.id || `saved-report-${originalIndex}`} className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200">
                    <p className="text-xs font-semibold text-slate-700">Report {originalIndex + 1}</p>
                    <p className="text-xs text-slate-600">
                      Financial Year: {reportFinancialYear} | From Date: {formatDateLabel(report.run.from_date)} | To Date:{" "}
                      {formatDateLabel(report.run.to_date)} | Month Range: {monthRangeLabel}
                    </p>
                  </div>
                  {report.error ? (
                    <p className="px-3 py-3 text-xs text-amber-700 bg-amber-50 border-b border-amber-200">{report.error}</p>
                  ) : null}
                  {!reportColumns.length || !reportRowsSorted.length ? (
                    <p className="px-3 py-3 text-sm text-slate-500">No rows available for this saved report.</p>
                  ) : (
                    <div className="overflow-auto max-h-[560px]">
                      <table className="min-w-full text-xs whitespace-nowrap">
                        <thead className="bg-slate-50 text-slate-600">
                          {reportGroupedCashHeader ? (
                            <>
                              <tr>
                                {CASH_LEDGER_BASE_COLUMN_KEYS.map((column) => (
                                  <th
                                    key={column}
                                    rowSpan={2}
                                    onClick={() => handleSort(column)}
                                    className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                    title="Click to sort"
                                  >
                                    {reportLabels[column] || column}
                                    {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                  </th>
                                ))}
                                <th colSpan={CASH_LEDGER_AMOUNT_COLUMN_KEYS.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                                  Amount debited / credited (₹)
                                </th>
                                <th colSpan={CASH_LEDGER_BALANCE_COLUMN_KEYS.length} className="sticky top-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold">
                                  Balance (₹)
                                </th>
                              </tr>
                              <tr>
                                {[...CASH_LEDGER_AMOUNT_COLUMN_KEYS, ...CASH_LEDGER_BALANCE_COLUMN_KEYS].map((column) => (
                                  <th
                                    key={column}
                                    onClick={() => handleSort(column)}
                                    className="sticky z-20 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                    style={{ top: "33px" }}
                                    title="Click to sort"
                                  >
                                    {reportLabels[column] || column}
                                    {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                  </th>
                                ))}
                              </tr>
                            </>
                          ) : (
                            <tr>
                              {reportColumns.map((column) => (
                                <th
                                  key={column}
                                  onClick={() => handleSort(column)}
                                  className="sticky top-0 z-10 bg-slate-50 text-left px-3 py-2 font-semibold cursor-pointer select-none"
                                  title="Click to sort"
                                >
                                  {reportLabels[column] || column}
                                  {sortKey === column ? (sortDirection === "asc" ? " ^" : " v") : ""}
                                </th>
                              ))}
                            </tr>
                          )}
                        </thead>
                        <tbody>
                          {reportRowsSorted.map((row, rowIndex) => (
                            <tr key={`${report.run.id || originalIndex}-${rowIndex}-${reportColumns[0] || "row"}`} className="border-t border-slate-100">
                              {reportColumns.map((column) => {
                                const text = formatCell(row[column] ?? null);
                                return (
                                  <td key={column} className="px-3 py-2 text-slate-700 align-top">
                                    <span className="inline-block" title={text}>
                                      {text.length > 200 ? `${text.slice(0, 200)}...` : text}
                                    </span>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}

export function GstSettingsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext } = useGstScope();
  const list = useListState();
  const [settingsText, setSettingsText] = useState("{\n  \"matchingTolerance\": 1,\n  \"autoTagEnabled\": true\n}");
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setMessage("");
    setSaveError("");
    try {
      const response = await api.get(`/compliance/gst/reports/compliance-settings/${context.clientId}`);
      const settings = extractData(response.data);
      if (settings && isRecord(settings)) {
        setSettingsText(JSON.stringify(settings, null, 2));
      } else {
        setSettingsText("{\n  \"matchingTolerance\": 1,\n  \"autoTagEnabled\": true\n}");
      }
      list.done();
    } catch (error: unknown) {
      list.fail(toErrorMessage(error, "Failed to load compliance settings."));
    }
  }, [context?.clientId, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveSettings = async () => {
    if (!context?.clientId) return;
    setSaveError("");
    setMessage("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(settingsText);
    } catch {
      setSaveError("Settings JSON is invalid.");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/compliance/gst/reports/compliance-settings/${context.clientId}`, parsed);
      setMessage("Compliance settings saved.");
      await load();
    } catch (error: unknown) {
      setSaveError(toErrorMessage(error, "Failed to save settings."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Settings"
        subtitle="Client-level compliance settings payload."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      />

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {saveError ? <ErrorMessage message={saveError} /> : null}
      {message ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700">
          {message}
        </div>
      ) : null}

      <Section
        title="Compliance Settings JSON"
        subtitle="Loaded from `/reports/compliance-settings/:clientId`"
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={list.state.loading}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.state.loading ? "Refreshing..." : "Reload"}
            </button>
            <button
              onClick={() => void saveSettings()}
              disabled={saving}
              className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        }
      >
        <textarea
          value={settingsText}
          onChange={(event) => setSettingsText(event.target.value)}
          className="w-full min-h-[360px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800"
        />
      </Section>
    </div>
  );
}

export function GstTab26asPage() {
  return (
    <DatasetPage
      title="26AS"
      subtitle="Annual Information Statement â€” TDS/TCS credits and tax deducted at source."
      endpoint="26as"
    />
  );
}
