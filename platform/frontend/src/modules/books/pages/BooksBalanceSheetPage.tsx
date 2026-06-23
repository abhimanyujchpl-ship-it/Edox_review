import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BadgeCheck,
  Ban,
  Banknote,
  BookOpen,
  Building2,
  CalendarDays,
  CheckCircle2,
  CreditCard,
  Eye,
  FileDown,
  FileSpreadsheet,
  Filter,
  IndianRupee,
  Landmark,
  Layers,
  ListChecks,
  Loader2,
  Printer,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Table2,
  TrendingUp,
  WalletCards,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { exportExcel, type ExportColumn } from "../../../lib/export";
import api from "../../../lib/api";
import { cn, formatCurrency, formatDate, formatNumber } from "../../../lib/utils";

type Scope = {
  companyId: number | null;
  entityBookId: number | null;
  companyName: string;
};

type BalanceFilters = {
  asOnDate: string;
  financialYear: string;
  entityBranch: string;
};

type LedgerNature = "Asset" | "Liability" | "Capital" | "Income" | "Expense" | "Other";
type TaxType = "Receivable" | "Payable";
type ReportKey =
  | "balance-sheet"
  | "assets-summary"
  | "liabilities-summary"
  | "capital-equity"
  | "debtors-creditors"
  | "cash-bank"
  | "loans-advances"
  | "gst-tds"
  | "comparative";

type TransactionRow = {
  id: string;
  date: string;
  voucherNumber: string;
  voucherType: string;
  partyName: string;
  ledgerName: string;
  debit: number;
  credit: number;
  balance: number;
  reference: string;
  narration: string;
  sourceModule: string;
};

type ScheduleRow = {
  id: string;
  ledgerName: string;
  category: string;
  openingBalance: number;
  debit: number;
  credit: number;
  closingBalance: number;
  transactions: TransactionRow[];
};

type CapitalRow = {
  id: string;
  ledgerName: string;
  category: string;
  openingBalance: number;
  additions: number;
  withdrawals: number;
  profitLossImpact: number;
  closingBalance: number;
  transactions: TransactionRow[];
};

type DebtorCreditorRow = {
  id: string;
  partyName: string;
  totalValue: number;
  settledValue: number;
  balance: number;
  ageingDays: number;
  status: string;
  source: "Debtor" | "Creditor";
  transactions: TransactionRow[];
};

type CashBankRow = {
  id: string;
  accountName: string;
  accountType: string;
  openingBalance: number;
  receipts: number;
  payments: number;
  closingBalance: number;
  lastTransactionDate: string;
  transactions: TransactionRow[];
};

type LoanAdvanceRow = {
  id: string;
  partyName: string;
  type: string;
  openingBalance: number;
  amountGivenReceived: number;
  amountAdjustedRepaid: number;
  closingBalance: number;
  dueDate: string;
  status: string;
  transactions: TransactionRow[];
};

type TaxRow = {
  id: string;
  ledgerName: string;
  type: TaxType;
  openingBalance: number;
  additions: number;
  adjustmentsPayments: number;
  closingBalance: number;
  transactions: TransactionRow[];
};

type ProfitLossImpact = {
  currentYearProfitLoss: number;
  previousRetainedEarnings: number;
  totalReservesSurplus: number;
  impactOnCapital: number;
  income: number;
  expenses: number;
};

type SummaryMetrics = {
  totalAssets: number;
  totalLiabilities: number;
  capitalEquity: number;
  cashBankBalance: number;
  debtorsReceivables: number;
  creditorsPayables: number;
  loansPayable: number;
  loansAdvancesGiven: number;
  gstTdsReceivable: number;
  gstTdsPayable: number;
  currentYearProfitLoss: number;
  difference: number;
  isMatched: boolean;
};

type BalanceSheetStatement = {
  filters: BalanceFilters;
  assets: ScheduleRow[];
  liabilities: ScheduleRow[];
  capital: CapitalRow[];
  debtors: DebtorCreditorRow[];
  creditors: DebtorCreditorRow[];
  cashBank: CashBankRow[];
  loansAdvances: LoanAdvanceRow[];
  taxes: TaxRow[];
  profitLoss: ProfitLossImpact;
  summary: SummaryMetrics;
  reportLines: { side: "Liabilities" | "Assets"; label: string; amount: number }[];
  transactionCount: number;
  sourceNotices: string[];
};

type ReportPreview = {
  key: ReportKey;
  title: string;
  description: string;
  headers: string[];
  rows: string[][];
  emptyMessage: string;
};

type SourceData = {
  salesInvoices: SalesInvoice[];
  creditNotes: CreditNote[];
  purchaseInvoices: PurchaseInvoice[];
  debitNotes: DebitNote[];
  expenseVouchers: ExpenseVoucher[];
  paymentVouchers: PaymentVoucher[];
  receiptVouchers: ReceiptVoucher[];
  journals: JournalVoucher[];
  ledgerMasters: LedgerMaster[];
  sourceNotices: string[];
};

type LiveData = {
  salesInvoices: SalesInvoice[];
  creditNotes: CreditNote[];
  ledgerMasters: LedgerMaster[];
  sourceNotices: string[];
};

type SalesInvoice = {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  customerGstin: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalInvoiceValue: number;
  amountReceived: number;
  balanceReceivable: number;
  dueDate: string;
  paymentStatus: string;
};

type CreditNote = {
  id: string;
  creditNoteNumber: string;
  creditNoteDate: string;
  originalInvoiceNumber: string;
  customerName: string;
  taxableValueReduction: number;
  gstReduction: number;
  totalCreditNoteValue: number;
};

type PurchaseInvoice = {
  id: string;
  supplierName: string;
  supplierGstin: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  purchaseType: string;
  taxableValue: number;
  cgstInput: number;
  sgstInput: number;
  igstInput: number;
  totalInvoiceValue: number;
  paymentMade: number;
  balancePayable: number;
  dueDate: string;
  paymentStatus: string;
};

type DebitNote = {
  id: string;
  debitNoteNumber: string;
  debitNoteDate: string;
  originalPurchaseInvoiceNumber: string;
  supplierName: string;
  taxableValueReduction: number;
  gstReduction: number;
  totalDebitNoteValue: number;
};

type ExpenseVoucher = {
  id: string;
  voucherNumber: string;
  voucherDate: string;
  vendorName: string;
  expenseCategory: string;
  invoiceNumber: string;
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  totalBillAmount: number;
  tdsAmount: number;
  netPayable: number;
  paidAmount: number;
  balancePayable: number;
  dueDate: string;
  paymentDate: string;
  paymentMode: string;
  paymentStatus: string;
  tdsPayableStatus: string;
  challanStatus: string;
};

type PaymentVoucher = {
  id: string;
  voucherNumber: string;
  voucherDate: string;
  paymentType: string;
  partyType: string;
  partyName: string;
  paymentAmount: number;
  tdsAmount: number;
  gstAmount: number;
  bankCharges: number;
  totalAmountPaid: number;
  paymentMode: string;
  paidFromAccount: string;
  bankName: string;
  paymentDate: string;
  referenceBillNumber: string;
  transactionReference: string;
  status: string;
  vendorPayment: {
    vendorName: string;
    vendorBillNumber: string;
    billAmount: number;
    outstandingPayable: number;
    currentPaymentAmount: number;
    balancePayable: number;
    dueDate: string;
    source: string;
  };
  statutory: {
    cgstPaid: number;
    sgstPaid: number;
    igstPaid: number;
    cessPaid: number;
    gstInterest: number;
    gstLateFee: number;
    gstPenalty: number;
    tdsAmount: number;
    tdsInterest: number;
    tdsLateFee: number;
  };
  advance: {
    vendorName: string;
    advanceDate: string;
    advanceAmount: number;
    adjustedAmount: number;
    unadjustedAdvance: number;
    expectedBillDate: string;
  };
  refund: {
    customerName: string;
    refundAmount: number;
    relatedInvoiceNumber: string;
    refundDate: string;
  };
};

type ReceiptVoucher = {
  id: string;
  receiptVoucherNumber: string;
  receiptVoucherDate: string;
  receiptType: string;
  partyType: string;
  partyName: string;
  receiptAgainst: string;
  receiptAmount: number;
  tdsDeducted: number;
  bankCharges: number;
  netAmountReceived: number;
  receiptMode: string;
  receivedIntoAccount: string;
  bankName: string;
  receiptDate: string;
  referenceSalesInvoiceNumber: string;
  customerName: string;
  invoiceAmount: number;
  currentReceiptAmount: number;
  balanceReceivable: number;
  dueDate: string;
  advanceAmount: number;
  adjustedAmount: number;
  unadjustedAdvance: number;
  loanAmount: number;
  lenderName: string;
  capitalAmount: number;
  ownerPartnerName: string;
  refundAmount: number;
  refundType: string;
  gstAmount: number;
  incomeType: string;
};

type JournalLine = {
  id: string;
  ledgerName: string;
  ledgerGroup: string;
  debitAmount: number;
  creditAmount: number;
  narration: string;
  referenceNumber: string;
};

type JournalVoucher = {
  id: string;
  journalVoucherNumber: string;
  journalDate: string;
  entryType: string;
  referenceNumber: string;
  narration: string;
  status: string;
  lines: JournalLine[];
};

type LedgerMaster = {
  id: string;
  name: string;
  group: string;
  nature: LedgerNature;
  closingBalance: number;
};

type ApiLedgerResponse = {
  items?: unknown[];
  rows?: unknown[];
  data?: unknown[];
};

type ScheduleAccumulator = {
  ledgerName: string;
  category: string;
  openingBalance: number;
  debit: number;
  credit: number;
  transactions: TransactionRow[];
};

type CapitalAccumulator = {
  ledgerName: string;
  category: string;
  openingBalance: number;
  additions: number;
  withdrawals: number;
  profitLossImpact: number;
  transactions: TransactionRow[];
};

type CashBankAccumulator = {
  accountName: string;
  accountType: string;
  openingBalance: number;
  receipts: number;
  payments: number;
  lastTransactionDate: string;
  transactions: TransactionRow[];
};

type LoanAccumulator = {
  partyName: string;
  type: string;
  openingBalance: number;
  amountGivenReceived: number;
  amountAdjustedRepaid: number;
  closingBalance: number;
  dueDate: string;
  status: string;
  transactions: TransactionRow[];
};

type TaxAccumulator = {
  ledgerName: string;
  type: TaxType;
  openingBalance: number;
  additions: number;
  adjustmentsPayments: number;
  transactions: TransactionRow[];
};

type PartyAccumulator = {
  partyName: string;
  totalValue: number;
  settledValue: number;
  balance: number;
  ageingDays: number;
  status: string;
  source: "Debtor" | "Creditor";
  transactions: TransactionRow[];
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";

const STORAGE_PREFIXES = {
  salesInvoices: "books_sales_invoices",
  creditNotes: "books_credit_notes",
  purchaseInvoices: "books_purchase_invoices",
  debitNotes: "books_purchase_debit_notes",
  expenseVouchers: "books_expense_vouchers",
  paymentVouchers: "books_payment_vouchers",
  receiptVouchers: "books_receipts",
  journalVouchers: "books_journal_vouchers",
  ledgerMasters: "books_ledgers",
};

const reportConfigs: { key: ReportKey; title: string; description: string; icon: LucideIcon }[] = [
  { key: "balance-sheet", title: "Balance Sheet Report", description: "Statement as on selected date.", icon: Scale },
  { key: "assets-summary", title: "Assets Summary Report", description: "Asset ledgers with debit, credit, and closing balances.", icon: Landmark },
  { key: "liabilities-summary", title: "Liabilities Summary Report", description: "Liability ledgers with payable balances.", icon: WalletCards },
  { key: "capital-equity", title: "Capital / Equity Report", description: "Capital movements and current year P&L impact.", icon: TrendingUp },
  { key: "debtors-creditors", title: "Debtors and Creditors Report", description: "Receivables and payables with ageing.", icon: BookOpen },
  { key: "cash-bank", title: "Cash and Bank Balance Report", description: "Cash, bank, UPI, gateway, and card balances.", icon: Banknote },
  { key: "loans-advances", title: "Loans and Advances Report", description: "Loans payable, advances, and repayment balances.", icon: Layers },
  { key: "gst-tds", title: "GST / TDS Receivable Payable Report", description: "Statutory receivable and payable balances.", icon: ShieldCheck },
  { key: "comparative", title: "Comparative Balance Sheet", description: "Opening versus selected date position.", icon: Table2 },
];

const summaryCardConfig: { key: keyof SummaryMetrics; label: string; icon: LucideIcon }[] = [
  { key: "totalAssets", label: "Total Assets", icon: Landmark },
  { key: "totalLiabilities", label: "Total Liabilities", icon: WalletCards },
  { key: "capitalEquity", label: "Capital / Equity", icon: TrendingUp },
  { key: "cashBankBalance", label: "Cash and Bank Balance", icon: Banknote },
  { key: "debtorsReceivables", label: "Debtors / Receivables", icon: BookOpen },
  { key: "creditorsPayables", label: "Creditors / Payables", icon: CreditCard },
  { key: "loansPayable", label: "Loans Payable", icon: Layers },
  { key: "loansAdvancesGiven", label: "Loans and Advances Given", icon: IndianRupee },
  { key: "gstTdsReceivable", label: "GST / TDS Receivable", icon: ShieldCheck },
  { key: "gstTdsPayable", label: "GST / TDS Payable", icon: ShieldCheck },
  { key: "currentYearProfitLoss", label: "Current Year Profit / Loss", icon: TrendingUp },
  { key: "difference", label: "Difference / Balance Check", icon: Scale },
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function safeAmount(value: unknown): number {
  const parsed = Number(String(value ?? "").replace(/rs\.?/gi, "").replace(/[,%\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value: number): number {
  return Math.round(safeAmount(value) * 100) / 100;
}

function money(value: number): string {
  return formatCurrency(roundMoney(value));
}

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readScope(): Scope {
  if (typeof window === "undefined") return { companyId: null, entityBookId: null, companyName: "" };
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  return {
    companyId,
    entityBookId: companyId && entityBookId ? entityBookId : null,
    companyName: String(localStorage.getItem(SELECTED_COMPANY_NAME_KEY) || "").trim(),
  };
}

function financialYearForDate(value: string): string {
  const date = parseDate(value);
  if (!date) return "";
  const year = date.getFullYear();
  const startYear = date.getMonth() >= 3 ? year : year - 1;
  const endYear = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endYear}`;
}

function financialYearOptions(referenceDate = todayIso()): string[] {
  const current = financialYearForDate(referenceDate);
  const start = Number(current.slice(0, 4)) || new Date().getFullYear();
  return Array.from({ length: 7 }, (_, index) => {
    const year = start + 2 - index;
    return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
  });
}

function defaultFilters(): BalanceFilters {
  const asOnDate = todayIso();
  return {
    asOnDate,
    financialYear: financialYearForDate(asOnDate),
    entityBranch: "all",
  };
}

function parseDate(value: string): Date | null {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dateTime(value: string): number | null {
  const parsed = parseDate(value);
  return parsed ? parsed.getTime() : null;
}

function isOnOrBefore(value: string, asOnDate: string): boolean {
  const source = dateTime(value);
  const target = dateTime(asOnDate);
  if (source === null || target === null) return false;
  return source <= target;
}

function ageingDays(dueDate: string, balance: number, asOnDate: string): number {
  if (balance <= 0) return 0;
  const due = dateTime(dueDate);
  const asOn = dateTime(asOnDate);
  if (due === null || asOn === null || asOn <= due) return 0;
  return Math.floor((asOn - due) / 86400000);
}

function statusForAgeing(balance: number, days: number): string {
  if (balance <= 0) return "Settled";
  if (days > 0) return "Overdue";
  return "Open";
}

function storageKey(prefix: string, companyId: number | null, entityBookId: number | null): string {
  return `${prefix}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function allLocalStorageKeys(): string[] {
  if (typeof window === "undefined") return [];
  const keys: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key) keys.push(key);
    }
  } catch {
    return [];
  }
  return keys;
}

function candidateStorageKeys(prefix: string): string[] {
  const scope = readScope();
  const scoped = [
    storageKey(prefix, scope.companyId, scope.entityBookId),
    storageKey(prefix, scope.companyId, null),
    storageKey(prefix, null, null),
  ];
  const discovered = allLocalStorageKeys().filter((key) => key.startsWith(prefix));
  return Array.from(new Set([...scoped, ...discovered]));
}

function extractRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const row = value as Record<string, unknown>;
  for (const key of ["rows", "data", "items", "vouchers", "invoices", "results"]) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  return [];
}

function readJsonRows(key: string): unknown[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    return extractRows(JSON.parse(raw));
  } catch {
    return [];
  }
}

