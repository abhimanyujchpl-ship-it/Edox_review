import { useEffect, useMemo, useRef, useState } from "react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type IngestionType = "transactions" | "ledger" | "traces" | "tds_working";
type ValidateResponse = {
  upload_id: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  error_count: number;
  preview_rows: Record<string, unknown>[];
  errors: Array<{ row_number: number; error_code: string; message: string }>;
  warnings?: Array<{ row_number: number; message: string }>;
  structured_data?: any;
  summary?: any;
  duplicates?: number[];
  ignored_rows?: Record<string, unknown>[];
};
type TxSaveSummaryCategory = "new" | "modified" | "duplicate" | "invalid";
type TxSaveSummarySortBy = "category" | "voucher_no" | "party_name" | "status";
type TxSaveSummarySortDir = "asc" | "desc";
type TxSaveSummaryItem = {
  local_id: string;
  record_key: string;
  voucher_no: string;
  accounting_date: string;
  invoice_date: string;
  party_name: string;
  party_pan: string;
  section: string;
  amount: number;
  status: string;
  category: TxSaveSummaryCategory;
  row_status: string;
  saveable: boolean;
  changed_fields: string[];
  validation_errors: string[];
  existing_data: Record<string, unknown>;
  new_data: Record<string, unknown>;
};

type TxPreviewRow = Record<string, unknown> & {
  __row_id: string;
  __row_deleted?: boolean;
};

const TX_SAVE_SUMMARY_CATEGORY_META: Record<TxSaveSummaryCategory, { label: string; card: string; chip: string; row: string }> = {
  new: {
    label: "New",
    card: "border-emerald-200 bg-emerald-50 text-emerald-900",
    chip: "border-emerald-300 bg-emerald-50 text-emerald-800",
    row: "bg-emerald-50/40",
  },
  modified: {
    label: "Modified",
    card: "border-amber-200 bg-amber-50 text-amber-900",
    chip: "border-amber-300 bg-amber-50 text-amber-800",
    row: "bg-amber-50/40",
  },
  duplicate: {
    label: "Duplicate",
    card: "border-violet-200 bg-violet-50 text-violet-900",
    chip: "border-violet-300 bg-violet-50 text-violet-800",
    row: "bg-violet-50/40",
  },
  invalid: {
    label: "Invalid",
    card: "border-rose-200 bg-rose-50 text-rose-900",
    chip: "border-rose-300 bg-rose-50 text-rose-800",
    row: "bg-rose-50/40",
  },
};

const tabs: Array<{ key: IngestionType; label: string; hint: string }> = [
  { key: "transactions", label: "Transaction Upload", hint: "CSV/Excel with section and category checks" },
  { key: "ledger", label: "Ledger Upload", hint: "Classifies Opening, Deduction, Payment, Transfer, Others" },
  { key: "traces", label: "TRACES Upload", hint: "Upload -> Parse -> Preview -> Save with structured view" },
  { key: "tds_working", label: "TDS Working", hint: "Same upload flow as Transaction Upload" },
];

const deductorColumns: Array<{ key: string; label: string }> = [
  { key: "tan", label: "TAN" },
  { key: "deductor_name", label: "Deductor Name" },
  { key: "return_type", label: "Return Type" },
  { key: "financial_year", label: "FY / Tax Year" },
  { key: "quarter", label: "Quarter" },
  { key: "email", label: "Email" },
  { key: "mobile", label: "Mobile" },
  { key: "responsible_person", label: "Responsible Person" },
  { key: "responsible_person_designation", label: "Designation" },
];
const challanColumns: Array<{ key: string; label: string }> = [
  { key: "financial_year", label: "FY / Tax Year" },
  { key: "quarter", label: "Quarter" },
  { key: "batch_no", label: "Batch No" },
  { key: "challan_serial_index", label: "Challan Serial Index" },
  { key: "challan_no", label: "Challan No" },
  { key: "bsr_code", label: "BSR Code" },
  { key: "challan_date", label: "Challan Date" },
  { key: "deductee_count", label: "Deductee Count" },
  { key: "tds_amount", label: "TDS Amount" },
  { key: "surcharge", label: "Surcharge" },
  { key: "cess", label: "Cess" },
  { key: "interest", label: "Interest" },
  { key: "fee", label: "Fee" },
  { key: "total_tax_deposit", label: "Total Tax Deposit" },
];
const deducteeColumns: Array<{ key: string; label: string }> = [
  { key: "financial_year", label: "FY / Tax Year" },
  { key: "quarter", label: "Quarter" },
  { key: "batch_no", label: "Batch No" },
  { key: "challan_serial_index", label: "Challan Serial Index" },
  { key: "deductee_serial_no", label: "Deductee Serial No" },
  { key: "deductee_code", label: "Deductee Code" },
  { key: "pan", label: "PAN" },
  { key: "deductee_name", label: "Deductee Name" },
  { key: "section_code", label: "Section Code" },
  { key: "payment_amount", label: "Payment Amount" },
  { key: "tds_amount", label: "TDS Amount" },
  { key: "total_tax_deducted", label: "Total Tax Deducted" },
  { key: "total_tax_deposited", label: "Total Tax Deposited" },
  { key: "payment_date", label: "Payment Date" },
  { key: "deduction_date", label: "Deduction Date" },
  { key: "deposit_date", label: "Deposit Date" },
  { key: "rate", label: "Rate" },
];
const transactionDefaultColumns = [
  "accounting_date",
  "vch_typ",
  "voucher_no",
  "invoice_date",
  "invoice_no",
  "party_name",
  "party_pan",
  "party_tan",
  "party_acs_classification",
  "party_head_classification",
  "books_ledger_name",
  "expense_acs_classification",
  "expense_head_classification",
  "taxable_value",
  "gst_amount",
  "other",
  "total_invoice_amount",
  "tds_payable_amount",
  "tds_receivable_amount",
  "narration",
  "status",
];
const txTemplateHeaders = [
  "Accounting date",
  "Vch typ",
  "vch no",
  "Invoice date",
  "Invoice no",
  "Party name",
  "Party PAN",
  "Party TAN",
  "Party A/cs Classification",
  "Party - Head Classification",
  "Books Ledger Name",
  "Expense A/cs Classification",
  "Expense - Head Classification",
  "taxable value",
  "gst amount",
  "other",
  "Total invoice amount",
  "TDS Payable amount",
  "TDS Receivable amount",
  "narration",
];
const txInternalKeys = new Set(["__row_id", "__row_deleted"]);
const txCanonicalToTemplate: Record<string, string> = {
  accounting_date: "Accounting date",
  vch_typ: "Vch typ",
  voucher_no: "vch no",
  invoice_date: "Invoice date",
  invoice_no: "Invoice no",
  party_name: "Party name",
  party_pan: "Party PAN",
  party_tan: "Party TAN",
  party_acs_classification: "Party A/cs Classification",
  party_head_classification: "Party - Head Classification",
  books_ledger_name: "Books Ledger Name",
  expense_acs_classification: "Expense A/cs Classification",
  expense_head_classification: "Expense - Head Classification",
  taxable_value: "taxable value",
  gst_amount: "gst amount",
  other: "other",
  total_invoice_amount: "Total invoice amount",
  tds_payable_amount: "TDS Payable amount",
  tds_receivable_amount: "TDS Receivable amount",
  narration: "narration",
};
const txTemplateToCanonical: Record<string, string> = Object.fromEntries(
  Object.entries(txCanonicalToTemplate).map(([canonical, template]) => [template, canonical]),
);
const txColumnLabels: Record<string, string> = {
  accounting_date: "Accounting date",
  vch_typ: "Vch typ",
  voucher_no: "vch no",
  invoice_date: "Invoice date",
  invoice_no: "Invoice no",
  party_name: "Party name",
  party_pan: "Party PAN",
  party_tan: "Party TAN",
  party_acs_classification: "Party A/cs Classification",
  party_head_classification: "Party - Head Classification",
  books_ledger_name: "Books Ledger Name",
  expense_acs_classification: "Expense A/cs Classification",
  expense_head_classification: "Expense - Head Classification",
  taxable_value: "taxable value",
  gst_amount: "gst amount",
  other: "other",
  total_invoice_amount: "Total invoice amount",
  tds_payable_amount: "TDS Payable amount",
  tds_receivable_amount: "TDS Receivable amount",
  narration: "narration",
  status: "status",
};

function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "number") return Number.isFinite(value);
  return String(value).trim().length > 0;
}

