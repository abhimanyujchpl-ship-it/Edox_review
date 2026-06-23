import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Banknote,
  BarChart3,
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Landmark,
  Paperclip,
  Plus,
  Printer,
  ReceiptText,
  Save,
  Search,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  WalletCards,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { cn } from "../../../lib/utils";

type PaymentType =
  | "Vendor Payment"
  | "Expense Payment"
  | "GST Payment"
  | "TDS Payment"
  | "Loan Repayment"
  | "Advance Payment"
  | "Refund to Customer"
  | "Bank Charges"
  | "Cash Expense"
  | "Other Payment";

type PartyType = "Vendor" | "Customer" | "Government" | "Employee" | "Bank" | "Other";
type PaymentAgainst = "Bill" | "Advance" | "Expense" | "Statutory Payment" | "Refund" | "Loan" | "Other";
type PaymentMode = "Cash" | "Bank Transfer" | "NEFT" | "RTGS" | "UPI" | "Cheque" | "Credit Card" | "Debit Card";
type PaidFromAccount = "Cash Account" | "Bank Account" | "Credit Card Account";
type PaymentStatus = "Paid" | "Partly Paid" | "Unpaid" | "Overdue";
type PayableSource = "Purchase" | "Expense";

type PaymentAttachment = {
  id: string;
  name: string;
  size: number;
  type: string;
  uploadedAt: string;
  file?: File;
};

type VendorPaymentDetails = {
  vendorName: string;
  vendorBillNumber: string;
  billDate: string;
  dueDate: string;
  billAmount: number;
  previousPaidAmount: number;
  outstandingPayable: number;
  currentPaymentAmount: number;
  balancePayable: number;
  paymentStatus: PaymentStatus;
  source: PayableSource | "";
};

type StatutoryDetails = {
  gstPeriod: string;
  gstChallanNumber: string;
  gstPaymentDate: string;
  cgstPaid: number;
  sgstPaid: number;
  igstPaid: number;
  cessPaid: number;
  gstInterest: number;
  gstLateFee: number;
  gstPenalty: number;
  tdsPeriod: string;
  tdsSection: string;
  tdsChallanNumber: string;
  bsrCode: string;
  challanSerialNumber: string;
  tdsAmount: number;
  tdsInterest: number;
  tdsLateFee: number;
};

type AdvanceDetails = {
  vendorName: string;
  advanceDate: string;
  advanceAmount: number;
  purpose: string;
  expectedBillDate: string;
  balanceAdvanceAvailable: number;
  adjustedAmount: number;
  unadjustedAdvance: number;
};

type RefundDetails = {
  customerName: string;
  refundReason: string;
  relatedInvoiceNumber: string;
  refundAmount: number;
  transactionReference: string;
  refundDate: string;
};

type PaymentVoucher = {
  id: string;
  voucherNumber: string;
  voucherDate: string;
  paymentType: PaymentType;
  partyType: PartyType | "";
  partyName: string;
  partyGstinPan: string;
  referenceBillNumber: string;
  referenceVoucherNumber: string;
  paymentAgainst: PaymentAgainst | "";
  description: string;
  paymentAmount: number;
  tdsAmount: number;
  gstAmount: number;
  bankCharges: number;
  totalAmountPaid: number;
  paymentMode: PaymentMode | "";
  paidFromAccount: PaidFromAccount | "";
  bankName: string;
  accountNumber: string;
  transactionReference: string;
  chequeNumber: string;
  chequeDate: string;
  paymentDate: string;
  remarks: string;
  status: PaymentStatus;
  vendorPayment: VendorPaymentDetails;
  statutory: StatutoryDetails;
  advance: AdvanceDetails;
  refund: RefundDetails;
  attachments: PaymentAttachment[];
  createdAt: string;
  updatedAt: string;
};

type VendorPaymentFormState = {
  vendorName: string;
  vendorBillNumber: string;
  billDate: string;
  dueDate: string;
  billAmount: string;
  previousPaidAmount: string;
  outstandingPayable: string;
  currentPaymentAmount: string;
  source: PayableSource | "";
};

type StatutoryFormState = {
  gstPeriod: string;
  gstChallanNumber: string;
  gstPaymentDate: string;
  cgstPaid: string;
  sgstPaid: string;
  igstPaid: string;
  cessPaid: string;
  gstInterest: string;
  gstLateFee: string;
  gstPenalty: string;
  tdsPeriod: string;
  tdsSection: string;
  tdsChallanNumber: string;
  bsrCode: string;
  challanSerialNumber: string;
  tdsAmount: string;
  tdsInterest: string;
  tdsLateFee: string;
};

type AdvanceFormState = {
  vendorName: string;
  advanceDate: string;
  advanceAmount: string;
  purpose: string;
  expectedBillDate: string;
  balanceAdvanceAvailable: string;
  adjustedAmount: string;
};

type RefundFormState = {
  customerName: string;
  refundReason: string;
  relatedInvoiceNumber: string;
  refundAmount: string;
  transactionReference: string;
  refundDate: string;
};

type PaymentFormState = {
  voucherNumber: string;
  voucherDate: string;
  paymentType: PaymentType | "";
  partyType: PartyType | "";
  partyName: string;
  partyGstinPan: string;
  referenceBillNumber: string;
  referenceVoucherNumber: string;
  paymentAgainst: PaymentAgainst | "";
  description: string;
  paymentAmount: string;
  tdsAmount: string;
  gstAmount: string;
  bankCharges: string;
  paymentMode: PaymentMode | "";
  paidFromAccount: PaidFromAccount | "";
  bankName: string;
  accountNumber: string;
  transactionReference: string;
  chequeNumber: string;
  chequeDate: string;
  paymentDate: string;
  remarks: string;
  vendorPayment: VendorPaymentFormState;
  statutory: StatutoryFormState;
  advance: AdvanceFormState;
  refund: RefundFormState;
  attachments: PaymentAttachment[];
};

type PaymentCalculation = {
  paymentAmount: number;
  tdsAmount: number;
  gstAmount: number;
  bankCharges: number;
  totalAmountPaid: number;
  vendorPayableReduction: number;
  vendorBalancePayable: number;
  vendorPaymentStatus: PaymentStatus;
  advanceUnadjusted: number;
  ledgerDebitAccount: string;
  ledgerCreditAccount: string;
  ledgerCreditAmount: number;
  entries: AccountingEntry[];
};

type AccountingEntry = {
  account: string;
  debit: number;
  credit: number;
};

type PartyMaster = {
  id: string;
  name: string;
  gstin: string;
  pan: string;
  address: string;
  bankName: string;
  accountNumber: string;
  paymentTerms: string;
};

type PayableBill = {
  id: string;
  source: PayableSource;
  partyName: string;
  billNumber: string;
  voucherNumber: string;
  billDate: string;
  dueDate: string;
  billAmount: number;
  storedPaidAmount: number;
  voucherPaidAmount: number;
  paidAmount: number;
  outstandingPayable: number;
  status: PaymentStatus;
};

type LedgerImpactRow = {
  id: string;
  date: string;
  voucherNumber: string;
  account: string;
  mode: string;
  reference: string;
  credit: number;
};

type ReportKey =
  | "payment-register"
  | "vendor-wise-payment"
  | "expense-payment-report"
  | "gst-payment-report"
  | "tds-payment-report"
  | "advance-payment-report"
  | "bank-wise-payment-report"
  | "cash-payment-report"
  | "payment-mode-wise-report"
  | "monthly-payment-report";

type ReportConfig = {
  key: ReportKey;
  title: string;
  description: string;
};

type ReportRow = {
  id: string;
  date: string;
  partyName: string;
  paymentType: string;
  paymentMode: string;
  account: string;
  values: string[];
};

type ReportPreview = ReportConfig & {
  headers: string[];
  rows: ReportRow[];
  emptyMessage: string;
};

type TableColumn<T> = {
  key: string;
  header: string;
  className?: string;
  render: (row: T) => ReactNode;
};

type BooksSupplierStorageRow = {
  id?: string;
  supplierName?: string;
  supplier_name?: string;
  legalName?: string;
  legal_name?: string;
  gstin?: string;
  supplierGstin?: string;
  supplier_gstin?: string;
  pan?: string;
  supplierAddress?: string;
  supplier_address?: string;
  billingAddress?: string;
  billing_address?: string;
  address?: string;
  bankName?: string;
  bank_name?: string;
  bankAccountNumber?: string;
  bank_account_number?: string;
  accountNumber?: string;
  account_number?: string;
  paymentTerms?: string;
  payment_terms?: string;
  isActive?: boolean;
  is_active?: boolean;
};

const paymentTypes: PaymentType[] = [
  "Vendor Payment",
  "Expense Payment",
  "GST Payment",
  "TDS Payment",
  "Loan Repayment",
  "Advance Payment",
  "Refund to Customer",
  "Bank Charges",
  "Cash Expense",
  "Other Payment",
];

const partyTypes: PartyType[] = ["Vendor", "Customer", "Government", "Employee", "Bank", "Other"];
const paymentAgainstOptions: PaymentAgainst[] = ["Bill", "Advance", "Expense", "Statutory Payment", "Refund", "Loan", "Other"];
const paymentModes: PaymentMode[] = ["Cash", "Bank Transfer", "NEFT", "RTGS", "UPI", "Cheque", "Credit Card", "Debit Card"];
const paidFromAccounts: PaidFromAccount[] = ["Cash Account", "Bank Account", "Credit Card Account"];
const transactionReferenceRequiredModes: PaymentMode[] = ["NEFT", "RTGS", "UPI", "Bank Transfer"];
const tdsSections = ["194C - Contractors", "194I - Rent", "194J - Professional Fees", "194H - Commission", "194A - Interest", "Other"];
const defaultBankNames = ["HDFC Bank", "ICICI Bank", "Axis Bank", "State Bank of India", "Kotak Mahindra Bank"];
const defaultAccountNumbers = ["Current Account - 001", "Cash Account", "Credit Card Account"];