function readRowsForPrefix(prefix: string): unknown[] {
  const keys = candidateStorageKeys(prefix);
  for (const key of keys.slice(0, 3)) {
    const rows = readJsonRows(key);
    if (rows.length) return rows;
  }
  const rows: unknown[] = [];
  for (const key of keys.slice(3)) {
    rows.push(...readJsonRows(key));
  }
  return rows;
}

function pathValue(row: Record<string, unknown>, key: string): unknown {
  if (!key.includes(".")) return row[key];
  return key.split(".").reduce<unknown>((current, part) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[part];
  }, row);
}

function readField(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = pathValue(row, key);
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    return value;
  }
  return undefined;
}

function readString(row: Record<string, unknown>, keys: string[], fallback = ""): string {
  const value = readField(row, keys);
  return value === undefined ? fallback : String(value).trim();
}

function readNumber(row: Record<string, unknown>, keys: string[], fallback = 0): number {
  const value = readField(row, keys);
  return value === undefined ? fallback : safeAmount(value);
}

function readArray(row: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = pathValue(row, key);
    if (Array.isArray(value)) return value;
  }
  return [];
}

function uniqueBy<T>(rows: T[], keyFor: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = keyFor(row).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeSalesInvoice(value: unknown, index: number): SalesInvoice | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const taxableValue = readNumber(row, ["taxableValue", "taxable_value", "taxableAmount", "taxable_amount", "subtotal", "sub_total"]);
  const cgst = readNumber(row, ["cgst", "outputCgst", "output_cgst"]);
  const sgst = readNumber(row, ["sgst", "outputSgst", "output_sgst"]);
  const igst = readNumber(row, ["igst", "outputIgst", "output_igst"]);
  const totalInvoiceValue = readNumber(
    row,
    ["totalInvoiceValue", "total_invoice_value", "invoiceValue", "invoice_value", "finalInvoiceValue", "final_invoice_value", "totalAmount", "total_amount", "amount"],
    taxableValue + cgst + sgst + igst
  );
  const amountReceived = readNumber(row, ["amountReceived", "amount_received", "paidAmount", "paid_amount"]);
  const invoiceNumber = readString(row, ["invoiceNumber", "invoice_number", "voucherNumber", "voucher_number", "referenceNumber", "reference_number"]);
  if (!invoiceNumber && totalInvoiceValue <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `sales-${index}`),
    invoiceNumber: invoiceNumber || `Sales Invoice ${index + 1}`,
    invoiceDate: readString(row, ["invoiceDate", "invoice_date", "voucherDate", "voucher_date", "date"]) || todayIso(),
    customerName: readString(row, ["customerName", "customer_name", "customer.name", "partyName", "party_name", "buyerName", "buyer_name"]) || "Customer",
    customerGstin: readString(row, ["customerGstin", "customer_gstin", "partyGstin", "party_gstin", "gstin"]).toUpperCase(),
    taxableValue,
    cgst,
    sgst,
    igst,
    totalInvoiceValue,
    amountReceived,
    balanceReceivable: readNumber(row, ["balanceReceivable", "balance_receivable", "outstandingAmount", "outstanding_amount"], Math.max(0, totalInvoiceValue - amountReceived)),
    dueDate: readString(row, ["dueDate", "due_date"]),
    paymentStatus: readString(row, ["paymentStatus", "payment_status", "status"]) || "Open",
  };
}

function normalizeCreditNote(value: unknown, index: number): CreditNote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const totalCreditNoteValue = readNumber(row, ["totalCreditNoteValue", "total_credit_note_value", "totalAmount", "total_amount", "amount"]);
  const number = readString(row, ["creditNoteNumber", "credit_note_number", "voucherNumber", "voucher_number"]);
  if (!number && totalCreditNoteValue <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `credit-note-${index}`),
    creditNoteNumber: number || `Credit Note ${index + 1}`,
    creditNoteDate: readString(row, ["creditNoteDate", "credit_note_date", "date"]) || todayIso(),
    originalInvoiceNumber: readString(row, ["originalInvoiceNumber", "original_invoice_number", "invoiceNumber", "invoice_number"]),
    customerName: readString(row, ["customerName", "customer_name", "partyName", "party_name"]) || "Customer",
    taxableValueReduction: readNumber(row, ["taxableValueReduction", "taxable_value_reduction", "taxableValue", "taxable_value"]),
    gstReduction: readNumber(row, ["gstReduction", "gst_reduction", "gstAmount", "gst_amount"]),
    totalCreditNoteValue,
  };
}

function normalizePurchaseInvoice(value: unknown, index: number): PurchaseInvoice | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const taxableValue = readNumber(row, ["taxableValue", "taxable_value", "taxableAmount", "taxable_amount", "subtotal", "sub_total"]);
  const cgstInput = readNumber(row, ["cgstInput", "cgst_input", "inputCgst", "input_cgst", "cgst"]);
  const sgstInput = readNumber(row, ["sgstInput", "sgst_input", "inputSgst", "input_sgst", "sgst"]);
  const igstInput = readNumber(row, ["igstInput", "igst_input", "inputIgst", "input_igst", "igst"]);
  const totalInvoiceValue = readNumber(row, ["totalInvoiceValue", "total_invoice_value", "invoiceAmount", "invoice_amount", "grandTotal", "grand_total", "totalAmount", "total_amount", "amount"], taxableValue + cgstInput + sgstInput + igstInput);
  const paymentMade = readNumber(row, ["paymentMade", "payment_made", "paidAmount", "paid_amount"]);
  const supplierInvoiceNumber = readString(row, ["supplierInvoiceNumber", "supplier_invoice_number", "invoiceNumber", "invoice_number", "billNumber", "bill_number"]);
  const supplierName = readString(row, ["supplierName", "supplier_name", "vendorName", "vendor_name", "partyName", "party_name"]);
  if (!supplierInvoiceNumber && !supplierName && totalInvoiceValue <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `purchase-${index}`),
    supplierName: supplierName || "Vendor",
    supplierGstin: readString(row, ["supplierGstin", "supplier_gstin", "vendorGstin", "vendor_gstin", "gstin"]).toUpperCase(),
    supplierInvoiceNumber: supplierInvoiceNumber || `Purchase Invoice ${index + 1}`,
    supplierInvoiceDate: readString(row, ["supplierInvoiceDate", "supplier_invoice_date", "invoiceDate", "invoice_date", "date"]) || todayIso(),
    purchaseType: readString(row, ["purchaseType", "purchase_type"]) || "Goods Purchase",
    taxableValue,
    cgstInput,
    sgstInput,
    igstInput,
    totalInvoiceValue,
    paymentMade,
    balancePayable: readNumber(row, ["balancePayable", "balance_payable", "outstandingPayable", "outstanding_payable"], Math.max(0, totalInvoiceValue - paymentMade)),
    dueDate: readString(row, ["dueDate", "due_date"]),
    paymentStatus: readString(row, ["paymentStatus", "payment_status", "status"]) || "Open",
  };
}

function normalizeDebitNote(value: unknown, index: number): DebitNote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const totalDebitNoteValue = readNumber(row, ["totalDebitNoteValue", "total_debit_note_value", "totalAmount", "total_amount", "amount"]);
  const debitNoteNumber = readString(row, ["debitNoteNumber", "debit_note_number", "voucherNumber", "voucher_number"]);
  if (!debitNoteNumber && totalDebitNoteValue <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `debit-note-${index}`),
    debitNoteNumber: debitNoteNumber || `Debit Note ${index + 1}`,
    debitNoteDate: readString(row, ["debitNoteDate", "debit_note_date", "date"]) || todayIso(),
    originalPurchaseInvoiceNumber: readString(row, ["originalPurchaseInvoiceNumber", "original_purchase_invoice_number", "invoiceNumber", "invoice_number"]),
    supplierName: readString(row, ["supplierName", "supplier_name", "vendorName", "vendor_name"]) || "Vendor",
    taxableValueReduction: readNumber(row, ["taxableValueReduction", "taxable_value_reduction", "taxableValue", "taxable_value"]),
    gstReduction: readNumber(row, ["gstReduction", "gst_reduction", "gstAmount", "gst_amount"]),
    totalDebitNoteValue,
  };
}

function normalizeExpenseVoucher(value: unknown, index: number): ExpenseVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const taxableAmount = readNumber(row, ["taxableAmount", "taxable_amount", "taxableValue", "taxable_value"]);
  const cgst = readNumber(row, ["cgst"]);
  const sgst = readNumber(row, ["sgst"]);
  const igst = readNumber(row, ["igst"]);
  const totalGst = readNumber(row, ["totalGst", "total_gst", "gstAmount", "gst_amount"], cgst + sgst + igst);
  const totalBillAmount = readNumber(row, ["totalBillAmount", "total_bill_amount", "billAmount", "bill_amount", "totalAmount", "total_amount"], taxableAmount + totalGst);
  const tdsAmount = readNumber(row, ["tdsAmount", "tds_amount"]);
  const netPayable = readNumber(row, ["netPayable", "net_payable"], Math.max(0, totalBillAmount - tdsAmount));
  const paidAmount = readNumber(row, ["paidAmount", "paid_amount", "amountPaid", "amount_paid"]);
  const voucherNumber = readString(row, ["voucherNumber", "voucher_number", "expenseVoucherNumber", "expense_voucher_number"]);
  if (!voucherNumber && totalBillAmount <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `expense-${index}`),
    voucherNumber: voucherNumber || `Expense ${index + 1}`,
    voucherDate: readString(row, ["voucherDate", "voucher_date", "date"]) || todayIso(),
    vendorName: readString(row, ["vendorName", "vendor_name", "partyName", "party_name"]) || "Vendor",
    expenseCategory: readString(row, ["expenseCategory", "expense_category", "category"]) || "Other Expenses",
    invoiceNumber: readString(row, ["invoiceNumber", "invoice_number", "billNumber", "bill_number"]),
    taxableAmount,
    cgst,
    sgst,
    igst,
    totalGst,
    totalBillAmount,
    tdsAmount,
    netPayable,
    paidAmount,
    balancePayable: readNumber(row, ["balancePayable", "balance_payable", "outstandingPayable", "outstanding_payable"], Math.max(0, netPayable - paidAmount)),
    dueDate: readString(row, ["dueDate", "due_date"]),
    paymentDate: readString(row, ["paymentDate", "payment_date"]),
    paymentMode: readString(row, ["paymentMode", "payment_mode"]),
    paymentStatus: readString(row, ["paymentStatus", "payment_status", "status"]) || "Open",
    tdsPayableStatus: readString(row, ["tdsPayableStatus", "tds_payable_status"]) || "Payable",
    challanStatus: readString(row, ["challanStatus", "challan_status"]) || "Pending",
  };
}

function normalizePaymentVoucher(value: unknown, index: number): PaymentVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const vendorPayment = row.vendorPayment && typeof row.vendorPayment === "object" ? (row.vendorPayment as Record<string, unknown>) : {};
  const statutory = row.statutory && typeof row.statutory === "object" ? (row.statutory as Record<string, unknown>) : {};
  const advance = row.advance && typeof row.advance === "object" ? (row.advance as Record<string, unknown>) : {};
  const refund = row.refund && typeof row.refund === "object" ? (row.refund as Record<string, unknown>) : {};
  const paymentAmount = readNumber(row, ["paymentAmount", "payment_amount"]);
  const tdsAmount = readNumber(row, ["tdsAmount", "tds_amount"]);
  const gstAmount = readNumber(row, ["gstAmount", "gst_amount"]);
  const bankCharges = readNumber(row, ["bankCharges", "bank_charges"]);
  const totalAmountPaid = readNumber(row, ["totalAmountPaid", "total_amount_paid", "amount"], paymentAmount + tdsAmount + gstAmount + bankCharges);
  const voucherNumber = readString(row, ["voucherNumber", "voucher_number", "paymentVoucherNumber", "payment_voucher_number"]);
  if (!voucherNumber && totalAmountPaid <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `payment-${index}`),
    voucherNumber: voucherNumber || `Payment ${index + 1}`,
    voucherDate: readString(row, ["voucherDate", "voucher_date", "date"]) || todayIso(),
    paymentType: readString(row, ["paymentType", "payment_type"]) || "Other Payment",
    partyType: readString(row, ["partyType", "party_type"]),
    partyName: readString(row, ["partyName", "party_name"]),
    paymentAmount,
    tdsAmount,
    gstAmount,
    bankCharges,
    totalAmountPaid,
    paymentMode: readString(row, ["paymentMode", "payment_mode"]),
    paidFromAccount: readString(row, ["paidFromAccount", "paid_from_account"]),
    bankName: readString(row, ["bankName", "bank_name"]),
    paymentDate: readString(row, ["paymentDate", "payment_date"]) || readString(row, ["voucherDate", "voucher_date"]) || todayIso(),
    referenceBillNumber: readString(row, ["referenceBillNumber", "reference_bill_number", "referenceInvoiceNumber", "reference_invoice_number"]),
    transactionReference: readString(row, ["transactionReference", "transaction_reference", "utr"]),
    status: readString(row, ["status"]) || "Paid",
    vendorPayment: {
      vendorName: readString(vendorPayment, ["vendorName", "vendor_name"]) || readString(row, ["partyName", "party_name"]),
      vendorBillNumber: readString(vendorPayment, ["vendorBillNumber", "vendor_bill_number"]),
      billAmount: readNumber(vendorPayment, ["billAmount", "bill_amount"]),
      outstandingPayable: readNumber(vendorPayment, ["outstandingPayable", "outstanding_payable"]),
      currentPaymentAmount: readNumber(vendorPayment, ["currentPaymentAmount", "current_payment_amount"]),
      balancePayable: readNumber(vendorPayment, ["balancePayable", "balance_payable"]),
      dueDate: readString(vendorPayment, ["dueDate", "due_date"]),
      source: readString(vendorPayment, ["source"]),
    },
    statutory: {
      cgstPaid: readNumber(statutory, ["cgstPaid", "cgst_paid"]),
      sgstPaid: readNumber(statutory, ["sgstPaid", "sgst_paid"]),
      igstPaid: readNumber(statutory, ["igstPaid", "igst_paid"]),
      cessPaid: readNumber(statutory, ["cessPaid", "cess_paid"]),
      gstInterest: readNumber(statutory, ["gstInterest", "gst_interest"]),
      gstLateFee: readNumber(statutory, ["gstLateFee", "gst_late_fee"]),
      gstPenalty: readNumber(statutory, ["gstPenalty", "gst_penalty"]),
      tdsAmount: readNumber(statutory, ["tdsAmount", "tds_amount"]),
      tdsInterest: readNumber(statutory, ["tdsInterest", "tds_interest"]),
      tdsLateFee: readNumber(statutory, ["tdsLateFee", "tds_late_fee"]),
    },
    advance: {
      vendorName: readString(advance, ["vendorName", "vendor_name"]) || readString(row, ["partyName", "party_name"]),
      advanceDate: readString(advance, ["advanceDate", "advance_date"]),
      advanceAmount: readNumber(advance, ["advanceAmount", "advance_amount"]),
      adjustedAmount: readNumber(advance, ["adjustedAmount", "adjusted_amount"]),
      unadjustedAdvance: readNumber(advance, ["unadjustedAdvance", "unadjusted_advance"]),
      expectedBillDate: readString(advance, ["expectedBillDate", "expected_bill_date"]),
    },
    refund: {
      customerName: readString(refund, ["customerName", "customer_name"]) || readString(row, ["partyName", "party_name"]),
      refundAmount: readNumber(refund, ["refundAmount", "refund_amount"]),
      relatedInvoiceNumber: readString(refund, ["relatedInvoiceNumber", "related_invoice_number"]),
      refundDate: readString(refund, ["refundDate", "refund_date"]),
    },
  };
}