function normalizeTxRowShape(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...(row || {}) };
  Object.entries(txCanonicalToTemplate).forEach(([canonicalKey, templateKey]) => {
    const canonicalValue = normalized[canonicalKey];
    const templateValue = normalized[templateKey];
    const resolved = hasValue(canonicalValue) ? canonicalValue : templateValue;
    if (resolved !== undefined) {
      normalized[canonicalKey] = resolved;
      normalized[templateKey] = resolved;
    }
  });
  if (!hasValue(normalized.amount)) normalized.amount = normalized.taxable_value ?? normalized["taxable value"] ?? 0;
  if (!hasValue(normalized.books_tds)) normalized.books_tds = normalized.tds_payable_amount ?? normalized["TDS Payable amount"] ?? 0;
  return normalized;
}

function syncTxAliasField(row: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(row || {}), [key]: value };
  const canonicalKey = txTemplateToCanonical[key] || key;
  next[canonicalKey] = value;
  const templateKey = txCanonicalToTemplate[canonicalKey];
  if (templateKey) next[templateKey] = value;
  return next;
}

function toNumber(value: unknown): number {
  const text = String(value ?? "").replace(/,/g, "").trim();
  const num = Number(text);
  return Number.isFinite(num) ? num : 0;
}

function createTxRowId(row: Record<string, unknown>, index: number): string {
  const key = String(row.record_key || row.voucher_no || row["vch no"] || row.id || `row-${index + 1}`);
  return `tx-${index + 1}-${key}`;
}

function withTxUiRows(rows: Record<string, unknown>[]): TxPreviewRow[] {
  return (rows || []).map((row, index) => {
    const normalized = normalizeTxRowShape(row || {});
    const existing = String((row as any)?.__row_id || "").trim();
    return {
      ...normalized,
      __row_id: existing || createTxRowId(row || {}, index),
      __row_deleted: Boolean((row as any)?.__row_deleted),
    } as TxPreviewRow;
  });
}

function stripTxUiRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(row || {}).forEach(([k, v]) => {
    if (txInternalKeys.has(k)) return;
    out[k] = v;
  });
  return normalizeTxRowShape(out);
}

