import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  Banknote,
  BarChart3,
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
import api from "../../../lib/api";
import { cn } from "../../../lib/utils";

type ReceiptType =
  | "Customer Receipt"
  | "Advance Receipt"
  | "Income Receipt"
  | "Loan Received"
  | "Capital Introduced"
  | "Refund Received from Vendor"
  | "GST Refund Received"
  | "TDS Refund Received"
  | "Cash Sales Collection"
  | "Bank Receipt"
  | "Other Receipt";

type PartyType = "Customer" | "Vendor" | "Bank" | "Owner / Partner" | "Government" | "Other";
type ReceiptAgainst = "Invoice" | "Advance" | "Income" | "Refund" | "Loan" | "Capital" | "Other";
type ReceiptMode = "Cash" | "Bank Transfer" | "NEFT" | "RTGS" | "UPI" | "Cheque" | "Credit Card" | "Debit Card";
type ReceiptStatus = "Received" | "Partly Received" | "Pending" | "Overdue";
type YesNo = "Yes" | "No";

type ReceiptAttachment = {
  id: string;
  name: string;
  size: number;
  type: string;
  uploadedAt: string;
  file?: File;
};

type ReceiptVoucher = {
  id: string;
  receiptVoucherNumber: string;
  receiptVoucherDate: string;
  receiptType: ReceiptType;
  partyType: PartyType;
  partyName: string;
  partyGstinPan: string;
  referenceSalesInvoiceNumber: string;
  referenceVoucherNumber: string;
  receiptAgainst: ReceiptAgainst;
  receiptDescription: string;
  receiptAmount: number;
  tdsDeducted: number;
  bankCharges: number;
  netAmountReceived: number;
  receiptMode: ReceiptMode;
  receivedIntoAccount: string;
  bankName: string;
  accountNumber: string;
  transactionReference: string;
  chequeNumber: string;
  chequeDate: string;
  receiptDate: string;
  remarks: string;
  customerName: string;
  salesInvoiceNumber: string;
  invoiceDate: string;
  invoiceAmount: number;
  previousReceivedAmount: number;
  outstandingReceivable: number;
  currentReceiptAmount: number;
  balanceReceivable: number;
  dueDate: string;
  receiptStatus: ReceiptStatus;
  advanceReceiptDate: string;
  advanceAmount: number;
  purpose: string;
  expectedInvoiceDate: string;
  adjustedAmount: number;
  balanceAdvanceAvailable: number;
  unadjustedAdvance: number;
  incomeType: string;
  gstApplicable: YesNo;
  gstAmount: number;
  lenderName: string;
  loanAgreementNumber: string;
  loanAmount: number;
  interestRate: number;
  tenure: string;
  ownerPartnerName: string;
  capitalAmount: number;
  refundType: string;
  partyDepartmentName: string;
  refundAmount: number;
  attachments: ReceiptAttachment[];
};

type ReceiptFormState = {
  receiptVoucherNumber: string;
  receiptVoucherDate: string;
  receiptType: ReceiptType | "";
  partyType: PartyType | "";
  partyName: string;
  partyGstinPan: string;
  referenceSalesInvoiceNumber: string;
  referenceVoucherNumber: string;
  receiptAgainst: ReceiptAgainst | "";
  receiptDescription: string;
  receiptAmount: string;
  tdsDeducted: string;
  bankCharges: string;
  receiptMode: ReceiptMode | "";
  receivedIntoAccount: string;
  bankName: string;
  accountNumber: string;
  transactionReference: string;
  chequeNumber: string;
  chequeDate: string;
  receiptDate: string;
  remarks: string;
  customerName: string;
  salesInvoiceNumber: string;
  invoiceDate: string;
  invoiceAmount: string;
  previousReceivedAmount: string;
  outstandingReceivable: string;
  currentReceiptAmount: string;
  dueDate: string;
  advanceReceiptDate: string;
  advanceAmount: string;
  purpose: string;
  expectedInvoiceDate: string;
  adjustedAmount: string;
  incomeType: string;
  gstApplicable: YesNo;
  gstAmount: string;
  lenderName: string;
  loanAgreementNumber: string;
  loanAmount: string;
  interestRate: string;
  tenure: string;
  ownerPartnerName: string;
  capitalAmount: string;
  refundType: string;
  partyDepartmentName: string;
  refundAmount: string;
  attachments: ReceiptAttachment[];
};

type SalesInvoiceLite = {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  customerGstin: string;
  totalInvoiceValue: number;
  amountReceived: number;
  balanceReceivable: number;
  paymentStatus: ReceiptStatus;
  dueDate: string;
};

type BooksSalesInvoiceApiRow = {
  id: number | string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  customer_name?: string | null;
  customer_gstin?: string | null;
  total_invoice_value?: number | string | null;
  payment_status?: string | null;
  amount_received?: number | string | null;
  balance_receivable?: number | string | null;
  due_date?: string | null;
};

type ReceiptCalculation = {
  receiptAmount: number;
  currentReceiptAmount: number;
  tdsDeducted: number;
  bankCharges: number;
  netAmountReceived: number;
  invoiceAmount: number;
  previousReceivedAmount: number;
  outstandingReceivable: number;
  balanceReceivable: number;
  receiptStatus: ReceiptStatus;
  balanceAdvanceAvailable: number;
  unadjustedAdvance: number;
  gstAmount: number;
  ledgerAccount: string;
  creditAccount: string;
  accountingRows: AccountingRow[];
};

type AccountingRow = {
  side: "Dr" | "Cr";
  account: string;
  amount: number;
};

type TableColumn<T> = {
  key: string;
  header: string;
  className?: string;
  render: (row: T) => ReactNode;
};

type ReportKey =
  | "receipt-register"
  | "customer-wise-receipt-report"
  | "bank-wise-receipt-report"
  | "cash-receipt-report"
  | "advance-receipt-report"
  | "outstanding-receivables-report"
  | "monthly-receipt-report"
  | "receipt-mode-wise-report"
  | "income-receipt-report"
  | "refund-receipt-report";

type ReportConfig = {
  key: ReportKey;
  title: string;
  description: string;
};

type ReportTableRow = {
  id: string;
  date: string;
  party: string;
  type: string;
  mode: string;
  account: string;
  values: string[];
};

type ReportPreview = ReportConfig & {
  headers: string[];
  rows: ReportTableRow[];
  emptyMessage: string;
};

type AdjustedInvoiceRow = SalesInvoiceLite & {
  localReceiptAmount: number;
  localTdsAmount: number;
  adjustedBalance: number;
  adjustedStatus: ReceiptStatus;
  ageingDays: number;
};

const receiptTypes: ReceiptType[] = [
  "Customer Receipt",
  "Advance Receipt",
  "Income Receipt",
  "Loan Received",
  "Capital Introduced",
  "Refund Received from Vendor",
  "GST Refund Received",
  "TDS Refund Received",
  "Cash Sales Collection",
  "Bank Receipt",
  "Other Receipt",
];

const partyTypes: PartyType[] = ["Customer", "Vendor", "Bank", "Owner / Partner", "Government", "Other"];
const receiptAgainstOptions: ReceiptAgainst[] = ["Invoice", "Advance", "Income", "Refund", "Loan", "Capital", "Other"];
const receiptModes: ReceiptMode[] = ["Cash", "Bank Transfer", "NEFT", "RTGS", "UPI", "Cheque", "Credit Card", "Debit Card"];
const incomeTypes = ["Rent Income", "Interest Income", "Commission Income", "Scrap Sales Income", "Other Income"];
const refundTypes = ["Refund from Vendor", "GST Refund", "TDS Refund", "Other Refund"];
const bankAccounts = ["HDFC Bank - Current A/c", "ICICI Bank - Collection A/c", "SBI Bank - Main A/c", "Axis Bank - Escrow A/c"];
const cashAccounts = ["Cash Account", "Petty Cash Account"];

const reportConfigs: ReportConfig[] = [
  { key: "receipt-register", title: "Receipt Register", description: "Voucher-wise receipt details with mode, account, TDS, bank charges, and status." },
  { key: "customer-wise-receipt-report", title: "Customer-wise Receipt Report", description: "Customer collections, invoice adjustment, TDS, and remaining receivables." },
  { key: "bank-wise-receipt-report", title: "Bank-wise Receipt Report", description: "Bank account level receipt totals and transaction references." },
  { key: "cash-receipt-report", title: "Cash Receipt Report", description: "Cash collections and cash ledger impact." },
  { key: "advance-receipt-report", title: "Advance Receipt Report", description: "Customer advances, adjusted value, and unadjusted balance." },
  { key: "outstanding-receivables-report", title: "Outstanding Receivables Report", description: "Invoice balances after local receipt adjustments." },
  { key: "monthly-receipt-report", title: "Monthly Receipt Report", description: "Month-wise voucher count, gross receipts, TDS, bank charges, and net receipts." },
  { key: "receipt-mode-wise-report", title: "Receipt Mode-wise Report", description: "Collection totals by Cash, NEFT, RTGS, UPI, cheque, and cards." },
  { key: "income-receipt-report", title: "Income Receipt Report", description: "Other income receipts with GST and TDS impact." },
  { key: "refund-receipt-report", title: "Refund Receipt Report", description: "Vendor, GST, TDS, and other refunds received." },
];

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const BOOKS_RECEIPT_STORAGE_PREFIX = "books_receipts";

function createClientId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