function normalizeReceiptVoucher(value: unknown, index: number): ReceiptVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const receiptAmount = readNumber(row, ["receiptAmount", "receipt_amount", "amount"]);
  const netAmountReceived = readNumber(row, ["netAmountReceived", "net_amount_received"], receiptAmount);
  const receiptVoucherNumber = readString(row, ["receiptVoucherNumber", "receipt_voucher_number", "voucherNumber", "voucher_number"]);
  if (!receiptVoucherNumber && receiptAmount <= 0) return null;
  return {
    id: String(readField(row, ["id"]) || `receipt-${index}`),
    receiptVoucherNumber: receiptVoucherNumber || `Receipt ${index + 1}`,
    receiptVoucherDate: readString(row, ["receiptVoucherDate", "receipt_voucher_date", "date"]) || todayIso(),
    receiptType: readString(row, ["receiptType", "receipt_type"]) || "Other Receipt",
    partyType: readString(row, ["partyType", "party_type"]),
    partyName: readString(row, ["partyName", "party_name"]),
    receiptAgainst: readString(row, ["receiptAgainst", "receipt_against"]),
    receiptAmount,
    tdsDeducted: readNumber(row, ["tdsDeducted", "tds_deducted"]),
    bankCharges: readNumber(row, ["bankCharges", "bank_charges"]),
    netAmountReceived,
    receiptMode: readString(row, ["receiptMode", "receipt_mode"]),
    receivedIntoAccount: readString(row, ["receivedIntoAccount", "received_into_account"]),
    bankName: readString(row, ["bankName", "bank_name"]),
    receiptDate: readString(row, ["receiptDate", "receipt_date"]) || readString(row, ["receiptVoucherDate", "receipt_voucher_date"]) || todayIso(),
    referenceSalesInvoiceNumber: readString(row, ["referenceSalesInvoiceNumber", "reference_sales_invoice_number"]),
    customerName: readString(row, ["customerName", "customer_name"]) || readString(row, ["partyName", "party_name"]),
    invoiceAmount: readNumber(row, ["invoiceAmount", "invoice_amount"]),
    currentReceiptAmount: readNumber(row, ["currentReceiptAmount", "current_receipt_amount"], receiptAmount),
    balanceReceivable: readNumber(row, ["balanceReceivable", "balance_receivable"]),
    dueDate: readString(row, ["dueDate", "due_date"]),
    advanceAmount: readNumber(row, ["advanceAmount", "advance_amount"]),
    adjustedAmount: readNumber(row, ["adjustedAmount", "adjusted_amount"]),
    unadjustedAdvance: readNumber(row, ["unadjustedAdvance", "unadjusted_advance", "balanceAdvanceAvailable", "balance_advance_available"]),
    loanAmount: readNumber(row, ["loanAmount", "loan_amount"]),
    lenderName: readString(row, ["lenderName", "lender_name"]),
    capitalAmount: readNumber(row, ["capitalAmount", "capital_amount"]),
    ownerPartnerName: readString(row, ["ownerPartnerName", "owner_partner_name"]),
    refundAmount: readNumber(row, ["refundAmount", "refund_amount"]),
    refundType: readString(row, ["refundType", "refund_type"]),
    gstAmount: readNumber(row, ["gstAmount", "gst_amount"]),
    incomeType: readString(row, ["incomeType", "income_type"]),
  };
}

function normalizeJournalVoucher(value: unknown, index: number): JournalVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const lines = readArray(row, ["lines", "journalLines", "journal_lines"]).map((line, lineIndex) => {
    const lineRow = line && typeof line === "object" ? (line as Record<string, unknown>) : {};
    return {
      id: String(readField(lineRow, ["id"]) || `journal-line-${index}-${lineIndex}`),
      ledgerName: readString(lineRow, ["ledgerName", "ledger_name", "ledger"]),
      ledgerGroup: readString(lineRow, ["ledgerGroup", "ledger_group", "group"]),
      debitAmount: readNumber(lineRow, ["debitAmount", "debit_amount", "debit"]),
      creditAmount: readNumber(lineRow, ["creditAmount", "credit_amount", "credit"]),
      narration: readString(lineRow, ["narration", "remarks"]),
      referenceNumber: readString(lineRow, ["referenceNumber", "reference_number"]),
    };
  }).filter((line) => line.ledgerName || line.debitAmount > 0 || line.creditAmount > 0);
  const journalVoucherNumber = readString(row, ["journalVoucherNumber", "journal_voucher_number", "voucherNumber", "voucher_number"]);
  if (!journalVoucherNumber && !lines.length) return null;
  return {
    id: String(readField(row, ["id"]) || `journal-${index}`),
    journalVoucherNumber: journalVoucherNumber || `Journal ${index + 1}`,
    journalDate: readString(row, ["journalDate", "journal_date", "voucherDate", "voucher_date", "date"]) || todayIso(),
    entryType: readString(row, ["entryType", "entry_type"]) || "Journal",
    referenceNumber: readString(row, ["referenceNumber", "reference_number"]),
    narration: readString(row, ["narration", "remarks"]),
    status: readString(row, ["status"]) || "Posted",
    lines,
  };
}

function classifyLedger(name: string, group = "", providedNature?: LedgerNature): { nature: LedgerNature; category: string } {
  if (providedNature && providedNature !== "Other") return { nature: providedNature, category: categoryForLedger(name, group, providedNature) };
  const text = `${name} ${group}`.toLowerCase();
  if (/(cash|bank|upi|payment gateway|gateway|credit card|wallet)/.test(text)) return { nature: "Asset", category: cashBankType(name, group) };
  if (/(debtor|receivable|customer|sundry debtors|accounts receivable)/.test(text)) return { nature: "Asset", category: "Debtors / Receivables" };
  if (/(stock|inventory|raw material|finished goods)/.test(text)) return { nature: "Asset", category: "Stock / Inventory" };
  if (/(fixed asset|plant|machinery|furniture|computer|vehicle|equipment)/.test(text)) return { nature: "Asset", category: fixedAssetCategory(name) };
  if (/(loan.*given|advance.*given|advance paid|vendor advance|security deposit)/.test(text)) return { nature: "Asset", category: "Loans and Advances Given" };
  if (/(input gst|gst input|tds receivable|refund receivable|gst refund|tds refund)/.test(text)) return { nature: "Asset", category: taxReceivableCategory(name) };
  if (/(prepaid|accrued income)/.test(text)) return { nature: "Asset", category: "Prepaid Expenses" };
  if (/(creditor|payable|supplier|vendor|sundry creditors|accounts payable)/.test(text)) return { nature: "Liability", category: "Creditors / Payables" };
  if (/(output gst|gst payable|tds payable|duties|tax payable|late fee|interest payable)/.test(text)) return { nature: "Liability", category: taxPayableCategory(name) };
  if (/(loan payable|loan from|borrow|overdraft)/.test(text)) return { nature: "Liability", category: text.includes("overdraft") ? "Bank Overdraft" : "Loan Payable" };
  if (/(salary payable|rent payable|outstanding|provision|accrued expense)/.test(text)) return { nature: "Liability", category: text.includes("salary") ? "Salary Payable" : text.includes("rent") ? "Rent Payable" : "Outstanding Expenses" };
  if (/(advance received|customer advance)/.test(text)) return { nature: "Liability", category: "Advance Received from Customers" };
  if (/(capital|equity|share capital|partner|owner|reserve|retained|profit & loss|profit and loss|drawings)/.test(text)) return { nature: "Capital", category: capitalCategory(name) };
  if (/(sales|income|revenue|commission|interest income|rent income)/.test(text)) return { nature: "Income", category: "Income" };
  if (/(purchase|expense|depreciation|salary|rent|repairs|insurance|bank charges)/.test(text)) return { nature: "Expense", category: "Expense" };
  return { nature: "Other", category: "Other Assets" };
}

function categoryForLedger(name: string, group: string, nature: LedgerNature): string {
  if (nature === "Asset") return classifyLedger(name, group).category || "Other Assets";
  if (nature === "Liability") return classifyLedger(name, group).category || "Other Liabilities";
  if (nature === "Capital") return capitalCategory(name);
  if (nature === "Income") return "Income";
  if (nature === "Expense") return "Expense";
  return "Other";
}

function fixedAssetCategory(name: string): string {
  const text = name.toLowerCase();
  if (text.includes("plant") || text.includes("machinery")) return "Plant and Machinery";
  if (text.includes("furniture")) return "Furniture";
  if (text.includes("computer")) return "Computer";
  if (text.includes("vehicle")) return "Vehicles";
  return "Fixed Assets";
}

function cashBankType(name: string, group = ""): string {
  const text = `${name} ${group}`.toLowerCase();
  if (text.includes("cash")) return "Cash";
  if (text.includes("upi")) return "UPI Account";
  if (text.includes("gateway")) return "Payment Gateway Account";
  if (text.includes("credit card")) return "Credit Card Account";
  return "Bank Balance";
}

function taxReceivableCategory(name: string): string {
  const text = name.toLowerCase();
  if (text.includes("tds")) return "TDS Receivable";
  if (text.includes("refund")) return text.includes("tds") ? "TDS Refund Receivable" : "GST Refund Receivable";
  return "GST Input Receivable";
}

function taxPayableCategory(name: string): string {
  const text = name.toLowerCase();
  if (text.includes("tds")) return "TDS Payable";
  if (text.includes("interest") || text.includes("late")) return "Interest / Late Fee Payable";
  return "GST Payable";
}

function capitalCategory(name: string): string {
  const text = name.toLowerCase();
  if (text.includes("partner")) return "Partner Capital";
  if (text.includes("share")) return "Share Capital";
  if (text.includes("reserve")) return "Reserves and Surplus";
  if (text.includes("retained")) return "Retained Earnings";
  if (text.includes("profit")) return "Current Year Profit / Loss";
  return "Owner Capital";
}

function ledgerMasterFromApi(value: unknown, index: number): LedgerMaster | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const name = readString(row, ["name", "ledgerName", "ledger_name"]);
  if (!name) return null;
  const group = readString(row, ["parent", "primary_group", "group", "ledgerGroup", "ledger_group"]) || "Ledger";
  const normalizedCategory = readString(row, ["category", "nature", "type", "ledger_type"]);
  const nature =
    normalizedCategory.toLowerCase().includes("asset") ? "Asset" :
    normalizedCategory.toLowerCase().includes("liabil") ? "Liability" :
    normalizedCategory.toLowerCase().includes("capital") || normalizedCategory.toLowerCase().includes("equity") ? "Capital" :
    normalizedCategory.toLowerCase().includes("income") ? "Income" :
    normalizedCategory.toLowerCase().includes("expense") ? "Expense" :
    classifyLedger(name, group).nature;
  return {
    id: String(readField(row, ["id"]) || `ledger-${index}`),
    name,
    group,
    nature,
    closingBalance: readNumber(row, ["closingBalance", "closing_balance", "balance", "amount"]),
  };
}

function readLocalLedgerMasters(): LedgerMaster[] {
  return uniqueBy(
    readRowsForPrefix(STORAGE_PREFIXES.ledgerMasters)
      .map(ledgerMasterFromApi)
      .filter((row): row is LedgerMaster => Boolean(row)),
    (row) => `${row.name}|${row.group}`
  );
}

function readLocalData(): Omit<SourceData, "ledgerMasters" | "sourceNotices"> {
  const localSales = readRowsForPrefix(STORAGE_PREFIXES.salesInvoices).map(normalizeSalesInvoice).filter((row): row is SalesInvoice => Boolean(row));
  const localCreditNotes = readRowsForPrefix(STORAGE_PREFIXES.creditNotes).map(normalizeCreditNote).filter((row): row is CreditNote => Boolean(row));
  return {
    salesInvoices: localSales,
    creditNotes: localCreditNotes,
    purchaseInvoices: uniqueBy(readRowsForPrefix(STORAGE_PREFIXES.purchaseInvoices).map(normalizePurchaseInvoice).filter((row): row is PurchaseInvoice => Boolean(row)), (row) => `${row.supplierInvoiceNumber}|${row.supplierName}|${row.id}`),
    debitNotes: uniqueBy(readRowsForPrefix(STORAGE_PREFIXES.debitNotes).map(normalizeDebitNote).filter((row): row is DebitNote => Boolean(row)), (row) => `${row.debitNoteNumber}|${row.supplierName}|${row.id}`),
    expenseVouchers: uniqueBy(readRowsForPrefix(STORAGE_PREFIXES.expenseVouchers).map(normalizeExpenseVoucher).filter((row): row is ExpenseVoucher => Boolean(row)), (row) => `${row.voucherNumber}|${row.vendorName}|${row.id}`),
    paymentVouchers: uniqueBy(readRowsForPrefix(STORAGE_PREFIXES.paymentVouchers).map(normalizePaymentVoucher).filter((row): row is PaymentVoucher => Boolean(row)), (row) => `${row.voucherNumber}|${row.id}`),
    receiptVouchers: uniqueBy(readRowsForPrefix(STORAGE_PREFIXES.receiptVouchers).map(normalizeReceiptVoucher).filter((row): row is ReceiptVoucher => Boolean(row)), (row) => `${row.receiptVoucherNumber}|${row.id}`),
    journals: uniqueBy(readRowsForPrefix(STORAGE_PREFIXES.journalVouchers).map(normalizeJournalVoucher).filter((row): row is JournalVoucher => Boolean(row)), (row) => `${row.journalVoucherNumber}|${row.id}`),
  };
}

function mergeSourceData(liveData: LiveData): SourceData {
  const local = readLocalData();
  return {
    ...local,
    salesInvoices: uniqueBy([...liveData.salesInvoices, ...local.salesInvoices], (row) => `${row.invoiceNumber}|${row.customerName}|${row.id}`),
    creditNotes: uniqueBy([...liveData.creditNotes, ...local.creditNotes], (row) => `${row.creditNoteNumber}|${row.customerName}|${row.id}`),
    ledgerMasters: uniqueBy([...liveData.ledgerMasters, ...readLocalLedgerMasters()], (row) => `${row.name}|${row.group}`),
    sourceNotices: liveData.sourceNotices,
  };
}

function transaction(input: Omit<TransactionRow, "id" | "balance"> & { id?: string; balance?: number }): TransactionRow {
  return {
    id: input.id || `${input.sourceModule}-${input.voucherNumber}-${input.ledgerName}-${input.date}-${Math.random().toString(36).slice(2)}`,
    balance: roundMoney(input.balance ?? input.debit - input.credit),
    ...input,
    debit: roundMoney(input.debit),
    credit: roundMoney(input.credit),
  };
}

function ensureSchedule(map: Map<string, ScheduleAccumulator>, ledgerName: string, category: string): ScheduleAccumulator {
  const key = ledgerName.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const row: ScheduleAccumulator = { ledgerName, category, openingBalance: 0, debit: 0, credit: 0, transactions: [] };
  map.set(key, row);
  return row;
}

function postSchedule(
  map: Map<string, ScheduleAccumulator>,
  ledgerName: string,
  category: string,
  debit: number,
  credit: number,
  txn: TransactionRow,
) {
  const row = ensureSchedule(map, ledgerName, category);
  row.debit = roundMoney(row.debit + debit);
  row.credit = roundMoney(row.credit + credit);
  row.transactions.push(txn);
}

function ensureCapital(map: Map<string, CapitalAccumulator>, ledgerName: string, category: string): CapitalAccumulator {
  const key = ledgerName.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const row: CapitalAccumulator = { ledgerName, category, openingBalance: 0, additions: 0, withdrawals: 0, profitLossImpact: 0, transactions: [] };
  map.set(key, row);
  return row;
}

