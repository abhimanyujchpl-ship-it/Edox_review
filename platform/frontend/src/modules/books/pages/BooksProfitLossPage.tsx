import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  BarChart3,
  BookOpen,
  Calculator,
  CalendarDays,
  Eye,
  FileDown,
  FileSpreadsheet,
  Filter,
  IndianRupee,
  Layers,
  Loader2,
  PieChart,
  Printer,
  RefreshCcw,
  RotateCcw,
  Table2,
  TrendingDown,
  TrendingUp,
  WalletCards,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { exportExcel, type ExportColumn } from "../../../lib/export";
import { cn } from "../../../lib/utils";

type LineNature = "income" | "direct-expense" | "indirect-expense";
type SourceModule = "Sales" | "Purchase" | "Expenses" | "Receipts" | "Payments" | "Journal" | "Ledger";
type ReportKey = "statement" | "monthly" | "category" | "ledger" | "comparative" | "previous";

type PeriodFilters = {
  fromDate: string;
  toDate: string;
  financialYear: string;
  month: string;
  quarter: string;
  branch: string;
};

type BooksScope = {
  companyId: number | null;
  entityBookId: number | null;
  companyName: string;
};

type NormalizedTransaction = {
  id: string;
  date: string;
  voucherNumber: string;
  voucherType: string;
  partyName: string;
  ledgerName: string;
  category: string;
  amount: number;
  debit: number;
  credit: number;
  nature: LineNature;
  reference: string;
  narration: string;
  sourceModule: SourceModule;
  branch: string;
};

type LedgerLine = {
  id: string;
  ledgerName: string;
  category: string;
  nature: LineNature;
  currentAmount: number;
  previousAmount: number;
  difference: number;
  differencePercent: number | null;
  transactions: NormalizedTransaction[];
};

type MonthlyRow = {
  id: string;
  month: string;
  salesRevenue: number;
  otherIncome: number;
  totalIncome: number;
  directExpenses: number;
  grossProfit: number;
  indirectExpenses: number;
  netProfit: number;
  profitMargin: number | null;
};

type CategoryRow = {
  id: string;
  categoryName: string;
  ledgerCount: number;
  currentAmount: number;
  previousAmount: number;
  difference: number;
  differencePercent: number | null;
  contributionPercent: number | null;
  transactions: NormalizedTransaction[];
};

type SummaryTotals = {
  totalIncome: number;
  salesRevenue: number;
  otherIncome: number;
  directExpenses: number;
  costOfGoodsSold: number;
  grossProfit: number;
  indirectExpenses: number;
  netProfit: number;
  profitMargin: number | null;
  grossMargin: number | null;
};

type ReportPreview = {
  key: ReportKey;
  title: string;
  description: string;
  headers: string[];
  rows: string[][];
  emptyMessage: string;
};

type DrilldownState = {
  title: string;
  subtitle: string;
  transactions: NormalizedTransaction[];
} | null;

type RawSalesInvoice = Record<string, unknown>;
type RawCreditNote = Record<string, unknown>;
type RawPurchaseInvoice = Record<string, unknown>;
type RawDebitNote = Record<string, unknown>;
type RawReceipt = Record<string, unknown>;
type RawExpenseVoucher = Record<string, unknown>;