export default function DataIngestionPage() {
  const normalizeFilterValue = (v: unknown): string => String(v ?? "").trim();
  const [active, setActive] = useState<IngestionType>("transactions");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [previewRows, setPreviewRows] = useState<Record<string, unknown>[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>("");
  const [ignoredCount, setIgnoredCount] = useState<number>(0);
  const [structuredData, setStructuredData] = useState<any>(null);
  const [selectedTab, setSelectedTab] = useState<"deductor" | "challans" | "deductees">("deductor");
  const [meta, setMeta] = useState({ fy: "", ay: "", quarter: "", return_type: "" });
  const [savedView, setSavedView] = useState<any>(null);
  const [dragActive, setDragActive] = useState(false);
  const [saveConflict, setSaveConflict] = useState<{ show: boolean; existingCount: number }>({ show: false, existingCount: 0 });
  const [challanFilters, setChallanFilters] = useState<Record<string, string[]>>({});
  const [deducteeFilters, setDeducteeFilters] = useState<Record<string, string[]>>({});
  const [sortState, setSortState] = useState<{ table: "challan" | "deductee" | "tx"; col: string; dir: "asc" | "desc" } | null>(null);
  const [filterPopup, setFilterPopup] = useState<{ open: boolean; table: "challan" | "deductee" | "tx"; col: string }>({ open: false, table: "challan", col: "" });
  const [filterSearch, setFilterSearch] = useState("");
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const challanOptionCache = useRef<Record<string, string[]>>({});
  const deducteeOptionCache = useRef<Record<string, string[]>>({});
  const [savedOptions, setSavedOptions] = useState<{ fy: string[]; ay: string[]; quarter: string[]; return_type: string[] }>({
    fy: [],
    ay: [],
    quarter: [],
    return_type: [],
  });
  const [txSearch, setTxSearch] = useState("");
  const [txSortBy, setTxSortBy] = useState("voucher_no");
  const [txSortDir, setTxSortDir] = useState<"asc" | "desc">("asc");
  const [txPage, setTxPage] = useState(1);
  const [txFy, setTxFy] = useState("");
  const [txBasis, setTxBasis] = useState<"accounting" | "invoice">("accounting");
  const [txFyOptions, setTxFyOptions] = useState<string[]>([]);
  const [txLoadedKeys, setTxLoadedKeys] = useState<string[]>([]);
  const [txFilters, setTxFilters] = useState<Record<string, string[]>>({});
  const [txSummaryOpen, setTxSummaryOpen] = useState(false);
  const [txSummaryItems, setTxSummaryItems] = useState<TxSaveSummaryItem[]>([]);
  const [txSummarySelection, setTxSummarySelection] = useState<Record<string, boolean>>({});
  const [txSummaryFailures, setTxSummaryFailures] = useState<Record<string, string>>({});
  const [txSummarySubmitting, setTxSummarySubmitting] = useState(false);
  const [txSummarySearch, setTxSummarySearch] = useState("");
  const [txSummaryCategoryFilter, setTxSummaryCategoryFilter] = useState<"all" | TxSaveSummaryCategory>("all");
  const [txSummarySortBy, setTxSummarySortBy] = useState<TxSaveSummarySortBy>("category");
  const [txSummarySortDir, setTxSummarySortDir] = useState<TxSaveSummarySortDir>("asc");
  const [txSummaryPage, setTxSummaryPage] = useState(1);
  const [txSummaryPageSize, setTxSummaryPageSize] = useState(10);
  const [txDuplicateSaveMode, setTxDuplicateSaveMode] = useState<"overwrite" | "append">("overwrite");
  const [txSummarySourceRows, setTxSummarySourceRows] = useState<TxPreviewRow[]>([]);
  const [txRowEditing, setTxRowEditing] = useState<Record<string, boolean>>({});
  const [txRowDrafts, setTxRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [txRowBaselines, setTxRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const txPageSize = 25;
  const isTracesMode = active === "traces";
  const isLedgerMode = active === "ledger";
  const isTransactionMode = active === "transactions" || active === "tds_working";
  const ingestionApiType: "transactions" | "ledger" | "traces" | "tds_working" = active;
  const transactionIngestionType: "transactions" | "tds_working" = active === "tds_working" ? "tds_working" : "transactions";

  const fyToAy = (fy: string): string => {
    const m = /^(\d{4})-(\d{2})$/.exec((fy || "").trim());
    if (!m) return "";
    const start = Number(m[1]) + 1;
    const end2 = String((Number(m[2]) + 1) % 100).padStart(2, "0");
    return `${start}-${end2}`;
  };

  const tracesSummary = useMemo(() => {
    const s = validation?.summary || structuredData?.summary || {};
    return {
      challans: Number(s.total_challans || s.challan_count || 0),
      deductees: Number(s.total_deductees || s.deductee_count || 0),
      tax: Number(s.total_tax || 0),
    };
  }, [validation, structuredData]);

  const fyOptions = useMemo(() => {
    const set = new Set<string>(["2023-24", "2024-25", "2025-26", "2026-27"]);
    (savedOptions.fy || []).forEach((x) => x && set.add(x));
    if (meta.fy) set.add(meta.fy);
    return Array.from(set).sort();
  }, [savedOptions.fy, meta.fy]);
  const quarterOptions = useMemo(() => {
    const set = new Set<string>(["Q1", "Q2", "Q3", "Q4"]);
    (savedOptions.quarter || []).forEach((x) => x && set.add(x));
    if (meta.quarter) set.add(meta.quarter);
    return Array.from(set);
  }, [savedOptions.quarter, meta.quarter]);
  const returnTypeOptions = useMemo(() => {
    const set = new Set<string>(["24Q", "26Q", "27Q", "27EQ"]);
    (savedOptions.return_type || []).forEach((x) => x && set.add(x));
    if (meta.return_type) set.add(meta.return_type);
    return Array.from(set);
  }, [savedOptions.return_type, meta.return_type]);

  const challanRows = useMemo(
    () =>
      (structuredData?.challans || []).map((x: any) => ({
        ...x,
        financial_year: x?.financial_year ?? structuredData?.batch_header?.financial_year ?? meta.fy ?? "",
        quarter: x?.quarter ?? structuredData?.batch_header?.quarter ?? meta.quarter ?? "",
        return_type: x?.return_type ?? structuredData?.batch_header?.return_type ?? meta.return_type ?? "",
      })),
    [structuredData, meta],
  );
  const deducteeRows = useMemo(
    () =>
      (structuredData?.challans || []).flatMap((x: any) =>
        (x.deductees || []).map((d: any) => ({
          ...(x.challan_details || x || {}),
          ...d,
          financial_year: x?.financial_year ?? structuredData?.batch_header?.financial_year ?? meta.fy ?? "",
          quarter: x?.quarter ?? structuredData?.batch_header?.quarter ?? meta.quarter ?? "",
          return_type: x?.return_type ?? structuredData?.batch_header?.return_type ?? meta.return_type ?? "",
        })),
      ),
    [structuredData, meta],
  );
  const filteredChallanRows = useMemo(
    () =>
      challanRows.filter((r: any) => {
        if (meta.fy && String(r.financial_year || "") !== meta.fy) return false;
        if (meta.quarter && String(r.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(r.return_type || "") !== meta.return_type) return false;
        for (const [k, selected] of Object.entries(challanFilters)) {
          if (selected?.length) {
            const value = normalizeFilterValue(k === "deductee_count" ? r?.deductees?.length ?? 0 : r?.[k]);
            const normalizedSelected = selected.map((x) => normalizeFilterValue(x));
            if (!normalizedSelected.includes(value)) return false;
          }
        }
        return true;
      }),
    [challanRows, meta, challanFilters],
  );
  const filteredDeducteeRows = useMemo(
    () =>
      deducteeRows.filter((r: any) => {
        if (meta.fy && String(r.financial_year || "") !== meta.fy) return false;
        if (meta.quarter && String(r.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(r.return_type || "") !== meta.return_type) return false;
        for (const [k, selected] of Object.entries(deducteeFilters)) {
          if (selected?.length) {
            const value = normalizeFilterValue(r?.[k]);
            const normalizedSelected = selected.map((x) => normalizeFilterValue(x));
            if (!normalizedSelected.includes(value)) return false;
          }
        }
        return true;
      }),
    [deducteeRows, meta, deducteeFilters],
  );

  const getChallanOptionsForColumn = (col: string): string[] => {
    if (challanOptionCache.current[col]) return challanOptionCache.current[col];
    const set = new Set<string>();
    for (const r of challanRows) {
      const value = normalizeFilterValue(col === "deductee_count" ? r?.deductees?.length ?? 0 : r?.[col]);
      if (value) set.add(value);
    }
    const values = Array.from(set).sort();
    challanOptionCache.current[col] = values;
    return values;
  };

  const getDeducteeOptionsForColumn = (col: string): string[] => {
    if (deducteeOptionCache.current[col]) return deducteeOptionCache.current[col];
    const set = new Set<string>();
    for (const r of deducteeRows) {
      const value = normalizeFilterValue(r?.[col]);
      if (value) set.add(value);
    }
    const values = Array.from(set).sort();
    deducteeOptionCache.current[col] = values;
    return values;
  };

  const sortedChallanRows = useMemo(() => {
    const rows = [...filteredChallanRows];
    if (!sortState || sortState.table !== "challan") return rows;
    rows.sort((a: any, b: any) => {
      const av = String(sortState.col === "deductee_count" ? (a?.deductees?.length ?? 0) : (a?.[sortState.col] ?? ""));
      const bv = String(sortState.col === "deductee_count" ? (b?.deductees?.length ?? 0) : (b?.[sortState.col] ?? ""));
      return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
    return rows;
  }, [filteredChallanRows, sortState]);

  const sortedDeducteeRows = useMemo(() => {
    const rows = [...filteredDeducteeRows];
    if (!sortState || sortState.table !== "deductee") return rows;
    rows.sort((a: any, b: any) => {
      const av = String(a?.[sortState.col] ?? "");
      const bv = String(b?.[sortState.col] ?? "");
      return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
    return rows;
  }, [filteredDeducteeRows, sortState]);

  const openFilterPopup = (table: "challan" | "deductee" | "tx", col: string) => {
    const current = table === "challan" ? (challanFilters[col] || []) : table === "deductee" ? (deducteeFilters[col] || []) : (txFilters[col] || []);
    setFilterTempSelection([...current]);
    setFilterSearch("");
    setFilterPopup({ open: true, table, col });
  };

  const popupOptions = useMemo(() => {
    if (!filterPopup.open) return [];
    const options =
      filterPopup.table === "challan"
        ? getChallanOptionsForColumn(filterPopup.col)
        : filterPopup.table === "deductee"
          ? getDeducteeOptionsForColumn(filterPopup.col)
          : Array.from(new Set((previewRows || []).map((r: any) => normalizeFilterValue(r?.[filterPopup.col])))).filter(Boolean).sort();
    return options.filter((x) => x.toLowerCase().includes(filterSearch.toLowerCase()));
  }, [filterPopup, filterSearch, challanRows, deducteeRows, previewRows]);

  const txRows = useMemo(() => {
    if (!isTransactionMode) return [];
    const rows = (previewRows || []) as TxPreviewRow[];
    const filtered = rows.filter((r) => {
      if (txSearch && !JSON.stringify(r).toLowerCase().includes(txSearch.toLowerCase())) return false;
      for (const [k, selected] of Object.entries(txFilters)) {
        if (!selected?.length) continue;
        const value = normalizeFilterValue((r as any)?.[k]);
        if (!selected.map((x) => normalizeFilterValue(x)).includes(value)) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      const av = String(a?.[txSortBy] ?? "");
      const bv = String(b?.[txSortBy] ?? "");
      return txSortDir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
  }, [isTransactionMode, previewRows, txSearch, txSortBy, txSortDir, txFilters]);

  const txColumns = useMemo(() => {
    const first = txRows[0] || {};
    const keys = Object.keys(first).filter((k) => !txInternalKeys.has(k));
    if (!keys.length) return transactionDefaultColumns;
    const templateColumns = txTemplateHeaders.filter((header) => keys.includes(header));
    if (templateColumns.length >= Math.min(8, txTemplateHeaders.length)) {
      const tail = keys.filter((k) => !templateColumns.includes(k) && (k === "status" || k === "errors"));
      return [...templateColumns, ...tail];
    }
    return keys;
  }, [txRows]);

  const txPagedRows = useMemo(() => txRows.slice((txPage - 1) * txPageSize, txPage * txPageSize), [txRows, txPage]);
  const txTotals = useMemo(
    () => ({
      amount: txRows.reduce((s, r: any) => s + (r?.__row_deleted ? 0 : toNumber(r?.amount ?? r?.["taxable value"] ?? r?.taxable_value)), 0),
      booksTds: txRows.reduce((s, r: any) => s + (r?.__row_deleted ? 0 : toNumber(r?.books_tds ?? r?.["TDS Payable amount"] ?? r?.tds_payable_amount)), 0),
      valid: txRows.filter((r: any) => !r?.__row_deleted && String(r?.status || "") === "valid").length,
      invalid: txRows.filter((r: any) => !r?.__row_deleted && String(r?.status || "") === "invalid").length,
    }),
    [txRows],
  );
  const txSummaryCounts = useMemo(() => {
    const base: Record<TxSaveSummaryCategory, number> = { new: 0, modified: 0, duplicate: 0, invalid: 0 };
    txSummaryItems.forEach((item) => {
      base[item.category] += 1;
    });
    return base;
  }, [txSummaryItems]);
  const txSummarySelectedCount = useMemo(
    () => txSummaryItems.filter((item) => txSummarySelection[item.local_id]).length,
    [txSummaryItems, txSummarySelection],
  );
  const txSummarySelectedValidCount = useMemo(
    () => txSummaryItems.filter((item) => txSummarySelection[item.local_id] && item.saveable).length,
    [txSummaryItems, txSummarySelection],
  );
  const txSummaryFiltered = useMemo(() => {
    const q = txSummarySearch.trim().toLowerCase();
    let data = [...txSummaryItems];
    if (txSummaryCategoryFilter !== "all") data = data.filter((item) => item.category === txSummaryCategoryFilter);
    if (q) {
      data = data.filter((item) =>
        item.record_key.toLowerCase().includes(q)
        || item.voucher_no.toLowerCase().includes(q)
        || item.party_name.toLowerCase().includes(q)
        || item.party_pan.toLowerCase().includes(q)
        || item.row_status.toLowerCase().includes(q)
        || item.validation_errors.join(" ").toLowerCase().includes(q)
        || item.changed_fields.join(" ").toLowerCase().includes(q),
      );
    }
    data.sort((a, b) => {
      const direction = txSummarySortDir === "asc" ? 1 : -1;
      const categoryOrder: Record<TxSaveSummaryCategory, number> = { new: 1, modified: 2, duplicate: 3, invalid: 4 };
      if (txSummarySortBy === "category") return (categoryOrder[a.category] - categoryOrder[b.category]) * direction;
      if (txSummarySortBy === "voucher_no") return a.voucher_no.localeCompare(b.voucher_no) * direction;
      if (txSummarySortBy === "party_name") return a.party_name.localeCompare(b.party_name) * direction;
      return a.row_status.localeCompare(b.row_status) * direction;
    });
    return data;
  }, [txSummaryItems, txSummarySearch, txSummaryCategoryFilter, txSummarySortBy, txSummarySortDir]);
  const txSummaryTotalPages = Math.max(1, Math.ceil(txSummaryFiltered.length / txSummaryPageSize));
  const txSummarySafePage = Math.min(txSummaryPage, txSummaryTotalPages);
  const txSummaryPageRows = txSummaryFiltered.slice((txSummarySafePage - 1) * txSummaryPageSize, txSummarySafePage * txSummaryPageSize);

  useEffect(() => {
    challanOptionCache.current = {};
  }, [challanRows]);

  useEffect(() => {
    deducteeOptionCache.current = {};
  }, [deducteeRows]);

  const runValidation = async () => {
    if (!file) return setMessage("Choose a file first.");
    setUploading(true);
    setProgress(5);
    setMessage("");
    try {
      const response = (await tdsApi.validateIngestion(ingestionApiType, file, {}, setProgress)) as ValidateResponse;
      if (isTransactionMode) {
        const allErrors = response.errors || [];
        const filteredErrors = allErrors.filter((err) => {
          const code = String(err?.error_code || "").toUpperCase();
          const msg = String(err?.message || "").toLowerCase();
          return code !== "INVALID_VENDOR" && !msg.includes("vendor master");
        });
        const errorsByRow = new Map<number, number>();
        filteredErrors.forEach((err) => {
          const rowNumber = Number(err?.row_number || 0);
          if (!rowNumber) return;
          errorsByRow.set(rowNumber, (errorsByRow.get(rowNumber) || 0) + 1);
        });
        const normalizedRows = (response.preview_rows || []).map((row, index) => {
          const rowNumber = index + 2;
          const hasError = (errorsByRow.get(rowNumber) || 0) > 0;
          return { ...row, status: hasError ? "invalid" : "valid" };
        });
        const totalRows = normalizedRows.length;
        const invalidRows = normalizedRows.filter((row: any) => String(row?.status || "") === "invalid").length;
        const validRows = totalRows - invalidRows;
        setValidation({
          ...response,
          preview_rows: normalizedRows,
          errors: filteredErrors,
          total_rows: totalRows,
          valid_rows: validRows,
          invalid_rows: invalidRows,
          error_count: filteredErrors.length,
        });
        setPreviewRows(withTxUiRows(normalizedRows));
        setTxRowEditing({});
        setTxRowDrafts({});
        setTxRowBaselines({});
      } else {
        setValidation(response);
        setPreviewRows(response.preview_rows || []);
      }
      setStructuredData(response.structured_data || null);
      if (isLedgerMode) setIgnoredCount((response.ignored_rows || []).length);
      setProgress(100);
    } catch (error: any) {
      const detail = error?.response?.data?.detail;
      const msg = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : (error?.message || "Validation failed.");
      setMessage(msg);
    } finally {
      setUploading(false);
    }
  };

  const parseTraces = async () => {
    if (!file) return setMessage("Choose a .tds file first.");
    setUploading(true);
    setMessage("");
    try {
      const response = await tdsApi.parseTracesFile(file);
      setPreviewRows(response.preview_rows || []);
      setStructuredData(response.structured_data || null);
      setValidation({
        upload_id: "",
        total_rows: (response.preview_rows || []).length,
        valid_rows: (response.preview_rows || []).filter((x: any) => x.status === "valid").length,
        invalid_rows: (response.preview_rows || []).filter((x: any) => x.status === "invalid").length,
        error_count: (response.errors || []).length,
        preview_rows: response.preview_rows || [],
        errors: response.errors || [],
        warnings: response.warnings || [],
        summary: response.summary || {},
        structured_data: response.structured_data || {},
      });
      const bh = response?.structured_data?.batch_header || {};
      setMeta((prev) => ({
        fy: String(bh.financial_year || prev.fy || ""),
        ay: String(bh.assessment_year || prev.ay || ""),
        quarter: String(bh.quarter || prev.quarter || ""),
        return_type: String(bh.return_type || prev.return_type || ""),
      }));
      const s = response.summary || {};
      const hasNoTracesRecords = Number(s.total_challans || s.challan_count || 0) === 0 && Number(s.total_deductees || s.deductee_count || 0) === 0;
      if (hasNoTracesRecords) {
        setMessage("TRACES records were not detected. This may be because the uploaded file is encrypted, zipped incorrectly, or invalid.");
      } else {
        setMessage("TRACES parsed successfully.");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "TRACES parse failed.");
    } finally {
      setUploading(false);
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(new Blob([blob]));
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    link.parentNode?.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const extractApiErrorMessage = async (error: any, fallback: string): Promise<string> => {
    const detail = error?.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail) return JSON.stringify(detail);
    const payload = error?.response?.data;
    if (payload instanceof Blob) {
      try {
        const text = await payload.text();
        if (text) {
          try {
            const parsed = JSON.parse(text);
            const parsedDetail = parsed?.detail ?? parsed?.message ?? parsed;
            if (typeof parsedDetail === "string" && parsedDetail.trim()) return parsedDetail;
            return JSON.stringify(parsedDetail);
          } catch {
            return text;
          }
        }
      } catch {
        // no-op
      }
    }
    return error?.message || fallback;
  };

  const downloadTemplateFile = async () => {
    const templateName = `tds_${active}_template.xlsx`;
    const templateTypes: Array<"transactions" | "ledger" | "traces" | "tds_working"> =
      active === "tds_working" ? ["tds_working", "transactions"] : [ingestionApiType];
    let lastError: any = null;
    for (const templateType of templateTypes) {
      try {
        const blob = await tdsApi.downloadTemplate(templateType);
        downloadBlob(blob, templateName);
        if (templateType !== ingestionApiType) {
          setMessage("TDS Working template endpoint is unavailable in current backend. Downloaded transaction template as fallback.");
        }
        return;
      } catch (error: any) {
        lastError = error;
      }
    }
    const msg = await extractApiErrorMessage(lastError, "Template download failed.");
    setMessage(msg);
  };

  const saveParsedTraces = async (mode: "prompt" | "overwrite" | "append" | unknown = "prompt") => {
    if (!structuredData) return setMessage("Parse TRACES first.");
    setSaving(true);
    setMessage("");
    try {
      const safeMode: "prompt" | "overwrite" | "append" =
        mode === "overwrite" || mode === "append" || mode === "prompt" ? mode : "prompt";
      if (typeof (tdsApi as any).saveParsedTraces !== "function") {
        throw new Error("saveParsedTraces API method is unavailable in current frontend bundle.");
      }
      const response = await tdsApi.saveParsedTraces({
        upload_id: validation?.upload_id || "",
        structured_data: structuredData,
        summary: structuredData?.summary || validation?.summary || {},
        meta: {
          ...meta,
          fy: meta.fy || structuredData?.batch_header?.financial_year || "",
          ay: meta.ay || structuredData?.batch_header?.assessment_year || fyToAy(meta.fy) || "",
          quarter: meta.quarter || structuredData?.batch_header?.quarter || "",
          return_type: meta.return_type || structuredData?.batch_header?.return_type || "",
          tan: structuredData?.batch_header?.tan || "",
        },
        mode: safeMode,
      });
      if (response?.conflict) {
        setSaveConflict({ show: true, existingCount: Number(response?.existing_count || 0) });
        setMessage("Data already exists for selected criteria. Choose overwrite or append.");
        return;
      }
      setSaveConflict({ show: false, existingCount: 0 });
      setMessage(`TRACES saved (id ${response.id}).`);
      try {
        const options = await tdsApi.getSavedTracesOptions();
        setSavedOptions({
          fy: options?.fy || [],
          ay: options?.ay || [],
          quarter: options?.quarter || [],
          return_type: options?.return_type || [],
        });
      } catch {
        // Do not fail save if options endpoint is unavailable in current backend runtime.
      }
    } catch (error: any) {
      const backendDetail = error?.response?.data?.detail;
      const backendMsg = typeof backendDetail === "string" ? backendDetail : backendDetail ? JSON.stringify(backendDetail) : "";
      setMessage(backendMsg || error?.message || "TRACES save failed.");
    } finally {
      setSaving(false);
    }
  };

  const exportFromSaved = async (format: "xlsx" | "pdf") => {
    try {
      const blob = await tdsApi.exportTracesFromSaved({
        structured_data: structuredData || undefined,
        format,
        fy: meta.fy,
        ay: meta.ay,
        quarter: meta.quarter,
        return_type: meta.return_type,
      });
      downloadBlob(blob, `traces_export.${format}`);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Export failed.");
    }
  };

  const loadSaved = async () => {
    try {
      const params: { fy?: string; quarter?: string; type?: string } = {};
      if (meta.fy) params.fy = meta.fy;
      if (meta.quarter) params.quarter = meta.quarter;
      if (meta.return_type) params.type = meta.return_type;
      const data = await tdsApi.getLatestSavedTraces(params);
      setSavedView(data);
      if (data?.found) {
        setStructuredData(data.structured_data || null);
        setPreviewRows(data.rows || []);
        setValidation((prev) =>
          prev
            ? {
                ...prev,
                summary: data.summary || prev.summary,
              }
            : null,
        );
        const scopeParts = [
          params.fy ? `FY/Tax Year=${params.fy}` : "FY/Tax Year=All",
          params.quarter ? `Quarter=${params.quarter}` : "Quarter=All",
          params.type ? `Return Type=${params.type}` : "Return Type=All",
        ];
        const loadedRows = Number(data?.rows?.length || 0);
        setMessage(`Loaded saved data (${scopeParts.join(", ")}). Rows loaded: ${loadedRows}.`);
      } else {
        const hasSelection = Boolean(params.fy || params.quarter || params.type);
        setMessage(hasSelection ? "Data not found for selected filters." : "No saved data found.");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to load saved TRACES.");
    }
  };

  const deleteSaved = async () => {
    try {
      const loadedMeta = savedView?.meta || {};
      const resolvedFy = String(loadedMeta.fy || "");
      const resolvedAy = String(loadedMeta.ay || fyToAy(resolvedFy) || "");
      const params = {
        fy: resolvedFy,
        ay: resolvedAy,
        quarter: String(loadedMeta.quarter || ""),
        return_type: String(loadedMeta.return_type || ""),
      };
      if (!params.fy || !params.quarter || !params.return_type) {
        setMessage("Load saved data first, then delete the loaded dataset.");
        return;
      }
      const response = await tdsApi.deleteSavedTraces({
        ...params,
      });
      const scopeParts = [
        `FY/Tax Year=${params.fy}`,
        `Quarter=${params.quarter}`,
        `Return Type=${params.return_type}`,
      ];
      setMessage(`Deleted loaded data (${scopeParts.join(", ")}). Files: ${response?.deleted_files || 0}, Rows: ${response?.deleted_rows || 0}.`);
      setSavedView(null);
      setStructuredData(null);
      setPreviewRows([]);
      const options = await tdsApi.getSavedTracesOptions();
      setSavedOptions({
        fy: options?.fy || [],
        ay: options?.ay || [],
        quarter: options?.quarter || [],
        return_type: options?.return_type || [],
      });
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to delete saved data.");
    }
  };

  const onDropFile = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    const picked = e.dataTransfer.files?.[0];
    if (!picked) return;
    const name = picked.name.toLowerCase();
    const validForTraces = name.endsWith(".tds");
    const validForNonTraces = name.endsWith(".csv") || name.endsWith(".xlsx") || name.endsWith(".xls");
    if ((isTracesMode && !validForTraces) || (!isTracesMode && !validForNonTraces)) {
      setMessage(isTracesMode ? "Only .tds files are allowed." : "Only .csv/.xlsx/.xls files are allowed.");
      return;
    }
    setFile(picked);
  };

  useEffect(() => {
    if (!isTracesMode) return;
    (async () => {
      try {
        const options = await tdsApi.getSavedTracesOptions();
        setSavedOptions({
          fy: options?.fy || [],
          ay: options?.ay || [],
          quarter: options?.quarter || [],
          return_type: options?.return_type || [],
        });
      } catch {
        // keep UI usable even if options endpoint fails
      }
    })();
  }, [isTracesMode]);

  useEffect(() => {
    if (!isTransactionMode) return;
    (async () => {
      try {
        const options = await tdsApi.getSavedTransactionOptions(transactionIngestionType);
        setTxFyOptions(options?.fy || []);
      } catch {
        // keep page usable
      }
    })();
  }, [isTransactionMode, transactionIngestionType]);
  useEffect(() => {
    if (txSummaryPage !== txSummarySafePage) setTxSummaryPage(txSummarySafePage);
  }, [txSummaryPage, txSummarySafePage]);
  useEffect(() => {
    if (!txSummaryOpen) return;
    const defaults: Record<string, boolean> = {};
    txSummaryItems.forEach((item) => {
      if (item.saveable) defaults[item.local_id] = true;
    });
    setTxSummarySelection(defaults);
  }, [txSummaryOpen, txSummaryItems]);

  const saveRows = async (
    mode: "prompt" | "overwrite" | "append" = "prompt",
    rowsToSave: Record<string, unknown>[] = previewRows,
  ) => {
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then save to database.");
      return null;
    }
    const preparedRows = (rowsToSave || [])
      .filter((row) => !Boolean((row as any)?.__row_deleted))
      .map((row) => stripTxUiRow(row));
    if (!preparedRows.length) {
      setMessage("No preview rows available to save.");
      return null;
    }
    setSaving(true);
    setMessage("");
    try {
      const response = await tdsApi.commitIngestion(ingestionApiType, validation.upload_id, preparedRows, mode);
      setMessage(`Saved. Inserted ${response.inserted}, skipped ${response.skipped}.`);
      if (isLedgerMode) {
        const ignored = await tdsApi.listIgnoredLedger();
        setIgnoredCount(ignored.count || 0);
      }
      return response;
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Commit failed.");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const openTransactionSaveSummary = async () => {
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then open save summary.");
      return;
    }
    const activeRows = (previewRows as TxPreviewRow[]).filter((row) => !row.__row_deleted);
    if (!activeRows.length) {
      setMessage("No preview rows available to summarize.");
      return;
    }
    try {
      setTxSummarySubmitting(true);
      setMessage("");
      const res = await tdsApi.getTransactionSaveSummary(transactionIngestionType, activeRows.map((row) => stripTxUiRow(row)));
      const items = (res?.items || []) as TxSaveSummaryItem[];
      setTxSummarySourceRows(activeRows);
      setTxSummaryItems(items);
      setTxSummaryFailures({});
      setTxSummarySearch("");
      setTxSummaryCategoryFilter("all");
      setTxSummarySortBy("category");
      setTxSummarySortDir("asc");
      setTxSummaryPage(1);
      setTxDuplicateSaveMode("overwrite");
      setTxSummaryOpen(true);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Could not prepare save summary.");
    } finally {
      setTxSummarySubmitting(false);
    }
  };

  const toggleTxSummaryRow = (localId: string, checked: boolean) => {
    setTxSummarySelection((prev) => ({ ...prev, [localId]: checked }));
  };

  const applyTxSummaryCategorySelection = (category: TxSaveSummaryCategory, checked: boolean) => {
    setTxSummarySelection((prev) => {
      const next = { ...prev };
      txSummaryItems
        .filter((item) => item.category === category)
        .forEach((item) => {
          next[item.local_id] = checked;
        });
      return next;
    });
  };

  const applyTxSummaryGlobalSelection = (checked: boolean) => {
    setTxSummarySelection((prev) => {
      const next = { ...prev };
      txSummaryItems.forEach((item) => {
        next[item.local_id] = checked;
      });
      return next;
    });
  };

  const startTxRowEdit = (rowId: string) => {
    const source = (previewRows as TxPreviewRow[]).find((row) => row.__row_id === rowId);
    if (!source || source.__row_deleted) return;
    const baseline = stripTxUiRow(source);
    setTxRowEditing((prev) => ({ ...prev, [rowId]: true }));
    setTxRowBaselines((prev) => ({ ...prev, [rowId]: baseline }));
    setTxRowDrafts((prev) => ({ ...prev, [rowId]: { ...baseline } }));
  };

  const updateTxRowDraft = (rowId: string, key: string, value: string) => {
    setTxRowDrafts((prev) => {
      const base = prev[rowId] || {};
      return { ...prev, [rowId]: syncTxAliasField(base, key, value) };
    });
  };

  const cancelTxRowEdit = (rowId: string) => {
    setTxRowEditing((prev) => ({ ...prev, [rowId]: false }));
    setTxRowDrafts((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setTxRowBaselines((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  };

  const commitTxRowEdit = (rowId: string) => {
    const draft = txRowDrafts[rowId];
    if (!draft) {
      cancelTxRowEdit(rowId);
      return;
    }
    setPreviewRows((prev) =>
      (prev as TxPreviewRow[]).map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              ...draft,
            } as TxPreviewRow)
          : row,
      ),
    );
    cancelTxRowEdit(rowId);
  };

  const toggleTxRowDelete = (rowId: string) => {
    setPreviewRows((prev) =>
      (prev as TxPreviewRow[]).map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              __row_deleted: !row.__row_deleted,
            } as TxPreviewRow)
          : row,
      ),
    );
    if (txRowEditing[rowId]) {
      cancelTxRowEdit(rowId);
    }
  };

  const confirmTransactionSaveSelected = async () => {
    const selected = txSummaryItems.filter((item) => txSummarySelection[item.local_id] && item.saveable);
    if (!selected.length || txSummarySubmitting) return;
    if (!window.confirm(`Confirm save for ${selected.length} selected valid transaction row(s)?`)) return;

    const selectedKeys = new Set(selected.map((x) => x.local_id));
    const rowsToSave = txSummarySourceRows.filter((_, index) => {
      const item = txSummaryItems[index];
      return item ? selectedKeys.has(item.local_id) : false;
    });
    const hasDuplicateSelection = selected.some((item) => item.category === "modified" || item.category === "duplicate");
    const mode: "prompt" | "overwrite" | "append" = hasDuplicateSelection ? txDuplicateSaveMode : "prompt";

    try {
      setTxSummarySubmitting(true);
      setTxSummaryFailures({});
      const response = await saveRows(mode, rowsToSave);
      if (response) {
        setTxSummaryOpen(false);
        setTxSummarySelection({});
        setTxSummarySourceRows([]);
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || error?.message || "Save failed.");
    } finally {
      setTxSummarySubmitting(false);
    }
  };

  const loadSavedTransactions = async () => {
    try {
      const modeLabel = transactionIngestionType === "tds_working" ? "TDS Working" : "transaction";
      const data = await tdsApi.loadSavedTransactions(transactionIngestionType, { fy: txFy || undefined, basis: txBasis });
      const loadedRows = withTxUiRows(data?.rows || []);
      setPreviewRows(loadedRows);
      if (loadedRows.length) {
        const invalidRows = loadedRows.filter((row: any) => String(row?.status || "").trim().toLowerCase() === "invalid").length;
        const totalRows = loadedRows.length;
        const validRows = totalRows - invalidRows;
        const syntheticUploadId = `saved-${transactionIngestionType}-${Date.now()}`;
        setValidation({
          upload_id: syntheticUploadId,
          total_rows: totalRows,
          valid_rows: validRows,
          invalid_rows: invalidRows,
          error_count: invalidRows,
          preview_rows: loadedRows.map((row) => stripTxUiRow(row)),
          errors: [],
        });
      } else {
        setValidation(null);
      }
      setTxRowEditing({});
      setTxRowDrafts({});
      setTxRowBaselines({});
      setTxLoadedKeys((data?.rows || []).map((x: any) => String(x?.record_key || x?.voucher_no || "")).filter(Boolean));
      if (data?.found) {
        setMessage(`Loaded saved ${modeLabel} data (FY/Tax Year=${txFy || "ALL"}, basis=${txBasis}). Rows: ${data?.count || 0}.`);
      } else {
        setMessage(txFy ? "Data not found for selected FY/Tax Year and basis." : `No saved ${modeLabel} data found.`);
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to load saved data.");
    }
  };

  const deleteLoadedTransactions = async () => {
    if (!txLoadedKeys.length) {
      setMessage("Load saved data first, then delete viewed data.");
      return;
    }
    try {
      const modeLabel = transactionIngestionType === "tds_working" ? "TDS Working" : "transaction";
      const resp = await tdsApi.deleteSavedTransactions(transactionIngestionType, txLoadedKeys);
      setMessage(`Deleted viewed ${modeLabel} rows: ${resp?.deleted || 0}.`);
      setPreviewRows([]);
      setTxRowEditing({});
      setTxRowDrafts({});
      setTxRowBaselines({});
      setTxLoadedKeys([]);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to delete viewed data.");
    }
  };

  return (
    <div className="space-y-4">
      <PageCard title="Data Ingestion" subtitle="Upload, validate, preview, correct, and save TDS ingestion files">
        <div className="grid gap-2 md:grid-cols-4">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                setActive(tab.key);
                setValidation(null);
                setPreviewRows([]);
                setTxRowEditing({});
                setTxRowDrafts({});
                setTxRowBaselines({});
                setStructuredData(null);
                setMessage("");
                setProgress(0);
                setTxSummaryOpen(false);
                setTxSummaryItems([]);
                setTxSummarySelection({});
                setTxSummarySourceRows([]);
              }}
              className={`rounded-xl border p-3 text-left transition-all duration-200 ${
                active === tab.key ? "border-cyan-400 bg-cyan-50 shadow-sm" : "border-slate-200 hover:border-cyan-200 hover:bg-slate-50"
              }`}
            >
              <p className="text-sm font-semibold text-slate-800">{tab.label}</p>
              <p className="mt-1 text-xs text-slate-500">{tab.hint}</p>
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label
            className={`w-full cursor-pointer rounded-lg border border-dashed px-4 py-3 text-sm transition md:w-auto ${dragActive ? "border-cyan-500 bg-cyan-50 text-cyan-900" : "border-slate-300 bg-slate-50 text-slate-700 hover:border-cyan-300 hover:bg-cyan-50"}`}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDropFile}
          >
            <input
              type="file"
              className="hidden"
              accept={isTracesMode ? ".tds,text/plain" : ".csv,.xlsx,.xls"}
              onChange={(e) => {
                const picked = e.target.files?.[0] || null;
                if (picked) {
                  const name = picked.name.toLowerCase();
                  const validForTraces = name.endsWith(".tds");
                  const validForNonTraces = name.endsWith(".csv") || name.endsWith(".xlsx") || name.endsWith(".xls");
                  if ((isTracesMode && !validForTraces) || (!isTracesMode && !validForNonTraces)) {
                    setMessage(isTracesMode ? "Only .tds files are allowed." : "Only .csv/.xlsx/.xls files are allowed.");
                    return;
                  }
                }
                setFile(picked);
              }}
            />
            <span>{file ? file.name : "Choose file"}</span>
            <p className="mt-1 text-xs text-slate-500">
              {isTracesMode ? "Drag and drop .tds file here" : "Drag and drop .csv/.xlsx/.xls file here"}
            </p>
          </label>
          <button onClick={runValidation} disabled={uploading || !file} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {uploading ? "Validating..." : "Validate Upload"}
          </button>
          <button
            onClick={() => void downloadTemplateFile()}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
          >
            Download Template
          </button>
          {isTracesMode && (
            <>
              <button onClick={parseTraces} disabled={uploading || !file} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Parse TRACES
              </button>
              <button onClick={() => saveParsedTraces("prompt")} disabled={saving || !structuredData} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
                {saving ? "Saving..." : "Save Parsed"}
              </button>
              <button onClick={() => exportFromSaved("xlsx")} disabled={!structuredData && !savedView?.found} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Export XLSX
              </button>
              <button onClick={() => exportFromSaved("pdf")} disabled={!structuredData && !savedView?.found} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Export PDF
              </button>
            </>
          )}
          {!isTransactionMode && (
            <button onClick={() => void saveRows()} disabled={saving || !validation?.upload_id} className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
              Commit Valid Rows
            </button>
          )}
          {isLedgerMode && <StatusPill tone="amber" label={`Ignored entries: ${ignoredCount}`} />}
        </div>

        {isTracesMode && (
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <select
              value={meta.fy}
              onChange={(e) =>
                setMeta((p) => {
                  const fy = e.target.value;
                  if (!fy) {
                    return { ...p, fy: "", ay: "" };
                  }
                  return { ...p, fy, ay: fyToAy(fy) || p.ay };
                })
              }
              className="rounded border border-slate-300 px-2 py-1 text-sm"
            >
              <option value="">FY / Tax Year (All)</option>
              {fyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.quarter} onChange={(e) => setMeta((p) => ({ ...p, quarter: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Quarter (All)</option>
              {quarterOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.return_type} onChange={(e) => setMeta((p) => ({ ...p, return_type: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Return Type (All)</option>
              {returnTypeOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <button onClick={loadSaved} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Load Latest Saved</button>
            <button onClick={deleteSaved} className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">Delete Loaded Data</button>
          </div>
        )}
        {isTransactionMode && (
          <div className="mt-3 grid gap-2 md:grid-cols-3">
            <select value={txFy} onChange={(e) => setTxFy(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">FY / Tax Year (All)</option>
              {txFyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={txBasis} onChange={(e) => setTxBasis(e.target.value as "accounting" | "invoice")} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="accounting">Accounting Date</option>
              <option value="invoice">Invoice Date</option>
            </select>
            <button onClick={deleteLoadedTransactions} className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">Delete Viewed Data</button>
          </div>
        )}

        {(uploading || progress > 0) && (
          <div className="mt-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-cyan-500 transition-all duration-500" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}
        {message && <p className="mt-3 text-sm text-slate-700">{typeof message === "string" ? message : JSON.stringify(message)}</p>}
      </PageCard>

      {isTracesMode && (
        <PageCard title="TRACES Summary" subtitle="Live parsed summary and structured preview">
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="emerald" label={`Challans: ${tracesSummary.challans}`} />
            <StatusPill tone="emerald" label={`Deductees: ${tracesSummary.deductees}`} />
            <StatusPill tone="amber" label={`Total Tax: ${tracesSummary.tax.toFixed(2)}`} />
            <StatusPill tone="slate" label={`Warnings: ${validation?.warnings?.length || 0}`} />
          </div>
          <div className="mb-3 flex gap-2 text-xs">
            {["deductor", "challans", "deductees"].map((x) => (
              <button key={x} onClick={() => setSelectedTab(x as any)} className={`rounded px-3 py-1 ${selectedTab === x ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>
                {x === "deductor" ? "Deductor Info" : x.charAt(0).toUpperCase() + x.slice(1)}
              </button>
            ))}
          </div>
          {selectedTab === "deductor" && (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>{deductorColumns.map((c) => <th key={c.key} className="px-2 py-2 text-left">{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  <tr>
                    {deductorColumns.map((c) => (
                      <td key={c.key} className="border-t border-slate-100 px-2 py-1">{String(structuredData?.batch_header?.[c.key] ?? "-")}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          {selectedTab === "challans" && (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {challanColumns.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-left">
                        <button type="button" className="flex items-center gap-1" onClick={() => openFilterPopup("challan", c.key)}>
                          <span>{c.label}</span><span>▼</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedChallanRows.length ? sortedChallanRows.map((r: any, i: number) => (
                    <tr key={`ch-${i}`}>
                      {challanColumns.map((c) => {
                        const value =
                          c.key === "deductee_count"
                            ? (r?.deductees?.length ?? 0)
                            : r?.[c.key];
                        return (
                          <td key={c.key} className="border-t border-slate-100 px-2 py-1">
                            {value ?? "-"}
                          </td>
                        );
                      })}
                    </tr>
                  )) : <tr><td className="px-2 py-2 text-slate-500" colSpan={challanColumns.length}>No challans found for selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {selectedTab === "deductees" && (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {deducteeColumns.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-left">
                        <button type="button" className="flex items-center gap-1" onClick={() => openFilterPopup("deductee", c.key)}>
                          <span>{c.label}</span><span>▼</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedDeducteeRows.length ? sortedDeducteeRows.map((r: any, i: number) => (
                    <tr key={`dd-${i}`}>
                      {deducteeColumns.map((c) => (
                        <td key={c.key} className="border-t border-slate-100 px-2 py-1">{String(r?.[c.key] ?? "-")}</td>
                      ))}
                    </tr>
                  )) : <tr><td className="px-2 py-2 text-slate-500" colSpan={deducteeColumns.length}>No deductees found for selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {isTransactionMode && (
        <PageCard title={active === "tds_working" ? "TDS Working Preview" : "Transactions Preview"} subtitle="Books-style upload preview table">
          {validation && (
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <StatusPill tone="slate" label={`Total Rows: ${validation.total_rows || 0}`} />
              <StatusPill tone="emerald" label={`Valid Rows: ${validation.valid_rows || 0}`} />
              <StatusPill tone="rose" label={`Invalid Rows: ${validation.invalid_rows || 0}`} />
              <StatusPill tone="amber" label={`Errors: ${validation.error_count || 0}`} />
            </div>
          )}
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="slate" label={`Rows: ${txRows.filter((r: any) => !r?.__row_deleted).length}`} />
            <StatusPill tone="emerald" label={`Valid: ${txTotals.valid}`} />
            <StatusPill tone="rose" label={`Invalid: ${txTotals.invalid}`} />
            <StatusPill tone="amber" label={`Amount: ${txTotals.amount.toFixed(2)}`} />
            <StatusPill tone="amber" label={`Books TDS: ${txTotals.booksTds.toFixed(2)}`} />
          </div>
          <div className="mb-3 flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
            <button onClick={() => setTxPage((p) => Math.max(1, p - 1))} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Prev</button>
            <button onClick={() => setTxPage((p) => (p * txPageSize < txRows.length ? p + 1 : p))} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Next</button>
            <button onClick={loadSavedTransactions} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Load Saved</button>
            <button
              onClick={openTransactionSaveSummary}
              disabled={saving}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 disabled:text-slate-500"
            >
              {saving ? "Saving..." : "Save Records"}
            </button>
          </div>
          {txRows.length > 0 ? (
            <div className="max-h-80 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {txColumns.map((c) => (
                      <th key={c} className="px-2 py-2 text-left">
                        <button type="button" className="flex items-center gap-1" onClick={() => openFilterPopup("tx", c)}>
                          <span>{txColumnLabels[c] || c}</span><span>▼</span>
                        </button>
                      </th>
                    ))}
                    <th className="px-2 py-2 text-left">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {txPagedRows.map((r: any, i) => {
                    const rowId = String(r?.__row_id || `tx-${i}`);
                    const isDeleted = Boolean(r?.__row_deleted);
                    const isEditing = Boolean(txRowEditing[rowId]) && !isDeleted;
                    const draft = txRowDrafts[rowId] || {};
                    return (
                      <tr key={rowId} className={`${String(r?.status || "") === "invalid" ? "bg-rose-50" : "bg-white"} ${isDeleted ? "opacity-60" : ""}`}>
                        {txColumns.map((c) => (
                          <td key={`${rowId}-${c}`} className="border-t border-slate-100 px-2 py-1">
                            {isEditing ? (
                              <input
                                value={String(draft?.[c] ?? r?.[c] ?? "")}
                                onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              String(r?.[c] ?? "")
                            )}
                          </td>
                        ))}
                        <td className="border-t border-slate-100 px-2 py-1">
                          <div className="flex items-center gap-2">
                            {isDeleted ? (
                              <>
                                <span className="text-[11px] text-slate-500">Deleted</span>
                                <button onClick={() => toggleTxRowDelete(rowId)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">Undo Delete</button>
                              </>
                            ) : isEditing ? (
                              <>
                                <button onClick={() => commitTxRowEdit(rowId)} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">Done</button>
                                <button onClick={() => cancelTxRowEdit(rowId)} className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">Cancel</button>
                              </>
                            ) : (
                              <>
                                <button onClick={() => startTxRowEdit(rowId)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">Edit</button>
                                <button onClick={() => toggleTxRowDelete(rowId)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">Delete</button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
              No rows to preview yet. Upload a populated file or use <strong>Download Template</strong> first.
            </div>
          )}
          {Boolean(validation?.errors?.length) && (
            <div className="mt-3 max-h-48 overflow-auto rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
              <p className="mb-1 font-semibold">Validation Errors</p>
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="px-2 py-1 text-left">Row</th>
                    <th className="px-2 py-1 text-left">Code</th>
                    <th className="px-2 py-1 text-left">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {(validation?.errors || []).slice(0, 100).map((err, idx) => (
                    <tr key={`txe-${idx}`}>
                      <td className="px-2 py-1">{err.row_number}</td>
                      <td className="px-2 py-1">{err.error_code}</td>
                      <td className="px-2 py-1">{err.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {filterPopup.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[320px] rounded-lg bg-white p-3 shadow-xl">
            <div className="flex gap-2 text-sm">
              <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setSortState({ table: filterPopup.table, col: filterPopup.col, dir: "asc" })}>Sort A to Z</button>
              <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setSortState({ table: filterPopup.table, col: filterPopup.col, dir: "desc" })}>Sort Z to A</button>
            </div>
            <div className="mt-2">
              <input
                value={filterSearch}
                onChange={(e) => setFilterSearch(e.target.value)}
                placeholder="Search"
                className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
              />
            </div>
            <div className="mt-2 max-h-56 overflow-auto rounded border border-slate-200 p-2 text-sm">
              <label className="mb-1 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={popupOptions.length > 0 && popupOptions.every((v) => filterTempSelection.includes(v))}
                  onChange={(e) => {
                    if (e.target.checked) setFilterTempSelection(Array.from(new Set([...filterTempSelection, ...popupOptions])));
                    else setFilterTempSelection((prev) => prev.filter((x) => !popupOptions.includes(x)));
                  }}
                />
                <span>(Select All)</span>
              </label>
              {popupOptions.map((v) => (
                <label key={v} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={filterTempSelection.includes(v)}
                    onChange={(e) =>
                      setFilterTempSelection((prev) =>
                        e.target.checked ? Array.from(new Set([...prev, v])) : prev.filter((x) => x !== v),
                      )
                    }
                  />
                  <span>{v}</span>
                </label>
              ))}
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setFilterPopup({ open: false, table: "challan", col: "" })}>Cancel</button>
              <button
                className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                onClick={() => {
                  if (filterPopup.table === "challan") {
                    setChallanFilters((p) => ({ ...p, [filterPopup.col]: filterTempSelection }));
                  } else if (filterPopup.table === "deductee") {
                    setDeducteeFilters((p) => ({ ...p, [filterPopup.col]: filterTempSelection }));
                  } else {
                    setTxFilters((p) => ({ ...p, [filterPopup.col]: filterTempSelection }));
                  }
                  setFilterPopup({ open: false, table: "challan", col: "" });
                }}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {saveConflict.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[420px] rounded-lg bg-white p-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Data Already Exists</h3>
            <p className="mt-2 text-sm text-slate-700">Found {saveConflict.existingCount} saved dataset(s) for this Entity/FY/Tax Year/Quarter/Return Type.</p>
            <p className="mt-1 text-sm text-slate-700">Choose how to save this parsed file:</p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setSaveConflict({ show: false, existingCount: 0 })}>Cancel</button>
              <button className="rounded border border-amber-300 bg-amber-50 px-3 py-1 text-sm text-amber-800" onClick={() => saveParsedTraces("append")}>Append</button>
              <button className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-800" onClick={() => saveParsedTraces("overwrite")}>Overwrite All</button>
            </div>
          </div>
        </div>
      )}
      {txSummaryOpen && (
        <div className="fixed inset-0 z-[90] bg-black/45 p-1 sm:p-2">
          <div className="mx-auto flex h-[calc(100vh-8px)] w-[calc(100vw-8px)] max-w-none flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:h-[calc(100vh-16px)] sm:w-[calc(100vw-16px)]">
            <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-4">
              <h4 className="text-lg font-semibold text-slate-900">{active === "tds_working" ? "TDS Working Save Summary" : "Transaction Save Summary"}</h4>
              <p className="mt-1 text-xs text-slate-500">Confirm Save will process only selected valid items.</p>
            </div>
            <div className="flex-1 overflow-auto p-4 md:p-5">
              <div className="grid gap-2 text-xs md:grid-cols-4">
                {(["new", "modified", "duplicate", "invalid"] as TxSaveSummaryCategory[]).map((category) => (
                  <div key={category} className={`rounded-lg border p-2 ${TX_SAVE_SUMMARY_CATEGORY_META[category].card}`}>
                    <p className="font-semibold">{TX_SAVE_SUMMARY_CATEGORY_META[category].label}: {txSummaryCounts[category]}</p>
                    <div className="mt-2 flex gap-2">
                      <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyTxSummaryCategorySelection(category, true)}>Select All</button>
                      <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyTxSummaryCategorySelection(category, false)}>Unselect</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button onClick={() => applyTxSummaryGlobalSelection(true)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Select All</button>
                <button onClick={() => applyTxSummaryGlobalSelection(false)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Clear Selection</button>
                <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">Selected: {txSummarySelectedCount}</span>
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs text-emerald-800">Valid Selected: {txSummarySelectedValidCount}</span>
                <select value={txDuplicateSaveMode} onChange={(e) => setTxDuplicateSaveMode(e.target.value as "overwrite" | "append")} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="overwrite">Duplicates: Overwrite</option>
                  <option value="append">Duplicates: Append</option>
                </select>
                <input value={txSummarySearch} onChange={(e) => { setTxSummarySearch(e.target.value); setTxSummaryPage(1); }} placeholder="Search in summary" className="ml-auto min-w-[220px] rounded border border-slate-300 px-3 py-1 text-xs" />
                <select value={txSummaryCategoryFilter} onChange={(e) => { setTxSummaryCategoryFilter(e.target.value as "all" | TxSaveSummaryCategory); setTxSummaryPage(1); }} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="all">All Categories</option>
                  <option value="new">New</option>
                  <option value="modified">Modified</option>
                  <option value="duplicate">Duplicate</option>
                  <option value="invalid">Invalid</option>
                </select>
                <select value={txSummarySortBy} onChange={(e) => setTxSummarySortBy(e.target.value as TxSaveSummarySortBy)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="category">Sort by Category</option>
                  <option value="voucher_no">Sort by Voucher</option>
                  <option value="party_name">Sort by Party</option>
                  <option value="status">Sort by Status</option>
                </select>
                <select value={txSummarySortDir} onChange={(e) => setTxSummarySortDir(e.target.value as TxSaveSummarySortDir)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
              </div>
              {Object.keys(txSummaryFailures).length ? (
                <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
                  {Object.values(txSummaryFailures).slice(0, 5).join(" | ")}
                </div>
              ) : null}
              <div className="mt-3 max-h-[calc(100vh-310px)] overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-[1650px] text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr className="text-left text-slate-600">
                      <th className="px-2 py-2">Select</th>
                      <th className="px-2 py-2">Category</th>
                      <th className="px-2 py-2">Voucher No</th>
                      <th className="px-2 py-2">Record Key</th>
                      <th className="px-2 py-2">Accounting Date</th>
                      <th className="px-2 py-2">Invoice Date</th>
                      <th className="px-2 py-2">Party Name</th>
                      <th className="px-2 py-2">PAN</th>
                      <th className="px-2 py-2">Section</th>
                      <th className="px-2 py-2">Amount</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2">Change / Error Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txSummaryPageRows.map((item) => (
                      <tr key={item.local_id} className={`border-t border-slate-100 align-top ${TX_SAVE_SUMMARY_CATEGORY_META[item.category].row}`}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={!!txSummarySelection[item.local_id]}
                            onChange={(e) => toggleTxSummaryRow(item.local_id, e.target.checked)}
                            aria-label={`Select summary row ${item.record_key}`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <span className={`rounded-full border px-2 py-0.5 ${TX_SAVE_SUMMARY_CATEGORY_META[item.category].chip}`}>{TX_SAVE_SUMMARY_CATEGORY_META[item.category].label}</span>
                        </td>
                        <td className="px-2 py-2 font-medium text-slate-800">{item.voucher_no || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.record_key || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.accounting_date || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.invoice_date || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.party_name || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.party_pan || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.section || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{Number(item.amount || 0).toFixed(2)}</td>
                        <td className="px-2 py-2 text-slate-700">{item.row_status}</td>
                        <td className="px-2 py-2">
                          {item.category === "modified" && item.changed_fields.length ? (
                            <div className="overflow-auto rounded border border-amber-200 bg-amber-50">
                              <table className="min-w-[420px] text-[11px]">
                                <thead>
                                  <tr className="text-left text-amber-900">
                                    <th className="px-2 py-1">Field</th>
                                    <th className="px-2 py-1">Old Value</th>
                                    <th className="px-2 py-1">New Value</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {item.changed_fields.map((field) => (
                                    <tr key={`${item.local_id}-${field}`} className="border-t border-amber-200">
                                      <td className="px-2 py-1 font-semibold text-amber-900">{field}</td>
                                      <td className="px-2 py-1 text-rose-700">{String(item.existing_data?.[field] ?? "-")}</td>
                                      <td className="px-2 py-1 font-semibold text-emerald-800">{String(item.new_data?.[field] ?? "-")}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : item.category === "duplicate" ? (
                            <p className="text-violet-700">Duplicate row with no field changes.</p>
                          ) : item.category === "invalid" ? (
                            <p className="text-rose-700">{item.validation_errors.join(" ") || "Validation failed."}</p>
                          ) : (
                            <p className="text-slate-600">Ready to save</p>
                          )}
                          {txSummaryFailures[item.local_id] ? (
                            <p className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">Save failed: {txSummaryFailures[item.local_id]}</p>
                          ) : null}
                          {!item.saveable ? <p className="mt-1 text-[11px] text-slate-500">Not saveable</p> : null}
                        </td>
                      </tr>
                    ))}
                    {!txSummaryPageRows.length ? (
                      <tr>
                        <td colSpan={12} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                <div>Page {txSummarySafePage}/{txSummaryTotalPages}</div>
                <div className="flex gap-2">
                  <button onClick={() => setTxSummaryPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button>
                  <button onClick={() => setTxSummaryPage((p) => Math.min(txSummaryTotalPages, p + 1))} className="rounded border px-2 py-1">Next</button>
                  <select value={txSummaryPageSize} onChange={(e) => { setTxSummaryPageSize(Number(e.target.value)); setTxSummaryPage(1); }} className="rounded border px-2 py-1">
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="shrink-0 border-t border-slate-200 bg-white p-4">
              <div className="flex gap-2">
                <button onClick={() => setTxSummaryOpen(false)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
                <button
                  disabled={txSummarySubmitting || saving || txSummarySelectedValidCount < 1}
                  onClick={confirmTransactionSaveSelected}
                  className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {txSummarySubmitting ? "Saving..." : "Confirm Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