function ensureCashBank(map: Map<string, CashBankAccumulator>, accountName: string, accountType = cashBankType(accountName)): CashBankAccumulator {
  const key = accountName.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const row: CashBankAccumulator = { accountName, accountType, openingBalance: 0, receipts: 0, payments: 0, lastTransactionDate: "", transactions: [] };
  map.set(key, row);
  return row;
}

function postCashBank(map: Map<string, CashBankAccumulator>, accountName: string, accountType: string, receipt: number, payment: number, txn: TransactionRow) {
  const row = ensureCashBank(map, accountName || "Bank Account", accountType || cashBankType(accountName));
  row.receipts = roundMoney(row.receipts + receipt);
  row.payments = roundMoney(row.payments + payment);
  row.lastTransactionDate = latestDate(row.lastTransactionDate, txn.date);
  row.transactions.push(txn);
}

function postCashBankAsset(
  assets: Map<string, ScheduleAccumulator>,
  cashBank: Map<string, CashBankAccumulator>,
  accountName: string,
  accountType: string,
  receipt: number,
  payment: number,
  txn: TransactionRow,
) {
  const ledgerName = accountName || "Bank Account";
  const category = accountType || cashBankType(ledgerName);
  postCashBank(cashBank, ledgerName, category, receipt, payment, txn);
  postSchedule(assets, ledgerName, category, receipt, payment, txn);
}

function ensureParty(map: Map<string, PartyAccumulator>, partyName: string, source: "Debtor" | "Creditor"): PartyAccumulator {
  const key = `${source}:${partyName || "Unknown"}`.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const row: PartyAccumulator = { partyName: partyName || "Unknown", totalValue: 0, settledValue: 0, balance: 0, ageingDays: 0, status: "Open", source, transactions: [] };
  map.set(key, row);
  return row;
}

function ensureLoan(map: Map<string, LoanAccumulator>, partyName: string, type: string): LoanAccumulator {
  const key = `${type}:${partyName || "Unknown"}`.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const row: LoanAccumulator = { partyName: partyName || "Unknown", type, openingBalance: 0, amountGivenReceived: 0, amountAdjustedRepaid: 0, closingBalance: 0, dueDate: "", status: "Open", transactions: [] };
  map.set(key, row);
  return row;
}

function ensureTax(map: Map<string, TaxAccumulator>, ledgerName: string, type: TaxType): TaxAccumulator {
  const key = `${type}:${ledgerName}`.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const row: TaxAccumulator = { ledgerName, type, openingBalance: 0, additions: 0, adjustmentsPayments: 0, transactions: [] };
  map.set(key, row);
  return row;
}

function latestDate(current: string, next: string): string {
  if (!next) return current;
  if (!current) return next;
  return (dateTime(next) ?? 0) > (dateTime(current) ?? 0) ? next : current;
}

function finalizeSchedule(map: Map<string, ScheduleAccumulator>, nature: "Asset" | "Liability"): ScheduleRow[] {
  return Array.from(map.values())
    .map((row, index) => {
      const closingBalance = nature === "Asset"
        ? roundMoney(row.openingBalance + row.debit - row.credit)
        : roundMoney(row.openingBalance + row.credit - row.debit);
      return {
        id: `${nature.toLowerCase()}-${index}`,
        ledgerName: row.ledgerName,
        category: row.category,
        openingBalance: roundMoney(row.openingBalance),
        debit: roundMoney(row.debit),
        credit: roundMoney(row.credit),
        closingBalance,
        transactions: withRunningBalances(row.transactions, row.openingBalance, nature),
      };
    })
    .filter((row) => hasMaterialAmount(row.openingBalance, row.debit, row.credit, row.closingBalance))
    .sort((a, b) => a.category.localeCompare(b.category) || a.ledgerName.localeCompare(b.ledgerName));
}

function finalizeCapital(map: Map<string, CapitalAccumulator>): CapitalRow[] {
  return Array.from(map.values())
    .map((row, index) => {
      const closingBalance = roundMoney(row.openingBalance + row.additions + row.profitLossImpact - row.withdrawals);
      return {
        id: `capital-${index}`,
        ledgerName: row.ledgerName,
        category: row.category,
        openingBalance: roundMoney(row.openingBalance),
        additions: roundMoney(row.additions),
        withdrawals: roundMoney(row.withdrawals),
        profitLossImpact: roundMoney(row.profitLossImpact),
        closingBalance,
        transactions: withRunningBalances(row.transactions, row.openingBalance, "Capital"),
      };
    })
    .filter((row) => hasMaterialAmount(row.openingBalance, row.additions, row.withdrawals, row.profitLossImpact, row.closingBalance))
    .sort((a, b) => a.category.localeCompare(b.category) || a.ledgerName.localeCompare(b.ledgerName));
}

function withRunningBalances(transactions: TransactionRow[], opening: number, nature: "Asset" | "Liability" | "Capital"): TransactionRow[] {
  let balance = roundMoney(opening);
  return [...transactions]
    .sort((a, b) => (dateTime(a.date) ?? 0) - (dateTime(b.date) ?? 0))
    .map((row) => {
      balance = nature === "Asset" ? roundMoney(balance + row.debit - row.credit) : roundMoney(balance + row.credit - row.debit);
      return { ...row, balance };
    });
}

function hasMaterialAmount(...values: number[]): boolean {
  return values.some((value) => Math.abs(roundMoney(value)) >= 0.01);
}