type RawJournalVoucher = {
  id?: unknown;
  journalVoucherNumber?: unknown;
  journalDate?: unknown;
  entryType?: unknown;
  referenceNumber?: unknown;
  costCenterBranch?: unknown;
  narration?: unknown;
  status?: unknown;
  lines?: unknown;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";

const BOOKS_PURCHASE_INVOICE_STORAGE_PREFIX = "books_purchase_invoices";
const BOOKS_PURCHASE_DEBIT_NOTE_STORAGE_PREFIX = "books_purchase_debit_notes";
const BOOKS_RECEIPT_STORAGE_PREFIX = "books_receipts";
const BOOKS_JOURNAL_STORAGE_PREFIX = "books_journal_vouchers";
const BOOKS_SUPPLIER_STORAGE_PREFIX = "books_suppliers";
const BOOKS_DISPATCH_STORAGE_PREFIX = "books_dispatch_from_addresses";

const incomeCategories = ["Sales", "Service Income", "Commission Income", "Interest Income", "Rent Income", "Other Income"];
const directExpenseCategories = ["Purchases", "Freight Inward", "Direct Wages", "Manufacturing Expenses", "Power and Fuel", "Other Direct Expenses"];
const indirectExpenseCategories = [
  "Rent",
  "Salary",
  "Electricity",
  "Internet",
  "Office Expenses",
  "Travelling Expenses",
  "Professional Fees",
  "Repairs and Maintenance",
  "Bank Charges",
  "Advertisement",
  "Depreciation",
  "Interest on Loan",
  "Other Indirect Expenses",
];

const reportConfigs: { key: ReportKey; title: string; description: string; icon: LucideIcon }[] = [
  { key: "statement", title: "Profit & Loss Statement", description: "Income, expenses, gross result, and net result.", icon: BookOpen },
  { key: "monthly", title: "Monthly Profit & Loss", description: "Month-wise income, expenses, and margin.", icon: CalendarDays },
  { key: "category", title: "Category-wise Profit & Loss", description: "P&L buckets with contribution and comparison.", icon: PieChart },
  { key: "ledger", title: "Ledger-wise Profit & Loss", description: "Ledger-level current and previous period movement.", icon: Table2 },
  { key: "comparative", title: "Comparative Profit & Loss", description: "Current period against the previous period.", icon: Layers },
  { key: "previous", title: "Previous Period Comparison", description: "Current and previous summary totals.", icon: RotateCcw },
];

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readScope(): BooksScope {
  if (typeof window === "undefined") return { companyId: null, entityBookId: null, companyName: "" };
  const companyId = parseStoredPositiveInt(window.localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(window.localStorage.getItem(SELECTED_BOOK_KEY));
  return {
    companyId,
    entityBookId: companyId && entityBookId ? entityBookId : null,
    companyName: String(window.localStorage.getItem(SELECTED_COMPANY_NAME_KEY) || "").trim(),
  };
}

function getBooksApiParams(scope = readScope()) {
  return Object.fromEntries(
    Object.entries({ company_id: scope.companyId, entity_book_id: scope.entityBookId }).filter(([, value]) => value !== null),
  );
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function formatCurrency(value: number): string {
  const amount = roundMoney(value);
  const sign = amount < 0 ? "-" : "";
  return `${sign}Rs. ${Math.abs(amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  return `${roundMoney(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
}

function formatNumber(value: number): string {
  return (Number.isFinite(value) ? value : 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function formatDate(value: string): string {
  if (!value) return "-";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function parseDate(value: string): Date | null {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isoFromDate(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(value: string, days: number): string {
  const parsed = parseDate(value);
  if (!parsed) return value;
  parsed.setDate(parsed.getDate() + days);
  return isoFromDate(parsed);
}

function daysBetweenInclusive(fromDate: string, toDate: string): number {
  const from = parseDate(fromDate);
  const to = parseDate(toDate);
  if (!from || !to) return 0;
  return Math.max(1, Math.floor((to.getTime() - from.getTime()) / 86400000) + 1);
}

function currentFinancialYearValue(date = new Date()): string {
  const year = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${year}-${year + 1}`;
}

function financialYearRange(value: string): { fromDate: string; toDate: string } {
  const startYear = Number(value.split("-")[0]);
  if (!Number.isInteger(startYear) || startYear <= 0) {
    const fallback = currentFinancialYearValue();
    return financialYearRange(fallback);
  }
  return { fromDate: `${startYear}-04-01`, toDate: `${startYear + 1}-03-31` };
}

function financialYearLabel(value: string): string {
  const [start, end] = value.split("-");
  return `FY ${start}-${String(end || "").slice(-2)}`;
}

function buildFinancialYearOptions(): string[] {
  const current = Number(currentFinancialYearValue().split("-")[0]);
  return Array.from({ length: 7 }, (_, index) => {
    const year = current - 3 + index;
    return `${year}-${year + 1}`;
  }).reverse();
}

function monthRange(value: string): { fromDate: string; toDate: string } {
  const [yearRaw, monthRaw] = value.split("-");
  const year = Number(yearRaw);
  const monthIndex = Number(monthRaw) - 1;
  if (!Number.isInteger(year) || !Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return { fromDate: "", toDate: "" };
  }
  return {
    fromDate: `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`,
    toDate: isoFromDate(new Date(year, monthIndex + 1, 0)),
  };
}

function quarterRange(financialYear: string, quarter: string): { fromDate: string; toDate: string } {
  const startYear = Number(financialYear.split("-")[0]);
  const ranges: Record<string, { month: number; endMonth: number; endYearOffset: number }> = {
    Q1: { month: 3, endMonth: 5, endYearOffset: 0 },
    Q2: { month: 6, endMonth: 8, endYearOffset: 0 },
    Q3: { month: 9, endMonth: 11, endYearOffset: 0 },
    Q4: { month: 0, endMonth: 2, endYearOffset: 1 },
  };
  const config = ranges[quarter];
  if (!config || !Number.isInteger(startYear)) return { fromDate: "", toDate: "" };
  const fromYear = quarter === "Q4" ? startYear + 1 : startYear;
  const toYear = startYear + config.endYearOffset;
  return {
    fromDate: isoFromDate(new Date(fromYear, config.month, 1)),
    toDate: isoFromDate(new Date(toYear, config.endMonth + 1, 0)),
  };
}

function defaultFilters(): PeriodFilters {
  const financialYear = currentFinancialYearValue();
  const range = financialYearRange(financialYear);
  return {
    fromDate: range.fromDate,
    toDate: range.toDate,
    financialYear,
    month: "",
    quarter: "",
    branch: "all",
  };
}

function previousPeriod(filters: PeriodFilters): { fromDate: string; toDate: string } {
  const days = daysBetweenInclusive(filters.fromDate, filters.toDate);
  const previousTo = addDays(filters.fromDate, -1);
  const previousFrom = addDays(previousTo, -(days - 1));
  return { fromDate: previousFrom, toDate: previousTo };
}

function isWithinDateRange(dateValue: string, fromDate: string, toDate: string): boolean {
  if (!dateValue) return false;
  if (fromDate && dateValue < fromDate) return false;
  if (toDate && dateValue > toDate) return false;
  return true;
}

function safeId(prefix: string, index: number): string {
  return `${prefix}-${index}-${Math.round(Math.random() * 100000)}`;
}

function readRecordField(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = key.includes(".")
      ? key.split(".").reduce<unknown>((current, part) => {
          if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
          return (current as Record<string, unknown>)[part];
        }, row)
      : row[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    return value;
  }
  return undefined;
}

function readString(row: Record<string, unknown>, keys: string[]): string {
  return String(readRecordField(row, keys) ?? "").trim();
}

function readAmount(row: Record<string, unknown>, keys: string[], fallback = 0): number {
  const value = readRecordField(row, keys);
  return value === undefined ? fallback : toNumber(value);
}

function readArray(row: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = row[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function extractRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  for (const key of ["items", "rows", "data", "records", "results", "values", "invoices", "vouchers", "transactions"]) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return [];
}

function scopedStorageKey(prefix: string, companyId: number | null, entityBookId: number | null) {
  return `${prefix}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function readStorageRows<T>(
  keys: string[],
  normalize: (value: unknown, index: number) => T | null,
  matches?: (value: unknown) => boolean,
): T[] {
  if (typeof window === "undefined") return [];
  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const rows = extractRows(JSON.parse(raw))
        .filter((row) => (matches ? matches(row) : true))
        .map(normalize)
        .filter((row): row is T => Boolean(row));
      if (rows.length) return rows;
    } catch {
      // Ignore malformed browser storage rows.
    }
  }
  return [];
}

function storageKeysByPrefix(prefix: string, scope = readScope()): string[] {
  if (typeof window === "undefined") return [];
  const baseKeys = [
    scopedStorageKey(prefix, scope.companyId, scope.entityBookId),
    scopedStorageKey(prefix, scope.companyId, null),
    scopedStorageKey(prefix, null, null),
  ];
  const keys = [...baseKeys];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (key?.startsWith(`${prefix}:`) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

function candidateKeys(existingKeys: string[], matches: (key: string) => boolean): string[] {
  if (typeof window === "undefined") return [];
  const seen = new Set(existingKeys);
  const keys: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key || seen.has(key) || !matches(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

function hasAnyField(row: Record<string, unknown>, fields: string[]) {
  return fields.some((field) => readRecordField(row, [field]) !== undefined);
}

function normalizeSalesInvoice(value: unknown, index: number): RawSalesInvoice | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const invoiceNumber = readString(row, ["invoiceNumber", "invoice_number", "billNumber", "bill_number", "voucherNumber", "voucher_number"]);
  const customerName = readString(row, ["customerName", "customer_name", "partyName", "party_name", "buyerName", "buyer_name"]);
  if (!invoiceNumber && !customerName) return null;
  const itemRows = readArray(row, ["invoiceItems", "invoice_items", "items", "lineItems", "line_items"]);
  const itemTaxable = itemRows.reduce<number>((sum, item) => {
    const itemRow = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const quantity = readAmount(itemRow, ["quantity", "qty"], 1) || 1;
    const rate = readAmount(itemRow, ["rate", "unitRate", "unit_rate"]);
    const discount = readAmount(itemRow, ["discount", "discountAmount", "discount_amount"]);
    return sum + readAmount(itemRow, ["taxableValue", "taxable_value", "amount"], Math.max(0, quantity * rate - discount));
  }, 0);
  return {
    ...row,
    id: readString(row, ["id"]) || safeId("sales", index),
    invoiceNumber,
    invoiceDate: readString(row, ["invoiceDate", "invoice_date", "voucherDate", "voucher_date", "date"]),
    customerName,
    taxableValue: readAmount(row, ["taxableValue", "taxable_value", "taxableAmount", "taxable_amount", "subtotal", "sub_total"], itemTaxable),
    totalInvoiceValue: readAmount(row, ["totalInvoiceValue", "total_invoice_value", "totalAmount", "total_amount", "amount"]),
    description: readString(row, ["description", "itemDescription", "item_description", "particulars", "narration"]),
    branch: readString(row, ["branch", "branchName", "branch_name", "costCenterBranch", "cost_center_branch"]),
  };
}

function normalizeCreditNote(value: unknown, index: number): RawCreditNote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const number = readString(row, ["creditNoteNumber", "credit_note_number", "noteNumber", "note_number", "voucherNumber", "voucher_number"]);
  if (!number) return null;
  return {
    ...row,
    id: readString(row, ["id"]) || safeId("credit-note", index),
    creditNoteNumber: number,
    creditNoteDate: readString(row, ["creditNoteDate", "credit_note_date", "noteDate", "note_date", "date"]),
    customerName: readString(row, ["customerName", "customer_name", "partyName", "party_name"]),
    taxableValueReduction: readAmount(row, ["taxableValueReduction", "taxable_value_reduction", "taxableValue", "taxable_value", "amount"]),
    branch: readString(row, ["branch", "branchName", "branch_name"]),
  };
}

function normalizePurchaseInvoice(value: unknown, index: number): RawPurchaseInvoice | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const voucherNumber = readString(row, ["supplierInvoiceNumber", "supplier_invoice_number", "invoiceNumber", "invoice_number", "billNumber", "bill_number", "voucherNumber", "voucher_number"]);
  const supplierName = readString(row, ["supplierName", "supplier_name", "vendorName", "vendor_name", "partyName", "party_name"]);
  if (!voucherNumber && !supplierName) return null;
  const itemRows = readArray(row, ["items", "lineItems", "line_items", "purchaseItems", "purchase_items"]);
  const itemTaxable = itemRows.reduce<number>((sum, item) => {
    const itemRow = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const quantity = readAmount(itemRow, ["quantity", "qty"], 1) || 1;
    const rate = readAmount(itemRow, ["rate", "unitRate", "unit_rate"]);
    return sum + readAmount(itemRow, ["taxableValue", "taxable_value", "amount"], Math.max(0, quantity * rate));
  }, 0);
  return {
    ...row,
    id: readString(row, ["id"]) || safeId("purchase", index),
    supplierInvoiceNumber: voucherNumber,
    supplierInvoiceDate: readString(row, ["supplierInvoiceDate", "supplier_invoice_date", "invoiceDate", "invoice_date", "billDate", "bill_date", "date"]),
    supplierName,
    purchaseType: readString(row, ["purchaseType", "purchase_type"]) || "Goods Purchase",
    ledger: readString(row, ["ledger", "ledgerName", "ledger_name"]),
    taxableValue: readAmount(row, ["taxableValue", "taxable_value", "taxableAmount", "taxable_amount", "subtotal", "sub_total"], itemTaxable),
    remarks: readString(row, ["remarks", "notes", "narration"]),
    branch: readString(row, ["branch", "branchName", "branch_name", "costCenterBranch", "cost_center_branch"]),
  };
}

function normalizeDebitNote(value: unknown, index: number): RawDebitNote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const debitNoteNumber = readString(row, ["debitNoteNumber", "debit_note_number", "noteNumber", "note_number", "voucherNumber", "voucher_number"]);
  if (!debitNoteNumber) return null;
  return {
    ...row,
    id: readString(row, ["id"]) || safeId("debit-note", index),
    debitNoteNumber,
    debitNoteDate: readString(row, ["debitNoteDate", "debit_note_date", "noteDate", "note_date", "date"]),
    supplierName: readString(row, ["supplierName", "supplier_name", "vendorName", "vendor_name", "partyName", "party_name"]),
    taxableValueReduction: readAmount(row, ["taxableValueReduction", "taxable_value_reduction", "taxableValue", "taxable_value", "amount"]),
    reason: readString(row, ["reason", "remarks", "notes"]),
    branch: readString(row, ["branch", "branchName", "branch_name"]),
  };
}

function normalizeReceipt(value: unknown, index: number): RawReceipt | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const receiptVoucherNumber = readString(row, ["receiptVoucherNumber", "receipt_voucher_number", "voucherNumber", "voucher_number"]);
  if (!receiptVoucherNumber) return null;
  return {
    ...row,
    id: readString(row, ["id"]) || safeId("receipt", index),
    receiptVoucherNumber,
    receiptVoucherDate: readString(row, ["receiptVoucherDate", "receipt_voucher_date", "voucherDate", "voucher_date", "date"]),
    receiptType: readString(row, ["receiptType", "receipt_type"]) || "Customer Receipt",
    partyName: readString(row, ["partyName", "party_name", "customerName", "customer_name"]),
    receiptAmount: readAmount(row, ["receiptAmount", "receipt_amount", "amount"]),
    tdsDeducted: readAmount(row, ["tdsDeducted", "tds_deducted"]),
    gstAmount: readAmount(row, ["gstAmount", "gst_amount"]),
    incomeType: readString(row, ["incomeType", "income_type"]),
    receiptDescription: readString(row, ["receiptDescription", "receipt_description", "description", "narration"]),
    referenceVoucherNumber: readString(row, ["referenceVoucherNumber", "reference_voucher_number", "referenceNumber", "reference_number"]),
    branch: readString(row, ["branch", "branchName", "branch_name", "costCenterBranch", "cost_center_branch"]),
  };
}

function normalizeExpenseVoucher(value: unknown, index: number): RawExpenseVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const voucherNumber = readString(row, ["voucherNumber", "voucher_number", "expenseVoucherNumber", "expense_voucher_number", "billNumber", "bill_number"]);
  const expenseCategory = readString(row, ["expenseCategory", "expense_category", "category"]);
  if (!voucherNumber && !expenseCategory) return null;
  return {
    ...row,
    id: readString(row, ["id"]) || safeId("expense", index),
    voucherNumber,
    voucherDate: readString(row, ["voucherDate", "voucher_date", "expenseDate", "expense_date", "invoiceDate", "invoice_date", "date"]),
    vendorName: readString(row, ["vendorName", "vendor_name", "supplierName", "supplier_name", "partyName", "party_name"]),
    expenseCategory,
    expenseLedger: readString(row, ["expenseLedger", "expense_ledger", "ledger", "ledgerName", "ledger_name"]),
    taxableAmount: readAmount(row, ["taxableAmount", "taxable_amount", "taxableValue", "taxable_value", "amount"]),
    totalBillAmount: readAmount(row, ["totalBillAmount", "total_bill_amount", "billAmount", "bill_amount", "totalAmount", "total_amount"]),
    invoiceNumber: readString(row, ["invoiceNumber", "invoice_number", "billNumber", "bill_number"]),
    remarks: readString(row, ["remarks", "notes", "narration", "expenseDescription", "expense_description"]),
    branch: readString(row, ["branch", "branchName", "branch_name", "costCenterBranch", "cost_center_branch"]),
  };
}

function readStoredPurchaseInvoices(): RawPurchaseInvoice[] {
  const keys = storageKeysByPrefix(BOOKS_PURCHASE_INVOICE_STORAGE_PREFIX);
  const rows = readStorageRows(keys, normalizePurchaseInvoice);
  if (rows.length) return dedupeByKey(rows, (row) => `${row.supplierInvoiceNumber || row.id}|${row.supplierName || ""}`);
  const fallbackKeys = candidateKeys(keys, (key) => {
    const compact = key.toLowerCase().replace(/[-_\s:]/g, "");
    return !compact.includes("debitnote") && (compact.includes("purchaseinvoice") || compact.includes("supplierinvoice") || compact.includes("purchases"));
  });
  return dedupeByKey(readStorageRows(fallbackKeys, normalizePurchaseInvoice, looksLikePurchaseInvoice), (row) => `${row.supplierInvoiceNumber || row.id}|${row.supplierName || ""}`);
}

function readStoredDebitNotes(): RawDebitNote[] {
  const keys = storageKeysByPrefix(BOOKS_PURCHASE_DEBIT_NOTE_STORAGE_PREFIX);
  const rows = readStorageRows(keys, normalizeDebitNote);
  if (rows.length) return dedupeByKey(rows, (row) => `${row.debitNoteNumber || row.id}|${row.supplierName || ""}`);
  const fallbackKeys = candidateKeys(keys, (key) => key.toLowerCase().replace(/[-_\s:]/g, "").includes("debitnote"));
  return dedupeByKey(readStorageRows(fallbackKeys, normalizeDebitNote), (row) => `${row.debitNoteNumber || row.id}|${row.supplierName || ""}`);
}

function readStoredReceipts(): RawReceipt[] {
  return dedupeByKey(readStorageRows(storageKeysByPrefix(BOOKS_RECEIPT_STORAGE_PREFIX), normalizeReceipt), (row) => `${row.receiptVoucherNumber || row.id}`);
}

function readStoredJournals(): RawJournalVoucher[] {
  return readStorageRows(storageKeysByPrefix(BOOKS_JOURNAL_STORAGE_PREFIX), (value) => {
    if (!value || typeof value !== "object") return null;
    const row = value as RawJournalVoucher;
    if (!row.journalVoucherNumber && !row.id) return null;
    return row;
  });
}

function readStoredExpenseVouchers(): RawExpenseVoucher[] {
  const keys = candidateKeys([], (key) => {
    const compact = key.toLowerCase().replace(/[-_\s:]/g, "");
    if (compact.includes(BOOKS_SUPPLIER_STORAGE_PREFIX.replace(/_/g, ""))) return false;
    if (compact.includes(BOOKS_DISPATCH_STORAGE_PREFIX.replace(/_/g, ""))) return false;
    return compact.includes("expensevoucher") || compact.includes("expenses") || compact.includes("expense");
  });
  return dedupeByKey(readStorageRows(keys, normalizeExpenseVoucher, looksLikeExpenseVoucher), (row) => `${row.voucherNumber || row.id}|${row.expenseCategory || ""}`);
}

function looksLikePurchaseInvoice(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return hasAnyField(row, ["supplierInvoiceNumber", "supplier_invoice_number", "invoiceNumber", "invoice_number", "supplierName", "supplier_name", "taxableValue", "taxable_value", "purchaseType", "purchase_type"]);
}

function looksLikeExpenseVoucher(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return hasAnyField(row, ["expenseCategory", "expense_category", "expenseLedger", "expense_ledger", "voucherNumber", "voucher_number", "taxableAmount", "taxable_amount"]);
}

function dedupeByKey<T>(rows: T[], keyFor: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = keyFor(row).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function classifyIncomeCategory(value: string): string {
  const text = value.toLowerCase();
  if (text.includes("service")) return "Service Income";
  if (text.includes("commission")) return "Commission Income";
  if (text.includes("interest")) return "Interest Income";
  if (text.includes("rent")) return "Rent Income";
  if (text.includes("sales") || text.includes("revenue")) return "Sales";
  return "Other Income";
}

function purchaseClassification(row: RawPurchaseInvoice | RawDebitNote): { nature: LineNature | "skip"; category: string; ledgerName: string } {
  const purchaseType = String(row.purchaseType || "").toLowerCase();
  const ledgerText = String(row.ledger || row.ledgerName || "").toLowerCase();
  const text = `${purchaseType} ${ledgerText}`;
  if (text.includes("fixed asset")) return { nature: "skip", category: "Fixed Asset", ledgerName: "Fixed Asset Ledger" };
  if (text.includes("freight")) return { nature: "direct-expense", category: "Freight Inward", ledgerName: String(row.ledger || "Freight Inward Ledger") };
  if (text.includes("wage")) return { nature: "direct-expense", category: "Direct Wages", ledgerName: String(row.ledger || "Direct Wages Ledger") };
  if (text.includes("power") || text.includes("fuel")) return { nature: "direct-expense", category: "Power and Fuel", ledgerName: String(row.ledger || "Power and Fuel Ledger") };
  if (text.includes("raw material") || text.includes("goods purchase") || text.includes("purchase ledger")) {
    return { nature: "direct-expense", category: "Purchases", ledgerName: String(row.ledger || "Purchase Ledger") };
  }
  if (text.includes("consumable") || text.includes("manufacturing")) {
    return { nature: "direct-expense", category: "Manufacturing Expenses", ledgerName: String(row.ledger || "Manufacturing Expenses Ledger") };
  }
  if (text.includes("service purchase")) {
    return { nature: "direct-expense", category: "Other Direct Expenses", ledgerName: String(row.ledger || "Service Purchase Ledger") };
  }
  if (text.includes("expense purchase") || text.includes("expense ledger")) {
    return { nature: "indirect-expense", category: "Other Indirect Expenses", ledgerName: String(row.ledger || "Expense Ledger") };
  }
  return { nature: "direct-expense", category: "Purchases", ledgerName: String(row.ledger || "Purchase Ledger") };
}

function expenseClassification(category: string, ledgerName: string): { nature: LineNature; category: string } {
  const text = `${category} ${ledgerName}`.toLowerCase();
  if (text.includes("freight") || text.includes("delivery")) return { nature: "direct-expense", category: "Freight Inward" };
  if (text.includes("direct wage")) return { nature: "direct-expense", category: "Direct Wages" };
  if (text.includes("manufacturing")) return { nature: "direct-expense", category: "Manufacturing Expenses" };
  if (text.includes("power") || text.includes("fuel")) return { nature: "direct-expense", category: "Power and Fuel" };
  if (text.includes("rent")) return { nature: "indirect-expense", category: "Rent" };
  if (text.includes("salary")) return { nature: "indirect-expense", category: "Salary" };
  if (text.includes("electric")) return { nature: "indirect-expense", category: "Electricity" };
  if (text.includes("internet")) return { nature: "indirect-expense", category: "Internet" };
  if (text.includes("travel")) return { nature: "indirect-expense", category: "Travelling Expenses" };
  if (text.includes("professional")) return { nature: "indirect-expense", category: "Professional Fees" };
  if (text.includes("repair") || text.includes("maintenance")) return { nature: "indirect-expense", category: "Repairs and Maintenance" };
  if (text.includes("bank")) return { nature: "indirect-expense", category: "Bank Charges" };
  if (text.includes("advert")) return { nature: "indirect-expense", category: "Advertisement" };
  if (text.includes("depreciation")) return { nature: "indirect-expense", category: "Depreciation" };
  if (text.includes("interest")) return { nature: "indirect-expense", category: "Interest on Loan" };
  if (text.includes("office") || text.includes("stationery") || text.includes("software")) return { nature: "indirect-expense", category: "Office Expenses" };
  return { nature: "indirect-expense", category: "Other Indirect Expenses" };
}

function classifyJournalLine(ledgerName: string, ledgerGroup: string, debit: number, credit: number): { nature: LineNature; category: string; amount: number } | null {
  const text = `${ledgerName} ${ledgerGroup}`.toLowerCase();
  if (text.includes("profit & loss") || text.includes("profit and loss")) return null;
  if (/income|sales|revenue|receipt|commission|interest income|rent income/.test(text)) {
    return { nature: "income", category: classifyIncomeCategory(text), amount: roundMoney(credit - debit) };
  }
  if (/expense|purchase|cost|depreciation|salary|rent|repairs|freight|wage|power|fuel|bank charges|advertisement|professional/.test(text)) {
    const classified = expenseClassification(ledgerGroup || ledgerName, ledgerName);
    return { nature: classified.nature, category: classified.category, amount: roundMoney(debit - credit) };
  }
  return null;
}

function transactionFromSales(row: RawSalesInvoice, index: number): NormalizedTransaction {
  const amount = roundMoney(toNumber(row.taxableValue) || toNumber(row.totalInvoiceValue));
  return {
    id: `sales-${String(row.id || index)}`,
    date: String(row.invoiceDate || ""),
    voucherNumber: String(row.invoiceNumber || ""),
    voucherType: "Sales Invoice",
    partyName: String(row.customerName || ""),
    ledgerName: classifyIncomeCategory(String(row.description || "")) === "Service Income" ? "Service Income Ledger" : "Sales Revenue Ledger",
    category: classifyIncomeCategory(String(row.description || "Sales")),
    amount,
    debit: 0,
    credit: Math.max(0, amount),
    nature: "income",
    reference: String(row.orderNumber || row.referenceNumber || ""),
    narration: String(row.description || row.remarks || ""),
    sourceModule: "Sales",
    branch: String(row.branch || ""),
  };
}

function transactionFromCreditNote(row: RawCreditNote, index: number): NormalizedTransaction {
  const amount = -roundMoney(toNumber(row.taxableValueReduction));
  return {
    id: `credit-note-${String(row.id || index)}`,
    date: String(row.creditNoteDate || ""),
    voucherNumber: String(row.creditNoteNumber || ""),
    voucherType: "Credit Note",
    partyName: String(row.customerName || ""),
    ledgerName: "Sales Revenue Ledger",
    category: "Sales",
    amount,
    debit: Math.abs(amount),
    credit: 0,
    nature: "income",
    reference: String(row.originalInvoiceNumber || ""),
    narration: String(row.reason || "Sales return / credit note"),
    sourceModule: "Sales",
    branch: String(row.branch || ""),
  };
}

function transactionFromPurchase(row: RawPurchaseInvoice, index: number): NormalizedTransaction | null {
  const classification = purchaseClassification(row);
  if (classification.nature === "skip") return null;
  const amount = roundMoney(toNumber(row.taxableValue));
  return {
    id: `purchase-${String(row.id || index)}`,
    date: String(row.supplierInvoiceDate || ""),
    voucherNumber: String(row.supplierInvoiceNumber || ""),
    voucherType: "Purchase Entry",
    partyName: String(row.supplierName || ""),
    ledgerName: classification.ledgerName,
    category: classification.category,
    amount,
    debit: Math.max(0, amount),
    credit: 0,
    nature: classification.nature,
    reference: String(row.edoxEntryNumber || row.invoiceNumber || ""),
    narration: String(row.remarks || row.purchaseType || ""),
    sourceModule: "Purchase",
    branch: String(row.branch || ""),
  };
}

function transactionFromDebitNote(row: RawDebitNote, index: number): NormalizedTransaction {
  const amount = -roundMoney(toNumber(row.taxableValueReduction));
  return {
    id: `debit-note-${String(row.id || index)}`,
    date: String(row.debitNoteDate || ""),
    voucherNumber: String(row.debitNoteNumber || ""),
    voucherType: "Debit Note",
    partyName: String(row.supplierName || ""),
    ledgerName: "Purchase Ledger",
    category: "Purchases",
    amount,
    debit: 0,
    credit: Math.abs(amount),
    nature: "direct-expense",
    reference: String(row.originalPurchaseInvoiceNumber || ""),
    narration: String(row.reason || "Purchase return / debit note"),
    sourceModule: "Purchase",
    branch: String(row.branch || ""),
  };
}

function transactionFromReceipt(row: RawReceipt, index: number): NormalizedTransaction | null {
  if (String(row.receiptType || "") !== "Income Receipt") return null;
  const grossCredit = toNumber(row.receiptAmount) + toNumber(row.tdsDeducted);
  const amount = roundMoney(Math.max(0, grossCredit - toNumber(row.gstAmount)));
  const category = classifyIncomeCategory(String(row.incomeType || row.receiptDescription || "Other Income"));
  return {
    id: `income-receipt-${String(row.id || index)}`,
    date: String(row.receiptVoucherDate || ""),
    voucherNumber: String(row.receiptVoucherNumber || ""),
    voucherType: "Income Receipt",
    partyName: String(row.partyName || ""),
    ledgerName: String(row.incomeType || "") || `${category} Ledger`,
    category,
    amount,
    debit: 0,
    credit: amount,
    nature: "income",
    reference: String(row.referenceVoucherNumber || ""),
    narration: String(row.receiptDescription || ""),
    sourceModule: "Receipts",
    branch: String(row.branch || ""),
  };
}

function transactionFromExpense(row: RawExpenseVoucher, index: number): NormalizedTransaction {
  const ledgerName = String(row.expenseLedger || "") || `${String(row.expenseCategory || "Expense")} Ledger`;
  const classification = expenseClassification(String(row.expenseCategory || ""), ledgerName);
  const amount = roundMoney(toNumber(row.taxableAmount) || toNumber(row.totalBillAmount));
  return {
    id: `expense-${String(row.id || index)}`,
    date: String(row.voucherDate || ""),
    voucherNumber: String(row.voucherNumber || ""),
    voucherType: "Expense Voucher",
    partyName: String(row.vendorName || ""),
    ledgerName,
    category: classification.category,
    amount,
    debit: Math.max(0, amount),
    credit: 0,
    nature: classification.nature,
    reference: String(row.invoiceNumber || ""),
    narration: String(row.remarks || ""),
    sourceModule: "Expenses",
    branch: String(row.branch || ""),
  };
}

function transactionsFromJournal(row: RawJournalVoucher, index: number): NormalizedTransaction[] {
  const status = String(row.status || "");
  if (status && status !== "Posted" && status !== "Approved") return [];
  const lines = Array.isArray(row.lines) ? row.lines : [];
  const transactions = lines.map<NormalizedTransaction | null>((line, lineIndex) => {
    if (!line || typeof line !== "object") return null;
    const lineRow = line as Record<string, unknown>;
    const ledgerName = readString(lineRow, ["ledgerName", "ledger_name"]);
    const ledgerGroup = readString(lineRow, ["ledgerGroup", "ledger_group"]);
    const debit = readAmount(lineRow, ["debitAmount", "debit_amount", "debit"]);
    const credit = readAmount(lineRow, ["creditAmount", "credit_amount", "credit"]);
    const classified = classifyJournalLine(ledgerName, ledgerGroup, debit, credit);
    if (!classified || classified.amount === 0) return null;
    const transaction: NormalizedTransaction = {
      id: `journal-${String(row.id || index)}-${lineIndex}`,
      date: String(row.journalDate || ""),
      voucherNumber: String(row.journalVoucherNumber || ""),
      voucherType: String(row.entryType || "Journal"),
      partyName: "",
      ledgerName,
      category: classified.category,
      amount: classified.amount,
      debit,
      credit,
      nature: classified.nature,
      reference: String(row.referenceNumber || readString(lineRow, ["referenceNumber", "reference_number"])),
      narration: readString(lineRow, ["narration"]) || String(row.narration || ""),
      sourceModule: "Journal",
      branch: readString(lineRow, ["costCenterBranch", "cost_center_branch"]) || String(row.costCenterBranch || ""),
    };
    return transaction;
  });
  return transactions.filter((line): line is NormalizedTransaction => Boolean(line));
}

function buildTransactions(data: {
  salesInvoices: RawSalesInvoice[];
  creditNotes: RawCreditNote[];
  purchaseInvoices: RawPurchaseInvoice[];
  debitNotes: RawDebitNote[];
  receipts: RawReceipt[];
  journals: RawJournalVoucher[];
  expenses: RawExpenseVoucher[];
}): NormalizedTransaction[] {
  return [
    ...data.salesInvoices.map(transactionFromSales),
    ...data.creditNotes.map(transactionFromCreditNote),
    ...data.purchaseInvoices.map(transactionFromPurchase).filter((row): row is NormalizedTransaction => Boolean(row)),
    ...data.debitNotes.map(transactionFromDebitNote),
    ...data.receipts.map(transactionFromReceipt).filter((row): row is NormalizedTransaction => Boolean(row)),
    ...data.expenses.map(transactionFromExpense),
    ...data.journals.flatMap(transactionsFromJournal),
  ].filter((row) => row.date && Number.isFinite(row.amount));
}

function filterTransactions(rows: NormalizedTransaction[], filters: PeriodFilters): NormalizedTransaction[] {
  return rows.filter((row) => {
    if (!isWithinDateRange(row.date, filters.fromDate, filters.toDate)) return false;
    if (filters.branch !== "all" && row.branch !== filters.branch) return false;
    return true;
  });
}

function sumBy(rows: NormalizedTransaction[], predicate: (row: NormalizedTransaction) => boolean): number {
  return roundMoney(rows.filter(predicate).reduce((sum, row) => sum + row.amount, 0));
}

function calculateTotals(rows: NormalizedTransaction[]): SummaryTotals {
  const salesRevenue = sumBy(rows, (row) => row.nature === "income" && row.category === "Sales");
  const totalIncome = sumBy(rows, (row) => row.nature === "income");
  const otherIncome = roundMoney(totalIncome - salesRevenue);
  const directExpenses = sumBy(rows, (row) => row.nature === "direct-expense");
  const indirectExpenses = sumBy(rows, (row) => row.nature === "indirect-expense");
  const grossProfit = roundMoney(salesRevenue - directExpenses);
  const netProfit = roundMoney(grossProfit + otherIncome - indirectExpenses);
  return {
    totalIncome,
    salesRevenue,
    otherIncome,
    directExpenses,
    costOfGoodsSold: directExpenses,
    grossProfit,
    indirectExpenses,
    netProfit,
    profitMargin: totalIncome ? roundMoney((netProfit / totalIncome) * 100) : null,
    grossMargin: salesRevenue ? roundMoney((grossProfit / salesRevenue) * 100) : null,
  };
}

function buildLedgerLines(currentRows: NormalizedTransaction[], previousRows: NormalizedTransaction[]): LedgerLine[] {
  const groups = new Map<string, LedgerLine>();
  const add = (row: NormalizedTransaction, period: "current" | "previous") => {
    const key = `${row.nature}|${row.category}|${row.ledgerName}`;
    const existing = groups.get(key) || {
      id: key,
      ledgerName: row.ledgerName,
      category: row.category,
      nature: row.nature,
      currentAmount: 0,
      previousAmount: 0,
      difference: 0,
      differencePercent: null,
      transactions: [],
    };
    if (period === "current") {
      existing.currentAmount += row.amount;
      existing.transactions.push(row);
    } else {
      existing.previousAmount += row.amount;
    }
    groups.set(key, existing);
  };
  currentRows.forEach((row) => add(row, "current"));
  previousRows.forEach((row) => add(row, "previous"));
  return Array.from(groups.values())
    .map((row) => {
      const difference = roundMoney(row.currentAmount - row.previousAmount);
      return {
        ...row,
        currentAmount: roundMoney(row.currentAmount),
        previousAmount: roundMoney(row.previousAmount),
        difference,
        differencePercent: row.previousAmount ? roundMoney((difference / Math.abs(row.previousAmount)) * 100) : row.currentAmount ? 100 : null,
      };
    })
    .sort((a, b) => a.category.localeCompare(b.category) || a.ledgerName.localeCompare(b.ledgerName));
}

function monthKeysBetween(fromDate: string, toDate: string): string[] {
  const from = parseDate(fromDate);
  const to = parseDate(toDate);
  if (!from || !to || from > to) return [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), 1);
  const end = new Date(to.getFullYear(), to.getMonth(), 1);
  const keys: string[] = [];
  while (cursor <= end) {
    keys.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`);
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return keys;
}

function monthLabel(key: string): string {
  const parsed = new Date(`${key}-01T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return key;
  return parsed.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function buildMonthlyRows(rows: NormalizedTransaction[], filters: PeriodFilters): MonthlyRow[] {
  return monthKeysBetween(filters.fromDate, filters.toDate).map((key) => {
    const monthRows = rows.filter((row) => row.date.slice(0, 7) === key);
    const totals = calculateTotals(monthRows);
    return {
      id: key,
      month: monthLabel(key),
      salesRevenue: totals.salesRevenue,
      otherIncome: totals.otherIncome,
      totalIncome: totals.totalIncome,
      directExpenses: totals.directExpenses,
      grossProfit: totals.grossProfit,
      indirectExpenses: totals.indirectExpenses,
      netProfit: totals.netProfit,
      profitMargin: totals.profitMargin,
    };
  });
}

function categoryGroupName(row: NormalizedTransaction): string {
  if (row.nature === "income" && row.category !== "Sales") return "Other Income";
  if (row.nature === "income") return "Income";
  if (row.category === "Interest on Loan") return "Finance Cost";
  if (row.category === "Depreciation") return "Depreciation";
  if (row.nature === "direct-expense") return "Direct Expenses";
  return "Indirect Expenses";
}

function buildCategoryRows(currentRows: NormalizedTransaction[], previousRows: NormalizedTransaction[]): CategoryRow[] {
  const categories = ["Income", "Direct Expenses", "Indirect Expenses", "Other Income", "Finance Cost", "Depreciation"];
  const totalAbs = currentRows.reduce((sum, row) => sum + Math.abs(row.amount), 0);
  return categories.map((categoryName) => {
    const current = currentRows.filter((row) => categoryGroupName(row) === categoryName);
    const previous = previousRows.filter((row) => categoryGroupName(row) === categoryName);
    const currentAmount = roundMoney(current.reduce((sum, row) => sum + row.amount, 0));
    const previousAmount = roundMoney(previous.reduce((sum, row) => sum + row.amount, 0));
    const difference = roundMoney(currentAmount - previousAmount);
    const ledgerCount = new Set(current.map((row) => row.ledgerName)).size;
    return {
      id: categoryName,
      categoryName,
      ledgerCount,
      currentAmount,
      previousAmount,
      difference,
      differencePercent: previousAmount ? roundMoney((difference / Math.abs(previousAmount)) * 100) : currentAmount ? 100 : null,
      contributionPercent: totalAbs ? roundMoney((Math.abs(currentAmount) / totalAbs) * 100) : null,
      transactions: current,
    };
  });
}

function amountClass(value: number) {
  if (value < 0) return "text-rose-700";
  if (value > 0) return "text-slate-900";
  return "text-slate-500";
}

function validateFilters(filters: PeriodFilters): string[] {
  const errors: string[] = [];
  if (!filters.fromDate) errors.push("From Date is mandatory.");
  if (!filters.toDate) errors.push("To Date is mandatory.");
  if (filters.fromDate && filters.toDate && filters.toDate < filters.fromDate) errors.push("To Date should not be before From Date.");
  if (filters.financialYear && filters.fromDate && filters.toDate) {
    const range = financialYearRange(filters.financialYear);
    if (filters.fromDate < range.fromDate || filters.toDate > range.toDate) {
      errors.push("Financial Year filter should match the selected date range.");
    }
  }
  return errors;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function printTable(preview: ReportPreview): boolean {
  const popup = window.open("", "_blank", "noopener,noreferrer,width=1120,height=760");
  if (!popup) return false;
  const headers = preview.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const body = preview.rows.length
    ? preview.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell || "-")}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${preview.headers.length}">${escapeHtml(preview.emptyMessage)}</td></tr>`;
  popup.document.write(`<!doctype html>
    <html>
      <head>
        <title>${escapeHtml(preview.title)}</title>
        <style>
          body { font-family: Inter, Arial, sans-serif; color: #0f172a; padding: 24px; }
          h1 { font-size: 20px; margin: 0; }
          p { color: #64748b; font-size: 12px; margin: 6px 0 18px; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          th, td { border: 1px solid #e2e8f0; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f8fafc; color: #475569; text-transform: uppercase; font-size: 10px; }
          .total td { font-weight: 700; background: #f8fafc; }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(preview.title)}</h1>
        <p>${escapeHtml(preview.description)}</p>
        <table><thead><tr>${headers}</tr></thead><tbody>${body}</tbody></table>
        <script>window.onload = () => window.print();</script>
      </body>
    </html>`);
  popup.document.close();
  popup.focus();
  return true;
}

function asReportRows(rows: string[][]): { values: string[] }[] {
  return rows.map((values) => ({ values }));
}

function reportExportColumns(headers: string[]): ExportColumn<{ values: string[] }>[] {
  return headers.map((header, index) => ({ header, value: (row) => row.values[index] || "" }));
}

function buildStatementRows(totals: SummaryTotals, currentRows: NormalizedTransaction[]): string[][] {
  const amountFor = (nature: LineNature, category: string) => sumBy(currentRows, (row) => row.nature === nature && row.category === category);
  const rows: string[][] = [
    ["Income", ""],
    ...incomeCategories.map((category) => [category === "Sales" ? "Sales Revenue" : category, formatCurrency(amountFor("income", category))]),
    ["Total Income", formatCurrency(totals.totalIncome)],
    ["Direct Expenses", ""],
    ...directExpenseCategories.map((category) => [category, formatCurrency(amountFor("direct-expense", category))]),
    ["Total Direct Expenses", formatCurrency(totals.directExpenses)],
    [totals.grossProfit >= 0 ? "Gross Profit" : "Gross Loss", formatCurrency(totals.grossProfit)],
    ["Indirect Expenses", ""],
    ...indirectExpenseCategories.map((category) => [category, formatCurrency(amountFor("indirect-expense", category))]),
    ["Total Indirect Expenses", formatCurrency(totals.indirectExpenses)],
    [totals.netProfit >= 0 ? "Net Profit" : "Net Loss", formatCurrency(totals.netProfit)],
  ];
  return rows;
}

function buildReportPreview(
  key: ReportKey,
  filters: PeriodFilters,
  currentRows: NormalizedTransaction[],
  previousRows: NormalizedTransaction[],
  totals: SummaryTotals,
  previousTotals: SummaryTotals,
  ledgerLines: LedgerLine[],
  monthlyRows: MonthlyRow[],
  categoryRows: CategoryRow[],
): ReportPreview {
  const config = reportConfigs.find((report) => report.key === key) || reportConfigs[0];
  if (key === "monthly") {
    return {
      key,
      title: config.title,
      description: `${formatDate(filters.fromDate)} to ${formatDate(filters.toDate)}`,
      headers: ["Month", "Sales Revenue", "Other Income", "Total Income", "Direct Expenses", "Gross Profit", "Indirect Expenses", "Net Profit / Loss", "Profit Margin %"],
      rows: monthlyRows.map((row) => [
        row.month,
        formatCurrency(row.salesRevenue),
        formatCurrency(row.otherIncome),
        formatCurrency(row.totalIncome),
        formatCurrency(row.directExpenses),
        formatCurrency(row.grossProfit),
        formatCurrency(row.indirectExpenses),
        formatCurrency(row.netProfit),
        formatPercent(row.profitMargin),
      ]),
      emptyMessage: "No monthly Profit & Loss rows are available.",
    };
  }
  if (key === "category") {
    return {
      key,
      title: config.title,
      description: `${formatDate(filters.fromDate)} to ${formatDate(filters.toDate)}`,
      headers: ["Category Name", "Ledger Count", "Current Period Amount", "Previous Period Amount", "Difference", "Difference %", "Contribution %"],
      rows: categoryRows.map((row) => [
        row.categoryName,
        formatNumber(row.ledgerCount),
        formatCurrency(row.currentAmount),
        formatCurrency(row.previousAmount),
        formatCurrency(row.difference),
        formatPercent(row.differencePercent),
        formatPercent(row.contributionPercent),
      ]),
      emptyMessage: "No category-wise Profit & Loss rows are available.",
    };
  }
  if (key === "ledger" || key === "comparative") {
    return {
      key,
      title: config.title,
      description: `${formatDate(filters.fromDate)} to ${formatDate(filters.toDate)}`,
      headers: ["Ledger Name", "Category", "Current Period Amount", "Previous Period Amount", "Difference", "Difference %"],
      rows: ledgerLines.map((row) => [
        row.ledgerName,
        row.category,
        formatCurrency(row.currentAmount),
        formatCurrency(row.previousAmount),
        formatCurrency(row.difference),
        formatPercent(row.differencePercent),
      ]),
      emptyMessage: "No ledger-wise Profit & Loss rows are available.",
    };
  }
  if (key === "previous") {
    return {
      key,
      title: config.title,
      description: `${formatDate(filters.fromDate)} to ${formatDate(filters.toDate)}`,
      headers: ["Metric", "Current Period", "Previous Period", "Difference"],
      rows: [
        ["Total Income", formatCurrency(totals.totalIncome), formatCurrency(previousTotals.totalIncome), formatCurrency(totals.totalIncome - previousTotals.totalIncome)],
        ["Direct Expenses", formatCurrency(totals.directExpenses), formatCurrency(previousTotals.directExpenses), formatCurrency(totals.directExpenses - previousTotals.directExpenses)],
        ["Gross Profit / Loss", formatCurrency(totals.grossProfit), formatCurrency(previousTotals.grossProfit), formatCurrency(totals.grossProfit - previousTotals.grossProfit)],
        ["Indirect Expenses", formatCurrency(totals.indirectExpenses), formatCurrency(previousTotals.indirectExpenses), formatCurrency(totals.indirectExpenses - previousTotals.indirectExpenses)],
        ["Net Profit / Loss", formatCurrency(totals.netProfit), formatCurrency(previousTotals.netProfit), formatCurrency(totals.netProfit - previousTotals.netProfit)],
        ["Profit Margin %", formatPercent(totals.profitMargin), formatPercent(previousTotals.profitMargin), totals.profitMargin !== null && previousTotals.profitMargin !== null ? formatPercent(totals.profitMargin - previousTotals.profitMargin) : "-"],
      ],
      emptyMessage: "No previous period comparison rows are available.",
    };
  }
  return {
    key,
    title: config.title,
    description: `${formatDate(filters.fromDate)} to ${formatDate(filters.toDate)}`,
    headers: ["Particulars", "Amount"],
    rows: buildStatementRows(totals, currentRows),
    emptyMessage: "No Profit & Loss rows are available.",
  };
}

async function fetchApiRows(url: string, params: Record<string, unknown>): Promise<unknown[]> {
  try {
    const response = await api.get<unknown>(url, { params });
    return extractRows(response.data);
  } catch {
    return [];
  }
}

export default function BooksProfitLossPage() {
  const toast = useToast();
  const [scope, setScope] = useState<BooksScope>(() => readScope());
  const [draftFilters, setDraftFilters] = useState<PeriodFilters>(() => defaultFilters());
  const [appliedFilters, setAppliedFilters] = useState<PeriodFilters>(() => defaultFilters());
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [dataSourceNote, setDataSourceNote] = useState("");
  const [rawData, setRawData] = useState({
    salesInvoices: [] as RawSalesInvoice[],
    creditNotes: [] as RawCreditNote[],
    purchaseInvoices: [] as RawPurchaseInvoice[],
    debitNotes: [] as RawDebitNote[],
    receipts: [] as RawReceipt[],
    journals: [] as RawJournalVoucher[],
    expenses: [] as RawExpenseVoucher[],
  });
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("statement");
  const [drilldown, setDrilldown] = useState<DrilldownState>(null);

  async function loadData(showToast = false) {
    const currentScope = readScope();
    setScope(currentScope);
    setIsLoading(true);
    const params = getBooksApiParams(currentScope);
    const [salesRows, creditRows] = await Promise.all([
      fetchApiRows("/books/sales-invoices", params),
      fetchApiRows("/books/credit-notes", params),
    ]);
    const nextData = {
      salesInvoices: salesRows.map(normalizeSalesInvoice).filter((row): row is RawSalesInvoice => Boolean(row)),
      creditNotes: creditRows.map(normalizeCreditNote).filter((row): row is RawCreditNote => Boolean(row)),
      purchaseInvoices: readStoredPurchaseInvoices(),
      debitNotes: readStoredDebitNotes(),
      receipts: readStoredReceipts(),
      journals: readStoredJournals(),
      expenses: readStoredExpenseVouchers(),
    };
    setRawData(nextData);
    const localCount = nextData.purchaseInvoices.length + nextData.debitNotes.length + nextData.receipts.length + nextData.journals.length + nextData.expenses.length;
    const apiCount = nextData.salesInvoices.length + nextData.creditNotes.length;
    setDataSourceNote(apiCount || localCount ? `${formatNumber(apiCount)} API rows and ${formatNumber(localCount)} local Books rows loaded.` : "No Books transactions found for the selected scope.");
    setIsLoading(false);
    if (showToast) toast.success("Profit & Loss data refreshed.");
  }

  useEffect(() => {
    void loadData(false);
    const reload = () => void loadData(false);
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("storage", reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("storage", reload);
      window.removeEventListener("focus", reload);
    };
  }, []);

  const allTransactions = useMemo(() => buildTransactions(rawData), [rawData]);
  const previousRange = useMemo(() => previousPeriod(appliedFilters), [appliedFilters]);
  const previousFilters = useMemo<PeriodFilters>(() => ({ ...appliedFilters, fromDate: previousRange.fromDate, toDate: previousRange.toDate }), [appliedFilters, previousRange]);
  const currentRows = useMemo(() => filterTransactions(allTransactions, appliedFilters), [allTransactions, appliedFilters]);
  const previousRows = useMemo(() => filterTransactions(allTransactions, previousFilters), [allTransactions, previousFilters]);
  const totals = useMemo(() => calculateTotals(currentRows), [currentRows]);
  const previousTotals = useMemo(() => calculateTotals(previousRows), [previousRows]);
  const ledgerLines = useMemo(() => buildLedgerLines(currentRows, previousRows), [currentRows, previousRows]);
  const incomeLines = useMemo(() => ledgerLines.filter((row) => row.nature === "income"), [ledgerLines]);
  const directExpenseLines = useMemo(() => ledgerLines.filter((row) => row.nature === "direct-expense"), [ledgerLines]);
  const indirectExpenseLines = useMemo(() => ledgerLines.filter((row) => row.nature === "indirect-expense"), [ledgerLines]);
  const monthlyRows = useMemo(() => buildMonthlyRows(currentRows, appliedFilters), [appliedFilters, currentRows]);
  const categoryRows = useMemo(() => buildCategoryRows(currentRows, previousRows), [currentRows, previousRows]);
  const selectedReport = useMemo(() => buildReportPreview(selectedReportKey, appliedFilters, currentRows, previousRows, totals, previousTotals, ledgerLines, monthlyRows, categoryRows), [appliedFilters, categoryRows, currentRows, ledgerLines, monthlyRows, previousRows, previousTotals, selectedReportKey, totals]);
  const hasCurrentData = currentRows.length > 0;

  const branchOptions = useMemo(() => {
    const branches = Array.from(new Set(allTransactions.map((row) => row.branch).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    return branches;
  }, [allTransactions]);

  function updateFilters(patch: Partial<PeriodFilters>) {
    setDraftFilters((current) => ({ ...current, ...patch }));
  }

  function applyFinancialYear(value: string) {
    const range = financialYearRange(value);
    updateFilters({ financialYear: value, fromDate: range.fromDate, toDate: range.toDate, month: "", quarter: "" });
  }

  function applyMonth(value: string) {
    if (!value) {
      updateFilters({ month: "" });
      return;
    }
    const range = monthRange(value);
    updateFilters({ month: value, quarter: "", fromDate: range.fromDate, toDate: range.toDate, financialYear: currentFinancialYearValue(parseDate(range.fromDate) || new Date()) });
  }

  function applyQuarter(value: string) {
    if (!value) {
      updateFilters({ quarter: "" });
      return;
    }
    const range = quarterRange(draftFilters.financialYear, value);
    updateFilters({ quarter: value, month: "", fromDate: range.fromDate, toDate: range.toDate });
  }

  function applyFilters() {
    const errors = validateFilters(draftFilters);
    setValidationErrors(errors);
    if (errors.length) {
      toast.error(errors[0]);
      return;
    }
    setIsLoading(true);
    window.setTimeout(() => {
      setAppliedFilters(draftFilters);
      setIsLoading(false);
      toast.success("Profit & Loss report generated.");
    }, 250);
  }

  function resetFilters() {
    const next = defaultFilters();
    setDraftFilters(next);
    setAppliedFilters(next);
    setValidationErrors([]);
    toast.info("Profit & Loss filters reset.");
  }

  function exportReport(kind: "excel" | "pdf" | "print", key = selectedReportKey) {
    const preview = buildReportPreview(key, appliedFilters, currentRows, previousRows, totals, previousTotals, ledgerLines, monthlyRows, categoryRows);
    if (kind === "excel") {
      exportExcel(preview.title, reportExportColumns(preview.headers), asReportRows(preview.rows));
      toast.success(`${preview.title} exported.`);
      return;
    }
    if (printTable(preview)) {
      toast.success(kind === "pdf" ? `${preview.title} opened for PDF export.` : `${preview.title} opened for printing.`);
      return;
    }
    toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
  }

  function openLineDrilldown(line: LedgerLine) {
    if (!line.transactions.length) {
      toast.info("No current-period transactions are available for this line.");
      return;
    }
    setDrilldown({
      title: line.ledgerName,
      subtitle: `${line.category} - ${formatDate(appliedFilters.fromDate)} to ${formatDate(appliedFilters.toDate)}`,
      transactions: line.transactions,
    });
  }

  function openCategoryDrilldown(row: CategoryRow) {
    if (!row.transactions.length) {
      toast.info("No current-period transactions are available for this category.");
      return;
    }
    setDrilldown({
      title: row.categoryName,
      subtitle: `${formatNumber(row.ledgerCount)} ledger${row.ledgerCount === 1 ? "" : "s"} - ${formatDate(appliedFilters.fromDate)} to ${formatDate(appliedFilters.toDate)}`,
      transactions: row.transactions,
    });
  }

  const summaryCards = [
    { label: "Total Income", value: formatCurrency(totals.totalIncome), icon: IndianRupee },
    { label: "Sales Revenue", value: formatCurrency(totals.salesRevenue), icon: TrendingUp },
    { label: "Other Income", value: formatCurrency(totals.otherIncome), icon: WalletCards },
    { label: "Total Direct Expenses", value: formatCurrency(totals.directExpenses), icon: TrendingDown },
    { label: "Cost of Goods Sold", value: formatCurrency(totals.costOfGoodsSold), icon: Calculator },
    { label: totals.grossProfit >= 0 ? "Gross Profit" : "Gross Loss", value: formatCurrency(totals.grossProfit), icon: BarChart3 },
    { label: "Total Indirect Expenses", value: formatCurrency(totals.indirectExpenses), icon: Layers },
    { label: totals.netProfit >= 0 ? "Net Profit" : "Net Loss", value: formatCurrency(totals.netProfit), icon: totals.netProfit >= 0 ? TrendingUp : TrendingDown },
    { label: "Profit Margin %", value: formatPercent(totals.profitMargin), icon: PieChart },
    { label: "Selected Period", value: `${formatDate(appliedFilters.fromDate)} - ${formatDate(appliedFilters.toDate)}`, icon: CalendarDays },
  ];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 px-4 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Books / Profit & Loss</p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">Profit & Loss Account</h1>
            <p className="mt-1 text-xs text-slate-500">
              {scope.companyName || "Selected company"}{scope.entityBookId ? ` / Book #${scope.entityBookId}` : ""} / {financialYearLabel(appliedFilters.financialYear)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ActionButton icon={RefreshCcw} label="Refresh" onClick={() => void loadData(true)} disabled={isLoading} />
            <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportReport("excel", "statement")} />
            <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportReport("pdf", "statement")} />
            <ActionButton icon={Printer} label="Print" onClick={() => exportReport("print", "statement")} />
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Date Filter / Period Selection" subtitle={dataSourceNote || "Profit & Loss data is calculated from Books transactions."} icon={Filter} />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-7">
          <Field label="From Date" type="date" value={draftFilters.fromDate} onChange={(value) => updateFilters({ fromDate: value, month: "", quarter: "" })} required />
          <Field label="To Date" type="date" value={draftFilters.toDate} onChange={(value) => updateFilters({ toDate: value, month: "", quarter: "" })} required />
          <SelectField label="Financial Year" value={draftFilters.financialYear} onChange={applyFinancialYear} options={buildFinancialYearOptions().map((value) => ({ value, label: financialYearLabel(value) }))} />
          <Field label="Month" type="month" value={draftFilters.month} onChange={applyMonth} />
          <SelectField
            label="Quarter"
            value={draftFilters.quarter}
            onChange={applyQuarter}
            options={[
              { value: "Q1", label: "Q1 Apr-Jun" },
              { value: "Q2", label: "Q2 Jul-Sep" },
              { value: "Q3", label: "Q3 Oct-Dec" },
              { value: "Q4", label: "Q4 Jan-Mar" },
            ]}
            includeAllLabel="All quarters"
          />
          <SelectField
            label="Branch / Entity"
            value={draftFilters.branch}
            onChange={(value) => updateFilters({ branch: value })}
            options={branchOptions.map((value) => ({ value, label: value }))}
            includeAllLabel="All branches"
          />
          <div className="flex items-end gap-2">
            <ActionButton icon={Filter} label="Apply Filter" variant="primary" onClick={applyFilters} disabled={isLoading} />
            <IconButton icon={RotateCcw} label="Reset" onClick={resetFilters} />
          </div>
        </div>
        {validationErrors.length ? (
          <div className="border-t border-rose-100 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {validationErrors.map((error) => <p key={error}>{error}</p>)}
          </div>
        ) : null}
      </section>

      {isLoading ? (
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin" />
          Calculating Profit & Loss report
        </div>
      ) : null}

      {!hasCurrentData && !isLoading ? (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <p>No Profit & Loss transactions are available for the selected period. Summary values are shown as zero so the page remains ready for backend or saved Books data.</p>
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {summaryCards.map((card) => <SummaryCard key={card.label} {...card} />)}
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Panel title="Income Summary" subtitle="Sales and other operating income for the selected period." icon={TrendingUp}>
          <LedgerTable rows={incomeLines} emptyMessage="No income ledger rows are available." onOpen={openLineDrilldown} />
        </Panel>

        <Panel title="Direct Expense Summary" subtitle="Cost of goods sold and direct operating costs." icon={TrendingDown}>
          <LedgerTable rows={directExpenseLines} emptyMessage="No direct expense ledger rows are available." onOpen={openLineDrilldown} />
        </Panel>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Panel title="Gross Profit Calculation" subtitle="Sales Revenue less Cost of Goods Sold." icon={Calculator}>
          <CalculationRows
            rows={[
              ["Sales Revenue", totals.salesRevenue],
              ["Less: Cost of Goods Sold", -totals.costOfGoodsSold],
              [totals.grossProfit >= 0 ? "Gross Profit" : "Gross Loss", totals.grossProfit],
              ["Gross Profit Margin %", totals.grossMargin],
            ]}
            percentLast
          />
        </Panel>

        <Panel title="Indirect Expense Summary" subtitle="Day-to-day running expenses after gross profit." icon={Layers}>
          <LedgerTable rows={indirectExpenseLines} emptyMessage="No indirect expense ledger rows are available." onOpen={openLineDrilldown} />
        </Panel>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Panel title="Net Profit / Net Loss Calculation" subtitle="Gross result plus other income less indirect expenses." icon={PieChart}>
          <CalculationRows
            rows={[
              [totals.grossProfit >= 0 ? "Gross Profit" : "Gross Loss", totals.grossProfit],
              ["Add: Other Income", totals.otherIncome],
              ["Less: Indirect Expenses", -totals.indirectExpenses],
              [totals.netProfit >= 0 ? "Net Profit" : "Net Loss", totals.netProfit],
              ["Net Profit Margin %", totals.profitMargin],
            ]}
            percentLast
          />
        </Panel>

        <Panel title="Profit & Loss Report Format" subtitle="Account-style statement for the selected period." icon={BookOpen}>
          <StatementTable rows={buildStatementRows(totals, currentRows)} />
        </Panel>
      </section>

      <Panel title="Monthly Profit & Loss" subtitle="Month-wise P&L across the selected period." icon={CalendarDays}>
        <MonthlyTable rows={monthlyRows} hasData={hasCurrentData} />
      </Panel>

      <Panel title="Category-wise Profit & Loss" subtitle="Contribution, current period, previous period, and variance by category." icon={PieChart}>
        <CategoryTable rows={categoryRows} onOpen={openCategoryDrilldown} />
      </Panel>

      <Panel
        title="Reports and Export"
        subtitle={`${formatDate(appliedFilters.fromDate)} to ${formatDate(appliedFilters.toDate)} / Previous period ${formatDate(previousRange.fromDate)} to ${formatDate(previousRange.toDate)}`}
        icon={ArrowDownToLine}
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {reportConfigs.map((report) => (
            <div
              key={report.key}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedReportKey(report.key)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedReportKey(report.key);
                }
              }}
              className={cn(
                "cursor-pointer rounded-lg border p-3 text-left transition hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-200",
                selectedReportKey === report.key ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white",
              )}
            >
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <report.icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900">{report.title}</p>
                  <p className="mt-1 text-xs text-slate-500">{report.description}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2" onClick={(event) => event.stopPropagation()}>
                <SmallAction icon={FileSpreadsheet} label="Excel" onClick={() => exportReport("excel", report.key)} />
                <SmallAction icon={FileDown} label="PDF" onClick={() => exportReport("pdf", report.key)} />
                <SmallAction icon={Printer} label="Print" onClick={() => exportReport("print", report.key)} />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-[760px] w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr>{selectedReport.headers.map((header) => <th key={header} className="px-3 py-2">{header}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {selectedReport.rows.length ? selectedReport.rows.slice(0, 8).map((row, index) => (
                <tr key={`${selectedReport.key}-${index}`} className="hover:bg-slate-50">
                  {row.map((cell, cellIndex) => <td key={`${cell}-${cellIndex}`} className="px-3 py-2 text-slate-600">{cell || "-"}</td>)}
                </tr>
              )) : (
                <tr><td colSpan={selectedReport.headers.length} className="px-3 py-8 text-center text-slate-500">{selectedReport.emptyMessage}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {drilldown ? <DrilldownDialog state={drilldown} onClose={() => setDrilldown(null)} /> : null}
    </div>
  );
}

function SectionHeader({ title, subtitle, icon: Icon, actions }: { title: string; subtitle: string; icon: LucideIcon; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">{title}</h2>
          <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

function Panel({ title, subtitle, icon, children }: { title: string; subtitle: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <SectionHeader title={title} subtitle={subtitle} icon={icon} />
      <div className="p-4">{children}</div>
    </section>
  );
}

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 transition hover:border-slate-300">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
          <p className="mt-2 break-words text-lg font-bold text-slate-900">{value}</p>
        </div>
        <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function ActionButton({ icon: Icon, label, variant = "secondary", onClick, disabled = false }: { icon: LucideIcon; label: string; variant?: "primary" | "secondary"; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" ? "bg-slate-900 text-white hover:bg-slate-800" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function SmallAction({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900">
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function IconButton({ icon: Icon, label, onClick, disabled = false }: { icon: LucideIcon; label: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
      aria-label={label}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function Field({ label, value, onChange, type = "text", required = false }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase text-slate-500">{label}{required ? " *" : ""}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      />
    </label>
  );
}

function SelectField({ label, value, onChange, options, includeAllLabel }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; includeAllLabel?: string }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      >
        {includeAllLabel ? <option value={label === "Branch / Entity" ? "all" : ""}>{includeAllLabel}</option> : null}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-[140px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 p-6 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        <Table2 className="h-4 w-4" />
      </div>
      <p className="mt-3 text-sm font-semibold text-slate-700">No data available</p>
      <p className="mt-1 max-w-sm text-xs text-slate-500">{message}</p>
    </div>
  );
}

function AmountButton({ value, onClick }: { value: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn("inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline", amountClass(value))}>
      {formatCurrency(value)}
      <Eye className="h-3.5 w-3.5" />
    </button>
  );
}

function LedgerTable({ rows, emptyMessage, onOpen }: { rows: LedgerLine[]; emptyMessage: string; onOpen: (row: LedgerLine) => void }) {
  if (!rows.length) return <EmptyState message={emptyMessage} />;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[860px] w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2">Ledger Name</th>
            <th className="px-3 py-2">Category</th>
            <th className="px-3 py-2 text-right">Current Period Amount</th>
            <th className="px-3 py-2 text-right">Previous Period Amount</th>
            <th className="px-3 py-2 text-right">Difference</th>
            <th className="px-3 py-2 text-right">Difference %</th>
            <th className="px-3 py-2 text-right">Details</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-slate-50">
              <td className="px-3 py-2 font-semibold text-slate-800">{row.ledgerName}</td>
              <td className="px-3 py-2 text-slate-600">{row.category}</td>
              <td className="px-3 py-2 text-right"><AmountButton value={row.currentAmount} onClick={() => onOpen(row)} /></td>
              <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.previousAmount)}</td>
              <td className={cn("px-3 py-2 text-right font-semibold", amountClass(row.difference))}>{formatCurrency(row.difference)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatPercent(row.differencePercent)}</td>
              <td className="px-3 py-2 text-right"><IconButton icon={Eye} label="View Details" onClick={() => onOpen(row)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CalculationRows({ rows, percentLast = false }: { rows: [string, number | null][]; percentLast?: boolean }) {
  return (
    <div className="space-y-2">
      {rows.map(([label, value], index) => {
        const isLast = index === rows.length - 1;
        const isPercent = percentLast && isLast;
        return (
          <div key={label} className={cn("flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs", isLast ? "bg-slate-900 text-white" : "bg-slate-50 text-slate-700")}>
            <span className="font-semibold">{label}</span>
            <span className="font-bold">{isPercent ? formatPercent(value) : formatCurrency(value || 0)}</span>
          </div>
        );
      })}
    </div>
  );
}

function StatementTable({ rows }: { rows: string[][] }) {
  return (
    <div className="max-h-[360px] overflow-auto rounded-lg border border-slate-200">
      <table className="w-full text-left text-xs">
        <tbody className="divide-y divide-slate-100">
          {rows.map(([label, amount], index) => {
            const isHeading = !amount;
            const isTotal = /^Total|Gross|Net/.test(label);
            return (
              <tr key={`${label}-${index}`} className={cn(isHeading && "bg-slate-50", isTotal && "bg-slate-50 font-bold")}>
                <td className={cn("px-3 py-2", isHeading ? "font-bold text-slate-900" : "text-slate-600")}>{label}</td>
                <td className="px-3 py-2 text-right font-semibold text-slate-900">{amount}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MonthlyTable({ rows, hasData }: { rows: MonthlyRow[]; hasData: boolean }) {
  if (!hasData) return <EmptyState message="No monthly Profit & Loss data is available for the selected period." />;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[1040px] w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            {["Month", "Sales Revenue", "Other Income", "Total Income", "Direct Expenses", "Gross Profit", "Indirect Expenses", "Net Profit / Loss", "Profit Margin %"].map((header) => (
              <th key={header} className={cn("px-3 py-2", header !== "Month" && "text-right")}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-slate-50">
              <td className="px-3 py-2 font-semibold text-slate-800">{row.month}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.salesRevenue)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.otherIncome)}</td>
              <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatCurrency(row.totalIncome)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.directExpenses)}</td>
              <td className={cn("px-3 py-2 text-right font-semibold", amountClass(row.grossProfit))}>{formatCurrency(row.grossProfit)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.indirectExpenses)}</td>
              <td className={cn("px-3 py-2 text-right font-semibold", amountClass(row.netProfit))}>{formatCurrency(row.netProfit)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatPercent(row.profitMargin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CategoryTable({ rows, onOpen }: { rows: CategoryRow[]; onOpen: (row: CategoryRow) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[980px] w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2">Category Name</th>
            <th className="px-3 py-2 text-right">Ledger Count</th>
            <th className="px-3 py-2 text-right">Current Period Amount</th>
            <th className="px-3 py-2 text-right">Previous Period Amount</th>
            <th className="px-3 py-2 text-right">Difference</th>
            <th className="px-3 py-2 text-right">Difference %</th>
            <th className="px-3 py-2 text-right">Contribution %</th>
            <th className="px-3 py-2 text-right">Details</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-slate-50">
              <td className="px-3 py-2 font-semibold text-slate-800">{row.categoryName}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatNumber(row.ledgerCount)}</td>
              <td className="px-3 py-2 text-right"><button type="button" onClick={() => onOpen(row)} className={cn("font-semibold underline-offset-2 hover:underline", amountClass(row.currentAmount))}>{formatCurrency(row.currentAmount)}</button></td>
              <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.previousAmount)}</td>
              <td className={cn("px-3 py-2 text-right font-semibold", amountClass(row.difference))}>{formatCurrency(row.difference)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatPercent(row.differencePercent)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{formatPercent(row.contributionPercent)}</td>
              <td className="px-3 py-2 text-right"><IconButton icon={Eye} label="View Details" onClick={() => onOpen(row)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DrilldownDialog({ state, onClose }: { state: Exclude<DrilldownState, null>; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/35 p-4">
      <div role="dialog" aria-modal="true" aria-label={state.title} className="w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{state.title}</h2>
            <p className="mt-1 text-xs text-slate-500">{state.subtitle}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" aria-label="Close dialog">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[72vh] overflow-auto p-4">
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-[1180px] w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                <tr>
                  {["Date", "Voucher Number", "Voucher Type", "Party Name", "Ledger Name", "Debit", "Credit", "Amount", "Reference", "Narration", "Source Module"].map((header) => (
                    <th key={header} className={cn("px-3 py-2", ["Debit", "Credit", "Amount"].includes(header) && "text-right")}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.transactions.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-600">{formatDate(row.date)}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800">{row.voucherNumber || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.voucherType}</td>
                    <td className="px-3 py-2 text-slate-600">{row.partyName || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.ledgerName}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.debit)}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.credit)}</td>
                    <td className={cn("px-3 py-2 text-right font-semibold", amountClass(row.amount))}>{formatCurrency(row.amount)}</td>
                    <td className="px-3 py-2 text-slate-600">{row.reference || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.narration || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.sourceModule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