function toNumber(value: string | number | undefined | null): number {
  const parsed = Number(String(value ?? "").replace(/[,%\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatCurrency(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `Rs. ${safeValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString("en-IN") : "0";
}

function formatDateForTable(value: string): string {
  if (!value) return "-";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseDateValue(value: string): number | null {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

function currentDateStart(): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.getTime();
}

function monthKey(dateValue: string): string {
  return dateValue ? dateValue.slice(0, 7) : "No date";
}

function monthLabel(key: string): string {
  if (key === "No date") return key;
  const parsed = new Date(`${key}-01T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return key;
  return parsed.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function ageingDays(dueDate: string, balance: number): number {
  if (balance <= 0) return 0;
  const due = parseDateValue(dueDate);
  if (!due) return 0;
  return Math.max(0, Math.floor((currentDateStart() - due) / 86400000));
}

function isDateCrossed(dateValue: string): boolean {
  const date = parseDateValue(dateValue);
  return date !== null && date < currentDateStart();
}

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getBooksScope() {
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  return {
    companyId,
    entityBookId: companyId && entityBookId ? entityBookId : null,
  };
}

function getBooksApiParams() {
  const { companyId, entityBookId } = getBooksScope();
  return Object.fromEntries(
    Object.entries({ company_id: companyId, entity_book_id: entityBookId }).filter(([, value]) => value !== null)
  );
}

function getReceiptStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${BOOKS_RECEIPT_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function getCurrentReceiptStorageKey() {
  const { companyId, entityBookId } = getBooksScope();
  return getReceiptStorageKey(companyId, entityBookId);
}

function normalizeReceiptType(value: unknown): ReceiptType {
  const raw = String(value || "").trim();
  return receiptTypes.includes(raw as ReceiptType) ? (raw as ReceiptType) : "Customer Receipt";
}

function normalizePartyType(value: unknown): PartyType {
  const raw = String(value || "").trim();
  return partyTypes.includes(raw as PartyType) ? (raw as PartyType) : "Other";
}

function normalizeReceiptAgainst(value: unknown): ReceiptAgainst {
  const raw = String(value || "").trim();
  return receiptAgainstOptions.includes(raw as ReceiptAgainst) ? (raw as ReceiptAgainst) : "Other";
}

function normalizeReceiptMode(value: unknown): ReceiptMode {
  const raw = String(value || "").trim();
  return receiptModes.includes(raw as ReceiptMode) ? (raw as ReceiptMode) : "Bank Transfer";
}

function normalizeReceiptStatus(value: unknown): ReceiptStatus {
  const raw = String(value || "").trim();
  if (raw === "Received" || raw === "Partly Received" || raw === "Pending" || raw === "Overdue") return raw;
  if (raw === "Paid") return "Received";
  if (raw === "Partly Paid" || raw === "Submitted") return "Partly Received";
  if (raw === "Unpaid" || raw === "Draft") return "Pending";
  return "Pending";
}

function normalizeAttachment(value: unknown, index: number): ReceiptAttachment {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    id: String(row.id || createClientId(`receipt-attachment-${index}`)),
    name: String(row.name || "Attachment"),
    size: toNumber(row.size as string | number | undefined | null),
    type: String(row.type || ""),
    uploadedAt: String(row.uploadedAt || row.uploaded_at || new Date().toISOString()),
  };
}

function normalizeStoredReceipt(value: unknown, index: number): ReceiptVoucher | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const receiptVoucherNumber = String(row.receiptVoucherNumber || row.receipt_voucher_number || "").trim();
  if (!receiptVoucherNumber) return null;
  const receiptType = normalizeReceiptType(row.receiptType || row.receipt_type);
  const receiptAmount = toNumber(row.receiptAmount as number | string | undefined | null);
  const currentReceiptAmount = toNumber(row.currentReceiptAmount as number | string | undefined | null) || receiptAmount;
  const advanceAmount = toNumber(row.advanceAmount as number | string | undefined | null);
  const adjustedAmount = toNumber(row.adjustedAmount as number | string | undefined | null);
  return {
    id: String(row.id || createClientId(`receipt-${index}`)),
    receiptVoucherNumber,
    receiptVoucherDate: String(row.receiptVoucherDate || row.receipt_voucher_date || todayIso()),
    receiptType,
    partyType: normalizePartyType(row.partyType || row.party_type),
    partyName: String(row.partyName || row.party_name || ""),
    partyGstinPan: String(row.partyGstinPan || row.party_gstin_pan || ""),
    referenceSalesInvoiceNumber: String(row.referenceSalesInvoiceNumber || row.reference_sales_invoice_number || ""),
    referenceVoucherNumber: String(row.referenceVoucherNumber || row.reference_voucher_number || ""),
    receiptAgainst: normalizeReceiptAgainst(row.receiptAgainst || row.receipt_against),
    receiptDescription: String(row.receiptDescription || row.receipt_description || ""),
    receiptAmount,
    tdsDeducted: toNumber(row.tdsDeducted as number | string | undefined | null),
    bankCharges: toNumber(row.bankCharges as number | string | undefined | null),
    netAmountReceived: toNumber(row.netAmountReceived as number | string | undefined | null) || receiptAmount,
    receiptMode: normalizeReceiptMode(row.receiptMode || row.receipt_mode),
    receivedIntoAccount: String(row.receivedIntoAccount || row.received_into_account || ""),
    bankName: String(row.bankName || row.bank_name || ""),
    accountNumber: String(row.accountNumber || row.account_number || ""),
    transactionReference: String(row.transactionReference || row.transaction_reference || ""),
    chequeNumber: String(row.chequeNumber || row.cheque_number || ""),
    chequeDate: String(row.chequeDate || row.cheque_date || ""),
    receiptDate: String(row.receiptDate || row.receipt_date || todayIso()),
    remarks: String(row.remarks || ""),
    customerName: String(row.customerName || row.customer_name || row.partyName || ""),
    salesInvoiceNumber: String(row.salesInvoiceNumber || row.sales_invoice_number || row.referenceSalesInvoiceNumber || ""),
    invoiceDate: String(row.invoiceDate || row.invoice_date || ""),
    invoiceAmount: toNumber(row.invoiceAmount as number | string | undefined | null),
    previousReceivedAmount: toNumber(row.previousReceivedAmount as number | string | undefined | null),
    outstandingReceivable: toNumber(row.outstandingReceivable as number | string | undefined | null),
    currentReceiptAmount,
    balanceReceivable: toNumber(row.balanceReceivable as number | string | undefined | null),
    dueDate: String(row.dueDate || row.due_date || ""),
    receiptStatus: normalizeReceiptStatus(row.receiptStatus || row.receipt_status),
    advanceReceiptDate: String(row.advanceReceiptDate || row.advance_receipt_date || ""),
    advanceAmount,
    purpose: String(row.purpose || ""),
    expectedInvoiceDate: String(row.expectedInvoiceDate || row.expected_invoice_date || ""),
    adjustedAmount,
    balanceAdvanceAvailable: toNumber(row.balanceAdvanceAvailable as number | string | undefined | null) || Math.max(0, advanceAmount - adjustedAmount),
    unadjustedAdvance: toNumber(row.unadjustedAdvance as number | string | undefined | null) || Math.max(0, advanceAmount - adjustedAmount),
    incomeType: String(row.incomeType || row.income_type || ""),
    gstApplicable: String(row.gstApplicable || row.gst_applicable || "No") === "Yes" ? "Yes" : "No",
    gstAmount: toNumber(row.gstAmount as number | string | undefined | null),
    lenderName: String(row.lenderName || row.lender_name || ""),
    loanAgreementNumber: String(row.loanAgreementNumber || row.loan_agreement_number || ""),
    loanAmount: toNumber(row.loanAmount as number | string | undefined | null),
    interestRate: toNumber(row.interestRate as number | string | undefined | null),
    tenure: String(row.tenure || ""),
    ownerPartnerName: String(row.ownerPartnerName || row.owner_partner_name || ""),
    capitalAmount: toNumber(row.capitalAmount as number | string | undefined | null),
    refundType: String(row.refundType || row.refund_type || ""),
    partyDepartmentName: String(row.partyDepartmentName || row.party_department_name || ""),
    refundAmount: toNumber(row.refundAmount as number | string | undefined | null),
    attachments: Array.isArray(row.attachments) ? row.attachments.map(normalizeAttachment) : [],
  };
}

function readStoredReceipts(): ReceiptVoucher[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(getCurrentReceiptStorageKey()) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeStoredReceipt).filter((row): row is ReceiptVoucher => Boolean(row));
  } catch {
    return [];
  }
}

function stripReceiptForStorage(row: ReceiptVoucher): ReceiptVoucher {
  return {
    ...row,
    attachments: row.attachments.map((attachment) => ({
      id: attachment.id,
      name: attachment.name,
      size: attachment.size,
      type: attachment.type,
      uploadedAt: attachment.uploadedAt,
    })),
  };
}

function writeStoredReceipts(rows: ReceiptVoucher[]): void {
  localStorage.setItem(getCurrentReceiptStorageKey(), JSON.stringify(rows.map(stripReceiptForStorage)));
}

function salesInvoiceFromApi(row: BooksSalesInvoiceApiRow): SalesInvoiceLite {
  const totalInvoiceValue = toNumber(row.total_invoice_value);
  const amountReceived = toNumber(row.amount_received);
  const balanceFromApi = toNumber(row.balance_receivable);
  const paymentStatus = normalizeReceiptStatus(row.payment_status);
  return {
    id: String(row.id),
    invoiceNumber: String(row.invoice_number || ""),
    invoiceDate: String(row.invoice_date || ""),
    customerName: String(row.customer_name || ""),
    customerGstin: String(row.customer_gstin || ""),
    totalInvoiceValue,
    amountReceived,
    balanceReceivable: balanceFromApi || Math.max(0, totalInvoiceValue - amountReceived),
    paymentStatus,
    dueDate: String(row.due_date || ""),
  };
}

function effectiveReceiptAmount(form: ReceiptFormState): number {
  switch (form.receiptType) {
    case "Customer Receipt":
    case "Cash Sales Collection":
      return toNumber(form.currentReceiptAmount || form.receiptAmount);
    case "Advance Receipt":
      return toNumber(form.advanceAmount || form.receiptAmount);
    case "Loan Received":
      return toNumber(form.loanAmount || form.receiptAmount);
    case "Capital Introduced":
      return toNumber(form.capitalAmount || form.receiptAmount);
    case "Refund Received from Vendor":
    case "GST Refund Received":
    case "TDS Refund Received":
      return toNumber(form.refundAmount || form.receiptAmount);
    default:
      return toNumber(form.receiptAmount);
  }
}

function isCustomerReceiptType(type: ReceiptType | ""): boolean {
  return type === "Customer Receipt" || type === "Cash Sales Collection";
}

function isRefundReceiptType(type: ReceiptType | ""): boolean {
  return type === "Refund Received from Vendor" || type === "GST Refund Received" || type === "TDS Refund Received";
}

function accountForReceipt(form: ReceiptFormState): string {
  if (form.receiptMode === "Cash") return form.receivedIntoAccount || "Cash Account";
  return form.receivedIntoAccount || form.bankName || "Bank Account";
}

function creditAccountForReceipt(form: ReceiptFormState): string {
  switch (form.receiptType) {
    case "Customer Receipt":
    case "Cash Sales Collection":
      return form.partyName || form.customerName || "Customer A/c";
    case "Advance Receipt":
      return "Advance from Customer A/c";
    case "Income Receipt":
      return form.incomeType || "Income A/c";
    case "Loan Received":
      return form.lenderName ? `Loan from ${form.lenderName} A/c` : "Loan A/c";
    case "Capital Introduced":
      return form.ownerPartnerName ? `${form.ownerPartnerName} Capital A/c` : "Capital A/c";
    case "Refund Received from Vendor":
      return form.partyName || "Vendor A/c";
    case "GST Refund Received":
      return "GST Refund Receivable A/c";
    case "TDS Refund Received":
      return "TDS Refund Receivable A/c";
    case "Bank Receipt":
      return form.partyName || "Bank Receipt Control A/c";
    default:
      return form.receiptAgainst ? `${form.receiptAgainst} Receipt A/c` : "Other Receipt A/c";
  }
}

function invoiceLocalApplication(vouchers: ReceiptVoucher[], invoiceNumber: string, excludeId?: string | null) {
  return vouchers
    .filter((row) => row.id !== excludeId && row.salesInvoiceNumber === invoiceNumber && isCustomerReceiptType(row.receiptType))
    .reduce(
      (total, row) => ({
        receiptAmount: total.receiptAmount + row.currentReceiptAmount,
        tdsAmount: total.tdsAmount + row.tdsDeducted,
      }),
      { receiptAmount: 0, tdsAmount: 0 }
    );
}

function calculateReceipt(form: ReceiptFormState, invoices: SalesInvoiceLite[], vouchers: ReceiptVoucher[], editingId?: string | null): ReceiptCalculation {
  const selectedInvoice = invoices.find((row) => row.invoiceNumber === (form.salesInvoiceNumber || form.referenceSalesInvoiceNumber));
  const receiptAmount = Math.max(0, effectiveReceiptAmount(form));
  const currentReceiptAmount = isCustomerReceiptType(form.receiptType) ? receiptAmount : Math.max(0, toNumber(form.currentReceiptAmount));
  const tdsDeducted = Math.max(0, toNumber(form.tdsDeducted));
  const bankCharges = Math.max(0, toNumber(form.bankCharges));
  const netAmountReceived = Math.max(0, receiptAmount - bankCharges);
  const localApplied = selectedInvoice ? invoiceLocalApplication(vouchers, selectedInvoice.invoiceNumber, editingId) : { receiptAmount: 0, tdsAmount: 0 };
  const invoiceAmount = selectedInvoice?.totalInvoiceValue || Math.max(0, toNumber(form.invoiceAmount));
  const apiPreviousReceived = selectedInvoice ? Math.max(0, selectedInvoice.amountReceived || invoiceAmount - selectedInvoice.balanceReceivable) : Math.max(0, toNumber(form.previousReceivedAmount));
  const previousReceivedAmount = Math.max(0, apiPreviousReceived + localApplied.receiptAmount + localApplied.tdsAmount);
  const outstandingReceivable = selectedInvoice
    ? Math.max(0, invoiceAmount - previousReceivedAmount)
    : Math.max(0, toNumber(form.outstandingReceivable) || invoiceAmount - previousReceivedAmount);
  const balanceReceivable = isCustomerReceiptType(form.receiptType)
    ? Math.max(0, outstandingReceivable - currentReceiptAmount - tdsDeducted)
    : 0;
  let receiptStatus: ReceiptStatus = receiptAmount > 0 ? "Received" : "Pending";
  if (isCustomerReceiptType(form.receiptType)) {
    if (balanceReceivable <= 0 && (currentReceiptAmount > 0 || tdsDeducted > 0)) receiptStatus = "Received";
    else if (currentReceiptAmount > 0 && balanceReceivable > 0) receiptStatus = "Partly Received";
    else receiptStatus = "Pending";
    if (balanceReceivable > 0 && isDateCrossed(form.dueDate || selectedInvoice?.dueDate || "")) receiptStatus = "Overdue";
  }

  const adjustedAmount = Math.max(0, toNumber(form.adjustedAmount));
  const advanceAmount = form.receiptType === "Advance Receipt" ? receiptAmount : Math.max(0, toNumber(form.advanceAmount));
  const balanceAdvanceAvailable = Math.max(0, advanceAmount - adjustedAmount);
  const gstAmount = form.gstApplicable === "Yes" ? Math.max(0, toNumber(form.gstAmount)) : 0;
  const ledgerAccount = accountForReceipt(form);
  const creditAccount = creditAccountForReceipt(form);
  const grossCredit = receiptAmount + tdsDeducted;
  const accountingRows: AccountingRow[] = [];

  if (netAmountReceived > 0) accountingRows.push({ side: "Dr", account: ledgerAccount, amount: netAmountReceived });
  if (bankCharges > 0) accountingRows.push({ side: "Dr", account: "Bank Charges A/c", amount: bankCharges });
  if (tdsDeducted > 0) accountingRows.push({ side: "Dr", account: "TDS Receivable A/c", amount: tdsDeducted });
  if (form.receiptType === "Income Receipt" && gstAmount > 0) {
    accountingRows.push({ side: "Cr", account: creditAccount, amount: Math.max(0, grossCredit - gstAmount) });
    accountingRows.push({ side: "Cr", account: "Output GST A/c", amount: gstAmount });
  } else if (grossCredit > 0) {
    accountingRows.push({ side: "Cr", account: creditAccount, amount: grossCredit });
  }

  return {
    receiptAmount,
    currentReceiptAmount,
    tdsDeducted,
    bankCharges,
    netAmountReceived,
    invoiceAmount,
    previousReceivedAmount,
    outstandingReceivable,
    balanceReceivable,
    receiptStatus,
    balanceAdvanceAvailable,
    unadjustedAdvance: balanceAdvanceAvailable,
    gstAmount,
    ledgerAccount,
    creditAccount,
    accountingRows,
  };
}

function nextReceiptNumber(rows: ReceiptVoucher[]): string {
  return `EDOX-RCPT-${String(rows.length + 1).padStart(4, "0")}`;
}

function createEmptyReceiptForm(receiptVoucherNumber = "EDOX-RCPT-0001"): ReceiptFormState {
  return {
    receiptVoucherNumber,
    receiptVoucherDate: todayIso(),
    receiptType: "Customer Receipt",
    partyType: "Customer",
    partyName: "",
    partyGstinPan: "",
    referenceSalesInvoiceNumber: "",
    referenceVoucherNumber: "",
    receiptAgainst: "Invoice",
    receiptDescription: "",
    receiptAmount: "",
    tdsDeducted: "",
    bankCharges: "",
    receiptMode: "Bank Transfer",
    receivedIntoAccount: bankAccounts[0],
    bankName: "HDFC Bank",
    accountNumber: "",
    transactionReference: "",
    chequeNumber: "",
    chequeDate: "",
    receiptDate: todayIso(),
    remarks: "",
    customerName: "",
    salesInvoiceNumber: "",
    invoiceDate: "",
    invoiceAmount: "",
    previousReceivedAmount: "",
    outstandingReceivable: "",
    currentReceiptAmount: "",
    dueDate: "",
    advanceReceiptDate: todayIso(),
    advanceAmount: "",
    purpose: "",
    expectedInvoiceDate: "",
    adjustedAmount: "",
    incomeType: "Rent Income",
    gstApplicable: "No",
    gstAmount: "",
    lenderName: "",
    loanAgreementNumber: "",
    loanAmount: "",
    interestRate: "",
    tenure: "",
    ownerPartnerName: "",
    capitalAmount: "",
    refundType: "Refund from Vendor",
    partyDepartmentName: "",
    refundAmount: "",
    attachments: [],
  };
}

function receiptTypeDefaults(receiptType: ReceiptType): Partial<ReceiptFormState> {
  if (receiptType === "Customer Receipt" || receiptType === "Cash Sales Collection") return { partyType: "Customer", receiptAgainst: "Invoice" };
  if (receiptType === "Advance Receipt") return { partyType: "Customer", receiptAgainst: "Advance" };
  if (receiptType === "Income Receipt") return { partyType: "Other", receiptAgainst: "Income" };
  if (receiptType === "Loan Received") return { partyType: "Bank", receiptAgainst: "Loan" };
  if (receiptType === "Capital Introduced") return { partyType: "Owner / Partner", receiptAgainst: "Capital" };
  if (receiptType === "GST Refund Received" || receiptType === "TDS Refund Received") return { partyType: "Government", receiptAgainst: "Refund" };
  if (receiptType === "Refund Received from Vendor") return { partyType: "Vendor", receiptAgainst: "Refund" };
  if (receiptType === "Bank Receipt") return { partyType: "Bank", receiptAgainst: "Other" };
  return { partyType: "Other", receiptAgainst: "Other" };
}

function formFromVoucher(row: ReceiptVoucher): ReceiptFormState {
  return {
    receiptVoucherNumber: row.receiptVoucherNumber,
    receiptVoucherDate: row.receiptVoucherDate,
    receiptType: row.receiptType,
    partyType: row.partyType,
    partyName: row.partyName,
    partyGstinPan: row.partyGstinPan,
    referenceSalesInvoiceNumber: row.referenceSalesInvoiceNumber,
    referenceVoucherNumber: row.referenceVoucherNumber,
    receiptAgainst: row.receiptAgainst,
    receiptDescription: row.receiptDescription,
    receiptAmount: String(row.receiptAmount || ""),
    tdsDeducted: String(row.tdsDeducted || ""),
    bankCharges: String(row.bankCharges || ""),
    receiptMode: row.receiptMode,
    receivedIntoAccount: row.receivedIntoAccount,
    bankName: row.bankName,
    accountNumber: row.accountNumber,
    transactionReference: row.transactionReference,
    chequeNumber: row.chequeNumber,
    chequeDate: row.chequeDate,
    receiptDate: row.receiptDate,
    remarks: row.remarks,
    customerName: row.customerName,
    salesInvoiceNumber: row.salesInvoiceNumber,
    invoiceDate: row.invoiceDate,
    invoiceAmount: String(row.invoiceAmount || ""),
    previousReceivedAmount: String(row.previousReceivedAmount || ""),
    outstandingReceivable: String(row.outstandingReceivable || ""),
    currentReceiptAmount: String(row.currentReceiptAmount || ""),
    dueDate: row.dueDate,
    advanceReceiptDate: row.advanceReceiptDate || row.receiptDate,
    advanceAmount: String(row.advanceAmount || ""),
    purpose: row.purpose,
    expectedInvoiceDate: row.expectedInvoiceDate,
    adjustedAmount: String(row.adjustedAmount || ""),
    incomeType: row.incomeType || "Rent Income",
    gstApplicable: row.gstApplicable,
    gstAmount: String(row.gstAmount || ""),
    lenderName: row.lenderName,
    loanAgreementNumber: row.loanAgreementNumber,
    loanAmount: String(row.loanAmount || ""),
    interestRate: String(row.interestRate || ""),
    tenure: row.tenure,
    ownerPartnerName: row.ownerPartnerName,
    capitalAmount: String(row.capitalAmount || ""),
    refundType: row.refundType || "Refund from Vendor",
    partyDepartmentName: row.partyDepartmentName,
    refundAmount: String(row.refundAmount || ""),
    attachments: row.attachments,
  };
}

function voucherFromForm(form: ReceiptFormState, calculation: ReceiptCalculation, id?: string | null): ReceiptVoucher {
  const receiptType = normalizeReceiptType(form.receiptType);
  const partyType = normalizePartyType(form.partyType);
  const receiptAgainst = normalizeReceiptAgainst(form.receiptAgainst);
  const receiptMode = normalizeReceiptMode(form.receiptMode);
  const partyName = form.partyName.trim() || form.customerName.trim() || form.lenderName.trim() || form.ownerPartnerName.trim() || form.partyDepartmentName.trim();
  return {
    id: id || createClientId("receipt"),
    receiptVoucherNumber: form.receiptVoucherNumber.trim(),
    receiptVoucherDate: form.receiptVoucherDate,
    receiptType,
    partyType,
    partyName,
    partyGstinPan: form.partyGstinPan.trim().toUpperCase(),
    referenceSalesInvoiceNumber: form.salesInvoiceNumber || form.referenceSalesInvoiceNumber.trim(),
    referenceVoucherNumber: form.referenceVoucherNumber.trim(),
    receiptAgainst,
    receiptDescription: form.receiptDescription.trim(),
    receiptAmount: calculation.receiptAmount,
    tdsDeducted: calculation.tdsDeducted,
    bankCharges: calculation.bankCharges,
    netAmountReceived: calculation.netAmountReceived,
    receiptMode,
    receivedIntoAccount: calculation.ledgerAccount,
    bankName: form.bankName.trim(),
    accountNumber: form.accountNumber.trim(),
    transactionReference: form.transactionReference.trim(),
    chequeNumber: form.chequeNumber.trim(),
    chequeDate: form.chequeDate,
    receiptDate: form.receiptDate,
    remarks: form.remarks.trim(),
    customerName: form.customerName.trim() || partyName,
    salesInvoiceNumber: form.salesInvoiceNumber || form.referenceSalesInvoiceNumber.trim(),
    invoiceDate: form.invoiceDate,
    invoiceAmount: calculation.invoiceAmount,
    previousReceivedAmount: calculation.previousReceivedAmount,
    outstandingReceivable: calculation.outstandingReceivable,
    currentReceiptAmount: calculation.currentReceiptAmount,
    balanceReceivable: calculation.balanceReceivable,
    dueDate: form.dueDate,
    receiptStatus: calculation.receiptStatus,
    advanceReceiptDate: form.advanceReceiptDate,
    advanceAmount: receiptType === "Advance Receipt" ? calculation.receiptAmount : toNumber(form.advanceAmount),
    purpose: form.purpose.trim(),
    expectedInvoiceDate: form.expectedInvoiceDate,
    adjustedAmount: toNumber(form.adjustedAmount),
    balanceAdvanceAvailable: calculation.balanceAdvanceAvailable,
    unadjustedAdvance: calculation.unadjustedAdvance,
    incomeType: form.incomeType,
    gstApplicable: form.gstApplicable,
    gstAmount: calculation.gstAmount,
    lenderName: form.lenderName.trim(),
    loanAgreementNumber: form.loanAgreementNumber.trim(),
    loanAmount: receiptType === "Loan Received" ? calculation.receiptAmount : toNumber(form.loanAmount),
    interestRate: toNumber(form.interestRate),
    tenure: form.tenure.trim(),
    ownerPartnerName: form.ownerPartnerName.trim(),
    capitalAmount: receiptType === "Capital Introduced" ? calculation.receiptAmount : toNumber(form.capitalAmount),
    refundType: form.refundType,
    partyDepartmentName: form.partyDepartmentName.trim(),
    refundAmount: isRefundReceiptType(receiptType) ? calculation.receiptAmount : toNumber(form.refundAmount),
    attachments: form.attachments,
  };
}

function rowText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(rowText).join(" ");
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(rowText).join(" ");
  return String(value);
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function groupTotals<T>(rows: T[], keySelector: (row: T) => string, valueSelector: (row: T) => number): [string, number][] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const key = keySelector(row) || "Unspecified";
    totals.set(key, (totals.get(key) || 0) + valueSelector(row));
  }
  return Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
}