function buildBalanceSheet(filters: BalanceFilters, source: SourceData): BalanceSheetStatement {
  const assets = new Map<string, ScheduleAccumulator>();
  const liabilities = new Map<string, ScheduleAccumulator>();
  const capital = new Map<string, CapitalAccumulator>();
  const cashBank = new Map<string, CashBankAccumulator>();
  const loans = new Map<string, LoanAccumulator>();
  const taxes = new Map<string, TaxAccumulator>();
  const debtors = new Map<string, PartyAccumulator>();
  const creditors = new Map<string, PartyAccumulator>();
  let income = 0;
  let expenses = 0;

  const asOnDate = filters.asOnDate;
  const salesRows = source.salesInvoices.filter((row) => isOnOrBefore(row.invoiceDate, asOnDate));
  const creditNoteRows = source.creditNotes.filter((row) => isOnOrBefore(row.creditNoteDate, asOnDate));
  const purchaseRows = source.purchaseInvoices.filter((row) => isOnOrBefore(row.supplierInvoiceDate, asOnDate));
  const debitNoteRows = source.debitNotes.filter((row) => isOnOrBefore(row.debitNoteDate, asOnDate));
  const expenseRows = source.expenseVouchers.filter((row) => isOnOrBefore(row.voucherDate, asOnDate));
  const paymentRows = source.paymentVouchers.filter((row) => isOnOrBefore(row.paymentDate || row.voucherDate, asOnDate));
  const receiptRows = source.receiptVouchers.filter((row) => isOnOrBefore(row.receiptDate || row.receiptVoucherDate, asOnDate));
  const journalRows = source.journals.filter((row) => isOnOrBefore(row.journalDate, asOnDate));
  const salesInvoiceNumbers = new Set(salesRows.map((row) => row.invoiceNumber.trim().toLowerCase()).filter(Boolean));
  const payableBillNumbers = new Set(
    [
      ...purchaseRows.map((row) => row.supplierInvoiceNumber),
      ...expenseRows.map((row) => row.invoiceNumber || row.voucherNumber),
    ].map((value) => value.trim().toLowerCase()).filter(Boolean)
  );

  for (const row of salesRows) {
    const outputGst = row.cgst + row.sgst + row.igst;
    const settled = Math.max(0, row.totalInvoiceValue - row.balanceReceivable);
    const debtorTxn = transaction({
      date: row.invoiceDate,
      voucherNumber: row.invoiceNumber,
      voucherType: "Sales Invoice",
      partyName: row.customerName,
      ledgerName: "Debtors / Receivables",
      debit: row.totalInvoiceValue,
      credit: settled,
      reference: row.customerGstin,
      narration: "Sales invoice receivable",
      sourceModule: "Sales",
    });
    postSchedule(assets, "Debtors / Receivables", "Debtors / Receivables", row.totalInvoiceValue, settled, debtorTxn);
    if (settled > 0) {
      const receiptTxn = transaction({ ...debtorTxn, ledgerName: "Bank Account", debit: settled, credit: 0, narration: "Sales amount received" });
      postCashBankAsset(assets, cashBank, "Bank Account", "Bank Balance", settled, 0, receiptTxn);
    }
    const party = ensureParty(debtors, row.customerName, "Debtor");
    party.totalValue = roundMoney(party.totalValue + row.totalInvoiceValue);
    party.settledValue = roundMoney(party.settledValue + settled);
    party.balance = roundMoney(party.balance + row.balanceReceivable);
    party.ageingDays = Math.max(party.ageingDays, ageingDays(row.dueDate, row.balanceReceivable, asOnDate));
    party.status = statusForAgeing(party.balance, party.ageingDays);
    party.transactions.push(debtorTxn);

    if (outputGst > 0) {
      const gstTxn = transaction({ ...debtorTxn, ledgerName: "GST Payable", debit: 0, credit: outputGst, narration: "Output GST from sales" });
      postSchedule(liabilities, "GST Payable", "GST Payable", 0, outputGst, gstTxn);
      const tax = ensureTax(taxes, "GST Payable", "Payable");
      tax.additions = roundMoney(tax.additions + outputGst);
      tax.transactions.push(gstTxn);
    }
    income = roundMoney(income + row.taxableValue);
  }

  for (const row of creditNoteRows) {
    const creditTxn = transaction({
      date: row.creditNoteDate,
      voucherNumber: row.creditNoteNumber,
      voucherType: "Credit Note",
      partyName: row.customerName,
      ledgerName: "Debtors / Receivables",
      debit: 0,
      credit: row.totalCreditNoteValue,
      reference: row.originalInvoiceNumber,
      narration: "Credit note adjustment",
      sourceModule: "Sales",
    });
    postSchedule(assets, "Debtors / Receivables", "Debtors / Receivables", 0, row.totalCreditNoteValue, creditTxn);
    const party = ensureParty(debtors, row.customerName, "Debtor");
    party.settledValue = roundMoney(party.settledValue + row.totalCreditNoteValue);
    party.balance = roundMoney(Math.max(0, party.balance - row.totalCreditNoteValue));
    party.status = statusForAgeing(party.balance, party.ageingDays);
    party.transactions.push(creditTxn);
    if (row.gstReduction > 0) {
      const gstTxn = transaction({ ...creditTxn, ledgerName: "GST Payable", debit: row.gstReduction, credit: 0, narration: "GST reduced by credit note" });
      postSchedule(liabilities, "GST Payable", "GST Payable", row.gstReduction, 0, gstTxn);
      const tax = ensureTax(taxes, "GST Payable", "Payable");
      tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + row.gstReduction);
      tax.transactions.push(gstTxn);
    }
    income = roundMoney(income - (row.taxableValueReduction || Math.max(0, row.totalCreditNoteValue - row.gstReduction)));
  }

  for (const row of purchaseRows) {
    const inputGst = row.cgstInput + row.sgstInput + row.igstInput;
    const settled = Math.max(0, row.totalInvoiceValue - row.balancePayable);
    const creditorTxn = transaction({
      date: row.supplierInvoiceDate,
      voucherNumber: row.supplierInvoiceNumber,
      voucherType: "Purchase Invoice",
      partyName: row.supplierName,
      ledgerName: "Creditors / Payables",
      debit: settled,
      credit: row.totalInvoiceValue,
      reference: row.supplierGstin,
      narration: `${row.purchaseType} payable`,
      sourceModule: "Purchase",
    });
    postSchedule(liabilities, "Creditors / Payables", "Creditors / Payables", settled, row.totalInvoiceValue, creditorTxn);
    const party = ensureParty(creditors, row.supplierName, "Creditor");
    party.totalValue = roundMoney(party.totalValue + row.totalInvoiceValue);
    party.settledValue = roundMoney(party.settledValue + settled);
    party.balance = roundMoney(party.balance + row.balancePayable);
    party.ageingDays = Math.max(party.ageingDays, ageingDays(row.dueDate, row.balancePayable, asOnDate));
    party.status = statusForAgeing(party.balance, party.ageingDays);
    party.transactions.push(creditorTxn);

    if (inputGst > 0) {
      const gstTxn = transaction({ ...creditorTxn, ledgerName: "GST Input Receivable", debit: inputGst, credit: 0, narration: "Input GST from purchase" });
      postSchedule(assets, "GST Input Receivable", "GST Input Receivable", inputGst, 0, gstTxn);
      const tax = ensureTax(taxes, "GST Input Receivable", "Receivable");
      tax.additions = roundMoney(tax.additions + inputGst);
      tax.transactions.push(gstTxn);
    }

    if (/fixed asset|plant|machinery|furniture|computer|vehicle/i.test(row.purchaseType)) {
      const assetCategory = fixedAssetCategory(row.purchaseType);
      const assetTxn = transaction({ ...creditorTxn, ledgerName: assetCategory, debit: row.taxableValue, credit: 0, narration: "Fixed asset purchase" });
      postSchedule(assets, assetCategory, assetCategory, row.taxableValue, 0, assetTxn);
    } else if (/raw material|stock|inventory/i.test(row.purchaseType)) {
      const stockTxn = transaction({ ...creditorTxn, ledgerName: "Stock / Inventory", debit: row.taxableValue, credit: 0, narration: "Inventory purchase" });
      postSchedule(assets, "Stock / Inventory", "Stock / Inventory", row.taxableValue, 0, stockTxn);
    } else {
      expenses = roundMoney(expenses + row.taxableValue);
    }

    if (row.paymentMade > 0) {
      const paymentTxn = transaction({ ...creditorTxn, ledgerName: "Bank Account", debit: 0, credit: row.paymentMade, narration: "Purchase payment" });
      postCashBankAsset(assets, cashBank, "Bank Account", "Bank Balance", 0, row.paymentMade, paymentTxn);
    }
  }

  for (const row of debitNoteRows) {
    const debitTxn = transaction({
      date: row.debitNoteDate,
      voucherNumber: row.debitNoteNumber,
      voucherType: "Debit Note",
      partyName: row.supplierName,
      ledgerName: "Creditors / Payables",
      debit: row.totalDebitNoteValue,
      credit: 0,
      reference: row.originalPurchaseInvoiceNumber,
      narration: "Purchase debit note adjustment",
      sourceModule: "Purchase",
    });
    postSchedule(liabilities, "Creditors / Payables", "Creditors / Payables", row.totalDebitNoteValue, 0, debitTxn);
    const party = ensureParty(creditors, row.supplierName, "Creditor");
    party.settledValue = roundMoney(party.settledValue + row.totalDebitNoteValue);
    party.balance = roundMoney(Math.max(0, party.balance - row.totalDebitNoteValue));
    party.status = statusForAgeing(party.balance, party.ageingDays);
    party.transactions.push(debitTxn);
    if (row.gstReduction > 0) {
      const gstTxn = transaction({ ...debitTxn, ledgerName: "GST Input Receivable", debit: 0, credit: row.gstReduction, narration: "Input GST reduced by debit note" });
      postSchedule(assets, "GST Input Receivable", "GST Input Receivable", 0, row.gstReduction, gstTxn);
      const tax = ensureTax(taxes, "GST Input Receivable", "Receivable");
      tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + row.gstReduction);
      tax.transactions.push(gstTxn);
    }
    expenses = roundMoney(expenses - (row.taxableValueReduction || Math.max(0, row.totalDebitNoteValue - row.gstReduction)));
  }

  for (const row of expenseRows) {
    const expenseTxn = transaction({
      date: row.voucherDate,
      voucherNumber: row.voucherNumber,
      voucherType: "Expense Voucher",
      partyName: row.vendorName,
      ledgerName: "Outstanding Expenses",
      debit: row.paidAmount,
      credit: row.netPayable,
      reference: row.invoiceNumber,
      narration: row.expenseCategory,
      sourceModule: "Expenses",
    });
    postSchedule(liabilities, "Outstanding Expenses", "Outstanding Expenses", row.paidAmount, row.netPayable, expenseTxn);
    const party = ensureParty(creditors, row.vendorName, "Creditor");
    party.totalValue = roundMoney(party.totalValue + row.netPayable);
    party.settledValue = roundMoney(party.settledValue + row.paidAmount);
    party.balance = roundMoney(party.balance + row.balancePayable);
    party.ageingDays = Math.max(party.ageingDays, ageingDays(row.dueDate, row.balancePayable, asOnDate));
    party.status = statusForAgeing(party.balance, party.ageingDays);
    party.transactions.push(expenseTxn);
    if (row.totalGst > 0) {
      const gstTxn = transaction({ ...expenseTxn, ledgerName: "GST Input Receivable", debit: row.totalGst, credit: 0, narration: "Input GST from expense" });
      postSchedule(assets, "GST Input Receivable", "GST Input Receivable", row.totalGst, 0, gstTxn);
      const tax = ensureTax(taxes, "GST Input Receivable", "Receivable");
      tax.additions = roundMoney(tax.additions + row.totalGst);
      tax.transactions.push(gstTxn);
    }
    if (row.tdsAmount > 0) {
      const tdsTxn = transaction({ ...expenseTxn, ledgerName: "TDS Payable", debit: 0, credit: row.tdsAmount, narration: "TDS deducted on expense" });
      postSchedule(liabilities, "TDS Payable", "TDS Payable", 0, row.tdsAmount, tdsTxn);
      const tax = ensureTax(taxes, "TDS Payable", "Payable");
      tax.additions = roundMoney(tax.additions + row.tdsAmount);
      tax.transactions.push(tdsTxn);
    }
    if (row.paidAmount > 0) {
      const account = row.paymentMode === "Cash" ? "Cash Account" : "Bank Account";
      const paymentTxn = transaction({ ...expenseTxn, ledgerName: account, debit: 0, credit: row.paidAmount, narration: "Expense payment" });
      postCashBankAsset(assets, cashBank, account, cashBankType(account), 0, row.paidAmount, paymentTxn);
    }
    expenses = roundMoney(expenses + row.taxableAmount);
  }

  for (const row of receiptRows) {
    const accountName = row.receiptMode === "Cash" ? (row.receivedIntoAccount || "Cash Account") : (row.receivedIntoAccount || row.bankName || "Bank Account");
    const amount = row.netAmountReceived || row.receiptAmount;
    const cashTxn = transaction({
      date: row.receiptDate || row.receiptVoucherDate,
      voucherNumber: row.receiptVoucherNumber,
      voucherType: "Receipt",
      partyName: row.partyName || row.customerName,
      ledgerName: accountName,
      debit: amount,
      credit: 0,
      reference: row.referenceSalesInvoiceNumber,
      narration: row.receiptType,
      sourceModule: "Receipts",
    });
    postCashBankAsset(assets, cashBank, accountName, cashBankType(accountName), amount, 0, cashTxn);

    if (row.bankCharges > 0) expenses = roundMoney(expenses + row.bankCharges);

    if (/customer/i.test(row.receiptType) || row.referenceSalesInvoiceNumber || row.invoiceAmount > 0) {
      const receiptCredit = Math.max(0, (row.currentReceiptAmount || row.receiptAmount) + row.tdsDeducted);
      const hasKnownInvoice = Boolean(row.referenceSalesInvoiceNumber && salesInvoiceNumbers.has(row.referenceSalesInvoiceNumber.trim().toLowerCase()));
      const invoiceDebit = hasKnownInvoice ? 0 : row.invoiceAmount;
      const debtorTxn = transaction({ ...cashTxn, ledgerName: "Debtors / Receivables", debit: invoiceDebit, credit: receiptCredit, narration: "Customer receipt adjustment" });
      postSchedule(assets, "Debtors / Receivables", "Debtors / Receivables", invoiceDebit, receiptCredit, debtorTxn);
      const party = ensureParty(debtors, row.customerName || row.partyName, "Debtor");
      party.totalValue = roundMoney(party.totalValue + invoiceDebit);
      party.settledValue = roundMoney(party.settledValue + receiptCredit);
      party.balance = roundMoney(Math.max(0, party.balance + invoiceDebit - receiptCredit));
      party.ageingDays = Math.max(party.ageingDays, ageingDays(row.dueDate, party.balance, asOnDate));
      party.status = statusForAgeing(party.balance, party.ageingDays);
      party.transactions.push(debtorTxn);
    }

    if (/advance receipt/i.test(row.receiptType)) {
      const advance = row.unadjustedAdvance || Math.max(0, row.advanceAmount - row.adjustedAmount);
      const advanceTxn = transaction({ ...cashTxn, ledgerName: "Advance Received from Customers", debit: row.adjustedAmount, credit: row.advanceAmount, narration: "Customer advance received" });
      postSchedule(liabilities, "Advance Received from Customers", "Advance Received from Customers", row.adjustedAmount, row.advanceAmount, advanceTxn);
      if (advance > 0) {
        const party = ensureParty(creditors, row.partyName || row.customerName, "Creditor");
        party.totalValue = roundMoney(party.totalValue + row.advanceAmount);
        party.settledValue = roundMoney(party.settledValue + row.adjustedAmount);
        party.balance = roundMoney(party.balance + advance);
        party.status = "Advance";
        party.transactions.push(advanceTxn);
      }
    }

    if (/loan received/i.test(row.receiptType) || row.loanAmount > 0) {
      const loanAmount = row.loanAmount || row.receiptAmount;
      const loanTxn = transaction({ ...cashTxn, ledgerName: "Loan Payable", debit: 0, credit: loanAmount, partyName: row.lenderName || row.partyName, narration: "Loan received" });
      postSchedule(liabilities, "Loan Payable", "Loan Payable", 0, loanAmount, loanTxn);
      const loan = ensureLoan(loans, row.lenderName || row.partyName || "Lender", "Loans Taken");
      loan.amountGivenReceived = roundMoney(loan.amountGivenReceived + loanAmount);
      loan.closingBalance = roundMoney(loan.closingBalance + loanAmount);
      loan.transactions.push(loanTxn);
    }

    if (/capital introduced/i.test(row.receiptType) || row.capitalAmount > 0) {
      const capitalAmount = row.capitalAmount || row.receiptAmount;
      const ownerName = row.ownerPartnerName || row.partyName || "Owner Capital";
      const capitalTxn = transaction({ ...cashTxn, ledgerName: ownerName, debit: 0, credit: capitalAmount, partyName: ownerName, narration: "Capital introduced" });
      const cap = ensureCapital(capital, ownerName, "Owner Capital");
      cap.additions = roundMoney(cap.additions + capitalAmount);
      cap.transactions.push(capitalTxn);
    }

    if (/income/i.test(row.receiptAgainst) || /income|cash sales/i.test(row.receiptType)) {
      income = roundMoney(income + Math.max(0, row.receiptAmount - row.gstAmount));
      if (row.gstAmount > 0) {
        const gstTxn = transaction({ ...cashTxn, ledgerName: "GST Payable", debit: 0, credit: row.gstAmount, narration: "GST on income receipt" });
        postSchedule(liabilities, "GST Payable", "GST Payable", 0, row.gstAmount, gstTxn);
        const tax = ensureTax(taxes, "GST Payable", "Payable");
        tax.additions = roundMoney(tax.additions + row.gstAmount);
        tax.transactions.push(gstTxn);
      }
    }

    if (/gst refund/i.test(row.receiptType) || /tds refund/i.test(row.receiptType)) {
      const ledgerName = /tds/i.test(row.receiptType) ? "TDS Receivable" : "GST Refund Receivable";
      const refundAmount = row.refundAmount || row.receiptAmount;
      const refundTxn = transaction({ ...cashTxn, ledgerName, debit: 0, credit: refundAmount, narration: "Refund received" });
      postSchedule(assets, ledgerName, taxReceivableCategory(ledgerName), 0, refundAmount, refundTxn);
      const tax = ensureTax(taxes, ledgerName, "Receivable");
      tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + refundAmount);
      tax.transactions.push(refundTxn);
    }

    if (row.tdsDeducted > 0) {
      const tdsTxn = transaction({ ...cashTxn, ledgerName: "TDS Receivable", debit: row.tdsDeducted, credit: 0, narration: "TDS deducted by customer" });
      postSchedule(assets, "TDS Receivable", "TDS Receivable", row.tdsDeducted, 0, tdsTxn);
      const tax = ensureTax(taxes, "TDS Receivable", "Receivable");
      tax.additions = roundMoney(tax.additions + row.tdsDeducted);
      tax.transactions.push(tdsTxn);
    }
  }

  for (const row of paymentRows) {
    const accountName = row.paidFromAccount || row.bankName || (row.paymentMode === "Cash" ? "Cash Account" : "Bank Account");
    const amount = row.totalAmountPaid || row.paymentAmount;
    const cashTxn = transaction({
      date: row.paymentDate || row.voucherDate,
      voucherNumber: row.voucherNumber,
      voucherType: "Payment",
      partyName: row.partyName || row.vendorPayment.vendorName,
      ledgerName: accountName,
      debit: 0,
      credit: amount,
      reference: row.transactionReference || row.referenceBillNumber,
      narration: row.paymentType,
      sourceModule: "Payments",
    });
    postCashBankAsset(assets, cashBank, accountName, cashBankType(accountName), 0, amount, cashTxn);
    if (/gst payment/i.test(row.paymentType)) {
      const paid = row.statutory.cgstPaid + row.statutory.sgstPaid + row.statutory.igstPaid + row.statutory.cessPaid + row.statutory.gstInterest + row.statutory.gstLateFee + row.statutory.gstPenalty || row.gstAmount || row.paymentAmount;
      const gstTxn = transaction({ ...cashTxn, ledgerName: "GST Payable", debit: paid, credit: 0, narration: "GST payment" });
      postSchedule(liabilities, "GST Payable", "GST Payable", paid, 0, gstTxn);
      const tax = ensureTax(taxes, "GST Payable", "Payable");
      tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + paid);
      tax.transactions.push(gstTxn);
    } else if (/tds payment/i.test(row.paymentType)) {
      const paid = row.statutory.tdsAmount + row.statutory.tdsInterest + row.statutory.tdsLateFee || row.tdsAmount || row.paymentAmount;
      const tdsTxn = transaction({ ...cashTxn, ledgerName: "TDS Payable", debit: paid, credit: 0, narration: "TDS payment" });
      postSchedule(liabilities, "TDS Payable", "TDS Payable", paid, 0, tdsTxn);
      const tax = ensureTax(taxes, "TDS Payable", "Payable");
      tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + paid);
      tax.transactions.push(tdsTxn);
    } else if (/loan repayment/i.test(row.paymentType)) {
      const loanTxn = transaction({ ...cashTxn, ledgerName: "Loan Payable", debit: row.paymentAmount || amount, credit: 0, narration: "Loan repayment" });
      postSchedule(liabilities, "Loan Payable", "Loan Payable", row.paymentAmount || amount, 0, loanTxn);
      const loan = ensureLoan(loans, row.partyName || "Lender", "Loan Repayment Balance");
      loan.amountAdjustedRepaid = roundMoney(loan.amountAdjustedRepaid + (row.paymentAmount || amount));
      loan.closingBalance = roundMoney(loan.closingBalance - (row.paymentAmount || amount));
      loan.transactions.push(loanTxn);
    } else if (/advance payment/i.test(row.paymentType)) {
      const advance = row.advance.unadjustedAdvance || Math.max(0, row.advance.advanceAmount - row.advance.adjustedAmount) || row.paymentAmount;
      const advanceTxn = transaction({ ...cashTxn, ledgerName: "Loans and Advances Given", debit: row.advance.advanceAmount || row.paymentAmount, credit: row.advance.adjustedAmount, partyName: row.advance.vendorName || row.partyName, narration: "Advance paid" });
      postSchedule(assets, "Loans and Advances Given", "Loans and Advances Given", row.advance.advanceAmount || row.paymentAmount, row.advance.adjustedAmount, advanceTxn);
      const loan = ensureLoan(loans, row.advance.vendorName || row.partyName || "Vendor", "Advance Paid to Vendors");
      loan.amountGivenReceived = roundMoney(loan.amountGivenReceived + (row.advance.advanceAmount || row.paymentAmount));
      loan.amountAdjustedRepaid = roundMoney(loan.amountAdjustedRepaid + row.advance.adjustedAmount);
      loan.closingBalance = roundMoney(loan.closingBalance + advance);
      loan.dueDate = row.advance.expectedBillDate;
      loan.status = advance > 0 ? "Open" : "Adjusted";
      loan.transactions.push(advanceTxn);
    } else if (/vendor payment|expense payment/i.test(row.paymentType)) {
      const paid = Math.max(0, row.vendorPayment.currentPaymentAmount || row.paymentAmount || amount);
      const payableReduction = roundMoney(paid + row.tdsAmount);
      const referenceBill = (row.referenceBillNumber || row.vendorPayment.vendorBillNumber || "").trim().toLowerCase();
      const hasKnownPayable = Boolean(referenceBill && payableBillNumbers.has(referenceBill));
      const payable = hasKnownPayable ? 0 : row.vendorPayment.outstandingPayable || row.vendorPayment.billAmount || payableReduction;
      const balance = Math.max(0, payable - payableReduction);
      const ledgerName = /expense/i.test(row.paymentType) || /expense/i.test(row.vendorPayment.source) ? "Outstanding Expenses" : "Creditors / Payables";
      const creditorTxn = transaction({ ...cashTxn, ledgerName, debit: payableReduction, credit: payable, partyName: row.vendorPayment.vendorName || row.partyName, narration: "Payment against payable" });
      postSchedule(liabilities, ledgerName, ledgerName, payableReduction, payable, creditorTxn);
      const party = ensureParty(creditors, row.vendorPayment.vendorName || row.partyName, "Creditor");
      party.totalValue = roundMoney(party.totalValue + payable);
      party.settledValue = roundMoney(party.settledValue + payableReduction);
      party.balance = roundMoney(Math.max(0, party.balance + balance - (hasKnownPayable ? payableReduction : 0)));
      party.ageingDays = Math.max(party.ageingDays, ageingDays(row.vendorPayment.dueDate, balance, asOnDate));
      party.status = statusForAgeing(party.balance, party.ageingDays);
      party.transactions.push(creditorTxn);
    }
    if (row.bankCharges > 0) expenses = roundMoney(expenses + row.bankCharges);
  }

  for (const voucher of journalRows) {
    for (const line of voucher.lines) {
      const classification = classifyLedger(line.ledgerName, line.ledgerGroup);
      const txn = transaction({
        date: voucher.journalDate,
        voucherNumber: voucher.journalVoucherNumber,
        voucherType: voucher.entryType,
        partyName: "",
        ledgerName: line.ledgerName,
        debit: line.debitAmount,
        credit: line.creditAmount,
        reference: line.referenceNumber || voucher.referenceNumber,
        narration: line.narration || voucher.narration,
        sourceModule: "Journal",
      });
      if (classification.nature === "Asset") {
        postSchedule(assets, line.ledgerName, classification.category, line.debitAmount, line.creditAmount, txn);
        if (/cash|bank|upi|gateway|credit card/i.test(`${line.ledgerName} ${line.ledgerGroup}`)) {
          postCashBank(cashBank, line.ledgerName, cashBankType(line.ledgerName, line.ledgerGroup), line.debitAmount, line.creditAmount, txn);
        }
        if (/gst|tds/i.test(line.ledgerName)) {
          const tax = ensureTax(taxes, line.ledgerName, "Receivable");
          tax.additions = roundMoney(tax.additions + line.debitAmount);
          tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + line.creditAmount);
          tax.transactions.push(txn);
        }
      } else if (classification.nature === "Liability") {
        postSchedule(liabilities, line.ledgerName, classification.category, line.debitAmount, line.creditAmount, txn);
        if (/gst|tds/i.test(line.ledgerName)) {
          const tax = ensureTax(taxes, line.ledgerName, "Payable");
          tax.additions = roundMoney(tax.additions + line.creditAmount);
          tax.adjustmentsPayments = roundMoney(tax.adjustmentsPayments + line.debitAmount);
          tax.transactions.push(txn);
        }
      } else if (classification.nature === "Capital") {
        const cap = ensureCapital(capital, line.ledgerName, classification.category);
        cap.additions = roundMoney(cap.additions + line.creditAmount);
        cap.withdrawals = roundMoney(cap.withdrawals + line.debitAmount);
        cap.transactions.push(txn);
      } else if (classification.nature === "Income") {
        income = roundMoney(income + line.creditAmount - line.debitAmount);
      } else if (classification.nature === "Expense") {
        expenses = roundMoney(expenses + line.debitAmount - line.creditAmount);
      }
    }
  }

  for (const ledger of source.ledgerMasters) {
    if (!hasMaterialAmount(ledger.closingBalance)) continue;
    const classification = classifyLedger(ledger.name, ledger.group, ledger.nature);
    if (classification.nature === "Asset" && !assets.has(ledger.name.toLowerCase())) {
      ensureSchedule(assets, ledger.name, classification.category).openingBalance = roundMoney(ledger.closingBalance);
      if (/cash|bank|upi|gateway|credit card/i.test(`${ledger.name} ${ledger.group}`)) {
        ensureCashBank(cashBank, ledger.name, cashBankType(ledger.name, ledger.group)).openingBalance = roundMoney(ledger.closingBalance);
      }
    } else if (classification.nature === "Liability" && !liabilities.has(ledger.name.toLowerCase())) {
      ensureSchedule(liabilities, ledger.name, classification.category).openingBalance = roundMoney(ledger.closingBalance);
    } else if (classification.nature === "Capital" && !capital.has(ledger.name.toLowerCase())) {
      ensureCapital(capital, ledger.name, classification.category).openingBalance = roundMoney(ledger.closingBalance);
    }
  }

  const profitLossValue = roundMoney(income - expenses);
  if (hasMaterialAmount(profitLossValue)) {
    const pnl = ensureCapital(capital, "Current Year Profit / Loss", "Current Year Profit / Loss");
    pnl.profitLossImpact = roundMoney(pnl.profitLossImpact + profitLossValue);
    pnl.transactions.push(transaction({
      date: asOnDate,
      voucherNumber: "P&L",
      voucherType: "Profit & Loss",
      partyName: "",
      ledgerName: "Current Year Profit / Loss",
      debit: profitLossValue < 0 ? Math.abs(profitLossValue) : 0,
      credit: profitLossValue > 0 ? profitLossValue : 0,
      reference: filters.financialYear,
      narration: profitLossValue >= 0 ? "Net profit transferred to capital" : "Net loss adjusted against capital",
      sourceModule: "Profit & Loss",
    }));
  }

  const assetRows = finalizeSchedule(assets, "Asset");
  const liabilityRows = finalizeSchedule(liabilities, "Liability");
  const capitalRows = finalizeCapital(capital);
  const cashRows = Array.from(cashBank.values()).map((row, index) => ({
    id: `cash-bank-${index}`,
    accountName: row.accountName,
    accountType: row.accountType,
    openingBalance: roundMoney(row.openingBalance),
    receipts: roundMoney(row.receipts),
    payments: roundMoney(row.payments),
    closingBalance: roundMoney(row.openingBalance + row.receipts - row.payments),
    lastTransactionDate: row.lastTransactionDate,
    transactions: withRunningBalances(row.transactions, row.openingBalance, "Asset"),
  })).filter((row) => hasMaterialAmount(row.openingBalance, row.receipts, row.payments, row.closingBalance));

  const loanRows = Array.from(loans.values()).map((row, index) => ({
    id: `loan-${index}`,
    partyName: row.partyName,
    type: row.type,
    openingBalance: roundMoney(row.openingBalance),
    amountGivenReceived: roundMoney(row.amountGivenReceived),
    amountAdjustedRepaid: roundMoney(row.amountAdjustedRepaid),
    closingBalance: roundMoney(row.openingBalance + row.amountGivenReceived - row.amountAdjustedRepaid),
    dueDate: row.dueDate,
    status: row.status,
    transactions: row.transactions,
  })).filter((row) => hasMaterialAmount(row.openingBalance, row.amountGivenReceived, row.amountAdjustedRepaid, row.closingBalance));

  const taxRows = Array.from(taxes.values()).map((row, index) => ({
    id: `tax-${index}`,
    ledgerName: row.ledgerName,
    type: row.type,
    openingBalance: roundMoney(row.openingBalance),
    additions: roundMoney(row.additions),
    adjustmentsPayments: roundMoney(row.adjustmentsPayments),
    closingBalance: roundMoney(row.openingBalance + row.additions - row.adjustmentsPayments),
    transactions: row.transactions,
  })).filter((row) => hasMaterialAmount(row.openingBalance, row.additions, row.adjustmentsPayments, row.closingBalance));

  const debtorRows = Array.from(debtors.values()).map((row, index) => ({ ...row, id: `debtor-${index}`, totalValue: roundMoney(row.totalValue), settledValue: roundMoney(row.settledValue), balance: roundMoney(row.balance) })).filter((row) => hasMaterialAmount(row.totalValue, row.settledValue, row.balance));
  const creditorRows = Array.from(creditors.values()).map((row, index) => ({ ...row, id: `creditor-${index}`, totalValue: roundMoney(row.totalValue), settledValue: roundMoney(row.settledValue), balance: roundMoney(row.balance) })).filter((row) => hasMaterialAmount(row.totalValue, row.settledValue, row.balance));

  const totalAssets = roundMoney(assetRows.reduce((sum, row) => sum + row.closingBalance, 0));
  const totalLiabilities = roundMoney(liabilityRows.reduce((sum, row) => sum + row.closingBalance, 0));
  const capitalEquity = roundMoney(capitalRows.reduce((sum, row) => sum + row.closingBalance, 0));
  const cashBankBalance = roundMoney(cashRows.reduce((sum, row) => sum + row.closingBalance, 0));
  const debtorsReceivables = roundMoney(debtorRows.reduce((sum, row) => sum + row.balance, 0));
  const creditorsPayables = roundMoney(creditorRows.reduce((sum, row) => sum + row.balance, 0));
  const loansPayable = roundMoney(liabilityRows.filter((row) => /loan|overdraft/i.test(row.category)).reduce((sum, row) => sum + row.closingBalance, 0));
  const loansAdvancesGiven = roundMoney(assetRows.filter((row) => /loan|advance/i.test(row.category)).reduce((sum, row) => sum + row.closingBalance, 0));
  const gstTdsReceivable = roundMoney(taxRows.filter((row) => row.type === "Receivable").reduce((sum, row) => sum + row.closingBalance, 0));
  const gstTdsPayable = roundMoney(taxRows.filter((row) => row.type === "Payable").reduce((sum, row) => sum + row.closingBalance, 0));
  const difference = roundMoney(totalAssets - (totalLiabilities + capitalEquity));

  const reportLines = buildReportLines(assetRows, liabilityRows, capitalRows);
  const transactionCount = [
    ...assetRows.flatMap((row) => row.transactions),
    ...liabilityRows.flatMap((row) => row.transactions),
    ...capitalRows.flatMap((row) => row.transactions),
  ].length;

  return {
    filters,
    assets: assetRows,
    liabilities: liabilityRows,
    capital: capitalRows,
    debtors: debtorRows,
    creditors: creditorRows,
    cashBank: cashRows,
    loansAdvances: loanRows,
    taxes: taxRows,
    profitLoss: {
      currentYearProfitLoss: profitLossValue,
      previousRetainedEarnings: capitalRows.filter((row) => /retained|reserve/i.test(row.category)).reduce((sum, row) => sum + row.openingBalance, 0),
      totalReservesSurplus: capitalRows.filter((row) => /retained|reserve|profit/i.test(row.category)).reduce((sum, row) => sum + row.closingBalance, 0),
      impactOnCapital: profitLossValue,
      income,
      expenses,
    },
    summary: {
      totalAssets,
      totalLiabilities,
      capitalEquity,
      cashBankBalance,
      debtorsReceivables,
      creditorsPayables,
      loansPayable,
      loansAdvancesGiven,
      gstTdsReceivable,
      gstTdsPayable,
      currentYearProfitLoss: profitLossValue,
      difference,
      isMatched: Math.abs(difference) < 0.01,
    },
    reportLines,
    transactionCount,
    sourceNotices: source.sourceNotices,
  };
}