const reportConfigs: ReportConfig[] = [
  { key: "payment-register", title: "Payment Register", description: "Voucher-wise outgoing payments with party, mode, account, and status." },
  { key: "vendor-wise-payment", title: "Vendor-wise Payment Report", description: "Vendor payments, paid totals, and pending payable impact." },
  { key: "expense-payment-report", title: "Expense Payment Report", description: "Expense, bank charge, and cash expense payments." },
  { key: "gst-payment-report", title: "GST Payment Report", description: "GST challan payments with CGST, SGST, IGST, cess, interest, late fee, and penalty." },
  { key: "tds-payment-report", title: "TDS Payment Report", description: "TDS challan payments with section, BSR code, serial number, interest, and late fee." },
  { key: "advance-payment-report", title: "Advance Payment Report", description: "Vendor advances, adjusted amounts, and unadjusted advance balances." },
  { key: "bank-wise-payment-report", title: "Bank-wise Payment Report", description: "Outgoing payments grouped by bank and card accounts." },
  { key: "cash-payment-report", title: "Cash Payment Report", description: "Cash account payments and cash expenses." },
  { key: "payment-mode-wise-report", title: "Payment Mode-wise Report", description: "Mode-wise payment counts and values." },
  { key: "monthly-payment-report", title: "Monthly Payment Report", description: "Month-wise outgoing payment totals." },
];

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const SUPPLIER_STORAGE_PREFIX = "books_suppliers";
const PURCHASE_INVOICE_STORAGE_PREFIX = "books_purchase_invoices";
const EXPENSE_VOUCHER_STORAGE_PREFIX = "books_expense_vouchers";
const PAYMENT_VOUCHER_STORAGE_PREFIX = "books_payment_vouchers";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function toNumber(value: unknown): number {
  const parsed = Number(String(value ?? "").replace(/rs\.?/gi, "").replace(/[,\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatCurrency(value: number): string {
  return `Rs. ${Math.round(value).toLocaleString("en-IN")}`;
}

function parseDateValue(value: string): number | null {
  if (!value) return null;
  const parsed = new Date(value);
  const time = parsed.getTime();
  return Number.isNaN(time) ? null : time;
}

function formatDateForTable(value: string): string {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function monthKey(value: string): string {
  if (!value) return "No date";
  return value.slice(0, 7);
}

function monthLabel(value: string): string {
  if (value === "No date") return value;
  const parsed = new Date(`${value}-01`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function createClientId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getBooksStorageScope() {
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  return { companyId, entityBookId };
}

function scopedStorageKey(prefix: string, companyId: number | null, entityBookId: number | null): string {
  return `${prefix}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function candidateScopedKeys(prefix: string): string[] {
  const { companyId, entityBookId } = getBooksStorageScope();
  return [
    scopedStorageKey(prefix, companyId, entityBookId),
    scopedStorageKey(prefix, companyId, null),
    scopedStorageKey(prefix, null, null),
  ];
}

function allLocalStorageKeys(): string[] {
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

function storageKeysForPrefix(prefix: string): string[] {
  const scoped = candidateScopedKeys(prefix);
  const scanned = allLocalStorageKeys().filter((key) => key.startsWith(prefix));
  return Array.from(new Set([...scoped, ...scanned]));
}

function extractStorageRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const row = value as Record<string, unknown>;
  for (const key of ["rows", "data", "items", "vouchers", "invoices"]) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  return [];
}

function readJsonRows(key: string): unknown[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    return extractStorageRows(JSON.parse(raw));
  } catch {
    return [];
  }
}

function readRecordField(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    return value;
  }
  return undefined;
}

function readStringField(row: Record<string, unknown>, keys: string[]): string {
  return String(readRecordField(row, keys) ?? "").trim();
}

function readNumberField(row: Record<string, unknown>, keys: string[]): number {
  const value = readRecordField(row, keys);
  return value === undefined ? 0 : toNumber(value);
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function rowText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(rowText).join(" ");
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(rowText).join(" ");
  return String(value);
}

function escapeCsv(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function downloadCsv(filename: string, headers: string[], rows: string[][]): void {
  const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] || char));
}

function printReport(report: ReportPreview, rows = report.rows): boolean {
  const popup = window.open("", "_blank", "noopener,noreferrer,width=1100,height=720");
  if (!popup) return false;
  const headers = report.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const body = rows.length
    ? rows.map((row) => `<tr>${row.values.map((value) => `<td>${escapeHtml(value || "-")}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${report.headers.length}">${escapeHtml(report.emptyMessage)}</td></tr>`;
  popup.document.write(`
    <html>
      <head>
        <title>${escapeHtml(report.title)}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
          h1 { font-size: 18px; margin: 0; }
          p { color: #64748b; font-size: 12px; margin: 6px 0 16px; }
          table { border-collapse: collapse; width: 100%; font-size: 11px; }
          th, td { border: 1px solid #e2e8f0; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f8fafc; color: #475569; text-transform: uppercase; }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(report.title)}</h1>
        <p>${escapeHtml(report.description)}</p>
        <table><thead><tr>${headers}</tr></thead><tbody>${body}</tbody></table>
        <script>window.onload = () => window.print();</script>
      </body>
    </html>
  `);
  popup.document.close();
  return true;
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileTypeLabel(attachment: PaymentAttachment): string {
  if (attachment.type) return attachment.type;
  const extension = attachment.name.split(".").pop();
  return extension ? extension.toUpperCase() : "File";
}

function ageingStatus(dueDate: string, balance: number, currentPayment = 0): PaymentStatus {
  if (balance <= 0 && currentPayment > 0) return "Paid";
  if (currentPayment > 0 && balance > 0) {
    const due = parseDateValue(dueDate);
    if (due !== null && due < parseDateValue(todayIso())!) return "Overdue";
    return "Partly Paid";
  }
  if (balance > 0) {
    const due = parseDateValue(dueDate);
    if (due !== null && due < parseDateValue(todayIso())!) return "Overdue";
  }
  return "Unpaid";
}

function stripAttachment(attachment: PaymentAttachment): PaymentAttachment {
  return {
    id: attachment.id,
    name: attachment.name,
    size: attachment.size,
    type: attachment.type,
    uploadedAt: attachment.uploadedAt,
  };
}

function normalizePaymentAttachment(value: unknown, index: number): PaymentAttachment {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    id: String(row.id || createClientId(`payment-attachment-${index}`)),
    name: String(row.name || "Attachment"),
    size: toNumber(row.size),
    type: String(row.type || ""),
    uploadedAt: String(row.uploadedAt || row.uploaded_at || new Date().toISOString()),
  };
}

function defaultVendorPaymentDetails(): VendorPaymentDetails {
  return {
    vendorName: "",
    vendorBillNumber: "",
    billDate: "",
    dueDate: "",
    billAmount: 0,
    previousPaidAmount: 0,
    outstandingPayable: 0,
    currentPaymentAmount: 0,
    balancePayable: 0,
    paymentStatus: "Unpaid",
    source: "",
  };
}

function defaultStatutoryDetails(): StatutoryDetails {
  return {
    gstPeriod: "",
    gstChallanNumber: "",
    gstPaymentDate: "",
    cgstPaid: 0,
    sgstPaid: 0,
    igstPaid: 0,
    cessPaid: 0,
    gstInterest: 0,
    gstLateFee: 0,
    gstPenalty: 0,
    tdsPeriod: "",
    tdsSection: "",
    tdsChallanNumber: "",
    bsrCode: "",
    challanSerialNumber: "",
    tdsAmount: 0,
    tdsInterest: 0,
    tdsLateFee: 0,
  };
}

function defaultAdvanceDetails(): AdvanceDetails {
  return {
    vendorName: "",
    advanceDate: "",
    advanceAmount: 0,
    purpose: "",
    expectedBillDate: "",
    balanceAdvanceAvailable: 0,
    adjustedAmount: 0,
    unadjustedAdvance: 0,
  };
}

function defaultRefundDetails(): RefundDetails {
  return {
    customerName: "",
    refundReason: "",
    relatedInvoiceNumber: "",
    refundAmount: 0,
    transactionReference: "",
    refundDate: "",
  };
}

function normalizePaymentVoucher(value: unknown, index: number): PaymentVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const voucherNumber = readStringField(row, ["voucherNumber", "voucher_number", "paymentVoucherNumber", "payment_voucher_number"]);
  if (!voucherNumber && !readStringField(row, ["partyName", "party_name"])) return null;
  const vendorRow = row.vendorPayment && typeof row.vendorPayment === "object" ? (row.vendorPayment as Record<string, unknown>) : {};
  const statutoryRow = row.statutory && typeof row.statutory === "object" ? (row.statutory as Record<string, unknown>) : {};
  const advanceRow = row.advance && typeof row.advance === "object" ? (row.advance as Record<string, unknown>) : {};
  const refundRow = row.refund && typeof row.refund === "object" ? (row.refund as Record<string, unknown>) : {};
  const paymentType = paymentTypes.includes(row.paymentType as PaymentType) ? (row.paymentType as PaymentType) : "Other Payment";
  const paymentMode = paymentModes.includes(row.paymentMode as PaymentMode) ? (row.paymentMode as PaymentMode) : "";
  const paidFromAccount = paidFromAccounts.includes(row.paidFromAccount as PaidFromAccount) ? (row.paidFromAccount as PaidFromAccount) : "";
  const partyType = partyTypes.includes(row.partyType as PartyType) ? (row.partyType as PartyType) : "";
  const paymentAgainst = paymentAgainstOptions.includes(row.paymentAgainst as PaymentAgainst) ? (row.paymentAgainst as PaymentAgainst) : "";
  const paymentAmount = readNumberField(row, ["paymentAmount", "payment_amount"]);
  const tdsAmount = readNumberField(row, ["tdsAmount", "tds_amount"]);
  const gstAmount = readNumberField(row, ["gstAmount", "gst_amount"]);
  const bankCharges = readNumberField(row, ["bankCharges", "bank_charges"]);
  const totalAmountPaid = readNumberField(row, ["totalAmountPaid", "total_amount_paid"]) || paymentAmount + gstAmount + bankCharges;
  const vendorOutstanding = readNumberField(vendorRow, ["outstandingPayable", "outstanding_payable"]);
  const currentPaymentAmount = readNumberField(vendorRow, ["currentPaymentAmount", "current_payment_amount"]);
  const vendorPayableReduction = paymentType === "Vendor Payment" ? currentPaymentAmount + tdsAmount : currentPaymentAmount;
  const vendorBalancePayable = Math.max(0, vendorOutstanding - vendorPayableReduction);
  return {
    id: String(row.id || createClientId(`payment-voucher-${index}`)),
    voucherNumber: voucherNumber || `EDOX-PAY-${String(index + 1).padStart(4, "0")}`,
    voucherDate: readStringField(row, ["voucherDate", "voucher_date"]) || todayIso(),
    paymentType,
    partyType,
    partyName: readStringField(row, ["partyName", "party_name"]),
    partyGstinPan: readStringField(row, ["partyGstinPan", "party_gstin_pan", "partyGstin", "partyPan"]),
    referenceBillNumber: readStringField(row, ["referenceBillNumber", "reference_bill_number", "referenceInvoiceNumber", "reference_invoice_number"]),
    referenceVoucherNumber: readStringField(row, ["referenceVoucherNumber", "reference_voucher_number"]),
    paymentAgainst,
    description: readStringField(row, ["description", "paymentDescription", "payment_description"]),
    paymentAmount,
    tdsAmount,
    gstAmount,
    bankCharges,
    totalAmountPaid,
    paymentMode,
    paidFromAccount,
    bankName: readStringField(row, ["bankName", "bank_name"]),
    accountNumber: readStringField(row, ["accountNumber", "account_number"]),
    transactionReference: readStringField(row, ["transactionReference", "transaction_reference", "utr"]),
    chequeNumber: readStringField(row, ["chequeNumber", "cheque_number"]),
    chequeDate: readStringField(row, ["chequeDate", "cheque_date"]),
    paymentDate: readStringField(row, ["paymentDate", "payment_date"]) || readStringField(row, ["voucherDate", "voucher_date"]),
    remarks: readStringField(row, ["remarks"]),
    status: (["Paid", "Partly Paid", "Unpaid", "Overdue"].includes(String(row.status)) ? row.status : "Paid") as PaymentStatus,
    vendorPayment: {
      vendorName: readStringField(vendorRow, ["vendorName", "vendor_name"]) || readStringField(row, ["partyName", "party_name"]),
      vendorBillNumber: readStringField(vendorRow, ["vendorBillNumber", "vendor_bill_number"]) || readStringField(row, ["referenceBillNumber", "reference_bill_number"]),
      billDate: readStringField(vendorRow, ["billDate", "bill_date"]),
      dueDate: readStringField(vendorRow, ["dueDate", "due_date"]),
      billAmount: readNumberField(vendorRow, ["billAmount", "bill_amount"]),
      previousPaidAmount: readNumberField(vendorRow, ["previousPaidAmount", "previous_paid_amount"]),
      outstandingPayable: vendorOutstanding,
      currentPaymentAmount,
      balancePayable: readNumberField(vendorRow, ["balancePayable", "balance_payable"]) || vendorBalancePayable,
      paymentStatus: (["Paid", "Partly Paid", "Unpaid", "Overdue"].includes(String(vendorRow.paymentStatus)) ? vendorRow.paymentStatus : ageingStatus(readStringField(vendorRow, ["dueDate", "due_date"]), vendorBalancePayable, vendorPayableReduction)) as PaymentStatus,
      source: vendorRow.source === "Expense" ? "Expense" : vendorRow.source === "Purchase" ? "Purchase" : "",
    },
    statutory: {
      gstPeriod: readStringField(statutoryRow, ["gstPeriod", "gst_period"]),
      gstChallanNumber: readStringField(statutoryRow, ["gstChallanNumber", "gst_challan_number"]),
      gstPaymentDate: readStringField(statutoryRow, ["gstPaymentDate", "gst_payment_date"]),
      cgstPaid: readNumberField(statutoryRow, ["cgstPaid", "cgst_paid"]),
      sgstPaid: readNumberField(statutoryRow, ["sgstPaid", "sgst_paid"]),
      igstPaid: readNumberField(statutoryRow, ["igstPaid", "igst_paid"]),
      cessPaid: readNumberField(statutoryRow, ["cessPaid", "cess_paid"]),
      gstInterest: readNumberField(statutoryRow, ["gstInterest", "gst_interest"]),
      gstLateFee: readNumberField(statutoryRow, ["gstLateFee", "gst_late_fee"]),
      gstPenalty: readNumberField(statutoryRow, ["gstPenalty", "gst_penalty"]),
      tdsPeriod: readStringField(statutoryRow, ["tdsPeriod", "tds_period"]),
      tdsSection: readStringField(statutoryRow, ["tdsSection", "tds_section"]),
      tdsChallanNumber: readStringField(statutoryRow, ["tdsChallanNumber", "tds_challan_number"]),
      bsrCode: readStringField(statutoryRow, ["bsrCode", "bsr_code"]),
      challanSerialNumber: readStringField(statutoryRow, ["challanSerialNumber", "challan_serial_number"]),
      tdsAmount: readNumberField(statutoryRow, ["tdsAmount", "tds_amount"]),
      tdsInterest: readNumberField(statutoryRow, ["tdsInterest", "tds_interest"]),
      tdsLateFee: readNumberField(statutoryRow, ["tdsLateFee", "tds_late_fee"]),
    },
    advance: {
      vendorName: readStringField(advanceRow, ["vendorName", "vendor_name"]) || readStringField(row, ["partyName", "party_name"]),
      advanceDate: readStringField(advanceRow, ["advanceDate", "advance_date"]),
      advanceAmount: readNumberField(advanceRow, ["advanceAmount", "advance_amount"]),
      purpose: readStringField(advanceRow, ["purpose"]),
      expectedBillDate: readStringField(advanceRow, ["expectedBillDate", "expected_bill_date"]),
      balanceAdvanceAvailable: readNumberField(advanceRow, ["balanceAdvanceAvailable", "balance_advance_available"]),
      adjustedAmount: readNumberField(advanceRow, ["adjustedAmount", "adjusted_amount"]),
      unadjustedAdvance: readNumberField(advanceRow, ["unadjustedAdvance", "unadjusted_advance"]),
    },
    refund: {
      customerName: readStringField(refundRow, ["customerName", "customer_name"]) || readStringField(row, ["partyName", "party_name"]),
      refundReason: readStringField(refundRow, ["refundReason", "refund_reason"]),
      relatedInvoiceNumber: readStringField(refundRow, ["relatedInvoiceNumber", "related_invoice_number"]),
      refundAmount: readNumberField(refundRow, ["refundAmount", "refund_amount"]),
      transactionReference: readStringField(refundRow, ["transactionReference", "transaction_reference"]),
      refundDate: readStringField(refundRow, ["refundDate", "refund_date"]),
    },
    attachments: Array.isArray(row.attachments) ? row.attachments.map(normalizePaymentAttachment) : [],
    createdAt: readStringField(row, ["createdAt", "created_at"]) || new Date().toISOString(),
    updatedAt: readStringField(row, ["updatedAt", "updated_at"]) || new Date().toISOString(),
  };
}

function readStoredPaymentVouchers(): PaymentVoucher[] {
  const rows: PaymentVoucher[] = [];
  for (const key of storageKeysForPrefix(PAYMENT_VOUCHER_STORAGE_PREFIX)) {
    for (const row of readJsonRows(key)) {
      const normalized = normalizePaymentVoucher(row, rows.length);
      if (normalized) rows.push(normalized);
    }
    if (rows.length) break;
  }
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.voucherNumber}|${row.id}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function writeStoredPaymentVouchers(rows: PaymentVoucher[]): void {
  const { companyId, entityBookId } = getBooksStorageScope();
  const storedRows = rows.map((row) => ({
    ...row,
    attachments: row.attachments.map(stripAttachment),
  }));
  localStorage.setItem(scopedStorageKey(PAYMENT_VOUCHER_STORAGE_PREFIX, companyId, entityBookId), JSON.stringify(storedRows));
}

function readPartyMasters(): PartyMaster[] {
  const rows: PartyMaster[] = [];
  for (const key of storageKeysForPrefix(SUPPLIER_STORAGE_PREFIX)) {
    for (const item of readJsonRows(key)) {
      if (!item || typeof item !== "object") continue;
      const row = item as BooksSupplierStorageRow;
      if (row.isActive === false || row.is_active === false) continue;
      const name = String(row.supplierName || row.supplier_name || row.legalName || row.legal_name || "").trim();
      if (!name) continue;
      rows.push({
        id: String(row.id || `${key}-${rows.length}`),
        name,
        gstin: String(row.supplierGstin || row.supplier_gstin || row.gstin || "").trim().toUpperCase(),
        pan: String(row.pan || "").trim().toUpperCase(),
        address: String(row.supplierAddress || row.supplier_address || row.billingAddress || row.billing_address || row.address || "").trim(),
        bankName: String(row.bankName || row.bank_name || "").trim(),
        accountNumber: String(row.bankAccountNumber || row.bank_account_number || row.accountNumber || row.account_number || "").trim(),
        paymentTerms: String(row.paymentTerms || row.payment_terms || "").trim(),
      });
    }
  }
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.name}|${row.gstin}|${row.pan}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizePayableBill(value: unknown, index: number, source: PayableSource): PayableBill | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const partyName = readStringField(row, ["supplierName", "supplier_name", "vendorName", "vendor_name", "partyName", "party_name"]);
  const billNumber = readStringField(row, [
    "supplierInvoiceNumber",
    "supplier_invoice_number",
    "invoiceNumber",
    "invoice_number",
    "billNumber",
    "bill_number",
    "voucherNumber",
    "voucher_number",
  ]);
  const billAmount =
    readNumberField(row, ["totalInvoiceValue", "total_invoice_value", "totalBillAmount", "total_bill_amount", "netPayable", "net_payable", "invoiceAmount", "invoice_amount", "billAmount", "bill_amount"]) ||
    readNumberField(row, ["taxableValue", "taxable_value"]);
  if (!partyName && !billNumber) return null;
  if (billAmount <= 0) return null;
  const storedPaidAmount = readNumberField(row, ["paymentMade", "payment_made", "paidAmount", "paid_amount", "amountPaid", "amount_paid", "previousPaidAmount", "previous_paid_amount"]);
  const explicitBalance = readRecordField(row, ["balancePayable", "balance_payable", "outstandingPayable", "outstanding_payable"]);
  const outstandingPayable = explicitBalance === undefined ? Math.max(0, billAmount - storedPaidAmount) : Math.max(0, toNumber(explicitBalance));
  return {
    id: String(row.id || `${source.toLowerCase()}-${index}`),
    source,
    partyName,
    billNumber: billNumber || `${source}-${index + 1}`,
    voucherNumber: readStringField(row, ["edoxEntryNumber", "edox_entry_number", "voucherNumber", "voucher_number"]),
    billDate: readStringField(row, ["supplierInvoiceDate", "supplier_invoice_date", "invoiceDate", "invoice_date", "billDate", "bill_date", "voucherDate", "voucher_date"]),
    dueDate: readStringField(row, ["dueDate", "due_date"]),
    billAmount,
    storedPaidAmount,
    voucherPaidAmount: 0,
    paidAmount: storedPaidAmount,
    outstandingPayable,
    status: ageingStatus(readStringField(row, ["dueDate", "due_date"]), outstandingPayable, storedPaidAmount),
  };
}

function readBasePayableBills(): PayableBill[] {
  const rows: PayableBill[] = [];
  for (const key of storageKeysForPrefix(PURCHASE_INVOICE_STORAGE_PREFIX)) {
    for (const row of readJsonRows(key)) {
      const normalized = normalizePayableBill(row, rows.length, "Purchase");
      if (normalized) rows.push(normalized);
    }
  }
  for (const key of storageKeysForPrefix(EXPENSE_VOUCHER_STORAGE_PREFIX)) {
    for (const row of readJsonRows(key)) {
      const normalized = normalizePayableBill(row, rows.length, "Expense");
      if (normalized) rows.push(normalized);
    }
  }
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.source}|${row.partyName}|${row.billNumber}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function derivePayableBills(baseBills: PayableBill[], vouchers: PaymentVoucher[], excludeVoucherId?: string | null): PayableBill[] {
  return baseBills.map((bill) => {
    const voucherPaidAmount = vouchers
      .filter((voucher) => voucher.id !== excludeVoucherId)
      .filter((voucher) => voucher.paymentType === "Vendor Payment")
      .filter((voucher) => {
        const sourceMatches = !voucher.vendorPayment.source || voucher.vendorPayment.source === bill.source;
        return sourceMatches && voucher.referenceBillNumber === bill.billNumber && voucher.partyName === bill.partyName;
      })
      .reduce((sum, voucher) => sum + voucher.vendorPayment.currentPaymentAmount + voucher.tdsAmount, 0);
    const paidAmount = bill.storedPaidAmount + voucherPaidAmount;
    const outstandingPayable = Math.max(0, bill.billAmount - paidAmount);
    return {
      ...bill,
      voucherPaidAmount,
      paidAmount,
      outstandingPayable,
      status: ageingStatus(bill.dueDate, outstandingPayable, paidAmount),
    };
  });
}

function nextVoucherNumber(rows: PaymentVoucher[]): string {
  return `EDOX-PAY-${String(rows.length + 1).padStart(4, "0")}`;
}

function createEmptyPaymentForm(voucherNumber = "EDOX-PAY-0001"): PaymentFormState {
  return {
    voucherNumber,
    voucherDate: todayIso(),
    paymentType: "",
    partyType: "",
    partyName: "",
    partyGstinPan: "",
    referenceBillNumber: "",
    referenceVoucherNumber: "",
    paymentAgainst: "",
    description: "",
    paymentAmount: "",
    tdsAmount: "",
    gstAmount: "",
    bankCharges: "",
    paymentMode: "",
    paidFromAccount: "",
    bankName: "",
    accountNumber: "",
    transactionReference: "",
    chequeNumber: "",
    chequeDate: "",
    paymentDate: todayIso(),
    remarks: "",
    vendorPayment: {
      vendorName: "",
      vendorBillNumber: "",
      billDate: "",
      dueDate: "",
      billAmount: "",
      previousPaidAmount: "",
      outstandingPayable: "",
      currentPaymentAmount: "",
      source: "",
    },
    statutory: {
      gstPeriod: "",
      gstChallanNumber: "",
      gstPaymentDate: todayIso(),
      cgstPaid: "",
      sgstPaid: "",
      igstPaid: "",
      cessPaid: "",
      gstInterest: "",
      gstLateFee: "",
      gstPenalty: "",
      tdsPeriod: "",
      tdsSection: "",
      tdsChallanNumber: "",
      bsrCode: "",
      challanSerialNumber: "",
      tdsAmount: "",
      tdsInterest: "",
      tdsLateFee: "",
      attachments: [],
    } as StatutoryFormState,
    advance: {
      vendorName: "",
      advanceDate: todayIso(),
      advanceAmount: "",
      purpose: "",
      expectedBillDate: "",
      balanceAdvanceAvailable: "",
      adjustedAmount: "",
    },
    refund: {
      customerName: "",
      refundReason: "",
      relatedInvoiceNumber: "",
      refundAmount: "",
      transactionReference: "",
      refundDate: todayIso(),
    },
    attachments: [],
  };
}

function formFromVoucher(voucher: PaymentVoucher): PaymentFormState {
  return {
    voucherNumber: voucher.voucherNumber,
    voucherDate: voucher.voucherDate,
    paymentType: voucher.paymentType,
    partyType: voucher.partyType,
    partyName: voucher.partyName,
    partyGstinPan: voucher.partyGstinPan,
    referenceBillNumber: voucher.referenceBillNumber,
    referenceVoucherNumber: voucher.referenceVoucherNumber,
    paymentAgainst: voucher.paymentAgainst,
    description: voucher.description,
    paymentAmount: voucher.paymentAmount ? String(voucher.paymentAmount) : "",
    tdsAmount: voucher.tdsAmount ? String(voucher.tdsAmount) : "",
    gstAmount: voucher.gstAmount ? String(voucher.gstAmount) : "",
    bankCharges: voucher.bankCharges ? String(voucher.bankCharges) : "",
    paymentMode: voucher.paymentMode,
    paidFromAccount: voucher.paidFromAccount,
    bankName: voucher.bankName,
    accountNumber: voucher.accountNumber,
    transactionReference: voucher.transactionReference,
    chequeNumber: voucher.chequeNumber,
    chequeDate: voucher.chequeDate,
    paymentDate: voucher.paymentDate,
    remarks: voucher.remarks,
    vendorPayment: {
      vendorName: voucher.vendorPayment.vendorName,
      vendorBillNumber: voucher.vendorPayment.vendorBillNumber,
      billDate: voucher.vendorPayment.billDate,
      dueDate: voucher.vendorPayment.dueDate,
      billAmount: voucher.vendorPayment.billAmount ? String(voucher.vendorPayment.billAmount) : "",
      previousPaidAmount: voucher.vendorPayment.previousPaidAmount ? String(voucher.vendorPayment.previousPaidAmount) : "",
      outstandingPayable: voucher.vendorPayment.outstandingPayable ? String(voucher.vendorPayment.outstandingPayable) : "",
      currentPaymentAmount: voucher.vendorPayment.currentPaymentAmount ? String(voucher.vendorPayment.currentPaymentAmount) : "",
      source: voucher.vendorPayment.source,
    },
    statutory: {
      gstPeriod: voucher.statutory.gstPeriod,
      gstChallanNumber: voucher.statutory.gstChallanNumber,
      gstPaymentDate: voucher.statutory.gstPaymentDate,
      cgstPaid: voucher.statutory.cgstPaid ? String(voucher.statutory.cgstPaid) : "",
      sgstPaid: voucher.statutory.sgstPaid ? String(voucher.statutory.sgstPaid) : "",
      igstPaid: voucher.statutory.igstPaid ? String(voucher.statutory.igstPaid) : "",
      cessPaid: voucher.statutory.cessPaid ? String(voucher.statutory.cessPaid) : "",
      gstInterest: voucher.statutory.gstInterest ? String(voucher.statutory.gstInterest) : "",
      gstLateFee: voucher.statutory.gstLateFee ? String(voucher.statutory.gstLateFee) : "",
      gstPenalty: voucher.statutory.gstPenalty ? String(voucher.statutory.gstPenalty) : "",
      tdsPeriod: voucher.statutory.tdsPeriod,
      tdsSection: voucher.statutory.tdsSection,
      tdsChallanNumber: voucher.statutory.tdsChallanNumber,
      bsrCode: voucher.statutory.bsrCode,
      challanSerialNumber: voucher.statutory.challanSerialNumber,
      tdsAmount: voucher.statutory.tdsAmount ? String(voucher.statutory.tdsAmount) : "",
      tdsInterest: voucher.statutory.tdsInterest ? String(voucher.statutory.tdsInterest) : "",
      tdsLateFee: voucher.statutory.tdsLateFee ? String(voucher.statutory.tdsLateFee) : "",
    },
    advance: {
      vendorName: voucher.advance.vendorName,
      advanceDate: voucher.advance.advanceDate,
      advanceAmount: voucher.advance.advanceAmount ? String(voucher.advance.advanceAmount) : "",
      purpose: voucher.advance.purpose,
      expectedBillDate: voucher.advance.expectedBillDate,
      balanceAdvanceAvailable: voucher.advance.balanceAdvanceAvailable ? String(voucher.advance.balanceAdvanceAvailable) : "",
      adjustedAmount: voucher.advance.adjustedAmount ? String(voucher.advance.adjustedAmount) : "",
    },
    refund: {
      customerName: voucher.refund.customerName,
      refundReason: voucher.refund.refundReason,
      relatedInvoiceNumber: voucher.refund.relatedInvoiceNumber,
      refundAmount: voucher.refund.refundAmount ? String(voucher.refund.refundAmount) : "",
      transactionReference: voucher.refund.transactionReference,
      refundDate: voucher.refund.refundDate,
    },
    attachments: voucher.attachments,
  };
}

function effectivePaymentAmount(form: PaymentFormState): number {
  const paymentAmount = Math.max(0, toNumber(form.paymentAmount));
  if (form.paymentType === "GST Payment") {
    return (
      toNumber(form.statutory.cgstPaid) +
      toNumber(form.statutory.sgstPaid) +
      toNumber(form.statutory.igstPaid) +
      toNumber(form.statutory.cessPaid) +
      toNumber(form.statutory.gstInterest) +
      toNumber(form.statutory.gstLateFee) +
      toNumber(form.statutory.gstPenalty)
    ) || paymentAmount;
  }
  if (form.paymentType === "TDS Payment") {
    return toNumber(form.statutory.tdsAmount) + toNumber(form.statutory.tdsInterest) + toNumber(form.statutory.tdsLateFee) || paymentAmount;
  }
  if (form.paymentType === "Advance Payment") return toNumber(form.advance.advanceAmount) || paymentAmount;
  if (form.paymentType === "Refund to Customer") return toNumber(form.refund.refundAmount) || paymentAmount;
  if (form.paymentType === "Vendor Payment") return toNumber(form.vendorPayment.currentPaymentAmount) || paymentAmount;
  return paymentAmount + toNumber(form.gstAmount);
}

function debitAccountForPayment(form: PaymentFormState): string {
  const partyName = form.partyName.trim() || form.vendorPayment.vendorName.trim() || form.refund.customerName.trim();
  if (form.paymentType === "Vendor Payment") return `${partyName || "Vendor"} A/c`;
  if (form.paymentType === "Expense Payment" || form.paymentType === "Cash Expense") return `${form.description.trim() || "Expense"} A/c`;
  if (form.paymentType === "GST Payment") return "GST Payable A/c";
  if (form.paymentType === "TDS Payment") return "TDS Payable A/c";
  if (form.paymentType === "Loan Repayment") return "Loan A/c";
  if (form.paymentType === "Advance Payment") return "Advance to Vendor A/c";
  if (form.paymentType === "Refund to Customer") return `${partyName || "Customer"} A/c`;
  if (form.paymentType === "Bank Charges") return "Bank Charges A/c";
  return `${form.description.trim() || "Other Payment"} A/c`;
}

function creditAccountForPayment(form: PaymentFormState): string {
  if (form.paymentMode === "Cash" || form.paidFromAccount === "Cash Account") return "Cash Account A/c";
  if (form.paidFromAccount === "Credit Card Account" || form.paymentMode === "Credit Card") return "Credit Card Account A/c";
  if (form.paymentMode === "Debit Card") return `${form.bankName.trim() || "Bank"} Debit Card A/c`;
  return `${form.bankName.trim() || "Bank"} A/c`;
}

function calculatePayment(form: PaymentFormState): PaymentCalculation {
  const paymentAmount = effectivePaymentAmount(form);
  const tdsAmount = Math.max(0, toNumber(form.tdsAmount));
  const gstAmount = Math.max(0, toNumber(form.gstAmount));
  const bankCharges = Math.max(0, toNumber(form.bankCharges));
  const totalAmountPaid = paymentAmount + bankCharges;
  const vendorOutstanding = Math.max(0, toNumber(form.vendorPayment.outstandingPayable));
  const currentPayment = form.paymentType === "Vendor Payment" ? Math.max(0, toNumber(form.vendorPayment.currentPaymentAmount) || paymentAmount) : 0;
  const vendorPayableReduction = form.paymentType === "Vendor Payment" ? currentPayment + tdsAmount : 0;
  const vendorBalancePayable = Math.max(0, vendorOutstanding - vendorPayableReduction);
  const vendorPaymentStatus = ageingStatus(form.vendorPayment.dueDate, vendorBalancePayable, vendorPayableReduction);
  const advanceAmount = Math.max(0, toNumber(form.advance.advanceAmount));
  const adjustedAmount = Math.max(0, toNumber(form.advance.adjustedAmount));
  const advanceUnadjusted = Math.max(0, advanceAmount - adjustedAmount);
  const ledgerDebitAccount = debitAccountForPayment(form);
  const ledgerCreditAccount = creditAccountForPayment(form);
  const entries: AccountingEntry[] = [];

  if ((form.paymentType === "Expense Payment" || form.paymentType === "Cash Expense") && gstAmount > 0) {
    entries.push({ account: ledgerDebitAccount, debit: Math.max(0, paymentAmount - gstAmount), credit: 0 });
    entries.push({ account: "Input GST A/c", debit: gstAmount, credit: 0 });
  } else if (form.paymentType === "Vendor Payment" && tdsAmount > 0) {
    entries.push({ account: ledgerDebitAccount, debit: paymentAmount + tdsAmount, credit: 0 });
    entries.push({ account: "TDS Payable A/c", debit: 0, credit: tdsAmount });
  } else {
    entries.push({ account: ledgerDebitAccount, debit: paymentAmount, credit: 0 });
  }

  if (bankCharges > 0 && form.paymentType !== "Bank Charges") {
    entries.push({ account: "Bank Charges A/c", debit: bankCharges, credit: 0 });
  }
  entries.push({ account: ledgerCreditAccount, debit: 0, credit: totalAmountPaid });

  return {
    paymentAmount,
    tdsAmount,
    gstAmount,
    bankCharges,
    totalAmountPaid,
    vendorPayableReduction,
    vendorBalancePayable,
    vendorPaymentStatus,
    advanceUnadjusted,
    ledgerDebitAccount,
    ledgerCreditAccount,
    ledgerCreditAmount: totalAmountPaid,
    entries,
  };
}

function voucherFromForm(form: PaymentFormState, calculation: PaymentCalculation, existing?: PaymentVoucher): PaymentVoucher {
  const now = new Date().toISOString();
  const vendorPayment: VendorPaymentDetails = {
    vendorName: form.vendorPayment.vendorName.trim() || form.partyName.trim(),
    vendorBillNumber: form.vendorPayment.vendorBillNumber.trim() || form.referenceBillNumber.trim(),
    billDate: form.vendorPayment.billDate,
    dueDate: form.vendorPayment.dueDate,
    billAmount: toNumber(form.vendorPayment.billAmount),
    previousPaidAmount: toNumber(form.vendorPayment.previousPaidAmount),
    outstandingPayable: toNumber(form.vendorPayment.outstandingPayable),
    currentPaymentAmount: form.paymentType === "Vendor Payment" ? toNumber(form.vendorPayment.currentPaymentAmount) || calculation.paymentAmount : 0,
    balancePayable: form.paymentType === "Vendor Payment" ? calculation.vendorBalancePayable : 0,
    paymentStatus: form.paymentType === "Vendor Payment" ? calculation.vendorPaymentStatus : "Paid",
    source: form.vendorPayment.source,
  };
  const statutory: StatutoryDetails = {
    gstPeriod: form.statutory.gstPeriod,
    gstChallanNumber: form.statutory.gstChallanNumber.trim(),
    gstPaymentDate: form.statutory.gstPaymentDate,
    cgstPaid: toNumber(form.statutory.cgstPaid),
    sgstPaid: toNumber(form.statutory.sgstPaid),
    igstPaid: toNumber(form.statutory.igstPaid),
    cessPaid: toNumber(form.statutory.cessPaid),
    gstInterest: toNumber(form.statutory.gstInterest),
    gstLateFee: toNumber(form.statutory.gstLateFee),
    gstPenalty: toNumber(form.statutory.gstPenalty),
    tdsPeriod: form.statutory.tdsPeriod,
    tdsSection: form.statutory.tdsSection,
    tdsChallanNumber: form.statutory.tdsChallanNumber.trim(),
    bsrCode: form.statutory.bsrCode.trim(),
    challanSerialNumber: form.statutory.challanSerialNumber.trim(),
    tdsAmount: toNumber(form.statutory.tdsAmount),
    tdsInterest: toNumber(form.statutory.tdsInterest),
    tdsLateFee: toNumber(form.statutory.tdsLateFee),
  };
  const advanceAmount = toNumber(form.advance.advanceAmount);
  const adjustedAmount = toNumber(form.advance.adjustedAmount);
  const advance: AdvanceDetails = {
    vendorName: form.advance.vendorName.trim() || form.partyName.trim(),
    advanceDate: form.advance.advanceDate,
    advanceAmount,
    purpose: form.advance.purpose.trim(),
    expectedBillDate: form.advance.expectedBillDate,
    balanceAdvanceAvailable: advanceAmount,
    adjustedAmount,
    unadjustedAdvance: Math.max(0, advanceAmount - adjustedAmount),
  };
  const refund: RefundDetails = {
    customerName: form.refund.customerName.trim() || form.partyName.trim(),
    refundReason: form.refund.refundReason.trim(),
    relatedInvoiceNumber: form.refund.relatedInvoiceNumber.trim(),
    refundAmount: toNumber(form.refund.refundAmount),
    transactionReference: form.refund.transactionReference.trim() || form.transactionReference.trim(),
    refundDate: form.refund.refundDate || form.paymentDate,
  };

  return {
    id: existing?.id || createClientId("payment-voucher"),
    voucherNumber: form.voucherNumber.trim(),
    voucherDate: form.voucherDate,
    paymentType: (form.paymentType || "Other Payment") as PaymentType,
    partyType: form.partyType,
    partyName: form.partyName.trim(),
    partyGstinPan: form.partyGstinPan.trim().toUpperCase(),
    referenceBillNumber: form.referenceBillNumber.trim(),
    referenceVoucherNumber: form.referenceVoucherNumber.trim(),
    paymentAgainst: form.paymentAgainst,
    description: form.description.trim(),
    paymentAmount: calculation.paymentAmount,
    tdsAmount: calculation.tdsAmount,
    gstAmount: calculation.gstAmount,
    bankCharges: calculation.bankCharges,
    totalAmountPaid: calculation.totalAmountPaid,
    paymentMode: form.paymentMode,
    paidFromAccount: form.paidFromAccount,
    bankName: form.bankName.trim(),
    accountNumber: form.accountNumber.trim(),
    transactionReference: form.transactionReference.trim(),
    chequeNumber: form.chequeNumber.trim(),
    chequeDate: form.chequeDate,
    paymentDate: form.paymentDate,
    remarks: form.remarks.trim(),
    status: form.paymentType === "Vendor Payment" ? calculation.vendorPaymentStatus : "Paid",
    vendorPayment,
    statutory,
    advance,
    refund,
    attachments: form.attachments,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function buildReportPreview(config: ReportConfig, vouchers: PaymentVoucher[], ledgerRows: LedgerImpactRow[], payableBills: PayableBill[]): ReportPreview {
  const baseRows = vouchers.map((row) => ({
    id: row.id,
    date: row.paymentDate,
    partyName: row.partyName,
    paymentType: row.paymentType,
    paymentMode: row.paymentMode,
    account: row.paidFromAccount,
    values: [
      formatDateForTable(row.voucherDate),
      row.voucherNumber,
      row.paymentType,
      row.partyName,
      row.referenceBillNumber,
      formatCurrency(row.totalAmountPaid),
      row.paymentMode,
      row.paidFromAccount,
      row.transactionReference,
      formatDateForTable(row.paymentDate),
      row.status,
    ],
  }));

  if (config.key === "vendor-wise-payment") {
    const vendors = uniqueSorted(vouchers.filter((row) => row.paymentType === "Vendor Payment").map((row) => row.partyName));
    return {
      ...config,
      headers: ["Vendor Name", "Payment Count", "Total Paid", "Outstanding Payable", "Last Payment Date"],
      rows: vendors.map((vendor) => {
        const vendorRows = vouchers.filter((row) => row.paymentType === "Vendor Payment" && row.partyName === vendor);
        const payable = payableBills.filter((bill) => bill.partyName === vendor).reduce((sum, bill) => sum + bill.outstandingPayable, 0);
        const sortedDates = vendorRows.map((row) => row.paymentDate).sort();
        const lastDate = sortedDates[sortedDates.length - 1] || "";
        return {
          id: vendor,
          date: lastDate,
          partyName: vendor,
          paymentType: "Vendor Payment",
          paymentMode: "",
          account: "",
          values: [vendor, String(vendorRows.length), formatCurrency(vendorRows.reduce((sum, row) => sum + row.totalAmountPaid, 0)), formatCurrency(payable), formatDateForTable(lastDate)],
        };
      }),
      emptyMessage: "No vendor payment rows are available.",
    };
  }

  if (config.key === "expense-payment-report") {
    const rows = vouchers.filter((row) => ["Expense Payment", "Bank Charges", "Cash Expense"].includes(row.paymentType));
    return {
      ...config,
      headers: ["Payment Date", "Voucher Number", "Expense / Description", "Party Name", "Amount", "Mode", "Paid From", "Reference"],
      rows: rows.map((row) => ({
        id: row.id,
        date: row.paymentDate,
        partyName: row.partyName,
        paymentType: row.paymentType,
        paymentMode: row.paymentMode,
        account: row.paidFromAccount,
        values: [formatDateForTable(row.paymentDate), row.voucherNumber, row.description || row.paymentType, row.partyName, formatCurrency(row.totalAmountPaid), row.paymentMode, row.paidFromAccount, row.transactionReference],
      })),
      emptyMessage: "No expense payment rows are available.",
    };
  }

  if (config.key === "gst-payment-report") {
    const rows = vouchers.filter((row) => row.paymentType === "GST Payment");
    return {
      ...config,
      headers: ["GST Period", "Challan / CPIN", "Payment Date", "CGST", "SGST", "IGST", "Cess", "Interest", "Late Fee", "Penalty", "Total Paid"],
      rows: rows.map((row) => ({
        id: row.id,
        date: row.paymentDate,
        partyName: row.partyName,
        paymentType: row.paymentType,
        paymentMode: row.paymentMode,
        account: row.paidFromAccount,
        values: [row.statutory.gstPeriod, row.statutory.gstChallanNumber, formatDateForTable(row.paymentDate), formatCurrency(row.statutory.cgstPaid), formatCurrency(row.statutory.sgstPaid), formatCurrency(row.statutory.igstPaid), formatCurrency(row.statutory.cessPaid), formatCurrency(row.statutory.gstInterest), formatCurrency(row.statutory.gstLateFee), formatCurrency(row.statutory.gstPenalty), formatCurrency(row.totalAmountPaid)],
      })),
      emptyMessage: "No GST payment rows are available.",
    };
  }

  if (config.key === "tds-payment-report") {
    const rows = vouchers.filter((row) => row.paymentType === "TDS Payment");
    return {
      ...config,
      headers: ["TDS Period", "Section", "Challan Number", "BSR Code", "Serial Number", "TDS Amount", "Interest", "Late Fee", "Total Paid", "Paid From"],
      rows: rows.map((row) => ({
        id: row.id,
        date: row.paymentDate,
        partyName: row.partyName,
        paymentType: row.paymentType,
        paymentMode: row.paymentMode,
        account: row.paidFromAccount,
        values: [row.statutory.tdsPeriod, row.statutory.tdsSection, row.statutory.tdsChallanNumber, row.statutory.bsrCode, row.statutory.challanSerialNumber, formatCurrency(row.statutory.tdsAmount), formatCurrency(row.statutory.tdsInterest), formatCurrency(row.statutory.tdsLateFee), formatCurrency(row.totalAmountPaid), row.paidFromAccount],
      })),
      emptyMessage: "No TDS payment rows are available.",
    };
  }

  if (config.key === "advance-payment-report") {
    const rows = vouchers.filter((row) => row.paymentType === "Advance Payment");
    return {
      ...config,
      headers: ["Advance Date", "Vendor Name", "Purpose", "Expected Bill Date", "Advance Amount", "Adjusted Amount", "Unadjusted Advance", "Mode"],
      rows: rows.map((row) => ({
        id: row.id,
        date: row.advance.advanceDate || row.paymentDate,
        partyName: row.partyName,
        paymentType: row.paymentType,
        paymentMode: row.paymentMode,
        account: row.paidFromAccount,
        values: [formatDateForTable(row.advance.advanceDate || row.paymentDate), row.advance.vendorName, row.advance.purpose, formatDateForTable(row.advance.expectedBillDate), formatCurrency(row.advance.advanceAmount), formatCurrency(row.advance.adjustedAmount), formatCurrency(row.advance.unadjustedAdvance), row.paymentMode],
      })),
      emptyMessage: "No advance payments are available.",
    };
  }

  if (config.key === "bank-wise-payment-report") {
    const bankRows = ledgerRows.filter((row) => row.account !== "Cash Account A/c");
    return {
      ...config,
      headers: ["Payment Date", "Voucher Number", "Bank / Card Account", "Payment Mode", "Reference", "Credit Amount"],
      rows: bankRows.map((row) => ({
        id: row.id,
        date: row.date,
        partyName: "",
        paymentType: "",
        paymentMode: row.mode,
        account: row.account,
        values: [formatDateForTable(row.date), row.voucherNumber, row.account, row.mode, row.reference, formatCurrency(row.credit)],
      })),
      emptyMessage: "No bank or card ledger payment rows are available.",
    };
  }

  if (config.key === "cash-payment-report") {
    const cashRows = ledgerRows.filter((row) => row.account === "Cash Account A/c");
    return {
      ...config,
      headers: ["Payment Date", "Voucher Number", "Payment Mode", "Reference", "Cash Credit"],
      rows: cashRows.map((row) => ({
        id: row.id,
        date: row.date,
        partyName: "",
        paymentType: "",
        paymentMode: row.mode,
        account: row.account,
        values: [formatDateForTable(row.date), row.voucherNumber, row.mode, row.reference, formatCurrency(row.credit)],
      })),
      emptyMessage: "No cash payment rows are available.",
    };
  }

  if (config.key === "payment-mode-wise-report") {
    return {
      ...config,
      headers: ["Payment Mode", "Voucher Count", "Total Paid"],
      rows: paymentModes.map((mode) => {
        const rows = vouchers.filter((row) => row.paymentMode === mode);
        return {
          id: mode,
          date: "",
          partyName: "",
          paymentType: "",
          paymentMode: mode,
          account: "",
          values: [mode, String(rows.length), formatCurrency(rows.reduce((sum, row) => sum + row.totalAmountPaid, 0))],
        };
      }),
      emptyMessage: "No payment mode rows are available.",
    };
  }

  if (config.key === "monthly-payment-report") {
    const grouped = new Map<string, { count: number; total: number; bank: number; cash: number }>();
    for (const row of vouchers) {
      const key = monthKey(row.paymentDate || row.voucherDate);
      const current = grouped.get(key) || { count: 0, total: 0, bank: 0, cash: 0 };
      current.count += 1;
      current.total += row.totalAmountPaid;
      if (row.paymentMode === "Cash" || row.paidFromAccount === "Cash Account") current.cash += row.totalAmountPaid;
      else current.bank += row.totalAmountPaid;
      grouped.set(key, current);
    }
    return {
      ...config,
      headers: ["Month", "Voucher Count", "Total Payments", "Bank / Card Payments", "Cash Payments"],
      rows: Array.from(grouped.entries()).sort(([a], [b]) => b.localeCompare(a)).map(([key, row]) => ({
        id: key,
        date: key === "No date" ? "" : `${key}-01`,
        partyName: "",
        paymentType: "",
        paymentMode: "",
        account: "",
        values: [monthLabel(key), String(row.count), formatCurrency(row.total), formatCurrency(row.bank), formatCurrency(row.cash)],
      })),
      emptyMessage: "No monthly payment activity is available.",
    };
  }

  return {
    ...config,
    headers: ["Voucher Date", "Voucher Number", "Payment Type", "Party Name", "Reference Bill / Invoice", "Payment Amount", "Payment Mode", "Paid From Account", "Transaction Reference", "Payment Date", "Status"],
    rows: baseRows,
    emptyMessage: "No payment vouchers are available.",
  };
}

function ActionButton({ icon: Icon, label, variant = "secondary", onClick, disabled = false }: { icon: LucideIcon; label: string; variant?: "primary" | "secondary"; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors cursor-pointer",
        variant === "primary" ? "bg-slate-900 text-white hover:bg-slate-800" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900",
        disabled && "cursor-not-allowed opacity-50"
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function IconButton({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900" aria-label={label} title={label}>
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
          <p className="mt-2 break-words text-lg font-bold text-slate-900">{value}</p>
        </div>
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
          <Icon className="h-4 w-4" />
        </div>
      </div>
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

function EmptyState({ title = "No payment data available", message }: { title?: string; message: string }) {
  return (
    <div className="flex min-h-[150px] flex-col items-center justify-center p-6 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        <Table2 className="h-4 w-4" />
      </div>
      <p className="mt-3 text-sm font-semibold text-slate-700">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-slate-500">{message}</p>
    </div>
  );
}

function StatusPill({ status }: { status: PaymentStatus }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
        status === "Paid" && "bg-emerald-50 text-emerald-700",
        status === "Partly Paid" && "bg-blue-50 text-blue-700",
        status === "Unpaid" && "bg-amber-50 text-amber-700",
        status === "Overdue" && "bg-rose-50 text-rose-700"
      )}
    >
      {status}
    </span>
  );
}

function FormField({ label, value, onChange, type = "text", required = false, readOnly = false }: { label: string; value?: string; onChange?: (value: string) => void; type?: string; required?: boolean; readOnly?: boolean }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        required={required}
        readOnly={readOnly}
        className={cn(
          "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200",
          readOnly && "cursor-not-allowed bg-slate-100 text-slate-600 focus:border-slate-200 focus:bg-slate-100 focus:ring-0"
        )}
      />
    </label>
  );
}

function TextAreaField({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <textarea value={value} onChange={(event) => onChange(event.target.value)} required={required} rows={3} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200" />
    </label>
  );
}

function SelectField({ label, value, onChange, options, required = false, includePlaceholder = true, disabled = false }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; required?: boolean; includePlaceholder?: boolean; disabled?: boolean }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        disabled={disabled}
        className={cn(
          "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200",
          disabled && "cursor-not-allowed bg-slate-100 text-slate-500"
        )}
      >
        {includePlaceholder ? <option value="">Select</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SearchableSelectField({ label, value, onChange, options, required = false }: { label: string; value: string; onChange: (value: string) => void; options: string[]; required?: boolean }) {
  const listId = `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-options`;
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <input list={listId} value={value} onChange={(event) => onChange(event.target.value)} required={required} className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200" />
      <datalist id={listId}>
        {options.map((option, index) => (
          <option key={`${option}-${index}`} value={option} />
        ))}
      </datalist>
    </label>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-[10px] font-semibold uppercase text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-slate-900">{value || "-"}</p>
    </div>
  );
}

function ActionDialog({ title, subtitle, children, onClose }: { title: string; subtitle: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/35 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-6xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" aria-label="Close dialog">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[72vh] overflow-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function FormSection({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
          <Icon className="h-3.5 w-3.5" />
        </div>
        <h3 className="text-xs font-bold text-slate-900">{title}</h3>
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

function DataTable<T extends { id: string }>({
  title,
  rows,
  columns,
  emptyMessage,
  dateAccessor,
  partyAccessor,
  typeAccessor,
  modeAccessor,
  accountAccessor,
  suggestedParties = [],
  suggestedTypes = [],
  suggestedModes = [],
  suggestedAccounts = [],
  onExportExcel,
  onExportPdf,
  minWidth = "1180px",
}: {
  title: string;
  rows: T[];
  columns: TableColumn<T>[];
  emptyMessage: string;
  dateAccessor?: (row: T) => string;
  partyAccessor?: (row: T) => string;
  typeAccessor?: (row: T) => string;
  modeAccessor?: (row: T) => string;
  accountAccessor?: (row: T) => string;
  suggestedParties?: string[];
  suggestedTypes?: string[];
  suggestedModes?: string[];
  suggestedAccounts?: string[];
  onExportExcel?: () => void;
  onExportPdf?: () => void;
  minWidth?: string;
}) {
  const [query, setQuery] = useState("");
  const [party, setParty] = useState("all");
  const [type, setType] = useState("all");
  const [mode, setMode] = useState("all");
  const [account, setAccount] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 5;

  const partyOptions = useMemo(() => uniqueSorted([...suggestedParties, ...rows.map((row) => partyAccessor?.(row) || "")]), [partyAccessor, rows, suggestedParties]);
  const typeOptions = useMemo(() => uniqueSorted([...suggestedTypes, ...rows.map((row) => typeAccessor?.(row) || "")]), [rows, suggestedTypes, typeAccessor]);
  const modeOptions = useMemo(() => uniqueSorted([...suggestedModes, ...rows.map((row) => modeAccessor?.(row) || "")]), [modeAccessor, rows, suggestedModes]);
  const accountOptions = useMemo(() => uniqueSorted([...suggestedAccounts, ...rows.map((row) => accountAccessor?.(row) || "")]), [accountAccessor, rows, suggestedAccounts]);

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return rows.filter((row) => {
      const rowDate = dateAccessor ? parseDateValue(dateAccessor(row)) : null;
      return (
        (!normalizedQuery || rowText(row).toLowerCase().includes(normalizedQuery)) &&
        (party === "all" || partyAccessor?.(row) === party) &&
        (type === "all" || typeAccessor?.(row) === type) &&
        (mode === "all" || modeAccessor?.(row) === mode) &&
        (account === "all" || accountAccessor?.(row) === account) &&
        (!dateAccessor || from === null || (rowDate !== null && rowDate >= from)) &&
        (!dateAccessor || to === null || (rowDate !== null && rowDate <= to))
      );
    });
  }, [account, accountAccessor, dateAccessor, fromDate, mode, modeAccessor, party, partyAccessor, query, rows, toDate, type, typeAccessor]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filteredRows.slice(start, start + pageSize);

  function resetPage(callback: () => void) {
    callback();
    setPage(1);
  }

  return (
    <div>
      <div className="flex flex-col gap-2 px-4 py-3 xl:flex-row xl:items-center">
        <div className="relative xl:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(event) => resetPage(() => setQuery(event.target.value))} placeholder={`Search ${title.toLowerCase()}`} className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200" />
        </div>
        {typeAccessor ? (
          <select value={type} onChange={(event) => resetPage(() => setType(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-48" aria-label={`${title} payment type filter`}>
            <option value="all">All payment types</option>
            {typeOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {partyAccessor ? (
          <select value={party} onChange={(event) => resetPage(() => setParty(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-48" aria-label={`${title} party filter`}>
            <option value="all">All parties</option>
            {partyOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {modeAccessor ? (
          <select value={mode} onChange={(event) => resetPage(() => setMode(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-44" aria-label={`${title} payment mode filter`}>
            <option value="all">All modes</option>
            {modeOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {accountAccessor ? (
          <select value={account} onChange={(event) => resetPage(() => setAccount(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-48" aria-label={`${title} paid from account filter`}>
            <option value="all">All accounts</option>
            {accountOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {dateAccessor ? (
          <div className="grid gap-2 sm:grid-cols-2 xl:w-[300px]">
            <input type="date" aria-label={`${title} from date`} value={fromDate} onChange={(event) => resetPage(() => setFromDate(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" />
            <input type="date" aria-label={`${title} to date`} value={toDate} onChange={(event) => resetPage(() => setToDate(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" />
          </div>
        ) : null}
        <div className="flex gap-2 xl:ml-auto">
          <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={onExportExcel} />
          <ActionButton icon={FileDown} label="Export PDF" onClick={onExportPdf} />
        </div>
      </div>

      {pageRows.length === 0 ? (
        <EmptyState message={emptyMessage} />
      ) : (
        <>
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="w-full text-xs" style={{ minWidth }}>
              <thead>
                <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                  {columns.map((column) => <th key={column.key} className={cn("px-3 py-2.5", column.className)}>{column.header}</th>)}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition-colors hover:bg-slate-50">
                    {columns.map((column) => <td key={column.key} className={cn("px-3 py-3 align-top", column.className)}>{column.render(row)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
            <span>Showing {start + 1}-{Math.min(start + pageRows.length, filteredRows.length)} of {filteredRows.length}</span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={safePage === 1} className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <span className="px-2 text-slate-600">{safePage} / {pageCount}</span>
              <button type="button" onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={safePage === pageCount} className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function AttachmentList({ attachments, onAttach, onRemove, onView, onDownload }: { attachments: PaymentAttachment[]; onAttach?: (files: FileList | null) => void; onRemove?: (id: string) => void; onView?: (attachment: PaymentAttachment) => void; onDownload?: (attachment: PaymentAttachment) => void }) {
  return (
    <div className="space-y-3">
      {onAttach ? (
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition hover:bg-slate-100">
          <Paperclip className="h-5 w-5 text-slate-500" />
          <span className="mt-2 text-xs font-semibold text-slate-700">Attach File</span>
          <span className="mt-1 text-[11px] text-slate-500">Payment receipt, bank advice, UPI screenshot, cheque copy, challan copy, approval copy, vendor receipt, PDF, image, Excel, or Word</span>
          <input
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.docx,.doc,application/pdf,image/jpeg,image/png,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(event) => onAttach(event.target.files)}
            className="sr-only"
          />
        </label>
      ) : null}
      {attachments.length ? (
        <div className="space-y-2">
          {attachments.map((attachment) => (
            <div key={attachment.id} className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 lg:flex-row lg:items-center">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-slate-900">{attachment.name}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {fileTypeLabel(attachment)} / {formatFileSize(attachment.size)} / Uploaded {formatDateForTable(attachment.uploadedAt.slice(0, 10))}
                </p>
              </div>
              <div className="flex gap-1.5">
                <IconButton icon={Eye} label={`View ${attachment.name}`} onClick={() => onView?.(attachment)} />
                <IconButton icon={Download} label={`Download ${attachment.name}`} onClick={() => onDownload?.(attachment)} />
                {onRemove ? <IconButton icon={Trash2} label={`Delete ${attachment.name}`} onClick={() => onRemove(attachment.id)} /> : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">No supporting file attached.</p>
      )}
    </div>
  );
}

function CalculationSummary({ calculation }: { calculation: PaymentCalculation }) {
  const rows = [
    ["Payment Amount", calculation.paymentAmount],
    ["TDS Amount", calculation.tdsAmount],
    ["GST Amount", calculation.gstAmount],
    ["Bank Charges", calculation.bankCharges],
    ["Total Amount Paid", calculation.totalAmountPaid],
    ["Balance Payable", calculation.vendorBalancePayable],
    ["Unadjusted Advance", calculation.advanceUnadjusted],
  ];
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={String(label)} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="text-xs text-slate-500">{label}</span>
          <span className="text-xs font-bold text-slate-900">{formatCurrency(Number(value))}</span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <span className="text-xs text-slate-500">Payment Status</span>
        <StatusPill status={calculation.vendorPaymentStatus} />
      </div>
    </div>
  );
}

function AccountingEntryPreview({ calculation }: { calculation: PaymentCalculation }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100">
      {calculation.entries.map((entry, index) => (
        <div key={`${entry.account}-${index}`} className="grid grid-cols-[1fr_110px_110px] gap-3 border-b border-white/10 py-1.5 last:border-0">
          <span>{entry.debit > 0 ? `${entry.account} Dr` : `To ${entry.account}`}</span>
          <span className="text-right font-semibold">{entry.debit > 0 ? formatCurrency(entry.debit) : "-"}</span>
          <span className="text-right font-semibold">{entry.credit > 0 ? formatCurrency(entry.credit) : "-"}</span>
        </div>
      ))}
    </div>
  );
}

function LedgerImpactPreview({ calculation, form }: { calculation: PaymentCalculation; form: PaymentFormState }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <DetailRow label="Ledger Credited" value={calculation.ledgerCreditAccount} />
      <DetailRow label="Credit Amount" value={formatCurrency(calculation.ledgerCreditAmount)} />
      <DetailRow label="Payment Mode" value={form.paymentMode || "-"} />
      <DetailRow label="Transaction Reference" value={form.transactionReference || form.chequeNumber || "-"} />
    </div>
  );
}

function OutstandingBillPicker({ bills, onSelect }: { bills: PayableBill[]; onSelect: (bill: PayableBill) => void }) {
  return (
    <div className="space-y-2">
      {bills.length ? (
        bills.slice(0, 6).map((bill) => (
          <button key={`${bill.source}-${bill.id}`} type="button" onClick={() => onSelect(bill)} className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-slate-300 hover:bg-white">
            <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-xs font-bold text-slate-900">{bill.billNumber} / {bill.partyName}</p>
                <p className="mt-1 text-[11px] text-slate-500">{bill.source} bill / Due {formatDateForTable(bill.dueDate)} / {bill.status}</p>
              </div>
              <div className="text-left md:text-right">
                <p className="text-xs font-bold text-slate-900">{formatCurrency(bill.outstandingPayable)}</p>
                <p className="text-[11px] text-slate-500">Outstanding</p>
              </div>
            </div>
          </button>
        ))
      ) : (
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">No outstanding bills found for the selected party.</p>
      )}
    </div>
  );
}

function ReportDialog({
  report,
  parties,
  paymentTypesList,
  modes,
  accounts,
  onClose,
  onExportExcel,
  onExportPdf,
  onPrint,
}: {
  report: ReportPreview;
  parties: string[];
  paymentTypesList: string[];
  modes: string[];
  accounts: string[];
  onClose: () => void;
  onExportExcel: (rows: ReportRow[]) => void;
  onExportPdf: (rows: ReportRow[]) => void;
  onPrint: (rows: ReportRow[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [party, setParty] = useState("all");
  const [paymentType, setPaymentType] = useState("all");
  const [mode, setMode] = useState("all");
  const [account, setAccount] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return report.rows.filter((row) => {
      const rowDate = parseDateValue(row.date);
      return (
        (!normalizedQuery || row.values.join(" ").toLowerCase().includes(normalizedQuery)) &&
        (party === "all" || row.partyName === party) &&
        (paymentType === "all" || row.paymentType === paymentType) &&
        (mode === "all" || row.paymentMode === mode) &&
        (account === "all" || row.account === account) &&
        (from === null || (rowDate !== null && rowDate >= from)) &&
        (to === null || (rowDate !== null && rowDate <= to))
      );
    });
  }, [account, fromDate, mode, party, paymentType, query, report.rows, toDate]);

  return (
    <ActionDialog title={report.title} subtitle={report.description} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-2 md:grid-cols-3 xl:grid-cols-6">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search report" className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" />
          </div>
          <select value={party} onChange={(event) => setParty(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report party filter">
            <option value="all">All parties</option>
            {parties.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select value={paymentType} onChange={(event) => setPaymentType(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report payment type filter">
            <option value="all">All types</option>
            {paymentTypesList.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select value={mode} onChange={(event) => setMode(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report payment mode filter">
            <option value="all">All modes</option>
            {modes.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select value={account} onChange={(event) => setAccount(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report account filter">
            <option value="all">All accounts</option>
            {accounts.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <div className="grid gap-2 sm:grid-cols-2 xl:col-span-1">
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report from date" />
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report to date" />
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => onExportExcel(filteredRows)} />
          <ActionButton icon={FileDown} label="Export PDF" onClick={() => onExportPdf(filteredRows)} />
          <ActionButton icon={Printer} label="Print" onClick={() => onPrint(filteredRows)} />
        </div>
        {filteredRows.length === 0 ? (
          <EmptyState message={report.emptyMessage} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[920px] text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                  {report.headers.map((header) => <th key={header} className="px-3 py-2.5">{header}</th>)}
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100 text-slate-700">
                    {row.values.map((value, index) => <td key={`${row.id}-${index}`} className="px-3 py-3 align-top">{value || "-"}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </ActionDialog>
  );
}

export default function BooksPaymentsPage() {
  const toast = useToast();
  const [activeDialog, setActiveDialog] = useState<"voucher" | "view" | "attachments" | "report" | null>(null);
  const [vouchers, setVouchers] = useState<PaymentVoucher[]>(readStoredPaymentVouchers);
  const [partyMasters, setPartyMasters] = useState<PartyMaster[]>(readPartyMasters);
  const [basePayableBills, setBasePayableBills] = useState<PayableBill[]>(readBasePayableBills);
  const [paymentForm, setPaymentForm] = useState<PaymentFormState>(() => createEmptyPaymentForm());
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("payment-register");
  const [formErrors, setFormErrors] = useState<string[]>([]);

  const selectedVoucher = useMemo(() => vouchers.find((row) => row.id === selectedVoucherId) || null, [selectedVoucherId, vouchers]);
  const payableBills = useMemo(() => derivePayableBills(basePayableBills, vouchers), [basePayableBills, vouchers]);
  const formPayableBills = useMemo(() => derivePayableBills(basePayableBills, vouchers, editingVoucherId), [basePayableBills, editingVoucherId, vouchers]);
  const paymentCalculation = useMemo(() => calculatePayment(paymentForm), [paymentForm]);
  const ledgerRows = useMemo<LedgerImpactRow[]>(() => vouchers.map((voucher) => {
    const calculation = calculatePayment(formFromVoucher(voucher));
    return {
      id: voucher.id,
      date: voucher.paymentDate,
      voucherNumber: voucher.voucherNumber,
      account: calculation.ledgerCreditAccount,
      mode: voucher.paymentMode,
      reference: voucher.transactionReference || voucher.chequeNumber,
      credit: calculation.ledgerCreditAmount,
    };
  }), [vouchers]);
  const selectedReport = useMemo(() => reportConfigs.find((row) => row.key === selectedReportKey) || reportConfigs[0], [selectedReportKey]);
  const reportPreview = useMemo(() => buildReportPreview(selectedReport, vouchers, ledgerRows, payableBills), [ledgerRows, payableBills, selectedReport, vouchers]);
  const partyOptions = useMemo(() => uniqueSorted([...partyMasters.map((row) => `${row.name} - ${row.gstin || row.pan || "No GSTIN/PAN"}`), ...vouchers.map((row) => row.partyName), ...payableBills.map((row) => row.partyName)]), [partyMasters, payableBills, vouchers]);
  const partyNames = useMemo(() => uniqueSorted([...partyMasters.map((row) => row.name), ...vouchers.map((row) => row.partyName), ...payableBills.map((row) => row.partyName)]), [partyMasters, payableBills, vouchers]);
  const bankNameOptions = useMemo(() => uniqueSorted([...defaultBankNames, ...partyMasters.map((row) => row.bankName), ...vouchers.map((row) => row.bankName)]), [partyMasters, vouchers]);
  const accountOptions = useMemo(() => uniqueSorted([...defaultAccountNumbers, ...partyMasters.map((row) => row.accountNumber), ...vouchers.map((row) => row.accountNumber)]), [partyMasters, vouchers]);
  const outstandingForSelectedParty = useMemo(() => formPayableBills.filter((bill) => bill.outstandingPayable > 0 && (!paymentForm.partyName || bill.partyName === paymentForm.partyName || bill.partyName === paymentForm.vendorPayment.vendorName)), [formPayableBills, paymentForm.partyName, paymentForm.vendorPayment.vendorName]);

  const totals = useMemo(() => {
    const totalPayments = vouchers.reduce((sum, row) => sum + row.totalAmountPaid, 0);
    const sumByType = (type: PaymentType) => vouchers.filter((row) => row.paymentType === type).reduce((sum, row) => sum + row.totalAmountPaid, 0);
    const bankPayments = vouchers.filter((row) => row.paymentMode !== "Cash" && row.paidFromAccount !== "Cash Account").reduce((sum, row) => sum + row.totalAmountPaid, 0);
    const cashPayments = vouchers.filter((row) => row.paymentMode === "Cash" || row.paidFromAccount === "Cash Account").reduce((sum, row) => sum + row.totalAmountPaid, 0);
    const pendingPayables = payableBills.reduce((sum, row) => sum + row.outstandingPayable, 0);
    return {
      totalPayments,
      vendorPayments: sumByType("Vendor Payment"),
      expensePayments: sumByType("Expense Payment") + sumByType("Bank Charges") + sumByType("Cash Expense"),
      gstPayments: sumByType("GST Payment"),
      tdsPayments: sumByType("TDS Payment"),
      advancePayments: sumByType("Advance Payment"),
      refundsToCustomers: sumByType("Refund to Customer"),
      bankPayments,
      cashPayments,
      pendingPayables,
      voucherCount: vouchers.length,
    };
  }, [payableBills, vouchers]);

  useEffect(() => {
    writeStoredPaymentVouchers(vouchers);
  }, [vouchers]);

  useEffect(() => {
    const reloadMasters = () => {
      setPartyMasters(readPartyMasters());
      setBasePayableBills(readBasePayableBills());
      setVouchers(readStoredPaymentVouchers());
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, reloadMasters);
    window.addEventListener(SELECTED_BOOK_EVENT, reloadMasters);
    window.addEventListener("storage", reloadMasters);
    window.addEventListener("focus", reloadMasters);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, reloadMasters);
      window.removeEventListener(SELECTED_BOOK_EVENT, reloadMasters);
      window.removeEventListener("storage", reloadMasters);
      window.removeEventListener("focus", reloadMasters);
    };
  }, []);

  function updatePaymentForm<K extends keyof PaymentFormState>(key: K, value: PaymentFormState[K]) {
    setPaymentForm((current) => ({ ...current, [key]: value }));
  }

  function updateVendorPayment<K extends keyof VendorPaymentFormState>(key: K, value: VendorPaymentFormState[K]) {
    setPaymentForm((current) => ({ ...current, vendorPayment: { ...current.vendorPayment, [key]: value } }));
  }

  function updateStatutory<K extends keyof StatutoryFormState>(key: K, value: StatutoryFormState[K]) {
    setPaymentForm((current) => ({ ...current, statutory: { ...current.statutory, [key]: value } }));
  }

  function updateAdvance<K extends keyof AdvanceFormState>(key: K, value: AdvanceFormState[K]) {
    setPaymentForm((current) => ({ ...current, advance: { ...current.advance, [key]: value } }));
  }

  function updateRefund<K extends keyof RefundFormState>(key: K, value: RefundFormState[K]) {
    setPaymentForm((current) => ({ ...current, refund: { ...current.refund, [key]: value } }));
  }

  function applyPaymentType(value: string) {
    const paymentType = paymentTypes.includes(value as PaymentType) ? (value as PaymentType) : "";
    const nextPartyType: PartyType | "" =
      paymentType === "Vendor Payment" || paymentType === "Advance Payment" ? "Vendor" :
      paymentType === "Refund to Customer" ? "Customer" :
      paymentType === "GST Payment" || paymentType === "TDS Payment" ? "Government" :
      paymentType === "Bank Charges" || paymentType === "Loan Repayment" ? "Bank" :
      paymentType === "Expense Payment" || paymentType === "Cash Expense" ? "Other" :
      "";
    const nextPaymentAgainst: PaymentAgainst | "" =
      paymentType === "Vendor Payment" ? "Bill" :
      paymentType === "Advance Payment" ? "Advance" :
      paymentType === "GST Payment" || paymentType === "TDS Payment" ? "Statutory Payment" :
      paymentType === "Refund to Customer" ? "Refund" :
      paymentType === "Loan Repayment" ? "Loan" :
      paymentType === "Expense Payment" || paymentType === "Cash Expense" || paymentType === "Bank Charges" ? "Expense" :
      "";
    setPaymentForm((current) => ({
      ...current,
      paymentType,
      partyType: current.partyType || nextPartyType,
      paymentAgainst: nextPaymentAgainst || current.paymentAgainst,
      partyName: paymentType === "GST Payment" || paymentType === "TDS Payment" ? "Government" : current.partyName,
      paymentMode: paymentType === "Cash Expense" ? "Cash" : current.paymentMode,
      paidFromAccount: paymentType === "Cash Expense" ? "Cash Account" : current.paidFromAccount,
    }));
  }

  function applyPartySelection(value: string) {
    const normalized = value.trim().toLowerCase();
    const party = partyMasters.find((row) => {
      const label = `${row.name} - ${row.gstin || row.pan || "No GSTIN/PAN"}`.toLowerCase();
      return normalized === row.name.toLowerCase() || normalized === row.gstin.toLowerCase() || normalized === row.pan.toLowerCase() || normalized === label;
    });
    if (!party) {
      setPaymentForm((current) => ({
        ...current,
        partyName: value,
        vendorPayment: { ...current.vendorPayment, vendorName: current.paymentType === "Vendor Payment" || current.paymentType === "Advance Payment" ? value : current.vendorPayment.vendorName },
        advance: { ...current.advance, vendorName: current.paymentType === "Advance Payment" ? value : current.advance.vendorName },
        refund: { ...current.refund, customerName: current.paymentType === "Refund to Customer" ? value : current.refund.customerName },
      }));
      return;
    }
    setPaymentForm((current) => ({
      ...current,
      partyName: party.name,
      partyGstinPan: party.gstin || party.pan,
      bankName: current.bankName || party.bankName,
      accountNumber: current.accountNumber || party.accountNumber,
      vendorPayment: { ...current.vendorPayment, vendorName: current.paymentType === "Vendor Payment" || current.paymentType === "Advance Payment" ? party.name : current.vendorPayment.vendorName },
      advance: { ...current.advance, vendorName: current.paymentType === "Advance Payment" ? party.name : current.advance.vendorName },
    }));
  }

  function applyPayableBill(bill: PayableBill) {
    setPaymentForm((current) => ({
      ...current,
      partyName: bill.partyName,
      partyType: "Vendor",
      referenceBillNumber: bill.billNumber,
      referenceVoucherNumber: bill.voucherNumber,
      paymentAgainst: "Bill",
      paymentAmount: current.paymentAmount || String(bill.outstandingPayable),
      vendorPayment: {
        vendorName: bill.partyName,
        vendorBillNumber: bill.billNumber,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        billAmount: String(bill.billAmount),
        previousPaidAmount: String(bill.paidAmount),
        outstandingPayable: String(bill.outstandingPayable),
        currentPaymentAmount: current.vendorPayment.currentPaymentAmount || String(bill.outstandingPayable),
        source: bill.source,
      },
    }));
  }

  function applyReferenceBill(value: string) {
    const bill = formPayableBills.find((row) => row.billNumber === value || `${row.billNumber} - ${row.partyName}` === value);
    if (!bill) {
      updatePaymentForm("referenceBillNumber", value);
      updateVendorPayment("vendorBillNumber", value);
      return;
    }
    applyPayableBill(bill);
  }

  function attachPaymentFiles(files: FileList | null) {
    if (!files?.length) return;
    const next = Array.from(files).map((file) => ({
      id: createClientId("payment-attachment"),
      name: file.name,
      size: file.size,
      type: file.type,
      uploadedAt: new Date().toISOString(),
      file,
    }));
    setPaymentForm((current) => ({ ...current, attachments: [...current.attachments, ...next] }));
  }

  function removePaymentAttachment(id: string) {
    setPaymentForm((current) => ({ ...current, attachments: current.attachments.filter((attachment) => attachment.id !== id) }));
  }

  function viewAttachment(attachment: PaymentAttachment) {
    if (!attachment.file) {
      toast.info("This attachment metadata is saved. The original file object is available only during the current upload session.");
      return;
    }
    const url = URL.createObjectURL(attachment.file);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadAttachment(attachment: PaymentAttachment) {
    if (!attachment.file) {
      toast.info("This attachment does not have a downloadable file object in this browser session.");
      return;
    }
    const url = URL.createObjectURL(attachment.file);
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function validatePaymentForm(): string[] {
    const errors: string[] = [];
    const calculation = calculatePayment(paymentForm);
    if (!paymentForm.voucherNumber.trim()) errors.push("Voucher Number is mandatory.");
    if (!paymentForm.voucherDate) errors.push("Voucher Date is mandatory.");
    if (!paymentForm.paymentType) errors.push("Payment Type is mandatory.");
    if (!paymentForm.partyName.trim() && !["Bank Charges", "Cash Expense", "Other Payment"].includes(paymentForm.paymentType)) errors.push("Party Name is mandatory.");
    if (calculation.paymentAmount <= 0) errors.push("Payment Amount must be greater than 0.");
    if (!paymentForm.paidFromAccount) errors.push("Paid From Account is mandatory.");
    if (!paymentForm.paymentMode) errors.push("Payment Mode is mandatory.");
    if (!paymentForm.paymentDate) errors.push("Payment Date is mandatory.");
    if (paymentForm.paymentType === "Vendor Payment" && paymentForm.paymentAgainst !== "Advance" && calculation.vendorPayableReduction > toNumber(paymentForm.vendorPayment.outstandingPayable)) {
      errors.push("Current Payment Amount plus TDS cannot exceed Outstanding Payable unless marked as advance.");
    }
    if (paymentForm.paymentMode === "Cheque" && !paymentForm.chequeNumber.trim()) errors.push("Cheque Number is mandatory if payment mode is Cheque.");
    if (transactionReferenceRequiredModes.includes(paymentForm.paymentMode as PaymentMode) && !paymentForm.transactionReference.trim()) errors.push("Transaction Reference Number is mandatory for NEFT / RTGS / UPI / Bank Transfer.");
    if (paymentForm.paymentType === "GST Payment" && !paymentForm.statutory.gstChallanNumber.trim()) errors.push("GST Challan Number / CPIN is mandatory for GST payment.");
    if (paymentForm.paymentType === "TDS Payment" && !paymentForm.statutory.tdsChallanNumber.trim()) errors.push("TDS Challan Number is mandatory for TDS payment.");
    const duplicate = vouchers.some((row) => row.voucherNumber.toLowerCase() === paymentForm.voucherNumber.trim().toLowerCase() && row.id !== editingVoucherId);
    if (duplicate) errors.push("Payment Voucher Number already exists.");
    return errors;
  }

  function openVoucherDialog() {
    setEditingVoucherId(null);
    setSelectedVoucherId(null);
    setFormErrors([]);
    setPaymentForm(createEmptyPaymentForm(nextVoucherNumber(vouchers)));
    setActiveDialog("voucher");
  }

  function openEditVoucher(voucher: PaymentVoucher) {
    setEditingVoucherId(voucher.id);
    setSelectedVoucherId(voucher.id);
    setFormErrors([]);
    setPaymentForm(formFromVoucher(voucher));
    setActiveDialog("voucher");
  }

  function openViewVoucher(voucher?: PaymentVoucher) {
    const row = voucher || selectedVoucher || vouchers[0];
    if (!row) {
      toast.info("No payment voucher is available to view.");
      return;
    }
    setSelectedVoucherId(row.id);
    setActiveDialog("view");
  }

  function openAttachments(voucher: PaymentVoucher) {
    setSelectedVoucherId(voucher.id);
    setActiveDialog("attachments");
  }

  function upsertPaymentVoucher() {
    const errors = validatePaymentForm();
    if (errors.length) {
      setFormErrors(errors);
      toast.error(errors[0]);
      return;
    }
    const existing = editingVoucherId ? vouchers.find((row) => row.id === editingVoucherId) : undefined;
    const nextVoucher = voucherFromForm(paymentForm, paymentCalculation, existing);
    setVouchers((current) => (editingVoucherId ? current.map((row) => (row.id === editingVoucherId ? nextVoucher : row)) : [nextVoucher, ...current]));
    setSelectedVoucherId(nextVoucher.id);
    setEditingVoucherId(null);
    setFormErrors([]);
    setActiveDialog(null);
    toast.success(editingVoucherId ? "Payment voucher updated." : "Payment voucher created.");
  }

  function deleteVoucher(id: string) {
    setVouchers((current) => current.filter((row) => row.id !== id));
    setSelectedVoucherId((current) => (current === id ? null : current));
    toast.success("Payment voucher deleted.");
  }

  function exportVoucherRow(row: PaymentVoucher) {
    downloadCsv(
      "payment-voucher-row.csv",
      ["Voucher Number", "Voucher Date", "Payment Type", "Party Name", "Reference Bill", "Payment Amount", "TDS Amount", "GST Amount", "Bank Charges", "Total Amount Paid", "Payment Mode", "Paid From Account", "Transaction Reference", "Payment Date", "Status"],
      [[row.voucherNumber, row.voucherDate, row.paymentType, row.partyName, row.referenceBillNumber, String(row.paymentAmount), String(row.tdsAmount), String(row.gstAmount), String(row.bankCharges), String(row.totalAmountPaid), row.paymentMode, row.paidFromAccount, row.transactionReference, row.paymentDate, row.status]]
    );
    toast.success(`${row.voucherNumber} exported.`);
  }

  function exportRows(filename: string, headers: string[], rows: string[][], message: string) {
    downloadCsv(filename, headers, rows);
    toast.success(message);
  }

  function printVoucher(voucher: PaymentVoucher) {
    const report: ReportPreview = {
      key: "payment-register",
      title: `Payment Voucher ${voucher.voucherNumber}`,
      description: `${voucher.paymentType} / ${voucher.partyName || "-"}`,
      headers: ["Field", "Value"],
      rows: [
        { id: "voucher", date: voucher.paymentDate, partyName: voucher.partyName, paymentType: voucher.paymentType, paymentMode: voucher.paymentMode, account: voucher.paidFromAccount, values: ["Voucher Number", voucher.voucherNumber] },
        { id: "date", date: voucher.paymentDate, partyName: voucher.partyName, paymentType: voucher.paymentType, paymentMode: voucher.paymentMode, account: voucher.paidFromAccount, values: ["Payment Date", formatDateForTable(voucher.paymentDate)] },
        { id: "party", date: voucher.paymentDate, partyName: voucher.partyName, paymentType: voucher.paymentType, paymentMode: voucher.paymentMode, account: voucher.paidFromAccount, values: ["Party", voucher.partyName] },
        { id: "amount", date: voucher.paymentDate, partyName: voucher.partyName, paymentType: voucher.paymentType, paymentMode: voucher.paymentMode, account: voucher.paidFromAccount, values: ["Total Amount Paid", formatCurrency(voucher.totalAmountPaid)] },
        { id: "mode", date: voucher.paymentDate, partyName: voucher.partyName, paymentType: voucher.paymentType, paymentMode: voucher.paymentMode, account: voucher.paidFromAccount, values: ["Payment Mode", voucher.paymentMode] },
      ],
      emptyMessage: "No voucher details available.",
    };
    if (printReport(report)) toast.success(`${voucher.voucherNumber} opened for printing.`);
    else toast.error("Unable to open the print view. Please allow pop-ups and try again.");
  }

  function openReport(key: ReportKey) {
    setSelectedReportKey(key);
    setActiveDialog("report");
  }

  const registerColumns: TableColumn<PaymentVoucher>[] = [
    { key: "voucherNumber", header: "Voucher Number", render: (row) => row.voucherNumber },
    { key: "voucherDate", header: "Voucher Date", render: (row) => formatDateForTable(row.voucherDate) },
    { key: "paymentType", header: "Payment Type", render: (row) => row.paymentType },
    { key: "partyName", header: "Party Name", render: (row) => row.partyName || "-" },
    { key: "referenceBillNumber", header: "Reference Bill / Invoice", render: (row) => row.referenceBillNumber || "-" },
    { key: "paymentAmount", header: "Payment Amount", className: "text-right", render: (row) => formatCurrency(row.totalAmountPaid) },
    { key: "paymentMode", header: "Payment Mode", render: (row) => row.paymentMode },
    { key: "paidFromAccount", header: "Paid From Account", render: (row) => row.paidFromAccount },
    { key: "transactionReference", header: "Transaction Reference", render: (row) => row.transactionReference || row.chequeNumber || "-" },
    { key: "paymentDate", header: "Payment Date", render: (row) => formatDateForTable(row.paymentDate) },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} /> },
    { key: "attachments", header: "Attachments", render: (row) => String(row.attachments.length) },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          <IconButton icon={Eye} label={`View payment voucher ${row.voucherNumber}`} onClick={() => openViewVoucher(row)} />
          <IconButton icon={Edit3} label={`Edit payment voucher ${row.voucherNumber}`} onClick={() => openEditVoucher(row)} />
          <IconButton icon={Trash2} label={`Delete payment voucher ${row.voucherNumber}`} onClick={() => deleteVoucher(row.id)} />
          <IconButton icon={Download} label={`Export payment voucher ${row.voucherNumber}`} onClick={() => exportVoucherRow(row)} />
          <IconButton icon={Printer} label={`Print payment voucher ${row.voucherNumber}`} onClick={() => printVoucher(row)} />
          <IconButton icon={Paperclip} label={`Attachments for payment voucher ${row.voucherNumber}`} onClick={() => openAttachments(row)} />
        </div>
      ),
    },
  ];

  const payableColumns: TableColumn<PayableBill>[] = [
    { key: "partyName", header: "Vendor / Party", render: (row) => row.partyName },
    { key: "billNumber", header: "Bill Number", render: (row) => row.billNumber },
    { key: "source", header: "Source", render: (row) => row.source },
    { key: "billDate", header: "Bill Date", render: (row) => formatDateForTable(row.billDate) },
    { key: "billAmount", header: "Bill Amount", className: "text-right", render: (row) => formatCurrency(row.billAmount) },
    { key: "paidAmount", header: "Paid Amount", className: "text-right", render: (row) => formatCurrency(row.paidAmount) },
    { key: "outstandingPayable", header: "Outstanding Payable", className: "text-right", render: (row) => formatCurrency(row.outstandingPayable) },
    { key: "dueDate", header: "Due Date", render: (row) => formatDateForTable(row.dueDate) },
    { key: "status", header: "Payment Status", render: (row) => <StatusPill status={row.status} /> },
  ];

  const ledgerColumns: TableColumn<LedgerImpactRow>[] = [
    { key: "date", header: "Payment Date", render: (row) => formatDateForTable(row.date) },
    { key: "voucherNumber", header: "Voucher Number", render: (row) => row.voucherNumber },
    { key: "account", header: "Ledger Account", render: (row) => row.account },
    { key: "mode", header: "Mode", render: (row) => row.mode },
    { key: "reference", header: "Reference", render: (row) => row.reference || "-" },
    { key: "credit", header: "Credit", className: "text-right", render: (row) => formatCurrency(row.credit) },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase text-slate-500">Books / Payments</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Payments</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Record and manage outgoing money, vendor bill adjustments, statutory challans, advances, customer refunds, attachments, ledger impact, and payment reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={Plus} label="Create Payment Voucher" variant="primary" onClick={openVoucherDialog} />
          <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportRows("payment-register.csv", reportPreview.headers, reportPreview.rows.map((row) => row.values), "Payment register exported.")} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-6">
        <SummaryCard label="Total Payments" value={formatCurrency(totals.totalPayments)} icon={IndianRupee} />
        <SummaryCard label="Vendor Payments" value={formatCurrency(totals.vendorPayments)} icon={WalletCards} />
        <SummaryCard label="Expense Payments" value={formatCurrency(totals.expensePayments)} icon={ReceiptText} />
        <SummaryCard label="GST Payments" value={formatCurrency(totals.gstPayments)} icon={ShieldCheck} />
        <SummaryCard label="TDS Payments" value={formatCurrency(totals.tdsPayments)} icon={FileText} />
        <SummaryCard label="Advance Payments" value={formatCurrency(totals.advancePayments)} icon={CalendarDays} />
        <SummaryCard label="Refunds to Customers" value={formatCurrency(totals.refundsToCustomers)} icon={Download} />
        <SummaryCard label="Bank Payments" value={formatCurrency(totals.bankPayments)} icon={Landmark} />
        <SummaryCard label="Cash Payments" value={formatCurrency(totals.cashPayments)} icon={Banknote} />
        <SummaryCard label="Pending Payables" value={formatCurrency(totals.pendingPayables)} icon={CreditCard} />
        <SummaryCard label="Number of Payment Vouchers" value={String(totals.voucherCount)} icon={FileSpreadsheet} />
      </div>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Payment Register" subtitle="Search, payment type, party, mode, account, date range, pagination, row actions, and exports." icon={Table2} />
        <DataTable
          title="Payment Register"
          rows={vouchers}
          columns={registerColumns}
          emptyMessage="Create a payment voucher to start tracking outgoing payments."
          dateAccessor={(row) => row.paymentDate}
          partyAccessor={(row) => row.partyName}
          typeAccessor={(row) => row.paymentType}
          modeAccessor={(row) => row.paymentMode}
          accountAccessor={(row) => row.paidFromAccount}
          suggestedParties={partyNames}
          suggestedTypes={paymentTypes}
          suggestedModes={paymentModes}
          suggestedAccounts={paidFromAccounts}
          onExportExcel={() => exportRows("payment-register.csv", reportPreview.headers, reportPreview.rows.map((row) => row.values), "Payment register exported.")}
          onExportPdf={() => {
            if (printReport(reportPreview)) toast.success("Payment register opened for PDF export.");
            else toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
          }}
          minWidth="1420px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Outstanding Payable Adjustment" subtitle="Purchase and expense bills after applying payment vouchers recorded in this page." icon={CreditCard} />
        <DataTable
          title="Outstanding Payables"
          rows={payableBills}
          columns={payableColumns}
          emptyMessage="No outstanding purchase or expense payables are available from Books data."
          dateAccessor={(row) => row.dueDate || row.billDate}
          partyAccessor={(row) => row.partyName}
          suggestedParties={partyNames}
          suggestedTypes={[]}
          onExportExcel={() => exportRows("payment-outstanding-payables.csv", ["Vendor / Party", "Bill Number", "Source", "Bill Date", "Bill Amount", "Paid Amount", "Outstanding Payable", "Due Date", "Status"], payableBills.map((row) => [row.partyName, row.billNumber, row.source, row.billDate, String(row.billAmount), String(row.paidAmount), String(row.outstandingPayable), row.dueDate, row.status]), "Outstanding payables exported.")}
          onExportPdf={() => {
            const report: ReportPreview = {
              ...reportConfigs[1],
              headers: ["Vendor / Party", "Bill Number", "Source", "Bill Date", "Bill Amount", "Paid Amount", "Outstanding Payable", "Due Date", "Status"],
              rows: payableBills.map((row) => ({ id: row.id, date: row.dueDate, partyName: row.partyName, paymentType: "", paymentMode: "", account: "", values: [row.partyName, row.billNumber, row.source, formatDateForTable(row.billDate), formatCurrency(row.billAmount), formatCurrency(row.paidAmount), formatCurrency(row.outstandingPayable), formatDateForTable(row.dueDate), row.status] })),
              emptyMessage: "No outstanding payables are available.",
            };
            if (printReport(report)) toast.success("Outstanding payables opened for PDF export.");
            else toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
          }}
          minWidth="1120px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Bank / Cash Ledger Impact" subtitle="Credit impact for selected bank, card, or cash accounts before and after saving payments." icon={Landmark} />
        <DataTable
          title="Ledger Impact"
          rows={ledgerRows}
          columns={ledgerColumns}
          emptyMessage="No bank, card, or cash ledger impact is available yet."
          dateAccessor={(row) => row.date}
          modeAccessor={(row) => row.mode}
          accountAccessor={(row) => row.account}
          suggestedModes={paymentModes}
          suggestedAccounts={uniqueSorted(ledgerRows.map((row) => row.account))}
          onExportExcel={() => exportRows("payment-ledger-impact.csv", ["Payment Date", "Voucher Number", "Ledger Account", "Mode", "Reference", "Credit"], ledgerRows.map((row) => [row.date, row.voucherNumber, row.account, row.mode, row.reference, String(row.credit)]), "Ledger impact exported.")}
          onExportPdf={() => {
            const report: ReportPreview = {
              ...reportConfigs[6],
              headers: ["Payment Date", "Voucher Number", "Ledger Account", "Mode", "Reference", "Credit"],
              rows: ledgerRows.map((row) => ({ id: row.id, date: row.date, partyName: "", paymentType: "", paymentMode: row.mode, account: row.account, values: [formatDateForTable(row.date), row.voucherNumber, row.account, row.mode, row.reference, formatCurrency(row.credit)] })),
              emptyMessage: "No ledger rows are available.",
            };
            if (printReport(report)) toast.success("Ledger impact opened for PDF export.");
            else toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
          }}
          minWidth="980px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Payment Reports" subtitle="Date, party, payment type, mode, and account filters with Excel, PDF, and print actions." icon={BarChart3} />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
          {reportConfigs.map((report) => (
            <button key={report.key} type="button" onClick={() => openReport(report.key)} className="rounded-lg border border-slate-200 bg-white p-4 text-left transition hover:border-slate-300 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{report.title}</h3>
                  <p className="mt-1 text-xs text-slate-500">{report.description}</p>
                </div>
                <FileSpreadsheet className="h-4 w-4 flex-shrink-0 text-slate-500" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {activeDialog === "voucher" ? (
        <ActionDialog title={editingVoucherId ? "Edit Payment Voucher" : "Create Payment Voucher"} subtitle="Enter payment details, adjust payables, preview accounting entries, and attach supporting proof." onClose={() => { setActiveDialog(null); setEditingVoucherId(null); setFormErrors([]); }}>
          <div className="space-y-4">
            {formErrors.length ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                <p className="text-xs font-bold text-rose-700">Validation messages</p>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-rose-700">
                  {formErrors.map((error) => <li key={error}>{error}</li>)}
                </ul>
              </div>
            ) : null}

            <FormSection title="Payment Voucher Details" icon={ReceiptText}>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField label="Payment Voucher Number" value={paymentForm.voucherNumber} onChange={(value) => updatePaymentForm("voucherNumber", value)} required />
                <FormField label="Payment Voucher Date" type="date" value={paymentForm.voucherDate} onChange={(value) => updatePaymentForm("voucherDate", value)} required />
                <SelectField label="Payment Type" value={paymentForm.paymentType} onChange={applyPaymentType} options={paymentTypes.map((value) => ({ value, label: value }))} required />
                <SelectField label="Party Type" value={paymentForm.partyType} onChange={(value) => updatePaymentForm("partyType", value as PartyType | "")} options={partyTypes.map((value) => ({ value, label: value }))} />
                <SearchableSelectField label="Party Name" value={paymentForm.partyName} onChange={applyPartySelection} options={partyOptions} required={!["Bank Charges", "Cash Expense", "Other Payment"].includes(paymentForm.paymentType)} />
                <FormField label="Party GSTIN / PAN" value={paymentForm.partyGstinPan} onChange={(value) => updatePaymentForm("partyGstinPan", value.toUpperCase())} />
                <SearchableSelectField label="Reference Bill / Invoice Number" value={paymentForm.referenceBillNumber} onChange={applyReferenceBill} options={formPayableBills.map((row) => `${row.billNumber} - ${row.partyName}`)} />
                <FormField label="Reference Voucher Number" value={paymentForm.referenceVoucherNumber} onChange={(value) => updatePaymentForm("referenceVoucherNumber", value)} />
                <SelectField label="Payment Against" value={paymentForm.paymentAgainst} onChange={(value) => updatePaymentForm("paymentAgainst", value as PaymentAgainst | "")} options={paymentAgainstOptions.map((value) => ({ value, label: value }))} />
                <div className="md:col-span-3">
                  <TextAreaField label="Payment Description" value={paymentForm.description} onChange={(value) => updatePaymentForm("description", value)} />
                </div>
              </div>
            </FormSection>

            <FormSection title="Payment Amount and Mode" icon={IndianRupee}>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField label="Payment Amount" type="number" value={paymentForm.paymentAmount} onChange={(value) => updatePaymentForm("paymentAmount", value)} required />
                <FormField label="TDS Amount" type="number" value={paymentForm.tdsAmount} onChange={(value) => updatePaymentForm("tdsAmount", value)} />
                <FormField label="GST Amount" type="number" value={paymentForm.gstAmount} onChange={(value) => updatePaymentForm("gstAmount", value)} />
                <FormField label="Bank Charges" type="number" value={paymentForm.bankCharges} onChange={(value) => updatePaymentForm("bankCharges", value)} />
                <FormField label="Total Amount Paid" value={formatCurrency(paymentCalculation.totalAmountPaid)} readOnly />
                <SelectField label="Payment Mode" value={paymentForm.paymentMode} onChange={(value) => updatePaymentForm("paymentMode", value as PaymentMode | "")} options={paymentModes.map((value) => ({ value, label: value }))} required />
                <SelectField label="Paid From Account" value={paymentForm.paidFromAccount} onChange={(value) => updatePaymentForm("paidFromAccount", value as PaidFromAccount | "")} options={paidFromAccounts.map((value) => ({ value, label: value }))} required />
                <SearchableSelectField label="Bank Name" value={paymentForm.bankName} onChange={(value) => updatePaymentForm("bankName", value)} options={bankNameOptions} />
                <SearchableSelectField label="Account Number" value={paymentForm.accountNumber} onChange={(value) => updatePaymentForm("accountNumber", value)} options={accountOptions} />
                <FormField label="Transaction Reference Number / UTR" value={paymentForm.transactionReference} onChange={(value) => updatePaymentForm("transactionReference", value)} />
                <FormField label="Cheque Number" value={paymentForm.chequeNumber} onChange={(value) => updatePaymentForm("chequeNumber", value)} />
                <FormField label="Cheque Date" type="date" value={paymentForm.chequeDate} onChange={(value) => updatePaymentForm("chequeDate", value)} />
                <FormField label="Payment Date" type="date" value={paymentForm.paymentDate} onChange={(value) => updatePaymentForm("paymentDate", value)} required />
                <div className="md:col-span-2">
                  <TextAreaField label="Remarks" value={paymentForm.remarks} onChange={(value) => updatePaymentForm("remarks", value)} />
                </div>
              </div>
            </FormSection>

            {paymentForm.paymentType === "Vendor Payment" ? (
              <FormSection title="Vendor / Party Payment Adjustment" icon={WalletCards}>
                <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
                  <div className="grid gap-3 md:grid-cols-3">
                    <SearchableSelectField label="Vendor Name" value={paymentForm.vendorPayment.vendorName} onChange={(value) => { updateVendorPayment("vendorName", value); updatePaymentForm("partyName", value); }} options={partyNames} required />
                    <SearchableSelectField label="Vendor Bill Number" value={paymentForm.vendorPayment.vendorBillNumber} onChange={(value) => { updateVendorPayment("vendorBillNumber", value); applyReferenceBill(value); }} options={formPayableBills.map((row) => row.billNumber)} />
                    <FormField label="Bill Date" type="date" value={paymentForm.vendorPayment.billDate} onChange={(value) => updateVendorPayment("billDate", value)} />
                    <FormField label="Due Date" type="date" value={paymentForm.vendorPayment.dueDate} onChange={(value) => updateVendorPayment("dueDate", value)} />
                    <FormField label="Bill Amount" type="number" value={paymentForm.vendorPayment.billAmount} onChange={(value) => updateVendorPayment("billAmount", value)} />
                    <FormField label="Previous Paid Amount" type="number" value={paymentForm.vendorPayment.previousPaidAmount} onChange={(value) => updateVendorPayment("previousPaidAmount", value)} />
                    <FormField label="Outstanding Payable" type="number" value={paymentForm.vendorPayment.outstandingPayable} onChange={(value) => updateVendorPayment("outstandingPayable", value)} />
                    <FormField label="Current Payment Amount" type="number" value={paymentForm.vendorPayment.currentPaymentAmount} onChange={(value) => { updateVendorPayment("currentPaymentAmount", value); updatePaymentForm("paymentAmount", value); }} />
                    <FormField label="Balance Payable" value={formatCurrency(paymentCalculation.vendorBalancePayable)} readOnly />
                    <DetailRow label="Payment Status" value={paymentCalculation.vendorPaymentStatus} />
                  </div>
                  <div>
                    <p className="mb-2 text-xs font-bold text-slate-900">Outstanding bills for selection</p>
                    <OutstandingBillPicker bills={outstandingForSelectedParty} onSelect={applyPayableBill} />
                  </div>
                </div>
              </FormSection>
            ) : null}

            {paymentForm.paymentType === "Expense Payment" || paymentForm.paymentType === "Bank Charges" || paymentForm.paymentType === "Cash Expense" ? (
              <FormSection title="Expense Payment Details" icon={Building2}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="Expense / Ledger Name" value={paymentForm.description} onChange={(value) => updatePaymentForm("description", value)} required />
                  <FormField label="Reference Expense Voucher" value={paymentForm.referenceVoucherNumber} onChange={(value) => updatePaymentForm("referenceVoucherNumber", value)} />
                  <FormField label="Reference Bill / Invoice" value={paymentForm.referenceBillNumber} onChange={(value) => updatePaymentForm("referenceBillNumber", value)} />
                  <FormField label="Expense Amount" type="number" value={paymentForm.paymentAmount} onChange={(value) => updatePaymentForm("paymentAmount", value)} />
                  <FormField label="GST Amount" type="number" value={paymentForm.gstAmount} onChange={(value) => updatePaymentForm("gstAmount", value)} />
                  <FormField label="Total Paid" value={formatCurrency(paymentCalculation.totalAmountPaid)} readOnly />
                </div>
              </FormSection>
            ) : null}

            {paymentForm.paymentType === "GST Payment" ? (
              <FormSection title="GST Statutory Payment" icon={ShieldCheck}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="GST Period" value={paymentForm.statutory.gstPeriod} onChange={(value) => updateStatutory("gstPeriod", value)} />
                  <FormField label="GST Challan Number / CPIN" value={paymentForm.statutory.gstChallanNumber} onChange={(value) => updateStatutory("gstChallanNumber", value)} required />
                  <FormField label="GST Payment Date" type="date" value={paymentForm.statutory.gstPaymentDate} onChange={(value) => updateStatutory("gstPaymentDate", value)} />
                  <FormField label="CGST Paid" type="number" value={paymentForm.statutory.cgstPaid} onChange={(value) => updateStatutory("cgstPaid", value)} />
                  <FormField label="SGST Paid" type="number" value={paymentForm.statutory.sgstPaid} onChange={(value) => updateStatutory("sgstPaid", value)} />
                  <FormField label="IGST Paid" type="number" value={paymentForm.statutory.igstPaid} onChange={(value) => updateStatutory("igstPaid", value)} />
                  <FormField label="Cess Paid" type="number" value={paymentForm.statutory.cessPaid} onChange={(value) => updateStatutory("cessPaid", value)} />
                  <FormField label="Interest" type="number" value={paymentForm.statutory.gstInterest} onChange={(value) => updateStatutory("gstInterest", value)} />
                  <FormField label="Late Fee" type="number" value={paymentForm.statutory.gstLateFee} onChange={(value) => updateStatutory("gstLateFee", value)} />
                  <FormField label="Penalty" type="number" value={paymentForm.statutory.gstPenalty} onChange={(value) => updateStatutory("gstPenalty", value)} />
                  <FormField label="Total GST Paid" value={formatCurrency(paymentCalculation.paymentAmount)} readOnly />
                  <FormField label="Paid From Account" value={paymentForm.paidFromAccount} readOnly />
                </div>
              </FormSection>
            ) : null}

            {paymentForm.paymentType === "TDS Payment" ? (
              <FormSection title="TDS Statutory Payment" icon={FileText}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="TDS Period" value={paymentForm.statutory.tdsPeriod} onChange={(value) => updateStatutory("tdsPeriod", value)} />
                  <SelectField label="TDS Section" value={paymentForm.statutory.tdsSection} onChange={(value) => updateStatutory("tdsSection", value)} options={tdsSections.map((section) => ({ value: section, label: section }))} />
                  <FormField label="TDS Challan Number" value={paymentForm.statutory.tdsChallanNumber} onChange={(value) => updateStatutory("tdsChallanNumber", value)} required />
                  <FormField label="BSR Code" value={paymentForm.statutory.bsrCode} onChange={(value) => updateStatutory("bsrCode", value)} />
                  <FormField label="Challan Serial Number" value={paymentForm.statutory.challanSerialNumber} onChange={(value) => updateStatutory("challanSerialNumber", value)} />
                  <FormField label="TDS Amount" type="number" value={paymentForm.statutory.tdsAmount} onChange={(value) => updateStatutory("tdsAmount", value)} />
                  <FormField label="Interest" type="number" value={paymentForm.statutory.tdsInterest} onChange={(value) => updateStatutory("tdsInterest", value)} />
                  <FormField label="Late Fee" type="number" value={paymentForm.statutory.tdsLateFee} onChange={(value) => updateStatutory("tdsLateFee", value)} />
                  <FormField label="Total TDS Paid" value={formatCurrency(paymentCalculation.paymentAmount)} readOnly />
                  <FormField label="Paid From Account" value={paymentForm.paidFromAccount} readOnly />
                </div>
              </FormSection>
            ) : null}

            {paymentForm.paymentType === "Advance Payment" ? (
              <FormSection title="Advance Payment" icon={CalendarDays}>
                <div className="grid gap-3 md:grid-cols-3">
                  <SearchableSelectField label="Vendor Name" value={paymentForm.advance.vendorName} onChange={(value) => { updateAdvance("vendorName", value); updatePaymentForm("partyName", value); }} options={partyNames} required />
                  <FormField label="Advance Date" type="date" value={paymentForm.advance.advanceDate} onChange={(value) => updateAdvance("advanceDate", value)} />
                  <FormField label="Advance Amount" type="number" value={paymentForm.advance.advanceAmount} onChange={(value) => { updateAdvance("advanceAmount", value); updatePaymentForm("paymentAmount", value); }} />
                  <FormField label="Purpose" value={paymentForm.advance.purpose} onChange={(value) => updateAdvance("purpose", value)} />
                  <FormField label="Expected Bill Date" type="date" value={paymentForm.advance.expectedBillDate} onChange={(value) => updateAdvance("expectedBillDate", value)} />
                  <FormField label="Payment Mode" value={paymentForm.paymentMode} readOnly />
                  <FormField label="Paid From Account" value={paymentForm.paidFromAccount} readOnly />
                  <FormField label="Balance Advance Available" value={paymentForm.advance.advanceAmount || paymentForm.advance.balanceAdvanceAvailable} onChange={(value) => updateAdvance("balanceAdvanceAvailable", value)} />
                  <FormField label="Adjusted Amount" type="number" value={paymentForm.advance.adjustedAmount} onChange={(value) => updateAdvance("adjustedAmount", value)} />
                  <FormField label="Unadjusted Advance" value={formatCurrency(paymentCalculation.advanceUnadjusted)} readOnly />
                </div>
              </FormSection>
            ) : null}

            {paymentForm.paymentType === "Refund to Customer" ? (
              <FormSection title="Refund to Customer" icon={Download}>
                <div className="grid gap-3 md:grid-cols-3">
                  <SearchableSelectField label="Customer Name" value={paymentForm.refund.customerName} onChange={(value) => { updateRefund("customerName", value); updatePaymentForm("partyName", value); }} options={partyNames} required />
                  <FormField label="Refund Reason" value={paymentForm.refund.refundReason} onChange={(value) => updateRefund("refundReason", value)} />
                  <FormField label="Related Invoice / Credit Note Number" value={paymentForm.refund.relatedInvoiceNumber} onChange={(value) => updateRefund("relatedInvoiceNumber", value)} />
                  <FormField label="Refund Amount" type="number" value={paymentForm.refund.refundAmount} onChange={(value) => { updateRefund("refundAmount", value); updatePaymentForm("paymentAmount", value); }} />
                  <FormField label="Payment Mode" value={paymentForm.paymentMode} readOnly />
                  <FormField label="Paid From Account" value={paymentForm.paidFromAccount} readOnly />
                  <FormField label="Transaction Reference Number" value={paymentForm.refund.transactionReference} onChange={(value) => { updateRefund("transactionReference", value); updatePaymentForm("transactionReference", value); }} />
                  <FormField label="Refund Date" type="date" value={paymentForm.refund.refundDate} onChange={(value) => { updateRefund("refundDate", value); updatePaymentForm("paymentDate", value); }} />
                  <TextAreaField label="Remarks" value={paymentForm.remarks} onChange={(value) => updatePaymentForm("remarks", value)} />
                </div>
              </FormSection>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
              <FormSection title="Attach Supporting Proof" icon={Upload}>
                <AttachmentList attachments={paymentForm.attachments} onAttach={attachPaymentFiles} onRemove={removePaymentAttachment} onView={viewAttachment} onDownload={downloadAttachment} />
              </FormSection>
              <div className="space-y-4">
                <FormSection title="Calculation Summary" icon={IndianRupee}>
                  <CalculationSummary calculation={paymentCalculation} />
                </FormSection>
                <FormSection title="Accounting Entry Preview" icon={FileSpreadsheet}>
                  <AccountingEntryPreview calculation={paymentCalculation} />
                </FormSection>
                <FormSection title="Bank / Cash Ledger Impact" icon={Landmark}>
                  <LedgerImpactPreview calculation={paymentCalculation} form={paymentForm} />
                </FormSection>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={() => setActiveDialog(null)} />
              <ActionButton icon={Save} label={editingVoucherId ? "Update Voucher" : "Save Payment Voucher"} variant="primary" onClick={upsertPaymentVoucher} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view" && selectedVoucher ? (
        <ActionDialog title="View Payment Voucher" subtitle={`Voucher ${selectedVoucher.voucherNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <DetailRow label="Voucher Number" value={selectedVoucher.voucherNumber} />
              <DetailRow label="Voucher Date" value={formatDateForTable(selectedVoucher.voucherDate)} />
              <DetailRow label="Payment Type" value={selectedVoucher.paymentType} />
              <DetailRow label="Party Name" value={selectedVoucher.partyName} />
              <DetailRow label="Reference Bill" value={selectedVoucher.referenceBillNumber} />
              <DetailRow label="Payment Mode" value={selectedVoucher.paymentMode} />
              <DetailRow label="Paid From Account" value={selectedVoucher.paidFromAccount} />
              <DetailRow label="Total Amount Paid" value={formatCurrency(selectedVoucher.totalAmountPaid)} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <FormSection title="Accounting Entry Preview" icon={FileSpreadsheet}>
                <AccountingEntryPreview calculation={calculatePayment(formFromVoucher(selectedVoucher))} />
              </FormSection>
              <FormSection title="Bank / Cash Ledger Impact" icon={Landmark}>
                <LedgerImpactPreview calculation={calculatePayment(formFromVoucher(selectedVoucher))} form={formFromVoucher(selectedVoucher)} />
              </FormSection>
            </div>
            <FormSection title="Attachments" icon={Paperclip}>
              <AttachmentList attachments={selectedVoucher.attachments} onView={viewAttachment} onDownload={downloadAttachment} />
            </FormSection>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "attachments" && selectedVoucher ? (
        <ActionDialog title="Attachments" subtitle={`Supporting files for ${selectedVoucher.voucherNumber}`} onClose={() => setActiveDialog(null)}>
          <AttachmentList attachments={selectedVoucher.attachments} onView={viewAttachment} onDownload={downloadAttachment} />
        </ActionDialog>
      ) : null}

      {activeDialog === "report" ? (
        <ReportDialog
          report={reportPreview}
          parties={partyNames}
          paymentTypesList={paymentTypes}
          modes={paymentModes}
          accounts={uniqueSorted([...paidFromAccounts, ...ledgerRows.map((row) => row.account)])}
          onClose={() => setActiveDialog(null)}
          onExportExcel={(rows) => exportRows(`${reportPreview.key}.csv`, reportPreview.headers, rows.map((row) => row.values), `${reportPreview.title} exported.`)}
          onExportPdf={(rows) => {
            if (printReport(reportPreview, rows)) toast.success(`${reportPreview.title} opened for PDF export.`);
            else toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
          }}
          onPrint={(rows) => {
            if (printReport(reportPreview, rows)) toast.success(`${reportPreview.title} opened for printing.`);
            else toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
          }}
        />
      ) : null}
    </div>
  );
}