function deriveAdjustedInvoices(invoices: SalesInvoiceLite[], vouchers: ReceiptVoucher[]): AdjustedInvoiceRow[] {
  return invoices.map((invoice) => {
    const localApplied = invoiceLocalApplication(vouchers, invoice.invoiceNumber);
    const adjustedBalance = Math.max(0, invoice.balanceReceivable - localApplied.receiptAmount - localApplied.tdsAmount);
    let adjustedStatus: ReceiptStatus = adjustedBalance <= 0 ? "Received" : localApplied.receiptAmount > 0 || localApplied.tdsAmount > 0 ? "Partly Received" : invoice.paymentStatus;
    if (adjustedBalance > 0 && isDateCrossed(invoice.dueDate)) adjustedStatus = "Overdue";
    return {
      ...invoice,
      localReceiptAmount: localApplied.receiptAmount,
      localTdsAmount: localApplied.tdsAmount,
      adjustedBalance,
      adjustedStatus,
      ageingDays: ageingDays(invoice.dueDate, adjustedBalance),
    };
  });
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

function printTable(title: string, description: string, headers: string[], rows: string[][]): boolean {
  const popup = window.open("", "_blank", "noopener,noreferrer,width=1100,height=720");
  if (!popup) return false;
  const headerHtml = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const bodyHtml = rows.length
    ? rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell || "-")}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${headers.length}">No rows available.</td></tr>`;
  popup.document.write(`
    <html>
      <head>
        <title>${escapeHtml(title)}</title>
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
        <h1>${escapeHtml(title)}</h1>
        <p>${escapeHtml(description)}</p>
        <table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>
        <script>window.onload = () => window.print();</script>
      </body>
    </html>
  `);
  popup.document.close();
  return true;
}

function receiptRegisterHeaders(): string[] {
  return [
    "Receipt Voucher Number",
    "Receipt Voucher Date",
    "Receipt Type",
    "Party Name",
    "Reference Invoice / Voucher",
    "Receipt Amount",
    "TDS Deducted",
    "Bank Charges",
    "Net Amount Received",
    "Receipt Mode",
    "Received Into Account",
    "Transaction Reference",
    "Receipt Date",
    "Status",
    "Attachments",
  ];
}

function receiptRegisterRow(row: ReceiptVoucher): string[] {
  return [
    row.receiptVoucherNumber,
    row.receiptVoucherDate,
    row.receiptType,
    row.partyName,
    row.referenceSalesInvoiceNumber || row.referenceVoucherNumber,
    String(row.receiptAmount),
    String(row.tdsDeducted),
    String(row.bankCharges),
    String(row.netAmountReceived),
    row.receiptMode,
    row.receivedIntoAccount,
    row.transactionReference,
    row.receiptDate,
    row.receiptStatus,
    String(row.attachments.length),
  ];
}

function exportReceipts(rows: ReceiptVoucher[], filename = "receipt-register.csv"): void {
  downloadCsv(filename, receiptRegisterHeaders(), rows.map(receiptRegisterRow));
}