function buildReportLines(assets: ScheduleRow[], liabilities: ScheduleRow[], capital: CapitalRow[]) {
  const liabilityLines = [
    ...capital.map((row) => ({ side: "Liabilities" as const, label: row.category === "Current Year Profit / Loss" ? "Current Year Profit / Loss" : row.ledgerName, amount: row.closingBalance })),
    ...liabilities.map((row) => ({ side: "Liabilities" as const, label: row.category, amount: row.closingBalance })),
  ];
  const assetLines = assets.map((row) => ({ side: "Assets" as const, label: row.category, amount: row.closingBalance }));
  return compactReportLines([...liabilityLines, ...assetLines]);
}

function compactReportLines(lines: { side: "Liabilities" | "Assets"; label: string; amount: number }[]) {
  const grouped = new Map<string, { side: "Liabilities" | "Assets"; label: string; amount: number }>();
  for (const line of lines) {
    const key = `${line.side}:${line.label}`.toLowerCase();
    const current = grouped.get(key) || { ...line, amount: 0 };
    current.amount = roundMoney(current.amount + line.amount);
    grouped.set(key, current);
  }
  return Array.from(grouped.values()).filter((row) => hasMaterialAmount(row.amount));
}

function validateFilters(filters: BalanceFilters): string[] {
  const errors: string[] = [];
  if (!filters.asOnDate) errors.push("As On Date is mandatory.");
  if (filters.asOnDate && filters.financialYear && financialYearForDate(filters.asOnDate) !== filters.financialYear) {
    errors.push(`Financial Year should match As On Date (${financialYearForDate(filters.asOnDate)}).`);
  }
  return errors;
}

function reportPreviewFor(statement: BalanceSheetStatement, key: ReportKey): ReportPreview {
  const config = reportConfigs.find((item) => item.key === key) || reportConfigs[0];
  if (key === "assets-summary") {
    return {
      ...config,
      headers: ["Asset Ledger Name", "Asset Category", "Opening Balance", "Debit", "Credit", "Closing Balance"],
      rows: statement.assets.map((row) => [row.ledgerName, row.category, money(row.openingBalance), money(row.debit), money(row.credit), money(row.closingBalance)]),
      emptyMessage: "No asset balances are available for the selected date.",
    };
  }
  if (key === "liabilities-summary") {
    return {
      ...config,
      headers: ["Liability Ledger Name", "Liability Category", "Opening Balance", "Credit", "Debit", "Closing Balance"],
      rows: statement.liabilities.map((row) => [row.ledgerName, row.category, money(row.openingBalance), money(row.credit), money(row.debit), money(row.closingBalance)]),
      emptyMessage: "No liability balances are available for the selected date.",
    };
  }
  if (key === "capital-equity") {
    return {
      ...config,
      headers: ["Capital Ledger Name", "Category", "Opening Balance", "Additions", "Withdrawals / Drawings", "Current Year Profit / Loss Impact", "Closing Balance"],
      rows: statement.capital.map((row) => [row.ledgerName, row.category, money(row.openingBalance), money(row.additions), money(row.withdrawals), money(row.profitLossImpact), money(row.closingBalance)]),
      emptyMessage: "No capital or equity balances are available for the selected date.",
    };
  }
  if (key === "debtors-creditors") {
    return {
      ...config,
      headers: ["Type", "Party Name", "Total Value", "Settled Value", "Balance", "Ageing Days", "Status"],
      rows: [...statement.debtors, ...statement.creditors].map((row) => [row.source, row.partyName, money(row.totalValue), money(row.settledValue), money(row.balance), formatNumber(row.ageingDays), row.status]),
      emptyMessage: "No debtor or creditor balances are available for the selected date.",
    };
  }
  if (key === "cash-bank") {
    return {
      ...config,
      headers: ["Account Name", "Account Type", "Opening Balance", "Receipts", "Payments", "Closing Balance", "Last Transaction Date"],
      rows: statement.cashBank.map((row) => [row.accountName, row.accountType, money(row.openingBalance), money(row.receipts), money(row.payments), money(row.closingBalance), row.lastTransactionDate ? formatDate(row.lastTransactionDate) : "-"]),
      emptyMessage: "No cash or bank balances are available for the selected date.",
    };
  }
  if (key === "loans-advances") {
    return {
      ...config,
      headers: ["Party Name", "Type", "Opening Balance", "Amount Given / Received", "Amount Adjusted / Repaid", "Closing Balance", "Due Date", "Status"],
      rows: statement.loansAdvances.map((row) => [row.partyName, row.type, money(row.openingBalance), money(row.amountGivenReceived), money(row.amountAdjustedRepaid), money(row.closingBalance), row.dueDate ? formatDate(row.dueDate) : "-", row.status]),
      emptyMessage: "No loan or advance balances are available for the selected date.",
    };
  }
  if (key === "gst-tds") {
    return {
      ...config,
      headers: ["Ledger Name", "Type", "Opening Balance", "Additions", "Adjustments / Payments", "Closing Balance"],
      rows: statement.taxes.map((row) => [row.ledgerName, row.type, money(row.openingBalance), money(row.additions), money(row.adjustmentsPayments), money(row.closingBalance)]),
      emptyMessage: "No GST or TDS balances are available for the selected date.",
    };
  }
  if (key === "comparative") {
    const rows = [
      ["Total Assets", statement.assets.reduce((sum, row) => sum + row.openingBalance, 0), statement.summary.totalAssets],
      ["Total Liabilities", statement.liabilities.reduce((sum, row) => sum + row.openingBalance, 0), statement.summary.totalLiabilities],
      ["Capital / Equity", statement.capital.reduce((sum, row) => sum + row.openingBalance, 0), statement.summary.capitalEquity],
      ["Cash and Bank Balance", statement.cashBank.reduce((sum, row) => sum + row.openingBalance, 0), statement.summary.cashBankBalance],
      ["GST / TDS Receivable", statement.taxes.filter((row) => row.type === "Receivable").reduce((sum, row) => sum + row.openingBalance, 0), statement.summary.gstTdsReceivable],
      ["GST / TDS Payable", statement.taxes.filter((row) => row.type === "Payable").reduce((sum, row) => sum + row.openingBalance, 0), statement.summary.gstTdsPayable],
    ];
    return {
      ...config,
      headers: ["Particulars", "Opening / Previous", "As On Date", "Movement"],
      rows: rows.map(([label, opening, current]) => [String(label), money(Number(opening)), money(Number(current)), money(Number(current) - Number(opening))]),
      emptyMessage: "No comparative balances are available for the selected date.",
    };
  }
  return {
    ...config,
    headers: ["Side", "Particulars", "Amount"],
    rows: [
      ...statement.reportLines.filter((row) => row.side === "Liabilities").map((row) => [row.side, row.label, money(row.amount)]),
      ["Liabilities", "Total Liabilities + Capital", money(statement.summary.totalLiabilities + statement.summary.capitalEquity)],
      ...statement.reportLines.filter((row) => row.side === "Assets").map((row) => [row.side, row.label, money(row.amount)]),
      ["Assets", "Total Assets", money(statement.summary.totalAssets)],
      ["Balance Check", statement.summary.isMatched ? "Balance Sheet Matched" : "Difference Found", money(statement.summary.difference)],
    ],
    emptyMessage: "No balance sheet lines are available for the selected date.",
  };
}

function printReport(preview: ReportPreview, filters: BalanceFilters, mode: "print" | "pdf"): boolean {
  const popup = window.open("", "_blank", "noopener,noreferrer,width=1100,height=760");
  if (!popup) return false;
  const safe = (value: unknown) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const body = preview.rows.length
    ? preview.rows.map((row) => `<tr>${row.map((cell) => `<td>${safe(cell || "-")}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${preview.headers.length}">${safe(preview.emptyMessage)}</td></tr>`;
  popup.document.write(`<!doctype html>
    <html>
      <head>
        <title>${safe(preview.title)}</title>
        <style>
          body { font-family: Inter, Arial, sans-serif; color: #0f172a; padding: 24px; }
          h1 { font-size: 20px; margin: 0 0 4px; }
          p { color: #64748b; margin: 0 0 18px; font-size: 12px; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          th { background: #f8fafc; color: #475569; text-align: left; text-transform: uppercase; font-size: 10px; }
          th, td { border: 1px solid #e2e8f0; padding: 8px; vertical-align: top; }
          td:last-child, th:last-child { text-align: right; }
        </style>
      </head>
      <body>
        <h1>${safe(preview.title)}</h1>
        <p>As on ${safe(formatDate(filters.asOnDate))} | FY ${safe(filters.financialYear)}${mode === "pdf" ? " | Save as PDF from print dialog" : ""}</p>
        <table>
          <thead><tr>${preview.headers.map((header) => `<th>${safe(header)}</th>`).join("")}</tr></thead>
          <tbody>${body}</tbody>
        </table>
        <script>window.onload = () => window.print();</script>
      </body>
    </html>`);
  popup.document.close();
  return true;
}

function exportReportExcel(preview: ReportPreview, filters: BalanceFilters) {
  const columns: ExportColumn<string[]>[] = preview.headers.map((header, index) => ({
    header,
    value: (row) => row[index] || "",
  }));
  exportExcel(`${preview.key}-${filters.asOnDate}`, columns, preview.rows);
}

async function loadLiveData(scope: Scope): Promise<LiveData> {
  const notices: string[] = [];
  const params = Object.fromEntries(Object.entries({ company_id: scope.companyId, entity_book_id: scope.entityBookId }).filter(([, value]) => value !== null));
  const [salesResult, creditNoteResult] = await Promise.allSettled([
    scope.companyId ? api.get<unknown[]>("/books/sales-invoices", { params }) : Promise.resolve({ data: [] }),
    scope.companyId ? api.get<unknown[]>("/books/credit-notes", { params }) : Promise.resolve({ data: [] }),
  ]);
  const salesInvoices = salesResult.status === "fulfilled"
    ? extractRows(salesResult.value.data).map(normalizeSalesInvoice).filter((row): row is SalesInvoice => Boolean(row))
    : [];
  const creditNotes = creditNoteResult.status === "fulfilled"
    ? extractRows(creditNoteResult.value.data).map(normalizeCreditNote).filter((row): row is CreditNote => Boolean(row))
    : [];
  if (salesResult.status === "rejected") notices.push("Sales invoices are using local Books data because the sales API is unavailable.");
  if (creditNoteResult.status === "rejected") notices.push("Credit notes are using local Books data because the credit-note API is unavailable.");
  return { salesInvoices, creditNotes, ledgerMasters: [], sourceNotices: notices };
}

export default function BooksBalanceSheetPage() {
  const toast = useToast();
  const [scope, setScope] = useState<Scope>(() => readScope());
  const [filters, setFilters] = useState<BalanceFilters>(() => defaultFilters());
  const [appliedFilters, setAppliedFilters] = useState<BalanceFilters>(() => defaultFilters());
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [liveData, setLiveData] = useState<LiveData>({ salesInvoices: [], creditNotes: [], ledgerMasters: [], sourceNotices: [] });
  const [reloadToken, setReloadToken] = useState(0);
  const [loadingSources, setLoadingSources] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [viewMode, setViewMode] = useState<"statement" | "schedules" | "reports">("statement");
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("balance-sheet");
  const [selectedTransactions, setSelectedTransactions] = useState<{ title: string; rows: TransactionRow[] } | null>(null);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const nextScope = readScope();
      setScope(nextScope);
      setLoadingSources(true);
      try {
        const next = await loadLiveData(nextScope);
        if (active) setLiveData(next);
      } catch {
        if (active) {
          setLiveData({ salesInvoices: [], creditNotes: [], ledgerMasters: [], sourceNotices: ["Backend data is unavailable; local Books data is being used."] });
        }
      } finally {
        if (active) {
          setReloadToken((value) => value + 1);
          setLoadingSources(false);
        }
      }
    }
    void refresh();
    const reload = () => void refresh();
    const reloadLocal = () => setReloadToken((value) => value + 1);
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("storage", reloadLocal);
    window.addEventListener("focus", reloadLocal);
    return () => {
      active = false;
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("storage", reloadLocal);
      window.removeEventListener("focus", reloadLocal);
    };
  }, []);

  const sourceData = useMemo(() => {
    void reloadToken;
    return mergeSourceData(liveData);
  }, [liveData, reloadToken]);

  const statement = useMemo(() => buildBalanceSheet(appliedFilters, sourceData), [appliedFilters, sourceData]);
  const selectedReport = useMemo(() => reportPreviewFor(statement, selectedReportKey), [selectedReportKey, statement]);
  const fyOptions = useMemo(() => financialYearOptions(filters.asOnDate), [filters.asOnDate]);
  const entityOptions = useMemo(() => ["all", scope.companyName || "Primary Entity"], [scope.companyName]);
  const hasData = statement.transactionCount > 0 || statement.assets.length > 0 || statement.liabilities.length > 0 || statement.capital.length > 0;

  function applyFilters() {
    const errors = validateFilters(filters);
    setValidationErrors(errors);
    if (errors.length) {
      toast.error(errors[0]);
      return;
    }
    setCalculating(true);
    window.setTimeout(() => {
      setAppliedFilters(filters);
      setCalculating(false);
      toast.success("Balance sheet generated.");
    }, 220);
  }

  function resetFilters() {
    const next = defaultFilters();
    setFilters(next);
    setAppliedFilters(next);
    setValidationErrors([]);
    toast.info("Balance sheet filters reset.");
  }

  function handleExportExcel() {
    exportReportExcel(selectedReport, appliedFilters);
    toast.success(`${selectedReport.title} exported.`);
  }

  function handlePrint(mode: "print" | "pdf") {
    const ok = printReport(selectedReport, appliedFilters, mode);
    if (!ok) {
      toast.warning("Allow pop-ups to open the report preview.");
      return;
    }
    toast.success(mode === "pdf" ? "PDF print preview opened." : "Print preview opened.");
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Books / Balance Sheet</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-black text-slate-950">Balance Sheet</h1>
            <BalanceStatusBadge matched={statement.summary.isMatched} difference={statement.summary.difference} />
          </div>
          <p className="mt-1 text-sm text-slate-500">As on {formatDate(appliedFilters.asOnDate)} | FY {appliedFilters.financialYear}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={handleExportExcel} />
          <ActionButton icon={FileDown} label="Export PDF" onClick={() => handlePrint("pdf")} />
          <ActionButton icon={Printer} label="Print Report" onClick={() => handlePrint("print")} />
        </div>
      </div>

      <FilterPanel
        filters={filters}
        fyOptions={fyOptions}
        entityOptions={entityOptions}
        loading={loadingSources || calculating}
        onChange={setFilters}
        onApply={applyFilters}
        onReset={resetFilters}
      />

      {validationErrors.length ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          {validationErrors.map((error) => <p key={error}>{error}</p>)}
        </div>
      ) : null}

      {statement.sourceNotices.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
          {statement.sourceNotices.map((notice) => <p key={notice}>{notice}</p>)}
        </div>
      ) : null}

      {(loadingSources || calculating) ? <LoadingStrip label={loadingSources ? "Loading Books data" : "Calculating Balance Sheet"} /> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {summaryCardConfig.map((item) => (
          <SummaryCard key={item.key} label={item.label} value={money(Number(statement.summary[item.key]))} icon={item.icon} tone={summaryTone(item.key, Number(statement.summary[item.key]))} />
        ))}
      </div>

      {!hasData && !loadingSources && !calculating ? (
        <EmptyState title="No balance sheet data" message="No Books transactions or ledger balances are available for the selected date." />
      ) : null}

      <SegmentedTabs value={viewMode} onChange={setViewMode} />

      {viewMode === "statement" ? (
        <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
          <BalanceSheetReport statement={statement} onViewTransactions={(title, rows) => setSelectedTransactions({ title, rows })} />
          <ProfitLossPanel profitLoss={statement.profitLoss} summary={statement.summary} />
        </div>
      ) : null}

      {viewMode === "schedules" ? (
        <div className="space-y-6">
          <ScheduleTable
            title="Assets Summary"
            icon={Landmark}
            rows={statement.assets}
            columns={["Asset Ledger Name", "Asset Category", "Opening Balance", "Debit", "Credit", "Closing Balance", "Drill-down"]}
            emptyMessage="No asset balances are available."
            renderRow={(row) => (
              <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                <td className="px-3 py-3 font-semibold text-slate-900">{row.ledgerName}</td>
                <td className="px-3 py-3 text-slate-600">{row.category}</td>
                <AmountCell value={row.openingBalance} />
                <AmountCell value={row.debit} />
                <AmountCell value={row.credit} />
                <AmountCell value={row.closingBalance} strong />
                <ActionCell rows={row.transactions} title={row.ledgerName} onView={setSelectedTransactions} />
              </tr>
            )}
          />

          <ScheduleTable
            title="Liabilities Summary"
            icon={WalletCards}
            rows={statement.liabilities}
            columns={["Liability Ledger Name", "Liability Category", "Opening Balance", "Credit", "Debit", "Closing Balance", "Drill-down"]}
            emptyMessage="No liability balances are available."
            renderRow={(row) => (
              <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                <td className="px-3 py-3 font-semibold text-slate-900">{row.ledgerName}</td>
                <td className="px-3 py-3 text-slate-600">{row.category}</td>
                <AmountCell value={row.openingBalance} />
                <AmountCell value={row.credit} />
                <AmountCell value={row.debit} />
                <AmountCell value={row.closingBalance} strong />
                <ActionCell rows={row.transactions} title={row.ledgerName} onView={setSelectedTransactions} />
              </tr>
            )}
          />

          <CapitalTable rows={statement.capital} onViewTransactions={setSelectedTransactions} />

          <div className="grid gap-6 xl:grid-cols-2">
            <PartyTable title="Debtors / Receivables" rows={statement.debtors} source="Debtor" onViewTransactions={setSelectedTransactions} />
            <PartyTable title="Creditors / Payables" rows={statement.creditors} source="Creditor" onViewTransactions={setSelectedTransactions} />
          </div>

          <CashBankTable rows={statement.cashBank} onViewTransactions={setSelectedTransactions} />
          <LoansTable rows={statement.loansAdvances} onViewTransactions={setSelectedTransactions} />
          <TaxTable rows={statement.taxes} onViewTransactions={setSelectedTransactions} />
        </div>
      ) : null}

      {viewMode === "reports" ? (
        <ReportsPanel
          selectedKey={selectedReportKey}
          onSelect={setSelectedReportKey}
          preview={selectedReport}
          filters={appliedFilters}
          onExportExcel={handleExportExcel}
          onExportPdf={() => handlePrint("pdf")}
          onPrint={() => handlePrint("print")}
        />
      ) : null}

      {selectedTransactions ? (
        <TransactionDrawer title={selectedTransactions.title} rows={selectedTransactions.rows} onClose={() => setSelectedTransactions(null)} />
      ) : null}
    </div>
  );
}

function summaryTone(key: keyof SummaryMetrics, value: number): "default" | "good" | "warn" | "bad" {
  if (key === "difference") return Math.abs(value) < 0.01 ? "good" : "bad";
  if (key === "currentYearProfitLoss") return value >= 0 ? "good" : "warn";
  return "default";
}

function BalanceStatusBadge({ matched, difference }: { matched: boolean; difference: number }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold", matched ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700")}>
      {matched ? <BadgeCheck className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
      {matched ? "Balance Sheet Matched" : `Difference Found: ${money(difference)}`}
    </span>
  );
}

function ActionButton({ icon: Icon, label, onClick, variant = "secondary", disabled = false }: { icon: LucideIcon; label: string; onClick: () => void; variant?: "primary" | "secondary"; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" ? "bg-slate-950 text-white hover:bg-slate-800" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
      )}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

function IconButton({ icon: Icon, label, onClick, disabled = false }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function FilterPanel({ filters, fyOptions, entityOptions, loading, onChange, onApply, onReset }: {
  filters: BalanceFilters;
  fyOptions: string[];
  entityOptions: string[];
  loading: boolean;
  onChange: (filters: BalanceFilters) => void;
  onApply: () => void;
  onReset: () => void;
}) {
  const inputClass = "h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200";
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-2 text-sm font-black text-slate-900">
        <Filter className="h-4 w-4 text-slate-500" />
        Date Filter / As On Date Selection
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1.2fr_auto_auto]">
        <Field label="As On Date">
          <input type="date" value={filters.asOnDate} onChange={(event) => onChange({ ...filters, asOnDate: event.target.value })} className={inputClass} />
        </Field>
        <Field label="Financial Year">
          <select value={filters.financialYear} onChange={(event) => onChange({ ...filters, financialYear: event.target.value })} className={inputClass}>
            {fyOptions.map((fy) => <option key={fy} value={fy}>{fy}</option>)}
          </select>
        </Field>
        <Field label="Entity / Branch">
          <select value={filters.entityBranch} onChange={(event) => onChange({ ...filters, entityBranch: event.target.value })} className={inputClass}>
            {entityOptions.map((item) => <option key={item} value={item}>{item === "all" ? "All entities / branches" : item}</option>)}
          </select>
        </Field>
        <div className="flex items-end">
          <ActionButton icon={CalendarDays} label={loading ? "Applying" : "Apply Filter"} variant="primary" onClick={onApply} disabled={loading} />
        </div>
        <div className="flex items-end">
          <ActionButton icon={RefreshCw} label="Reset" onClick={onReset} disabled={loading} />
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-bold uppercase text-slate-500">{label}</span>
      {children}
    </label>
  );
}

function LoadingStrip({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-700">
      <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
      {label}
    </div>
  );
}

function SummaryCard({ label, value, icon: Icon, tone }: { label: string; value: string; icon: LucideIcon; tone: "default" | "good" | "warn" | "bad" }) {
  return (
    <div className={cn(
      "rounded-xl border bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md",
      tone === "good" && "border-emerald-200 bg-emerald-50/40",
      tone === "warn" && "border-amber-200 bg-amber-50/40",
      tone === "bad" && "border-rose-200 bg-rose-50/40",
      tone === "default" && "border-slate-200"
    )}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-500">{label}</p>
          <p className="mt-2 break-words text-xl font-black text-slate-950">{value}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
        <Search className="h-5 w-5" />
      </div>
      <h3 className="mt-3 text-sm font-black text-slate-900">{title}</h3>
      <p className="mt-1 text-sm text-slate-500">{message}</p>
    </div>
  );
}