function buildReportPreview(config: ReportConfig, vouchers: ReceiptVoucher[], adjustedInvoices: AdjustedInvoiceRow[]): ReportPreview {
  if (config.key === "customer-wise-receipt-report") {
    const rows = groupTotals(
      vouchers.filter((row) => isCustomerReceiptType(row.receiptType)),
      (row) => row.customerName || row.partyName,
      (row) => row.receiptAmount
    ).map(([party, amount]) => {
      const customerRows = vouchers.filter((row) => (row.customerName || row.partyName) === party);
      const tds = customerRows.reduce((sum, row) => sum + row.tdsDeducted, 0);
      const balance = adjustedInvoices.filter((row) => row.customerName === party).reduce((sum, row) => sum + row.adjustedBalance, 0);
      return {
        id: party,
        date: "",
        party,
        type: "Customer Receipt",
        mode: "",
        account: "",
        values: [party, String(customerRows.length), formatCurrency(amount), formatCurrency(tds), formatCurrency(balance)],
      };
    });
    return { ...config, headers: ["Customer", "Voucher Count", "Receipt Amount", "TDS Deducted", "Balance Receivable"], rows, emptyMessage: "No customer receipts are available." };
  }

  if (config.key === "bank-wise-receipt-report") {
    const bankRows = vouchers.filter((row) => row.receiptMode !== "Cash");
    const rows = groupTotals(bankRows, (row) => row.receivedIntoAccount, (row) => row.netAmountReceived).map(([account, amount]) => {
      const accountRows = bankRows.filter((row) => row.receivedIntoAccount === account);
      return {
        id: account,
        date: "",
        party: "",
        type: "",
        mode: "",
        account,
        values: [account, String(accountRows.length), formatCurrency(amount), uniqueSorted(accountRows.map((row) => row.receiptMode)).join(", ")],
      };
    });
    return { ...config, headers: ["Bank Account", "Voucher Count", "Net Receipts", "Modes"], rows, emptyMessage: "No bank receipts are available." };
  }

  if (config.key === "cash-receipt-report") {
    const rows = vouchers.filter((row) => row.receiptMode === "Cash").map((row) => ({
      id: row.id,
      date: row.receiptDate,
      party: row.partyName,
      type: row.receiptType,
      mode: row.receiptMode,
      account: row.receivedIntoAccount,
      values: [row.receiptVoucherNumber, formatDateForTable(row.receiptDate), row.partyName, formatCurrency(row.receiptAmount), row.receivedIntoAccount, row.receiptStatus],
    }));
    return { ...config, headers: ["Voucher No.", "Receipt Date", "Party", "Receipt Amount", "Cash Account", "Status"], rows, emptyMessage: "No cash receipts are available." };
  }

  if (config.key === "advance-receipt-report") {
    const rows = vouchers.filter((row) => row.receiptType === "Advance Receipt").map((row) => ({
      id: row.id,
      date: row.advanceReceiptDate || row.receiptDate,
      party: row.partyName,
      type: row.receiptType,
      mode: row.receiptMode,
      account: row.receivedIntoAccount,
      values: [row.receiptVoucherNumber, row.partyName, formatDateForTable(row.advanceReceiptDate || row.receiptDate), formatCurrency(row.advanceAmount), formatCurrency(row.adjustedAmount), formatCurrency(row.unadjustedAdvance), row.purpose],
    }));
    return { ...config, headers: ["Voucher No.", "Customer", "Advance Date", "Advance Amount", "Adjusted", "Unadjusted", "Purpose"], rows, emptyMessage: "No advance receipts are available." };
  }

  if (config.key === "outstanding-receivables-report") {
    const rows = adjustedInvoices.map((row) => ({
      id: row.id,
      date: row.invoiceDate,
      party: row.customerName,
      type: "Invoice",
      mode: "",
      account: "",
      values: [row.customerName, row.invoiceNumber, formatDateForTable(row.invoiceDate), formatCurrency(row.totalInvoiceValue), formatCurrency(row.amountReceived + row.localReceiptAmount + row.localTdsAmount), formatCurrency(row.adjustedBalance), row.adjustedStatus, String(row.ageingDays)],
    }));
    return { ...config, headers: ["Customer", "Invoice No.", "Invoice Date", "Invoice Amount", "Received / TDS", "Balance", "Status", "Ageing Days"], rows, emptyMessage: "No outstanding receivables are available." };
  }

  if (config.key === "monthly-receipt-report") {
    const monthRows = groupTotals(vouchers, (row) => monthKey(row.receiptDate || row.receiptVoucherDate), (row) => row.receiptAmount).map(([key, amount]) => {
      const monthRows = vouchers.filter((row) => monthKey(row.receiptDate || row.receiptVoucherDate) === key);
      return {
        id: key,
        date: key === "No date" ? "" : `${key}-01`,
        party: "",
        type: "",
        mode: "",
        account: "",
        values: [
          monthLabel(key),
          String(monthRows.length),
          formatCurrency(amount),
          formatCurrency(monthRows.reduce((sum, row) => sum + row.tdsDeducted, 0)),
          formatCurrency(monthRows.reduce((sum, row) => sum + row.bankCharges, 0)),
          formatCurrency(monthRows.reduce((sum, row) => sum + row.netAmountReceived, 0)),
        ],
      };
    });
    return { ...config, headers: ["Month", "Voucher Count", "Receipt Amount", "TDS Deducted", "Bank Charges", "Net Receipts"], rows: monthRows, emptyMessage: "No monthly receipts are available." };
  }

  if (config.key === "receipt-mode-wise-report") {
    const rows = groupTotals(vouchers, (row) => row.receiptMode, (row) => row.netAmountReceived).map(([mode, amount]) => {
      const modeRows = vouchers.filter((row) => row.receiptMode === mode);
      return {
        id: mode,
        date: "",
        party: "",
        type: "",
        mode,
        account: "",
        values: [mode, String(modeRows.length), formatCurrency(modeRows.reduce((sum, row) => sum + row.receiptAmount, 0)), formatCurrency(amount), uniqueSorted(modeRows.map((row) => row.receivedIntoAccount)).join(", ")],
      };
    });
    return { ...config, headers: ["Receipt Mode", "Voucher Count", "Gross Receipts", "Net Receipts", "Accounts"], rows, emptyMessage: "No mode-wise receipts are available." };
  }

  if (config.key === "income-receipt-report") {
    const rows = vouchers.filter((row) => row.receiptType === "Income Receipt").map((row) => ({
      id: row.id,
      date: row.receiptDate,
      party: row.partyName,
      type: row.receiptType,
      mode: row.receiptMode,
      account: row.receivedIntoAccount,
      values: [row.receiptVoucherNumber, row.incomeType, row.partyName, formatCurrency(row.receiptAmount), row.gstApplicable, formatCurrency(row.gstAmount), formatCurrency(row.tdsDeducted), formatCurrency(row.netAmountReceived)],
    }));
    return { ...config, headers: ["Voucher No.", "Income Type", "Party", "Receipt Amount", "GST Applicable", "GST Amount", "TDS Deducted", "Net Received"], rows, emptyMessage: "No income receipts are available." };
  }

  if (config.key === "refund-receipt-report") {
    const rows = vouchers.filter((row) => isRefundReceiptType(row.receiptType)).map((row) => ({
      id: row.id,
      date: row.receiptDate,
      party: row.partyName || row.partyDepartmentName,
      type: row.receiptType,
      mode: row.receiptMode,
      account: row.receivedIntoAccount,
      values: [row.receiptVoucherNumber, row.refundType || row.receiptType, row.partyName || row.partyDepartmentName, row.referenceVoucherNumber, formatCurrency(row.refundAmount || row.receiptAmount), row.receiptMode, row.receivedIntoAccount],
    }));
    return { ...config, headers: ["Voucher No.", "Refund Type", "Party / Department", "Reference No.", "Refund Amount", "Mode", "Received Into"], rows, emptyMessage: "No refund receipts are available." };
  }

  const rows = vouchers.map((row) => ({
    id: row.id,
    date: row.receiptDate || row.receiptVoucherDate,
    party: row.partyName,
    type: row.receiptType,
    mode: row.receiptMode,
    account: row.receivedIntoAccount,
    values: [
      row.receiptVoucherNumber,
      formatDateForTable(row.receiptVoucherDate),
      row.receiptType,
      row.partyName,
      row.referenceSalesInvoiceNumber || row.referenceVoucherNumber,
      formatCurrency(row.receiptAmount),
      formatCurrency(row.tdsDeducted),
      formatCurrency(row.bankCharges),
      formatCurrency(row.netAmountReceived),
      row.receiptMode,
      row.receivedIntoAccount,
      row.transactionReference,
      formatDateForTable(row.receiptDate),
      row.receiptStatus,
      String(row.attachments.length),
    ],
  }));
  return { ...config, headers: receiptRegisterHeaders(), rows, emptyMessage: "No receipt vouchers are available." };
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileTypeLabel(attachment: ReceiptAttachment): string {
  if (attachment.type) return attachment.type;
  const extension = attachment.name.split(".").pop();
  return extension ? extension.toUpperCase() : "File";
}

export default function BooksReceiptsPage() {
  const toast = useToast();
  const [activeDialog, setActiveDialog] = useState<"voucher" | "view" | "attachments" | "report" | null>(null);
  const [vouchers, setVouchers] = useState<ReceiptVoucher[]>(readStoredReceipts);
  const [salesInvoices, setSalesInvoices] = useState<SalesInvoiceLite[]>([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [receiptForm, setReceiptForm] = useState<ReceiptFormState>(() => createEmptyReceiptForm(nextReceiptNumber(readStoredReceipts())));
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("receipt-register");
  const [formErrors, setFormErrors] = useState<string[]>([]);

  const receiptCalculation = useMemo(() => calculateReceipt(receiptForm, salesInvoices, vouchers, editingVoucherId), [editingVoucherId, receiptForm, salesInvoices, vouchers]);
  const selectedVoucher = useMemo(() => vouchers.find((row) => row.id === selectedVoucherId) || null, [selectedVoucherId, vouchers]);
  const adjustedInvoices = useMemo(() => deriveAdjustedInvoices(salesInvoices, vouchers), [salesInvoices, vouchers]);
  const selectedReport = useMemo(() => reportConfigs.find((report) => report.key === selectedReportKey) || reportConfigs[0], [selectedReportKey]);
  const reportPreview = useMemo(() => buildReportPreview(selectedReport, vouchers, adjustedInvoices), [adjustedInvoices, selectedReport, vouchers]);
  const partyOptions = useMemo(() => uniqueSorted([...salesInvoices.map((row) => row.customerName), ...vouchers.map((row) => row.partyName), ...vouchers.map((row) => row.partyDepartmentName)]), [salesInvoices, vouchers]);
  const receiptTypeOptions = useMemo(() => uniqueSorted([...receiptTypes, ...vouchers.map((row) => row.receiptType)]), [vouchers]);
  const accountOptions = useMemo(() => (receiptForm.receiptMode === "Cash" ? cashAccounts : [...bankAccounts, "Bank Account"]), [receiptForm.receiptMode]);

  const totals = useMemo(() => {
    const totalReceipts = vouchers.reduce((sum, row) => sum + row.receiptAmount, 0);
    const customerReceipts = vouchers.filter((row) => isCustomerReceiptType(row.receiptType)).reduce((sum, row) => sum + row.receiptAmount, 0);
    const advanceReceipts = vouchers.filter((row) => row.receiptType === "Advance Receipt").reduce((sum, row) => sum + row.advanceAmount, 0);
    const incomeReceipts = vouchers.filter((row) => row.receiptType === "Income Receipt").reduce((sum, row) => sum + row.receiptAmount, 0);
    const loanReceipts = vouchers.filter((row) => row.receiptType === "Loan Received").reduce((sum, row) => sum + row.loanAmount, 0);
    const capitalIntroduced = vouchers.filter((row) => row.receiptType === "Capital Introduced").reduce((sum, row) => sum + row.capitalAmount, 0);
    const refundReceived = vouchers.filter((row) => row.receiptType === "Refund Received from Vendor").reduce((sum, row) => sum + row.refundAmount, 0);
    const gstRefundReceived = vouchers.filter((row) => row.receiptType === "GST Refund Received").reduce((sum, row) => sum + row.refundAmount, 0);
    const tdsRefundReceived = vouchers.filter((row) => row.receiptType === "TDS Refund Received").reduce((sum, row) => sum + row.refundAmount, 0);
    const bankReceipts = vouchers.filter((row) => row.receiptMode !== "Cash").reduce((sum, row) => sum + row.netAmountReceived, 0);
    const cashReceipts = vouchers.filter((row) => row.receiptMode === "Cash").reduce((sum, row) => sum + row.netAmountReceived, 0);
    const outstandingReceivables = adjustedInvoices.reduce((sum, row) => sum + row.adjustedBalance, 0);
    return {
      totalReceipts,
      customerReceipts,
      advanceReceipts,
      incomeReceipts,
      loanReceipts,
      capitalIntroduced,
      refundReceived,
      gstRefundReceived,
      tdsRefundReceived,
      bankReceipts,
      cashReceipts,
      outstandingReceivables,
      voucherCount: vouchers.length,
    };
  }, [adjustedInvoices, vouchers]);

  useEffect(() => {
    writeStoredReceipts(vouchers);
  }, [vouchers]);

  useEffect(() => {
    const reloadReceipts = () => {
      const rows = readStoredReceipts();
      setVouchers(rows);
      setReceiptForm(createEmptyReceiptForm(nextReceiptNumber(rows)));
      setEditingVoucherId(null);
      setSelectedVoucherId(null);
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, reloadReceipts);
    window.addEventListener(SELECTED_BOOK_EVENT, reloadReceipts);
    window.addEventListener("storage", reloadReceipts);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, reloadReceipts);
      window.removeEventListener(SELECTED_BOOK_EVENT, reloadReceipts);
      window.removeEventListener("storage", reloadReceipts);
    };
  }, []);

  useEffect(() => {
    let isActive = true;
    async function loadSalesInvoices() {
      setInvoiceLoading(true);
      setInvoiceError(null);
      try {
        const response = await api.get<BooksSalesInvoiceApiRow[]>("/books/sales-invoices", { params: getBooksApiParams() });
        if (!isActive) return;
        setSalesInvoices(Array.isArray(response.data) ? response.data.map(salesInvoiceFromApi) : []);
      } catch {
        if (!isActive) return;
        setSalesInvoices([]);
        setInvoiceError("Sales invoices could not be loaded. Customer receipt fields can still be entered manually.");
      } finally {
        if (isActive) setInvoiceLoading(false);
      }
    }
    void loadSalesInvoices();
    const reload = () => void loadSalesInvoices();
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("focus", reload);
    return () => {
      isActive = false;
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("focus", reload);
    };
  }, []);

  function updateReceiptForm<K extends keyof ReceiptFormState>(key: K, value: ReceiptFormState[K]) {
    setReceiptForm((current) => ({ ...current, [key]: value }));
  }

  function applyReceiptType(value: string) {
    const receiptType = normalizeReceiptType(value);
    setReceiptForm((current) => {
      const defaults = receiptTypeDefaults(receiptType);
      const nextAmount =
        receiptType === "Advance Receipt" ? current.advanceAmount
        : receiptType === "Loan Received" ? current.loanAmount
        : receiptType === "Capital Introduced" ? current.capitalAmount
        : isRefundReceiptType(receiptType) ? current.refundAmount
        : current.receiptAmount;
      return {
        ...current,
        ...defaults,
        receiptType,
        receiptAmount: nextAmount || current.receiptAmount,
        receiptMode: receiptType === "Cash Sales Collection" ? "Cash" : current.receiptMode || "Bank Transfer",
        receivedIntoAccount: receiptType === "Cash Sales Collection" ? "Cash Account" : current.receivedIntoAccount || bankAccounts[0],
        refundType:
          receiptType === "GST Refund Received" ? "GST Refund"
          : receiptType === "TDS Refund Received" ? "TDS Refund"
          : receiptType === "Refund Received from Vendor" ? "Refund from Vendor"
          : current.refundType,
      };
    });
  }

  function applyReceiptMode(value: string) {
    const receiptMode = normalizeReceiptMode(value);
    setReceiptForm((current) => ({
      ...current,
      receiptMode,
      receivedIntoAccount: receiptMode === "Cash" ? "Cash Account" : current.receivedIntoAccount && current.receivedIntoAccount !== "Cash Account" ? current.receivedIntoAccount : bankAccounts[0],
      bankName: receiptMode === "Cash" ? "" : current.bankName || "HDFC Bank",
      transactionReference: receiptMode === "Cash" ? "" : current.transactionReference,
      chequeNumber: receiptMode === "Cheque" ? current.chequeNumber : "",
      chequeDate: receiptMode === "Cheque" ? current.chequeDate : "",
    }));
  }

  function applyInvoiceSelection(value: string) {
    const invoice = salesInvoices.find((row) => row.invoiceNumber === value);
    if (!invoice) {
      setReceiptForm((current) => ({ ...current, salesInvoiceNumber: value, referenceSalesInvoiceNumber: value }));
      return;
    }
    const localApplied = invoiceLocalApplication(vouchers, invoice.invoiceNumber, editingVoucherId);
    const previousReceivedAmount = Math.max(0, invoice.amountReceived + localApplied.receiptAmount + localApplied.tdsAmount);
    const outstandingReceivable = Math.max(0, invoice.totalInvoiceValue - previousReceivedAmount);
    setReceiptForm((current) => ({
      ...current,
      receiptType: current.receiptType || "Customer Receipt",
      partyType: "Customer",
      partyName: invoice.customerName,
      partyGstinPan: invoice.customerGstin,
      customerName: invoice.customerName,
      salesInvoiceNumber: invoice.invoiceNumber,
      referenceSalesInvoiceNumber: invoice.invoiceNumber,
      receiptAgainst: "Invoice",
      invoiceDate: invoice.invoiceDate,
      invoiceAmount: String(invoice.totalInvoiceValue || ""),
      previousReceivedAmount: String(previousReceivedAmount || ""),
      outstandingReceivable: String(outstandingReceivable || ""),
      dueDate: invoice.dueDate,
      currentReceiptAmount: current.currentReceiptAmount || String(outstandingReceivable || ""),
      receiptAmount: current.receiptAmount || String(outstandingReceivable || ""),
    }));
  }

  function applyAmount(value: string) {
    setReceiptForm((current) => ({
      ...current,
      receiptAmount: value,
      currentReceiptAmount: isCustomerReceiptType(current.receiptType) ? value : current.currentReceiptAmount,
      advanceAmount: current.receiptType === "Advance Receipt" ? value : current.advanceAmount,
      loanAmount: current.receiptType === "Loan Received" ? value : current.loanAmount,
      capitalAmount: current.receiptType === "Capital Introduced" ? value : current.capitalAmount,
      refundAmount: isRefundReceiptType(current.receiptType) ? value : current.refundAmount,
    }));
  }

  function attachReceiptFiles(files: FileList | null) {
    if (!files?.length) return;
    const attachments = Array.from(files).map((file) => ({
      id: createClientId("receipt-attachment"),
      name: file.name,
      size: file.size,
      type: file.type,
      uploadedAt: new Date().toISOString(),
      file,
    }));
    setReceiptForm((current) => ({ ...current, attachments: [...current.attachments, ...attachments] }));
  }

  function removeReceiptAttachment(id: string) {
    setReceiptForm((current) => ({ ...current, attachments: current.attachments.filter((attachment) => attachment.id !== id) }));
  }

  function viewAttachment(attachment: ReceiptAttachment) {
    if (!attachment.file) {
      toast.info("This attachment metadata is saved. Re-upload the file to preview it in this browser session.");
      return;
    }
    const url = URL.createObjectURL(attachment.file);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadAttachment(attachment: ReceiptAttachment) {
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

  function validateReceiptForm(): string[] {
    const errors: string[] = [];
    if (!receiptForm.receiptVoucherNumber.trim()) errors.push("Receipt Voucher Number is mandatory.");
    if (!receiptForm.receiptVoucherDate) errors.push("Receipt Voucher Date is mandatory.");
    if (!receiptForm.receiptType) errors.push("Receipt Type is mandatory.");
    if (!receiptForm.partyName.trim() && !["GST Refund Received", "TDS Refund Received"].includes(receiptForm.receiptType)) errors.push("Party Name is mandatory where applicable.");
    if (receiptCalculation.receiptAmount <= 0) errors.push("Receipt Amount must be greater than 0.");
    if (!receiptForm.receivedIntoAccount.trim()) errors.push("Received Into Account is mandatory.");
    if (!receiptForm.receiptMode) errors.push("Receipt Mode is mandatory.");
    if (!receiptForm.receiptDate) errors.push("Receipt Date is mandatory.");
    if (receiptForm.receiptMode === "Cheque" && !receiptForm.chequeNumber.trim()) errors.push("Cheque Number is mandatory if receipt mode is Cheque.");
    if (["NEFT", "RTGS", "UPI", "Bank Transfer"].includes(receiptForm.receiptMode) && !receiptForm.transactionReference.trim()) errors.push("Transaction Reference Number is mandatory for NEFT / RTGS / UPI / Bank Transfer.");
    if (receiptForm.receiptAgainst === "Invoice" && isCustomerReceiptType(receiptForm.receiptType) && !receiptForm.salesInvoiceNumber.trim()) errors.push("Reference Invoice is mandatory when receipt is against invoice.");
    if (isCustomerReceiptType(receiptForm.receiptType) && receiptForm.receiptAgainst === "Invoice" && receiptCalculation.currentReceiptAmount > receiptCalculation.outstandingReceivable) {
      errors.push("Current Receipt Amount cannot exceed Outstanding Receivable unless recorded as an advance or excess receipt.");
    }
    if (receiptCalculation.bankCharges > receiptCalculation.receiptAmount) errors.push("Bank Charges cannot exceed Receipt Amount.");
    const duplicate = vouchers.some((row) => row.id !== editingVoucherId && row.receiptVoucherNumber.toLowerCase() === receiptForm.receiptVoucherNumber.trim().toLowerCase());
    if (duplicate) errors.push("Receipt Voucher Number already exists.");
    return errors;
  }

  function openVoucherDialog(seed?: Partial<ReceiptFormState>) {
    setEditingVoucherId(null);
    setSelectedVoucherId(null);
    setFormErrors([]);
    setReceiptForm({ ...createEmptyReceiptForm(nextReceiptNumber(vouchers)), ...seed });
    setActiveDialog("voucher");
  }

  function openCustomerReceipt(invoice: AdjustedInvoiceRow) {
    const amount = invoice.adjustedBalance > 0 ? String(invoice.adjustedBalance) : "";
    openVoucherDialog({
      receiptType: "Customer Receipt",
      partyType: "Customer",
      partyName: invoice.customerName,
      partyGstinPan: invoice.customerGstin,
      customerName: invoice.customerName,
      salesInvoiceNumber: invoice.invoiceNumber,
      referenceSalesInvoiceNumber: invoice.invoiceNumber,
      receiptAgainst: "Invoice",
      invoiceDate: invoice.invoiceDate,
      invoiceAmount: String(invoice.totalInvoiceValue || ""),
      previousReceivedAmount: String(invoice.amountReceived + invoice.localReceiptAmount + invoice.localTdsAmount || ""),
      outstandingReceivable: String(invoice.adjustedBalance || ""),
      currentReceiptAmount: amount,
      receiptAmount: amount,
      dueDate: invoice.dueDate,
    });
  }

  function openEditVoucher(row: ReceiptVoucher) {
    setEditingVoucherId(row.id);
    setSelectedVoucherId(row.id);
    setFormErrors([]);
    setReceiptForm(formFromVoucher(row));
    setActiveDialog("voucher");
  }

  function openViewVoucher(row?: ReceiptVoucher) {
    const target = row || selectedVoucher || vouchers[0];
    if (!target) {
      toast.info("No receipt voucher is available to view.");
      return;
    }
    setSelectedVoucherId(target.id);
    setActiveDialog("view");
  }

  function upsertReceiptVoucher() {
    const errors = validateReceiptForm();
    if (errors.length) {
      setFormErrors(errors);
      toast.error(errors[0]);
      return;
    }
    const nextVoucher = voucherFromForm(receiptForm, receiptCalculation, editingVoucherId);
    setVouchers((current) => (editingVoucherId ? current.map((row) => (row.id === editingVoucherId ? nextVoucher : row)) : [nextVoucher, ...current]));
    setSelectedVoucherId(nextVoucher.id);
    setEditingVoucherId(null);
    setFormErrors([]);
    setActiveDialog(null);
    toast.success(editingVoucherId ? "Receipt voucher updated." : "Receipt voucher created.");
  }

  function deleteVoucher(id: string) {
    setVouchers((current) => current.filter((row) => row.id !== id));
    setSelectedVoucherId((current) => (current === id ? null : current));
    toast.success("Receipt voucher deleted.");
  }

  function printReceiptVoucher(row: ReceiptVoucher) {
    const headers = ["Field", "Value"];
    const rows = [
      ["Receipt Voucher Number", row.receiptVoucherNumber],
      ["Receipt Voucher Date", formatDateForTable(row.receiptVoucherDate)],
      ["Receipt Type", row.receiptType],
      ["Party Name", row.partyName],
      ["Reference", row.referenceSalesInvoiceNumber || row.referenceVoucherNumber],
      ["Receipt Amount", formatCurrency(row.receiptAmount)],
      ["TDS Deducted", formatCurrency(row.tdsDeducted)],
      ["Bank Charges", formatCurrency(row.bankCharges)],
      ["Net Amount Received", formatCurrency(row.netAmountReceived)],
      ["Receipt Mode", row.receiptMode],
      ["Received Into Account", row.receivedIntoAccount],
      ["Transaction Reference", row.transactionReference],
      ["Status", row.receiptStatus],
    ];
    if (printTable(`Receipt Voucher ${row.receiptVoucherNumber}`, "Receipt voucher print preview", headers, rows)) {
      toast.success("Receipt voucher opened for printing.");
    } else {
      toast.error("Unable to open print preview. Please allow pop-ups and try again.");
    }
  }

  function openReport(key: ReportKey) {
    setSelectedReportKey(key);
    setActiveDialog("report");
  }

  const summaryCards = [
    { label: "Total Receipts", value: formatCurrency(totals.totalReceipts), icon: IndianRupee },
    { label: "Customer Receipts", value: formatCurrency(totals.customerReceipts), icon: ReceiptText },
    { label: "Advance Receipts", value: formatCurrency(totals.advanceReceipts), icon: ArrowDownToLine },
    { label: "Income Receipts", value: formatCurrency(totals.incomeReceipts), icon: BarChart3 },
    { label: "Loan Receipts", value: formatCurrency(totals.loanReceipts), icon: Landmark },
    { label: "Capital Introduced", value: formatCurrency(totals.capitalIntroduced), icon: WalletCards },
    { label: "Refund Received", value: formatCurrency(totals.refundReceived), icon: ShieldCheck },
    { label: "GST Refund Received", value: formatCurrency(totals.gstRefundReceived), icon: FileText },
    { label: "TDS Refund Received", value: formatCurrency(totals.tdsRefundReceived), icon: FileSpreadsheet },
    { label: "Bank Receipts", value: formatCurrency(totals.bankReceipts), icon: Banknote },
    { label: "Cash Receipts", value: formatCurrency(totals.cashReceipts), icon: CreditCard },
    { label: "Outstanding Receivables", value: formatCurrency(totals.outstandingReceivables), icon: AlertCircle },
    { label: "Number of Receipt Vouchers", value: formatNumber(totals.voucherCount), icon: Table2 },
  ];

  const receiptColumns: TableColumn<ReceiptVoucher>[] = [
    { key: "voucher", header: "Receipt Voucher Number", render: (row) => <span className="font-semibold text-slate-900">{row.receiptVoucherNumber}</span> },
    { key: "date", header: "Receipt Voucher Date", render: (row) => formatDateForTable(row.receiptVoucherDate) },
    { key: "type", header: "Receipt Type", render: (row) => row.receiptType },
    { key: "party", header: "Party Name", render: (row) => row.partyName || "-" },
    { key: "reference", header: "Reference Invoice / Voucher", render: (row) => row.referenceSalesInvoiceNumber || row.referenceVoucherNumber || "-" },
    { key: "amount", header: "Receipt Amount", className: "text-right", render: (row) => formatCurrency(row.receiptAmount) },
    { key: "tds", header: "TDS Deducted", className: "text-right", render: (row) => formatCurrency(row.tdsDeducted) },
    { key: "charges", header: "Bank Charges", className: "text-right", render: (row) => formatCurrency(row.bankCharges) },
    { key: "net", header: "Net Amount Received", className: "text-right", render: (row) => formatCurrency(row.netAmountReceived) },
    { key: "mode", header: "Receipt Mode", render: (row) => row.receiptMode },
    { key: "account", header: "Received Into Account", render: (row) => row.receivedIntoAccount },
    { key: "transaction", header: "Transaction Reference", render: (row) => row.transactionReference || row.chequeNumber || "-" },
    { key: "receiptDate", header: "Receipt Date", render: (row) => formatDateForTable(row.receiptDate) },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.receiptStatus} /> },
    { key: "attachments", header: "Attachments", render: (row) => <button type="button" onClick={() => { setSelectedVoucherId(row.id); setActiveDialog("attachments"); }} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950"><Paperclip className="h-3.5 w-3.5" />{row.attachments.length}</button> },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex items-center gap-1">
          <IconButton icon={Eye} label="View" onClick={() => openViewVoucher(row)} />
          <IconButton icon={Edit3} label="Edit" onClick={() => openEditVoucher(row)} />
          <IconButton icon={Trash2} label="Delete" onClick={() => deleteVoucher(row.id)} />
          <IconButton icon={Download} label="Export" onClick={() => exportReceipts([row], `${row.receiptVoucherNumber}.csv`)} />
          <IconButton icon={Printer} label="Print Voucher" onClick={() => printReceiptVoucher(row)} />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Receipts"
          subtitle="Money received, invoice adjustment, advances, income, refunds, bank/cash impact, and reports."
          icon={ReceiptText}
          actions={
            <>
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportReceipts(vouchers)} />
              <ActionButton
                icon={FileDown}
                label="Export PDF"
                onClick={() => {
                  if (printTable("Receipt Register", "Receipt register export preview", receiptRegisterHeaders(), vouchers.map(receiptRegisterRow))) toast.success("Receipt Register opened for PDF export.");
                  else toast.error("Unable to open PDF export preview. Please allow pop-ups and try again.");
                }}
              />
              <ActionButton icon={Plus} label="Create Receipt Voucher" variant="primary" onClick={() => openVoucherDialog()} />
            </>
          }
        />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          {summaryCards.map((card) => (
            <SummaryCard key={card.label} label={card.label} value={card.value} icon={card.icon} />
          ))}
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,0.55fr)]">
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <SectionHeader title="Customer Receipt Adjustment" subtitle="Invoice balances after receipts, TDS deduction, and local voucher adjustment." icon={WalletCards} />
          <div className="p-4">
            {invoiceError ? (
              <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{invoiceError}</div>
            ) : null}
            {invoiceLoading ? (
              <EmptyState title="Loading sales invoices" message="Fetching open invoices for receipt adjustment." />
            ) : adjustedInvoices.length ? (
              <div className="overflow-x-auto">
                <table className="min-w-[920px] w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Customer Name</th>
                      <th className="px-3 py-2">Sales Invoice Number</th>
                      <th className="px-3 py-2">Invoice Date</th>
                      <th className="px-3 py-2 text-right">Invoice Amount</th>
                      <th className="px-3 py-2 text-right">Previous Received</th>
                      <th className="px-3 py-2 text-right">Balance Receivable</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {adjustedInvoices.slice(0, 6).map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 font-semibold text-slate-900">{row.customerName}</td>
                        <td className="px-3 py-2 text-slate-600">{row.invoiceNumber}</td>
                        <td className="px-3 py-2 text-slate-600">{formatDateForTable(row.invoiceDate)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatCurrency(row.totalInvoiceValue)}</td>
                        <td className="px-3 py-2 text-right text-slate-600">{formatCurrency(row.amountReceived + row.localReceiptAmount + row.localTdsAmount)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatCurrency(row.adjustedBalance)}</td>
                        <td className="px-3 py-2"><StatusPill status={row.adjustedStatus} /></td>
                        <td className="px-3 py-2">
                          <ActionButton icon={Plus} label="Receipt" onClick={() => openCustomerReceipt(row)} disabled={row.adjustedBalance <= 0} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState message="No sales invoices are available for customer receipt adjustment." />
            )}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <SectionHeader title="Receipt Mode Tracking" subtitle="Cash and bank collections grouped by receipt mode." icon={CreditCard} />
          <div className="space-y-2 p-4">
            {receiptModes.map((mode) => {
              const rows = vouchers.filter((row) => row.receiptMode === mode);
              const total = rows.reduce((sum, row) => sum + row.netAmountReceived, 0);
              return (
                <div key={mode} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{mode}</p>
                    <p className="text-[11px] text-slate-500">{rows.length} vouchers</p>
                  </div>
                  <p className="text-sm font-bold text-slate-900">{formatCurrency(total)}</p>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Receipt Register" subtitle="Search, filter, paginate, export, print, and manage receipt vouchers." icon={Table2} />
        <ReceiptRegisterTable
          rows={vouchers}
          columns={receiptColumns}
          partyOptions={partyOptions}
          receiptTypeOptions={receiptTypeOptions}
          accountOptions={uniqueSorted([...bankAccounts, ...cashAccounts, ...vouchers.map((row) => row.receivedIntoAccount)])}
          onExportRows={(rows) => {
            exportReceipts(rows);
            toast.success(rows.length ? "Receipt register exported." : "Receipt register template exported.");
          }}
          onPrintRows={(rows) => {
            if (printTable("Receipt Register", "Filtered receipt register", receiptRegisterHeaders(), rows.map(receiptRegisterRow))) toast.success("Receipt Register opened for printing.");
            else toast.error("Unable to open print view. Please allow pop-ups and try again.");
          }}
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <WorkflowSummaryCard
          title="Advance Receipts"
          icon={ArrowDownToLine}
          rows={vouchers.filter((row) => row.receiptType === "Advance Receipt")}
          primary={(row) => row.partyName}
          secondary={(row) => row.purpose || row.expectedInvoiceDate}
          amount={(row) => row.unadjustedAdvance}
          emptyText="No advance receipts are recorded."
        />
        <WorkflowSummaryCard
          title="Income Receipts"
          icon={BarChart3}
          rows={vouchers.filter((row) => row.receiptType === "Income Receipt")}
          primary={(row) => row.incomeType}
          secondary={(row) => row.partyName}
          amount={(row) => row.netAmountReceived}
          emptyText="No income receipts are recorded."
        />
        <WorkflowSummaryCard
          title="Loans, Capital and Refunds"
          icon={Landmark}
          rows={vouchers.filter((row) => row.receiptType === "Loan Received" || row.receiptType === "Capital Introduced" || isRefundReceiptType(row.receiptType))}
          primary={(row) => row.receiptType}
          secondary={(row) => row.partyName || row.partyDepartmentName || row.lenderName || row.ownerPartnerName}
          amount={(row) => row.receiptAmount}
          emptyText="No loan, capital, or refund receipts are recorded."
        />
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Receipt Reports" subtitle="Register, customer, bank, cash, advance, outstanding, monthly, mode, income, and refund reports." icon={BarChart3} />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
          {reportConfigs.map((report) => (
            <button key={report.key} type="button" onClick={() => openReport(report.key)} className="min-h-[118px] rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <FileSpreadsheet className="h-4 w-4" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-900">{report.title}</p>
              <p className="mt-1 text-xs text-slate-500">{report.description}</p>
            </button>
          ))}
        </div>
      </section>

      {activeDialog === "voucher" ? (
        <ActionDialog title={editingVoucherId ? "Edit Receipt Voucher" : "Create Receipt Voucher"} subtitle="Record money received, adjustment, mode, ledger impact, and supporting proof." onClose={() => { setActiveDialog(null); setEditingVoucherId(null); setFormErrors([]); }}>
          <div className="space-y-4">
            {formErrors.length ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                <p className="text-xs font-bold text-rose-700">Validation messages</p>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-rose-700">
                  {formErrors.map((error) => <li key={error}>{error}</li>)}
                </ul>
              </div>
            ) : null}

            <FormSection title="Receipt Voucher Details" icon={ReceiptText}>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField label="Receipt Voucher Number" value={receiptForm.receiptVoucherNumber} onChange={(value) => updateReceiptForm("receiptVoucherNumber", value)} required />
                <FormField label="Receipt Voucher Date" type="date" value={receiptForm.receiptVoucherDate} onChange={(value) => updateReceiptForm("receiptVoucherDate", value)} required />
                <SelectField label="Receipt Type" value={receiptForm.receiptType} onChange={applyReceiptType} options={receiptTypes.map((value) => ({ value, label: value }))} required />
                <SelectField label="Party Type" value={receiptForm.partyType} onChange={(value) => updateReceiptForm("partyType", normalizePartyType(value))} options={partyTypes.map((value) => ({ value, label: value }))} required />
                <SearchableSelectField label="Party Name" value={receiptForm.partyName} onChange={(value) => updateReceiptForm("partyName", value)} options={partyOptions} required />
                <FormField label="Party GSTIN / PAN" value={receiptForm.partyGstinPan} onChange={(value) => updateReceiptForm("partyGstinPan", value.toUpperCase())} />
                <SelectField label="Receipt Against" value={receiptForm.receiptAgainst} onChange={(value) => updateReceiptForm("receiptAgainst", normalizeReceiptAgainst(value))} options={receiptAgainstOptions.map((value) => ({ value, label: value }))} required />
                <SearchableSelectField label="Reference Sales Invoice Number" value={receiptForm.salesInvoiceNumber || receiptForm.referenceSalesInvoiceNumber} onChange={applyInvoiceSelection} options={salesInvoices.map((row) => row.invoiceNumber)} />
                <FormField label="Reference Voucher Number" value={receiptForm.referenceVoucherNumber} onChange={(value) => updateReceiptForm("referenceVoucherNumber", value)} />
                <div className="md:col-span-3">
                  <TextAreaField label="Receipt Description" value={receiptForm.receiptDescription} onChange={(value) => updateReceiptForm("receiptDescription", value)} />
                </div>
              </div>
            </FormSection>

            {isCustomerReceiptType(receiptForm.receiptType) ? (
              <FormSection title="Customer Receipt Workflow" icon={WalletCards}>
                <div className="grid gap-3 md:grid-cols-4">
                  <SearchableSelectField label="Customer Name" value={receiptForm.customerName || receiptForm.partyName} onChange={(value) => { updateReceiptForm("customerName", value); updateReceiptForm("partyName", value); }} options={partyOptions} required />
                  <FormField label="Sales Invoice Number" value={receiptForm.salesInvoiceNumber} onChange={applyInvoiceSelection} required />
                  <FormField label="Invoice Date" type="date" value={receiptForm.invoiceDate} onChange={(value) => updateReceiptForm("invoiceDate", value)} />
                  <FormField label="Invoice Amount" type="number" value={receiptCalculation.invoiceAmount ? String(receiptCalculation.invoiceAmount) : receiptForm.invoiceAmount} onChange={(value) => updateReceiptForm("invoiceAmount", value)} />
                  <FormField label="Previous Received Amount" value={formatCurrency(receiptCalculation.previousReceivedAmount)} readOnly />
                  <FormField label="Outstanding Receivable" value={formatCurrency(receiptCalculation.outstandingReceivable)} readOnly />
                  <FormField label="Current Receipt Amount" type="number" value={receiptForm.currentReceiptAmount || receiptForm.receiptAmount} onChange={applyAmount} required />
                  <FormField label="TDS Deducted by Customer" type="number" value={receiptForm.tdsDeducted} onChange={(value) => updateReceiptForm("tdsDeducted", value)} />
                  <FormField label="Bank Charges" type="number" value={receiptForm.bankCharges} onChange={(value) => updateReceiptForm("bankCharges", value)} />
                  <FormField label="Net Amount Received" value={formatCurrency(receiptCalculation.netAmountReceived)} readOnly />
                  <FormField label="Balance Receivable" value={formatCurrency(receiptCalculation.balanceReceivable)} readOnly />
                  <FormField label="Due Date" type="date" value={receiptForm.dueDate} onChange={(value) => updateReceiptForm("dueDate", value)} />
                  <FormField label="Receipt Status" value={receiptCalculation.receiptStatus} readOnly />
                </div>
              </FormSection>
            ) : null}

            {receiptForm.receiptType === "Advance Receipt" ? (
              <FormSection title="Advance Receipt Workflow" icon={ArrowDownToLine}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="Customer Name" value={receiptForm.customerName || receiptForm.partyName} onChange={(value) => { updateReceiptForm("customerName", value); updateReceiptForm("partyName", value); }} required />
                  <FormField label="Advance Receipt Date" type="date" value={receiptForm.advanceReceiptDate} onChange={(value) => updateReceiptForm("advanceReceiptDate", value)} />
                  <FormField label="Advance Amount" type="number" value={receiptForm.advanceAmount || receiptForm.receiptAmount} onChange={applyAmount} required />
                  <FormField label="Purpose" value={receiptForm.purpose} onChange={(value) => updateReceiptForm("purpose", value)} />
                  <FormField label="Expected Invoice Date" type="date" value={receiptForm.expectedInvoiceDate} onChange={(value) => updateReceiptForm("expectedInvoiceDate", value)} />
                  <FormField label="Adjusted Amount" type="number" value={receiptForm.adjustedAmount} onChange={(value) => updateReceiptForm("adjustedAmount", value)} />
                  <FormField label="Balance Advance Available" value={formatCurrency(receiptCalculation.balanceAdvanceAvailable)} readOnly />
                  <FormField label="Unadjusted Advance" value={formatCurrency(receiptCalculation.unadjustedAdvance)} readOnly />
                </div>
              </FormSection>
            ) : null}

            {receiptForm.receiptType === "Income Receipt" ? (
              <FormSection title="Income Receipt Workflow" icon={BarChart3}>
                <div className="grid gap-3 md:grid-cols-3">
                  <SelectField label="Income Type" value={receiptForm.incomeType} onChange={(value) => updateReceiptForm("incomeType", value)} options={incomeTypes.map((value) => ({ value, label: value }))} required />
                  <FormField label="Party Name" value={receiptForm.partyName} onChange={(value) => updateReceiptForm("partyName", value)} />
                  <FormField label="Receipt Amount" type="number" value={receiptForm.receiptAmount} onChange={applyAmount} required />
                  <SelectField label="GST Applicable" value={receiptForm.gstApplicable} onChange={(value) => updateReceiptForm("gstApplicable", value === "Yes" ? "Yes" : "No")} options={[{ value: "No", label: "No" }, { value: "Yes", label: "Yes" }]} includePlaceholder={false} />
                  <FormField label="GST Amount" type="number" value={receiptForm.gstApplicable === "Yes" ? receiptForm.gstAmount : ""} onChange={(value) => updateReceiptForm("gstAmount", value)} readOnly={receiptForm.gstApplicable === "No"} />
                  <FormField label="TDS Deducted" type="number" value={receiptForm.tdsDeducted} onChange={(value) => updateReceiptForm("tdsDeducted", value)} />
                  <FormField label="Net Amount Received" value={formatCurrency(receiptCalculation.netAmountReceived)} readOnly />
                </div>
              </FormSection>
            ) : null}

            {receiptForm.receiptType === "Loan Received" ? (
              <FormSection title="Loan Received Workflow" icon={Landmark}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="Lender Name" value={receiptForm.lenderName || receiptForm.partyName} onChange={(value) => { updateReceiptForm("lenderName", value); updateReceiptForm("partyName", value); }} required />
                  <FormField label="Loan Agreement Number" value={receiptForm.loanAgreementNumber} onChange={(value) => updateReceiptForm("loanAgreementNumber", value)} />
                  <FormField label="Loan Amount" type="number" value={receiptForm.loanAmount || receiptForm.receiptAmount} onChange={applyAmount} required />
                  <FormField label="Loan Receipt Date" type="date" value={receiptForm.receiptDate} onChange={(value) => updateReceiptForm("receiptDate", value)} />
                  <FormField label="Interest Rate" type="number" value={receiptForm.interestRate} onChange={(value) => updateReceiptForm("interestRate", value)} />
                  <FormField label="Tenure" value={receiptForm.tenure} onChange={(value) => updateReceiptForm("tenure", value)} />
                </div>
              </FormSection>
            ) : null}

            {receiptForm.receiptType === "Capital Introduced" ? (
              <FormSection title="Capital Introduced Workflow" icon={WalletCards}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="Owner / Partner Name" value={receiptForm.ownerPartnerName || receiptForm.partyName} onChange={(value) => { updateReceiptForm("ownerPartnerName", value); updateReceiptForm("partyName", value); }} required />
                  <FormField label="Capital Amount" type="number" value={receiptForm.capitalAmount || receiptForm.receiptAmount} onChange={applyAmount} required />
                  <FormField label="Date" type="date" value={receiptForm.receiptDate} onChange={(value) => updateReceiptForm("receiptDate", value)} />
                </div>
              </FormSection>
            ) : null}

            {isRefundReceiptType(receiptForm.receiptType) ? (
              <FormSection title="Refund Received Workflow" icon={ShieldCheck}>
                <div className="grid gap-3 md:grid-cols-3">
                  <SelectField label="Refund Type" value={receiptForm.refundType} onChange={(value) => updateReceiptForm("refundType", value)} options={refundTypes.map((value) => ({ value, label: value }))} required />
                  <FormField label="Party / Department Name" value={receiptForm.partyDepartmentName || receiptForm.partyName} onChange={(value) => { updateReceiptForm("partyDepartmentName", value); updateReceiptForm("partyName", value); }} />
                  <FormField label="Reference Number" value={receiptForm.referenceVoucherNumber} onChange={(value) => updateReceiptForm("referenceVoucherNumber", value)} />
                  <FormField label="Refund Amount" type="number" value={receiptForm.refundAmount || receiptForm.receiptAmount} onChange={applyAmount} required />
                  <FormField label="Receipt Date" type="date" value={receiptForm.receiptDate} onChange={(value) => updateReceiptForm("receiptDate", value)} />
                </div>
              </FormSection>
            ) : null}

            {!isCustomerReceiptType(receiptForm.receiptType) && receiptForm.receiptType !== "Advance Receipt" && receiptForm.receiptType !== "Income Receipt" && receiptForm.receiptType !== "Loan Received" && receiptForm.receiptType !== "Capital Introduced" && !isRefundReceiptType(receiptForm.receiptType) ? (
              <FormSection title="Other Receipt Details" icon={ReceiptText}>
                <div className="grid gap-3 md:grid-cols-3">
                  <FormField label="Party Name" value={receiptForm.partyName} onChange={(value) => updateReceiptForm("partyName", value)} required />
                  <FormField label="Receipt Amount" type="number" value={receiptForm.receiptAmount} onChange={applyAmount} required />
                  <TextAreaField label="Remarks" value={receiptForm.remarks} onChange={(value) => updateReceiptForm("remarks", value)} />
                </div>
              </FormSection>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
              <div className="space-y-4">
                <FormSection title="Receipt Mode and Bank / Cash Ledger" icon={CreditCard}>
                  <div className="grid gap-3 md:grid-cols-3">
                    <FormField label="Receipt Amount" type="number" value={receiptForm.receiptAmount || String(receiptCalculation.receiptAmount || "")} onChange={applyAmount} required />
                    <SelectField label="Receipt Mode" value={receiptForm.receiptMode} onChange={applyReceiptMode} options={receiptModes.map((value) => ({ value, label: value }))} required />
                    <SelectField label="Received Into Account" value={receiptForm.receivedIntoAccount} onChange={(value) => updateReceiptForm("receivedIntoAccount", value)} options={accountOptions.map((value) => ({ value, label: value }))} required />
                    <FormField label="Bank Name" value={receiptForm.bankName} onChange={(value) => updateReceiptForm("bankName", value)} readOnly={receiptForm.receiptMode === "Cash"} />
                    <FormField label="Account Number" value={receiptForm.accountNumber} onChange={(value) => updateReceiptForm("accountNumber", value)} readOnly={receiptForm.receiptMode === "Cash"} />
                    <FormField label="Transaction Reference Number / UTR" value={receiptForm.transactionReference} onChange={(value) => updateReceiptForm("transactionReference", value)} readOnly={receiptForm.receiptMode === "Cash" || receiptForm.receiptMode === "Cheque"} />
                    <FormField label="Cheque Number" value={receiptForm.chequeNumber} onChange={(value) => updateReceiptForm("chequeNumber", value)} readOnly={receiptForm.receiptMode !== "Cheque"} />
                    <FormField label="Cheque Date" type="date" value={receiptForm.chequeDate} onChange={(value) => updateReceiptForm("chequeDate", value)} readOnly={receiptForm.receiptMode !== "Cheque"} />
                    <FormField label="Receipt Date" type="date" value={receiptForm.receiptDate} onChange={(value) => updateReceiptForm("receiptDate", value)} required />
                    <FormField label="Bank Charges" type="number" value={receiptForm.bankCharges} onChange={(value) => updateReceiptForm("bankCharges", value)} />
                    <FormField label="Net Amount Received" value={formatCurrency(receiptCalculation.netAmountReceived)} readOnly />
                    <FormField label="Receipt Status" value={receiptCalculation.receiptStatus} readOnly />
                    <div className="md:col-span-3">
                      <TextAreaField label="Remarks" value={receiptForm.remarks} onChange={(value) => updateReceiptForm("remarks", value)} />
                    </div>
                  </div>
                </FormSection>

                <FormSection title="Attach Supporting Proof" icon={Upload}>
                  <AttachmentList attachments={receiptForm.attachments} onAttach={attachReceiptFiles} onRemove={removeReceiptAttachment} onView={viewAttachment} onDownload={downloadAttachment} />
                </FormSection>
              </div>

              <div className="space-y-4">
                <FormSection title="Calculation Summary" icon={IndianRupee}>
                  <CalculationSummary calculation={receiptCalculation} />
                </FormSection>
                <FormSection title="Bank / Cash Ledger Impact" icon={Banknote}>
                  <LedgerImpactPreview calculation={receiptCalculation} />
                </FormSection>
                <FormSection title="Accounting Entry Preview" icon={FileText}>
                  <AccountingEntryPreview rows={receiptCalculation.accountingRows} />
                </FormSection>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={() => setActiveDialog(null)} />
              <ActionButton icon={Save} label={editingVoucherId ? "Update" : "Save Voucher"} variant="primary" onClick={upsertReceiptVoucher} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view" && selectedVoucher ? (
        <ActionDialog title="View Receipt Voucher" subtitle={`Voucher ${selectedVoucher.receiptVoucherNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <DetailRow label="Receipt Voucher Number" value={selectedVoucher.receiptVoucherNumber} />
              <DetailRow label="Receipt Voucher Date" value={formatDateForTable(selectedVoucher.receiptVoucherDate)} />
              <DetailRow label="Receipt Type" value={selectedVoucher.receiptType} />
              <DetailRow label="Party Name" value={selectedVoucher.partyName} />
              <DetailRow label="Receipt Amount" value={formatCurrency(selectedVoucher.receiptAmount)} />
              <DetailRow label="TDS Deducted" value={formatCurrency(selectedVoucher.tdsDeducted)} />
              <DetailRow label="Bank Charges" value={formatCurrency(selectedVoucher.bankCharges)} />
              <DetailRow label="Net Amount Received" value={formatCurrency(selectedVoucher.netAmountReceived)} />
              <DetailRow label="Receipt Mode" value={selectedVoucher.receiptMode} />
              <DetailRow label="Received Into Account" value={selectedVoucher.receivedIntoAccount} />
              <DetailRow label="Reference" value={selectedVoucher.referenceSalesInvoiceNumber || selectedVoucher.referenceVoucherNumber} />
              <DetailRow label="Status" value={selectedVoucher.receiptStatus} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <FormSection title="Ledger Impact" icon={Banknote}>
                <LedgerImpactPreview calculation={calculateReceipt(formFromVoucher(selectedVoucher), salesInvoices, vouchers, selectedVoucher.id)} />
              </FormSection>
              <FormSection title="Accounting Entry Preview" icon={FileText}>
                <AccountingEntryPreview rows={calculateReceipt(formFromVoucher(selectedVoucher), salesInvoices, vouchers, selectedVoucher.id).accountingRows} />
              </FormSection>
            </div>
            <FormSection title="Attachments" icon={Paperclip}>
              <AttachmentList attachments={selectedVoucher.attachments} onView={viewAttachment} onDownload={downloadAttachment} />
            </FormSection>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={Printer} label="Print Voucher" onClick={() => printReceiptVoucher(selectedVoucher)} />
              <ActionButton icon={Edit3} label="Edit" variant="primary" onClick={() => openEditVoucher(selectedVoucher)} />
              <ActionButton icon={X} label="Close" onClick={() => setActiveDialog(null)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "attachments" && selectedVoucher ? (
        <ActionDialog title="Attachments" subtitle={`Supporting files for ${selectedVoucher.receiptVoucherNumber}`} onClose={() => setActiveDialog(null)}>
          <AttachmentList attachments={selectedVoucher.attachments} onView={viewAttachment} onDownload={downloadAttachment} />
        </ActionDialog>
      ) : null}

      {activeDialog === "report" ? (
        <ReportDialog
          report={reportPreview}
          parties={partyOptions}
          receiptTypes={receiptTypeOptions}
          accounts={uniqueSorted([...bankAccounts, ...cashAccounts, ...vouchers.map((row) => row.receivedIntoAccount)])}
          onClose={() => setActiveDialog(null)}
          onExportExcel={(rows) => {
            downloadCsv(`${reportPreview.key}.csv`, reportPreview.headers, rows.map((row) => row.values));
            toast.success(`${reportPreview.title} exported.`);
          }}
          onExportPdf={(rows) => {
            if (printTable(reportPreview.title, reportPreview.description, reportPreview.headers, rows.map((row) => row.values))) toast.success(`${reportPreview.title} opened for PDF export.`);
            else toast.error("Unable to open report export. Please allow pop-ups and try again.");
          }}
          onPrint={(rows) => {
            if (printTable(reportPreview.title, reportPreview.description, reportPreview.headers, rows.map((row) => row.values))) toast.success(`${reportPreview.title} opened for printing.`);
            else toast.error("Unable to open report print view. Please allow pop-ups and try again.");
          }}
        />
      ) : null}
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  variant = "secondary",
  onClick,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  variant?: "primary" | "secondary";
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors cursor-pointer",
        variant === "primary"
          ? "bg-slate-900 text-white hover:bg-slate-800"
          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900",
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
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
      aria-label={label}
      title={label}
    >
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

function SectionHeader({
  title,
  subtitle,
  icon: Icon,
  actions,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  actions?: ReactNode;
}) {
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

function StatusPill({ status }: { status: ReceiptStatus }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
        status === "Received" && "bg-emerald-50 text-emerald-700",
        status === "Partly Received" && "bg-blue-50 text-blue-700",
        status === "Pending" && "bg-amber-50 text-amber-700",
        status === "Overdue" && "bg-rose-50 text-rose-700"
      )}
    >
      {status}
    </span>
  );
}

function EmptyState({ title = "No receipt data available", message }: { title?: string; message: string }) {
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

function FormField({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  readOnly = false,
}: {
  label: string;
  value?: string;
  onChange?: (value: string) => void;
  type?: string;
  required?: boolean;
  readOnly?: boolean;
}) {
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
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        rows={3}
        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  required = false,
  includePlaceholder = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean;
  includePlaceholder?: boolean;
}) {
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
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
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
      <input
        list={listId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      />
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
      <p className="mt-1 break-words text-sm font-semibold text-slate-900">{value || "-"}</p>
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

function ReceiptRegisterTable({
  rows,
  columns,
  partyOptions,
  receiptTypeOptions,
  accountOptions,
  onExportRows,
  onPrintRows,
}: {
  rows: ReceiptVoucher[];
  columns: TableColumn<ReceiptVoucher>[];
  partyOptions: string[];
  receiptTypeOptions: string[];
  accountOptions: string[];
  onExportRows: (rows: ReceiptVoucher[]) => void;
  onPrintRows: (rows: ReceiptVoucher[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [receiptType, setReceiptType] = useState("all");
  const [party, setParty] = useState("all");
  const [mode, setMode] = useState("all");
  const [account, setAccount] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 6;

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return rows.filter((row) => {
      const rowDate = parseDateValue(row.receiptDate || row.receiptVoucherDate);
      return (
        (!normalizedQuery || rowText(row).toLowerCase().includes(normalizedQuery)) &&
        (receiptType === "all" || row.receiptType === receiptType) &&
        (party === "all" || row.partyName === party || row.customerName === party || row.partyDepartmentName === party) &&
        (mode === "all" || row.receiptMode === mode) &&
        (account === "all" || row.receivedIntoAccount === account) &&
        (from === null || (rowDate !== null && rowDate >= from)) &&
        (to === null || (rowDate !== null && rowDate <= to))
      );
    });
  }, [account, fromDate, mode, page, party, query, receiptType, rows, toDate]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const visibleRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => setPage(1), [account, fromDate, mode, party, query, receiptType, toDate]);

  return (
    <div className="p-4">
      <div className="mb-3 grid gap-2 md:grid-cols-[minmax(180px,1.1fr)_repeat(5,minmax(130px,0.75fr))]">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search receipts" className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs outline-none focus:ring-2 focus:ring-slate-200" />
        </label>
        <select value={receiptType} onChange={(event) => setReceiptType(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Receipt type filter">
          <option value="all">All types</option>
          {receiptTypeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <select value={party} onChange={(event) => setParty(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Party filter">
          <option value="all">All parties</option>
          {partyOptions.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <select value={mode} onChange={(event) => setMode(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Receipt mode filter">
          <option value="all">All modes</option>
          {receiptModes.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <select value={account} onChange={(event) => setAccount(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Received account filter">
          <option value="all">All accounts</option>
          {accountOptions.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <div className="grid grid-cols-2 gap-2">
          <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="From date" />
          <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="To date" />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{filteredRows.length} of {rows.length} vouchers</p>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => onExportRows(filteredRows)} />
          <ActionButton icon={FileDown} label="Export PDF" onClick={() => onPrintRows(filteredRows)} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-[1680px] w-full text-left text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
            <tr>
              {columns.map((column) => (
                <th key={column.key} className={cn("px-3 py-2 font-semibold", column.className)}>{column.header}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {visibleRows.length ? visibleRows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50/70">
                {columns.map((column) => (
                  <td key={column.key} className={cn("px-3 py-2 align-top text-slate-600", column.className)}>{column.render(row)}</td>
                ))}
              </tr>
            )) : (
              <tr>
                <td colSpan={columns.length}>
                  <EmptyState message="No receipt vouchers match the selected filters." />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">Page {safePage} of {pageCount}</p>
        <div className="flex gap-2">
          <ActionButton icon={ChevronLeft} label="Previous" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={safePage <= 1} />
          <ActionButton icon={ChevronRight} label="Next" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={safePage >= pageCount} />
        </div>
      </div>
    </div>
  );
}

function WorkflowSummaryCard({
  title,
  icon: Icon,
  rows,
  primary,
  secondary,
  amount,
  emptyText,
}: {
  title: string;
  icon: LucideIcon;
  rows: ReceiptVoucher[];
  primary: (row: ReceiptVoucher) => string;
  secondary: (row: ReceiptVoucher) => string;
  amount: (row: ReceiptVoucher) => number;
  emptyText: string;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <SectionHeader title={title} subtitle={`${rows.length} vouchers`} icon={Icon} />
      <div className="space-y-2 p-4">
        {rows.length ? rows.slice(0, 5).map((row) => (
          <div key={row.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900">{primary(row) || row.receiptVoucherNumber}</p>
                <p className="mt-1 truncate text-[11px] text-slate-500">{secondary(row) || row.receiptType}</p>
              </div>
              <p className="text-xs font-bold text-slate-900">{formatCurrency(amount(row))}</p>
            </div>
          </div>
        )) : <EmptyState message={emptyText} />}
      </div>
    </section>
  );
}

function CalculationSummary({ calculation }: { calculation: ReceiptCalculation }) {
  const rows = [
    ["Receipt Amount", formatCurrency(calculation.receiptAmount)],
    ["TDS Deducted", formatCurrency(calculation.tdsDeducted)],
    ["Bank Charges", formatCurrency(calculation.bankCharges)],
    ["Net Amount Received", formatCurrency(calculation.netAmountReceived)],
    ["Outstanding Receivable", formatCurrency(calculation.outstandingReceivable)],
    ["Balance Receivable", formatCurrency(calculation.balanceReceivable)],
    ["Receipt Status", calculation.receiptStatus],
  ];
  return (
    <div className="space-y-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-xs">
          <span className="text-slate-500">{label}</span>
          <span className="font-semibold text-slate-900">{value}</span>
        </div>
      ))}
    </div>
  );
}

function LedgerImpactPreview({ calculation }: { calculation: ReceiptCalculation }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-xs font-semibold text-slate-900">{calculation.ledgerAccount}</p>
      <p className="mt-1 text-[11px] text-slate-500">Debit impact</p>
      <p className="mt-3 text-lg font-bold text-slate-900">{formatCurrency(calculation.netAmountReceived)}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <DetailRow label="Credit Account" value={calculation.creditAccount} />
        <DetailRow label="Status" value={calculation.receiptStatus} />
      </div>
    </div>
  );
}

function AccountingEntryPreview({ rows }: { rows: AccountingRow[] }) {
  if (!rows.length) return <EmptyState message="Enter receipt amount and mode to preview accounting entry." />;
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Account</th>
            <th className="px-3 py-2 text-center">Dr / Cr</th>
            <th className="px-3 py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, index) => (
            <tr key={`${row.side}-${row.account}-${index}`}>
              <td className="px-3 py-2 font-semibold text-slate-900">{row.account}</td>
              <td className="px-3 py-2 text-center text-slate-600">{row.side}</td>
              <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatCurrency(row.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AttachmentList({
  attachments,
  onAttach,
  onRemove,
  onView,
  onDownload,
}: {
  attachments: ReceiptAttachment[];
  onAttach?: (files: FileList | null) => void;
  onRemove?: (id: string) => void;
  onView?: (attachment: ReceiptAttachment) => void;
  onDownload?: (attachment: ReceiptAttachment) => void;
}) {
  return (
    <div className="space-y-3">
      {onAttach ? (
        <label className="flex min-h-[96px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center transition hover:border-slate-400 hover:bg-slate-100">
          <Upload className="h-5 w-5 text-slate-500" />
          <span className="mt-2 text-xs font-semibold text-slate-700">Attach file</span>
          <span className="mt-1 text-[11px] text-slate-500">PDF, image, Excel, Word, and supporting documents</span>
          <input type="file" multiple className="hidden" onChange={(event) => { onAttach(event.target.files); event.currentTarget.value = ""; }} />
        </label>
      ) : null}

      {attachments.length ? (
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">File Name</th>
                <th className="px-3 py-2 text-left">File Type</th>
                <th className="px-3 py-2 text-left">Upload Date</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attachments.map((attachment) => (
                <tr key={attachment.id}>
                  <td className="px-3 py-2">
                    <p className="font-semibold text-slate-900">{attachment.name}</p>
                    <p className="text-[11px] text-slate-500">{formatFileSize(attachment.size)}</p>
                  </td>
                  <td className="px-3 py-2 text-slate-600">{fileTypeLabel(attachment)}</td>
                  <td className="px-3 py-2 text-slate-600">{new Date(attachment.uploadedAt).toLocaleDateString("en-IN")}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      {onView ? <IconButton icon={Eye} label="View" onClick={() => onView(attachment)} /> : null}
                      {onDownload ? <IconButton icon={Download} label="Download" onClick={() => onDownload(attachment)} /> : null}
                      {onRemove ? <IconButton icon={Trash2} label="Delete" onClick={() => onRemove(attachment.id)} /> : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No attachments" message="Supporting proof is optional for receipt vouchers." />
      )}
    </div>
  );
}

function ReportDialog({
  report,
  parties,
  receiptTypes,
  accounts,
  onClose,
  onExportExcel,
  onExportPdf,
  onPrint,
}: {
  report: ReportPreview;
  parties: string[];
  receiptTypes: string[];
  accounts: string[];
  onClose: () => void;
  onExportExcel: (rows: ReportTableRow[]) => void;
  onExportPdf: (rows: ReportTableRow[]) => void;
  onPrint: (rows: ReportTableRow[]) => void;
}) {
  const [party, setParty] = useState("all");
  const [receiptType, setReceiptType] = useState("all");
  const [mode, setMode] = useState("all");
  const [account, setAccount] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const filteredRows = useMemo(() => {
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return report.rows.filter((row) => {
      const rowDate = parseDateValue(row.date);
      return (
        (party === "all" || row.party === party) &&
        (receiptType === "all" || row.type === receiptType) &&
        (mode === "all" || row.mode === mode) &&
        (account === "all" || row.account === account) &&
        (from === null || (rowDate !== null && rowDate >= from)) &&
        (to === null || (rowDate !== null && rowDate <= to))
      );
    });
  }, [account, fromDate, mode, party, receiptType, report.rows, toDate]);

  return (
    <ActionDialog title={report.title} subtitle={report.description} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-2 md:grid-cols-5">
          <select value={party} onChange={(event) => setParty(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Party filter">
            <option value="all">All parties</option>
            {parties.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <select value={receiptType} onChange={(event) => setReceiptType(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Receipt type filter">
            <option value="all">All receipt types</option>
            {receiptTypes.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <select value={mode} onChange={(event) => setMode(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Receipt mode filter">
            <option value="all">All modes</option>
            {receiptModes.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <select value={account} onChange={(event) => setAccount(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Account filter">
            <option value="all">All accounts</option>
            {accounts.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report from date" />
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="Report to date" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">{filteredRows.length} report rows</p>
          <div className="flex flex-wrap gap-2">
            <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => onExportExcel(filteredRows)} />
            <ActionButton icon={FileDown} label="Export PDF" onClick={() => onExportPdf(filteredRows)} />
            <ActionButton icon={Printer} label="Print" onClick={() => onPrint(filteredRows)} />
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-[980px] w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr>
                {report.headers.map((header) => <th key={header} className="px-3 py-2">{header}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length ? filteredRows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70">
                  {row.values.map((value, index) => <td key={`${row.id}-${index}`} className="px-3 py-2 text-slate-600">{value || "-"}</td>)}
                </tr>
              )) : (
                <tr>
                  <td colSpan={report.headers.length}>
                    <EmptyState message={report.emptyMessage} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </ActionDialog>
  );
}