function SegmentedTabs({ value, onChange }: { value: "statement" | "schedules" | "reports"; onChange: (value: "statement" | "schedules" | "reports") => void }) {
  const tabs: { key: "statement" | "schedules" | "reports"; label: string; icon: LucideIcon }[] = [
    { key: "statement", label: "Statement", icon: Scale },
    { key: "schedules", label: "Schedules", icon: Table2 },
    { key: "reports", label: "Reports", icon: FileSpreadsheet },
  ];
  return (
    <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onChange(tab.key)}
          className={cn("inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-bold transition", value === tab.key ? "bg-slate-950 text-white" : "text-slate-600 hover:bg-slate-50")}
        >
          <tab.icon className="h-4 w-4" />
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function SectionHeader({ title, icon: Icon, actions }: { title: string; icon: LucideIcon; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-slate-500" />
        <h2 className="text-sm font-black text-slate-950">{title}</h2>
      </div>
      {actions}
    </div>
  );
}

function BalanceSheetReport({ statement, onViewTransactions }: { statement: BalanceSheetStatement; onViewTransactions: (title: string, rows: TransactionRow[]) => void }) {
  const liabilityRows = statement.reportLines.filter((row) => row.side === "Liabilities");
  const assetRows = statement.reportLines.filter((row) => row.side === "Assets");
  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <SectionHeader title="Balance Sheet Report" icon={Scale} />
      <div className="grid gap-0 lg:grid-cols-2">
        <ReportSide
          title="Liabilities"
          rows={liabilityRows}
          totalLabel="Total Liabilities + Capital"
          total={statement.summary.totalLiabilities + statement.summary.capitalEquity}
          onViewTransactions={() => onViewTransactions("Liabilities and Capital", [...statement.liabilities.flatMap((row) => row.transactions), ...statement.capital.flatMap((row) => row.transactions)])}
        />
        <ReportSide
          title="Assets"
          rows={assetRows}
          totalLabel="Total Assets"
          total={statement.summary.totalAssets}
          onViewTransactions={() => onViewTransactions("Assets", statement.assets.flatMap((row) => row.transactions))}
        />
      </div>
      <div className="border-t border-slate-100 p-4">
        <div className={cn("flex flex-col gap-2 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between", statement.summary.isMatched ? "border-emerald-200 bg-emerald-50" : "border-rose-200 bg-rose-50")}>
          <div className="flex items-center gap-2 text-sm font-black">
            {statement.summary.isMatched ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : <Ban className="h-4 w-4 text-rose-700" />}
            <span className={statement.summary.isMatched ? "text-emerald-800" : "text-rose-800"}>{statement.summary.isMatched ? "Balance Sheet Matched" : "Difference Found"}</span>
          </div>
          <p className={cn("text-sm font-black", statement.summary.isMatched ? "text-emerald-800" : "text-rose-800")}>Difference: {money(statement.summary.difference)}</p>
        </div>
      </div>
    </div>
  );
}

function ReportSide({ title, rows, totalLabel, total, onViewTransactions }: { title: string; rows: { label: string; amount: number }[]; totalLabel: string; total: number; onViewTransactions: () => void }) {
  return (
    <div className="border-b border-slate-100 p-4 lg:border-b-0 lg:border-r lg:last:border-r-0">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-black text-slate-900">{title}</h3>
        <IconButton icon={Eye} label={`View ${title} transactions`} onClick={onViewTransactions} disabled={!rows.length} />
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <table className="w-full text-sm">
          <tbody>
            {rows.length ? rows.map((row) => (
              <tr key={`${title}-${row.label}`} className="border-b border-slate-100 last:border-0">
                <td className="px-3 py-2 text-slate-700">{row.label}</td>
                <td className="px-3 py-2 text-right font-semibold text-slate-950">{money(row.amount)}</td>
              </tr>
            )) : (
              <tr><td className="px-3 py-8 text-center text-sm text-slate-500" colSpan={2}>No {title.toLowerCase()} balances.</td></tr>
            )}
            <tr className="bg-slate-50">
              <td className="px-3 py-3 font-black text-slate-950">{totalLabel}</td>
              <td className="px-3 py-3 text-right font-black text-slate-950">{money(total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProfitLossPanel({ profitLoss, summary }: { profitLoss: ProfitLossImpact; summary: SummaryMetrics }) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <SectionHeader title="Current Year Profit / Loss Impact" icon={TrendingUp} />
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          <DetailTile label="Current Year Profit / Loss" value={money(profitLoss.currentYearProfitLoss)} />
          <DetailTile label="Previous Year Retained Earnings" value={money(profitLoss.previousRetainedEarnings)} />
          <DetailTile label="Total Reserves / Surplus" value={money(profitLoss.totalReservesSurplus)} />
          <DetailTile label="Impact on Capital" value={money(profitLoss.impactOnCapital)} />
          <DetailTile label="Income Considered" value={money(profitLoss.income)} />
          <DetailTile label="Expenses Considered" value={money(profitLoss.expenses)} />
        </div>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <SectionHeader title="Accounting Formula" icon={ListChecks} />
        <div className="space-y-3 p-4">
          <FormulaRow label="Assets" value={summary.totalAssets} />
          <FormulaRow label="Liabilities + Capital" value={summary.totalLiabilities + summary.capitalEquity} />
          <FormulaRow label="Difference" value={summary.difference} strong />
        </div>
      </div>
    </div>
  );
}

function DetailTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className="mt-1 break-words text-base font-black text-slate-950">{value}</p>
    </div>
  );
}

function FormulaRow({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between rounded-xl px-3 py-2", strong ? "bg-slate-950 text-white" : "bg-slate-50 text-slate-800")}>
      <span className="text-sm font-bold">{label}</span>
      <span className="text-sm font-black">{money(value)}</span>
    </div>
  );
}

function ScheduleTable<T>({ title, icon, rows, columns, emptyMessage, renderRow }: { title: string; icon: LucideIcon; rows: T[]; columns: string[]; emptyMessage: string; renderRow: (row: T) => ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <SectionHeader title={title} icon={icon} />
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{columns.map((column) => <th key={column} className="px-3 py-2 text-left font-black">{column}</th>)}</tr>
          </thead>
          <tbody>
            {rows.length ? rows.map(renderRow) : (
              <tr><td className="px-3 py-8 text-center text-sm text-slate-500" colSpan={columns.length}>{emptyMessage}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AmountCell({ value, strong = false }: { value: number; strong?: boolean }) {
  return <td className={cn("px-3 py-3 text-right tabular-nums", strong ? "font-black text-slate-950" : "font-semibold text-slate-700")}>{money(value)}</td>;
}

function ActionCell({ rows, title, onView }: { rows: TransactionRow[]; title: string; onView: (payload: { title: string; rows: TransactionRow[] }) => void }) {
  return (
    <td className="px-3 py-3 text-right">
      <IconButton icon={Eye} label={`View ${title} details`} disabled={!rows.length} onClick={() => onView({ title, rows })} />
    </td>
  );
}

function CapitalTable({ rows, onViewTransactions }: { rows: CapitalRow[]; onViewTransactions: (payload: { title: string; rows: TransactionRow[] }) => void }) {
  return (
    <ScheduleTable
      title="Capital / Equity Summary"
      icon={TrendingUp}
      rows={rows}
      columns={["Capital Ledger Name", "Category", "Opening Balance", "Additions", "Withdrawals / Drawings", "Current Year Profit / Loss Impact", "Closing Balance", "Drill-down"]}
      emptyMessage="No capital or equity balances are available."
      renderRow={(row) => (
        <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
          <td className="px-3 py-3 font-semibold text-slate-900">{row.ledgerName}</td>
          <td className="px-3 py-3 text-slate-600">{row.category}</td>
          <AmountCell value={row.openingBalance} />
          <AmountCell value={row.additions} />
          <AmountCell value={row.withdrawals} />
          <AmountCell value={row.profitLossImpact} />
          <AmountCell value={row.closingBalance} strong />
          <ActionCell rows={row.transactions} title={row.ledgerName} onView={onViewTransactions} />
        </tr>
      )}
    />
  );
}

function PartyTable({ title, rows, source, onViewTransactions }: { title: string; rows: DebtorCreditorRow[]; source: "Debtor" | "Creditor"; onViewTransactions: (payload: { title: string; rows: TransactionRow[] }) => void }) {
  const headers = source === "Debtor"
    ? ["Customer Name", "Total Sales", "Amount Received", "Balance Receivable", "Ageing Days", "Status", "Drill-down"]
    : ["Vendor Name", "Total Purchases / Expenses", "Amount Paid", "Balance Payable", "Ageing Days", "Status", "Drill-down"];
  return (
    <ScheduleTable
      title={title}
      icon={BookOpen}
      rows={rows}
      columns={headers}
      emptyMessage={`No ${source.toLowerCase()} balances are available.`}
      renderRow={(row) => (
        <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
          <td className="px-3 py-3 font-semibold text-slate-900">{row.partyName}</td>
          <AmountCell value={row.totalValue} />
          <AmountCell value={row.settledValue} />
          <AmountCell value={row.balance} strong />
          <td className="px-3 py-3 text-right font-semibold text-slate-700">{formatNumber(row.ageingDays)}</td>
          <td className="px-3 py-3"><StatusPill status={row.status} /></td>
          <ActionCell rows={row.transactions} title={row.partyName} onView={onViewTransactions} />
        </tr>
      )}
    />
  );
}

function CashBankTable({ rows, onViewTransactions }: { rows: CashBankRow[]; onViewTransactions: (payload: { title: string; rows: TransactionRow[] }) => void }) {
  return (
    <ScheduleTable
      title="Cash and Bank Balance"
      icon={Banknote}
      rows={rows}
      columns={["Account Name", "Account Type", "Opening Balance", "Receipts", "Payments", "Closing Balance", "Last Transaction Date", "Drill-down"]}
      emptyMessage="No cash or bank balances are available."
      renderRow={(row) => (
        <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
          <td className="px-3 py-3 font-semibold text-slate-900">{row.accountName}</td>
          <td className="px-3 py-3 text-slate-600">{row.accountType}</td>
          <AmountCell value={row.openingBalance} />
          <AmountCell value={row.receipts} />
          <AmountCell value={row.payments} />
          <AmountCell value={row.closingBalance} strong />
          <td className="px-3 py-3 text-slate-600">{row.lastTransactionDate ? formatDate(row.lastTransactionDate) : "-"}</td>
          <ActionCell rows={row.transactions} title={row.accountName} onView={onViewTransactions} />
        </tr>
      )}
    />
  );
}

function LoansTable({ rows, onViewTransactions }: { rows: LoanAdvanceRow[]; onViewTransactions: (payload: { title: string; rows: TransactionRow[] }) => void }) {
  return (
    <ScheduleTable
      title="Loans and Advances"
      icon={Layers}
      rows={rows}
      columns={["Party Name", "Type", "Opening Balance", "Amount Given / Received", "Amount Adjusted / Repaid", "Closing Balance", "Due Date", "Status", "Drill-down"]}
      emptyMessage="No loan or advance balances are available."
      renderRow={(row) => (
        <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
          <td className="px-3 py-3 font-semibold text-slate-900">{row.partyName}</td>
          <td className="px-3 py-3 text-slate-600">{row.type}</td>
          <AmountCell value={row.openingBalance} />
          <AmountCell value={row.amountGivenReceived} />
          <AmountCell value={row.amountAdjustedRepaid} />
          <AmountCell value={row.closingBalance} strong />
          <td className="px-3 py-3 text-slate-600">{row.dueDate ? formatDate(row.dueDate) : "-"}</td>
          <td className="px-3 py-3"><StatusPill status={row.status} /></td>
          <ActionCell rows={row.transactions} title={row.partyName} onView={onViewTransactions} />
        </tr>
      )}
    />
  );
}

function TaxTable({ rows, onViewTransactions }: { rows: TaxRow[]; onViewTransactions: (payload: { title: string; rows: TransactionRow[] }) => void }) {
  return (
    <ScheduleTable
      title="GST / TDS Receivable and Payable"
      icon={ShieldCheck}
      rows={rows}
      columns={["Ledger Name", "Type", "Opening Balance", "Additions", "Adjustments / Payments", "Closing Balance", "Drill-down"]}
      emptyMessage="No GST or TDS balances are available."
      renderRow={(row) => (
        <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
          <td className="px-3 py-3 font-semibold text-slate-900">{row.ledgerName}</td>
          <td className="px-3 py-3"><StatusPill status={row.type} /></td>
          <AmountCell value={row.openingBalance} />
          <AmountCell value={row.additions} />
          <AmountCell value={row.adjustmentsPayments} />
          <AmountCell value={row.closingBalance} strong />
          <ActionCell rows={row.transactions} title={row.ledgerName} onView={onViewTransactions} />
        </tr>
      )}
    />
  );
}

function StatusPill({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  return (
    <span className={cn(
      "inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold",
      /settled|paid|matched|receivable/.test(normalized) && "bg-emerald-50 text-emerald-700",
      /overdue|difference|payable/.test(normalized) && "bg-rose-50 text-rose-700",
      /open|advance|pending/.test(normalized) && "bg-amber-50 text-amber-700",
      !/settled|paid|matched|receivable|overdue|difference|payable|open|advance|pending/.test(normalized) && "bg-slate-100 text-slate-700"
    )}>
      {status || "-"}
    </span>
  );
}

function ReportsPanel({ selectedKey, onSelect, preview, filters, onExportExcel, onExportPdf, onPrint }: {
  selectedKey: ReportKey;
  onSelect: (key: ReportKey) => void;
  preview: ReportPreview;
  filters: BalanceFilters;
  onExportExcel: () => void;
  onExportPdf: () => void;
  onPrint: () => void;
}) {
  return (
    <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="mb-3 px-1 text-sm font-black text-slate-900">Reports</div>
        <div className="space-y-1">
          {reportConfigs.map((report) => (
            <button
              key={report.key}
              type="button"
              onClick={() => onSelect(report.key)}
              className={cn("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold transition", selectedKey === report.key ? "bg-slate-950 text-white" : "text-slate-700 hover:bg-slate-50")}
            >
              <report.icon className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{report.title}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <SectionHeader
          title={preview.title}
          icon={FileSpreadsheet}
          actions={
            <div className="flex flex-wrap gap-2">
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={onExportExcel} />
              <ActionButton icon={FileDown} label="Export PDF" onClick={onExportPdf} />
              <ActionButton icon={Printer} label="Print" onClick={onPrint} />
            </div>
          }
        />
        <div className="border-b border-slate-100 px-4 py-2 text-xs font-semibold text-slate-500">
          As on {formatDate(filters.asOnDate)} | FY {filters.financialYear} | {filters.entityBranch === "all" ? "All entities / branches" : filters.entityBranch}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>{preview.headers.map((header) => <th key={header} className="px-3 py-2 text-left font-black">{header}</th>)}</tr>
            </thead>
            <tbody>
              {preview.rows.length ? preview.rows.map((row, index) => (
                <tr key={`${preview.key}-${index}`} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  {row.map((cell, cellIndex) => <td key={`${preview.key}-${index}-${cellIndex}`} className={cn("px-3 py-3 text-slate-700", cellIndex === row.length - 1 && "text-right font-semibold text-slate-950")}>{cell || "-"}</td>)}
                </tr>
              )) : (
                <tr><td className="px-3 py-8 text-center text-sm text-slate-500" colSpan={preview.headers.length}>{preview.emptyMessage}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function TransactionDrawer({ title, rows, onClose }: { title: string; rows: TransactionRow[]; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/30 p-4 backdrop-blur-sm">
      <div className="ml-auto flex h-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Drill-down / View Details</p>
            <h2 className="text-base font-black text-slate-950">{title}</h2>
          </div>
          <IconButton icon={X} label="Close transaction details" onClick={onClose} />
        </div>
        <div className="flex-1 overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                {["Date", "Voucher Number", "Voucher Type", "Party Name", "Ledger Name", "Debit", "Credit", "Balance", "Reference", "Narration", "Source Module"].map((header) => (
                  <th key={header} className="px-3 py-2 text-left font-black">{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length ? rows.map((row) => (
                <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  <td className="px-3 py-3 text-slate-700">{formatDate(row.date)}</td>
                  <td className="px-3 py-3 font-semibold text-slate-900">{row.voucherNumber}</td>
                  <td className="px-3 py-3 text-slate-700">{row.voucherType}</td>
                  <td className="px-3 py-3 text-slate-700">{row.partyName || "-"}</td>
                  <td className="px-3 py-3 text-slate-700">{row.ledgerName}</td>
                  <AmountCell value={row.debit} />
                  <AmountCell value={row.credit} />
                  <AmountCell value={row.balance} strong />
                  <td className="px-3 py-3 text-slate-700">{row.reference || "-"}</td>
                  <td className="px-3 py-3 text-slate-700">{row.narration || "-"}</td>
                  <td className="px-3 py-3"><StatusPill status={row.sourceModule} /></td>
                </tr>
              )) : (
                <tr><td className="px-3 py-8 text-center text-sm text-slate-500" colSpan={11}>No transactions are available for this ledger.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
