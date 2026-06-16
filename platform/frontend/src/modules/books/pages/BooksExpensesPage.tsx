import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BarChart3,
  BriefcaseBusiness,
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

type YesNo = "Yes" | "No";
type GstTaxTreatment = "Intra-state" | "Inter-state";
type PaymentStatus = "Paid" | "Partly Paid" | "Unpaid" | "Overdue";
type TdsPayableStatus = "Payable" | "Paid";
type ChallanStatus = "Pending" | "Paid" | "Not Applicable";
type ItcStatus = "Eligible" | "Ineligible";

type ExpenseCategory =
  | "Rent"
  | "Salary"
  | "Electricity Bill"
  | "Internet Bill"
  | "Office Expenses"
  | "Printing and Stationery"
  | "Travelling Expenses"
  | "Professional Fees"
  | "Repairs and Maintenance"
  | "Bank Charges"
  | "Software Subscription"
  | "Advertisement Expenses"
  | "Freight / Delivery Charges"
  | "Interest on Loan"
  | "Other Expenses";

type ExpenseAttachment = {
  id: string;
  name: string;
  size: number;
  type: string;
  uploadedAt: string;
  file?: File;
};

type ExpenseVendor = {
  id: string;
  vendorName: string;
  gstin: string;
  pan: string;
  billingAddress: string;
  state: string;
  contactNumber: string;
  email: string;
  bankName: string;
  bankAccountNumber: string;
  ifscCode: string;
  paymentTerms: string;
  openingPayable: number;
};

type ExpenseVoucher = {
  id: string;
  voucherNumber: string;
  voucherDate: string;
  vendorName: string;
  vendorGstin: string;
  vendorPan: string;
  vendorAddress: string;
  expenseCategory: ExpenseCategory;
  expenseLedger: string;
  expenseDescription: string;
  invoiceNumber: string;
  invoiceDate: string;
  gstTaxTreatment: GstTaxTreatment;
  taxableAmount: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  totalBillAmount: number;
  itcStatus: ItcStatus;
  tdsApplicable: YesNo;
  tdsSection: string;
  tdsRate: number;
  tdsAmount: number;
  tcsApplicable: YesNo;
  tcsAmount: number;
  netPayable: number;
  paidAmount: number;
  balancePayable: number;
  paymentMode: string;
  paymentDate: string;
  dueDate: string;
  paymentStatus: PaymentStatus;
  remarks: string;
  tdsPayableStatus: TdsPayableStatus;
  challanStatus: ChallanStatus;
  attachments: ExpenseAttachment[];
};

type ExpenseFormState = {
  voucherNumber: string;
  voucherDate: string;
  vendorName: string;
  vendorGstin: string;
  vendorPan: string;
  vendorAddress: string;
  expenseCategory: ExpenseCategory | "";
  expenseLedger: string;
  expenseDescription: string;
  invoiceNumber: string;
  invoiceDate: string;
  gstTaxTreatment: GstTaxTreatment;
  taxableAmount: string;
  gstRate: string;
  itcStatus: ItcStatus;
  tdsApplicable: YesNo;
  tdsSection: string;
  tdsRate: string;
  tcsApplicable: YesNo;
  tcsAmount: string;
  paidAmount: string;
  paymentMode: string;
  paymentDate: string;
  dueDate: string;
  remarks: string;
  tdsPayableStatus: TdsPayableStatus;
  challanStatus: ChallanStatus;
  attachments: ExpenseAttachment[];
};

type ExpenseCalculation = {
  taxableAmount: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  totalBillAmount: number;
  tdsAmount: number;
  tcsAmount: number;
  netPayable: number;
  paidAmount: number;
  balancePayable: number;
  paymentStatus: PaymentStatus;
  ageingDays: number;
};

type VendorDetailRow = ExpenseVendor & {
  totalExpenseValue: number;
  totalPaid: number;
  outstandingPayable: number;
};

type PayableRow = {
  id: string;
  vendorName: string;
  voucherNumber: string;
  invoiceNumber: string;
  invoiceDate: string;
  billAmount: number;
  tdsAmount: number;
  netPayable: number;
  paidAmount: number;
  balancePayable: number;
  dueDate: string;
  ageingDays: number;
  paymentStatus: PaymentStatus;
  paymentMode: string;
  lastPaymentDate: string;
};

type GstInputRow = {
  id: string;
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  expenseCategory: ExpenseCategory;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalInputGst: number;
  itcStatus: ItcStatus;
};

type TdsReportRow = {
  id: string;
  vendorName: string;
  pan: string;
  expenseCategory: ExpenseCategory;
  tdsSection: string;
  taxableAmount: number;
  tdsRate: number;
  tdsAmount: number;
  paymentDate: string;
  tdsPayableStatus: TdsPayableStatus;
  challanStatus: ChallanStatus;
};

type ReportKey =
  | "expense-register"
  | "vendor-wise-expense"
  | "gst-input-summary"
  | "tds-payable-report"
  | "outstanding-payable-report"
  | "monthly-expense-report"
  | "category-wise-expense-report";

type ReportConfig = {
  key: ReportKey;
  title: string;
  description: string;
};

type ReportRow = {
  id: string;
  date: string;
  vendorName: string;
  category: string;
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
  supplierGstin?: string;
  supplier_gstin?: string;
  gstin?: string;
  pan?: string;
  supplierState?: string;
  supplier_state?: string;
  state?: string;
  supplierAddress?: string;
  supplier_address?: string;
  address?: string;
  billingAddress?: string;
  billing_address?: string;
  contactNumber?: string;
  contact_number?: string;
  mobile?: string;
  phone?: string;
  email?: string;
  paymentTerms?: string;
  payment_terms?: string;
  bankName?: string;
  bank_name?: string;
  bankAccountNumber?: string;
  bank_account_number?: string;
  ifscCode?: string;
  ifsc_code?: string;
  openingPayable?: number | string;
  opening_payable?: number | string;
  isActive?: boolean;
  is_active?: boolean;
};

const expenseCategories: ExpenseCategory[] = [
  "Rent",
  "Salary",
  "Electricity Bill",
  "Internet Bill",
  "Office Expenses",
  "Printing and Stationery",
  "Travelling Expenses",
  "Professional Fees",
  "Repairs and Maintenance",
  "Bank Charges",
  "Software Subscription",
  "Advertisement Expenses",
  "Freight / Delivery Charges",
  "Interest on Loan",
  "Other Expenses",
];

const ledgersByCategory: Record<ExpenseCategory, string> = {
  Rent: "Rent Expense Ledger",
  Salary: "Salary Expense Ledger",
  "Electricity Bill": "Electricity Expense Ledger",
  "Internet Bill": "Internet Expense Ledger",
  "Office Expenses": "Office Expense Ledger",
  "Printing and Stationery": "Printing and Stationery Ledger",
  "Travelling Expenses": "Travelling Expense Ledger",
  "Professional Fees": "Professional Fees Ledger",
  "Repairs and Maintenance": "Repairs and Maintenance Ledger",
  "Bank Charges": "Bank Charges Ledger",
  "Software Subscription": "Software Subscription Ledger",
  "Advertisement Expenses": "Advertisement Expense Ledger",
  "Freight / Delivery Charges": "Freight and Delivery Ledger",
  "Interest on Loan": "Interest on Loan Ledger",
  "Other Expenses": "Other Expense Ledger",
};

const gstRateOptions = ["0", "3", "5", "12", "18", "28"];
const paymentModes = ["Bank Transfer", "UPI", "Cheque", "Cash", "Credit Card", "Net Banking"];
const tdsSections = ["194C - Contractors", "194I - Rent", "194J - Professional Fees", "194H - Commission", "194A - Interest", "Other"];
const paymentTermOptions = ["Due on Receipt", "7 Days", "15 Days", "30 Days", "45 Days", "60 Days"];
const paymentStatusOptions: PaymentStatus[] = ["Paid", "Partly Paid", "Unpaid", "Overdue"];
const itcStatusOptions: ItcStatus[] = ["Eligible", "Ineligible"];
const tdsPayableStatusOptions: TdsPayableStatus[] = ["Payable", "Paid"];
const challanStatusOptions: ChallanStatus[] = ["Pending", "Paid", "Not Applicable"];
const reportConfigs: ReportConfig[] = [
  { key: "expense-register", title: "Expense Register", description: "Voucher-wise expense booking with GST, TDS, payments, and balances." },
  { key: "vendor-wise-expense", title: "Vendor-wise Expense Report", description: "Vendor totals, paid amount, and outstanding payable." },
  { key: "gst-input-summary", title: "GST Input Summary", description: "Input GST by vendor, category, GST rate, and ITC status." },
  { key: "tds-payable-report", title: "TDS Payable Report", description: "TDS deductions, payable status, and challan tracking." },
  { key: "outstanding-payable-report", title: "Outstanding Payable Report", description: "Open vendor balances with due dates and ageing." },
  { key: "monthly-expense-report", title: "Monthly Expense Report", description: "Month-wise expense, GST, TDS, paid, and outstanding totals." },
  { key: "category-wise-expense-report", title: "Category-wise Expense Report", description: "Expense ledger and category-level control totals." },
];

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const BOOKS_SUPPLIER_STORAGE_PREFIX = "books_suppliers";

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

function addDays(dateValue: string, days: number): string {
  const parsed = new Date(`${dateValue}T00:00:00`);
  if (!dateValue || Number.isNaN(parsed.getTime())) return "";
  parsed.setDate(parsed.getDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function parseDaysFromTerms(paymentTerms: string): number {
  const match = paymentTerms.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function ageingDays(dueDate: string, balancePayable: number): number {
  if (balancePayable <= 0) return 0;
  const due = parseDateValue(dueDate);
  if (!due) return 0;
  return Math.max(0, Math.floor((currentDateStart() - due) / 86400000));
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

function financialYearMonthOptions(referenceDate = new Date()): string[] {
  const financialYearStart = referenceDate.getMonth() >= 3 ? referenceDate.getFullYear() : referenceDate.getFullYear() - 1;
  return Array.from({ length: 12 }, (_, index) => {
    const monthIndex = (3 + index) % 12;
    const year = financialYearStart + Math.floor((3 + index) / 12);
    return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  });
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b));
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
    ? rows.map((row) => `<tr>${row.values.map((cell) => `<td>${escapeHtml(cell || "-")}</td>`).join("")}</tr>`).join("")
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

function rowText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(rowText).join(" ");
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(rowText).join(" ");
  return String(value);
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileTypeLabel(attachment: ExpenseAttachment): string {
  if (attachment.type) return attachment.type;
  const extension = attachment.name.split(".").pop();
  return extension ? extension.toUpperCase() : "File";
}

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getSupplierStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${BOOKS_SUPPLIER_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function readVendorMasters(): ExpenseVendor[] {
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  const keys = [
    getSupplierStorageKey(companyId, entityBookId),
    getSupplierStorageKey(companyId, null),
    getSupplierStorageKey(null, null),
  ];
  const rows: ExpenseVendor[] = [];

  for (const key of keys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as BooksSupplierStorageRow;
        if (row.isActive === false || row.is_active === false) continue;
        const vendorName = String(row.supplierName || row.supplier_name || row.legalName || row.legal_name || "").trim();
        if (!vendorName) continue;
        rows.push({
          id: String(row.id || `${key}-${rows.length}`),
          vendorName,
          gstin: String(row.supplierGstin || row.supplier_gstin || row.gstin || "").trim().toUpperCase(),
          pan: String(row.pan || "").trim().toUpperCase(),
          billingAddress: String(row.supplierAddress || row.supplier_address || row.billingAddress || row.billing_address || row.address || "").trim(),
          state: String(row.supplierState || row.supplier_state || row.state || "").trim(),
          contactNumber: String(row.contactNumber || row.contact_number || row.mobile || row.phone || "").trim(),
          email: String(row.email || "").trim(),
          bankName: String(row.bankName || row.bank_name || "").trim(),
          bankAccountNumber: String(row.bankAccountNumber || row.bank_account_number || "").trim(),
          ifscCode: String(row.ifscCode || row.ifsc_code || "").trim(),
          paymentTerms: String(row.paymentTerms || row.payment_terms || "").trim() || "30 Days",
          openingPayable: toNumber(row.openingPayable || row.opening_payable),
        });
      }
    } catch {
      // Ignore invalid local master rows; fallback vendors keep the page usable.
    }
  }

  const seen = new Set<string>();
  const uniqueRows = rows.filter((row) => {
    const key = `${row.vendorName}|${row.gstin}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueRows;
}

function vendorOptionLabels(vendors: ExpenseVendor[]): string[] {
  return vendors.map((vendor) => `${vendor.vendorName} - ${vendor.gstin || vendor.pan || "No GSTIN"}`);
}

function findVendorByInput(vendors: ExpenseVendor[], value: string): ExpenseVendor | undefined {
  const normalized = value.trim().toLowerCase();
  return vendors.find((vendor) => {
    const label = `${vendor.vendorName} - ${vendor.gstin || vendor.pan || "No GSTIN"}`.toLowerCase();
    return normalized === vendor.vendorName.toLowerCase() || normalized === vendor.gstin.toLowerCase() || normalized === vendor.pan.toLowerCase() || normalized === label;
  });
}

function nextVoucherNumber(rows: ExpenseVoucher[]): string {
  return `EDOX-EXP-${String(rows.length + 1).padStart(4, "0")}`;
}

function createEmptyExpenseForm(voucherNumber = "EDOX-EXP-0001"): ExpenseFormState {
  return {
    voucherNumber,
    voucherDate: todayIso(),
    vendorName: "",
    vendorGstin: "",
    vendorPan: "",
    vendorAddress: "",
    expenseCategory: "",
    expenseLedger: "",
    expenseDescription: "",
    invoiceNumber: "",
    invoiceDate: "",
    gstTaxTreatment: "Intra-state",
    taxableAmount: "",
    gstRate: "18",
    itcStatus: "Eligible",
    tdsApplicable: "No",
    tdsSection: "",
    tdsRate: "",
    tcsApplicable: "No",
    tcsAmount: "",
    paidAmount: "",
    paymentMode: "",
    paymentDate: "",
    dueDate: "",
    remarks: "",
    tdsPayableStatus: "Payable",
    challanStatus: "Not Applicable",
    attachments: [],
  };
}

function calculateExpense(form: ExpenseFormState): ExpenseCalculation {
  const taxableAmount = Math.max(0, toNumber(form.taxableAmount));
  const gstRate = Math.max(0, toNumber(form.gstRate));
  const totalGst = taxableAmount * (gstRate / 100);
  const cgst = form.gstTaxTreatment === "Intra-state" ? totalGst / 2 : 0;
  const sgst = form.gstTaxTreatment === "Intra-state" ? totalGst / 2 : 0;
  const igst = form.gstTaxTreatment === "Inter-state" ? totalGst : 0;
  const totalBillAmount = taxableAmount + totalGst;
  const tdsRate = form.tdsApplicable === "Yes" ? Math.max(0, toNumber(form.tdsRate)) : 0;
  const tdsAmount = form.tdsApplicable === "Yes" ? taxableAmount * (tdsRate / 100) : 0;
  const tcsAmount = form.tcsApplicable === "Yes" ? Math.max(0, toNumber(form.tcsAmount)) : 0;
  const netPayable = Math.max(0, totalBillAmount - tdsAmount + tcsAmount);
  const paidAmount = Math.min(Math.max(0, toNumber(form.paidAmount)), netPayable);
  const balancePayable = Math.max(0, netPayable - paidAmount);
  let paymentStatus: PaymentStatus = "Unpaid";
  if (paidAmount > 0 && paidAmount < netPayable) paymentStatus = "Partly Paid";
  if (netPayable > 0 && paidAmount >= netPayable) paymentStatus = "Paid";
  if (balancePayable > 0 && ageingDays(form.dueDate, balancePayable) > 0) paymentStatus = "Overdue";

  return {
    taxableAmount,
    gstRate,
    cgst,
    sgst,
    igst,
    totalGst,
    totalBillAmount,
    tdsAmount,
    tcsAmount,
    netPayable,
    paidAmount,
    balancePayable,
    paymentStatus,
    ageingDays: ageingDays(form.dueDate, balancePayable),
  };
}

function calculationFromVoucher(voucher: ExpenseVoucher): ExpenseCalculation {
  return {
    taxableAmount: voucher.taxableAmount,
    gstRate: voucher.gstRate,
    cgst: voucher.cgst,
    sgst: voucher.sgst,
    igst: voucher.igst,
    totalGst: voucher.totalGst,
    totalBillAmount: voucher.totalBillAmount,
    tdsAmount: voucher.tdsAmount,
    tcsAmount: voucher.tcsAmount,
    netPayable: voucher.netPayable,
    paidAmount: voucher.paidAmount,
    balancePayable: voucher.balancePayable,
    paymentStatus: voucher.paymentStatus,
    ageingDays: ageingDays(voucher.dueDate, voucher.balancePayable),
  };
}

function voucherFromForm(form: ExpenseFormState, calculation: ExpenseCalculation, existingId?: string): ExpenseVoucher {
  const expenseCategory = (form.expenseCategory || "Other Expenses") as ExpenseCategory;
  return {
    id: existingId || createClientId("expense-voucher"),
    voucherNumber: form.voucherNumber.trim(),
    voucherDate: form.voucherDate,
    vendorName: form.vendorName.trim(),
    vendorGstin: form.vendorGstin.trim().toUpperCase(),
    vendorPan: form.vendorPan.trim().toUpperCase(),
    vendorAddress: form.vendorAddress.trim(),
    expenseCategory,
    expenseLedger: form.expenseLedger.trim() || ledgersByCategory[expenseCategory],
    expenseDescription: form.expenseDescription.trim(),
    invoiceNumber: form.invoiceNumber.trim(),
    invoiceDate: form.invoiceDate,
    gstTaxTreatment: form.gstTaxTreatment,
    taxableAmount: calculation.taxableAmount,
    gstRate: calculation.gstRate,
    cgst: calculation.cgst,
    sgst: calculation.sgst,
    igst: calculation.igst,
    totalGst: calculation.totalGst,
    totalBillAmount: calculation.totalBillAmount,
    itcStatus: form.itcStatus,
    tdsApplicable: form.tdsApplicable,
    tdsSection: form.tdsApplicable === "Yes" ? form.tdsSection : "",
    tdsRate: form.tdsApplicable === "Yes" ? toNumber(form.tdsRate) : 0,
    tdsAmount: calculation.tdsAmount,
    tcsApplicable: form.tcsApplicable,
    tcsAmount: calculation.tcsAmount,
    netPayable: calculation.netPayable,
    paidAmount: calculation.paidAmount,
    balancePayable: calculation.balancePayable,
    paymentMode: form.paymentMode,
    paymentDate: form.paymentDate,
    dueDate: form.dueDate,
    paymentStatus: calculation.paymentStatus,
    remarks: form.remarks.trim(),
    tdsPayableStatus: form.tdsApplicable === "Yes" ? form.tdsPayableStatus : "Payable",
    challanStatus: form.tdsApplicable === "Yes" ? form.challanStatus : "Not Applicable",
    attachments: form.attachments,
  };
}

function formFromVoucher(voucher: ExpenseVoucher): ExpenseFormState {
  return {
    voucherNumber: voucher.voucherNumber,
    voucherDate: voucher.voucherDate,
    vendorName: voucher.vendorName,
    vendorGstin: voucher.vendorGstin,
    vendorPan: voucher.vendorPan,
    vendorAddress: voucher.vendorAddress,
    expenseCategory: voucher.expenseCategory,
    expenseLedger: voucher.expenseLedger,
    expenseDescription: voucher.expenseDescription,
    invoiceNumber: voucher.invoiceNumber,
    invoiceDate: voucher.invoiceDate,
    gstTaxTreatment: voucher.gstTaxTreatment,
    taxableAmount: String(voucher.taxableAmount),
    gstRate: String(voucher.gstRate),
    itcStatus: voucher.itcStatus,
    tdsApplicable: voucher.tdsApplicable,
    tdsSection: voucher.tdsSection,
    tdsRate: voucher.tdsRate ? String(voucher.tdsRate) : "",
    tcsApplicable: voucher.tcsApplicable,
    tcsAmount: voucher.tcsAmount ? String(voucher.tcsAmount) : "",
    paidAmount: voucher.paidAmount ? String(voucher.paidAmount) : "",
    paymentMode: voucher.paymentMode,
    paymentDate: voucher.paymentDate,
    dueDate: voucher.dueDate,
    remarks: voucher.remarks,
    tdsPayableStatus: voucher.tdsPayableStatus,
    challanStatus: voucher.challanStatus,
    attachments: voucher.attachments,
  };
}

function deriveVendorRows(vendors: ExpenseVendor[], vouchers: ExpenseVoucher[]): VendorDetailRow[] {
  const vendorNames = new Set([...vendors.map((vendor) => vendor.vendorName), ...vouchers.map((voucher) => voucher.vendorName)]);
  return Array.from(vendorNames).map((vendorName) => {
    const master = vendors.find((vendor) => vendor.vendorName === vendorName) || {
      id: `vendor-${vendorName}`,
      vendorName,
      gstin: "",
      pan: "",
      billingAddress: "",
      state: "",
      contactNumber: "",
      email: "",
      bankName: "",
      bankAccountNumber: "",
      ifscCode: "",
      paymentTerms: "",
      openingPayable: 0,
    };
    const vendorVouchers = vouchers.filter((voucher) => voucher.vendorName === vendorName);
    return {
      ...master,
      totalExpenseValue: vendorVouchers.reduce((sum, row) => sum + row.totalBillAmount, 0),
      totalPaid: vendorVouchers.reduce((sum, row) => sum + row.paidAmount, 0),
      outstandingPayable: master.openingPayable + vendorVouchers.reduce((sum, row) => sum + row.balancePayable, 0),
    };
  });
}

function derivePayableRows(vouchers: ExpenseVoucher[]): PayableRow[] {
  return vouchers.map((voucher) => ({
    id: voucher.id,
    vendorName: voucher.vendorName,
    voucherNumber: voucher.voucherNumber,
    invoiceNumber: voucher.invoiceNumber,
    invoiceDate: voucher.invoiceDate,
    billAmount: voucher.totalBillAmount,
    tdsAmount: voucher.tdsAmount,
    netPayable: voucher.netPayable,
    paidAmount: voucher.paidAmount,
    balancePayable: voucher.balancePayable,
    dueDate: voucher.dueDate,
    ageingDays: ageingDays(voucher.dueDate, voucher.balancePayable),
    paymentStatus: voucher.paymentStatus,
    paymentMode: voucher.paymentMode,
    lastPaymentDate: voucher.paymentDate,
  }));
}

function deriveGstRows(vouchers: ExpenseVoucher[]): GstInputRow[] {
  return vouchers.map((voucher) => ({
    id: voucher.id,
    vendorName: voucher.vendorName,
    invoiceNumber: voucher.invoiceNumber,
    invoiceDate: voucher.invoiceDate,
    expenseCategory: voucher.expenseCategory,
    gstRate: voucher.gstRate,
    cgst: voucher.cgst,
    sgst: voucher.sgst,
    igst: voucher.igst,
    totalInputGst: voucher.totalGst,
    itcStatus: voucher.itcStatus,
  }));
}

function deriveTdsRows(vouchers: ExpenseVoucher[]): TdsReportRow[] {
  return vouchers
    .filter((voucher) => voucher.tdsApplicable === "Yes" || voucher.tdsAmount > 0)
    .map((voucher) => ({
      id: voucher.id,
      vendorName: voucher.vendorName,
      pan: voucher.vendorPan,
      expenseCategory: voucher.expenseCategory,
      tdsSection: voucher.tdsSection,
      taxableAmount: voucher.taxableAmount,
      tdsRate: voucher.tdsRate,
      tdsAmount: voucher.tdsAmount,
      paymentDate: voucher.paymentDate,
      tdsPayableStatus: voucher.tdsPayableStatus,
      challanStatus: voucher.challanStatus,
    }));
}

function groupTotals<T>(rows: T[], keyAccessor: (row: T) => string, valueAccessor: (row: T) => number) {
  const grouped = new Map<string, number>();
  for (const row of rows) {
    const key = keyAccessor(row) || "-";
    grouped.set(key, (grouped.get(key) || 0) + valueAccessor(row));
  }
  return Array.from(grouped.entries()).sort((a, b) => b[1] - a[1]);
}

function buildReportPreview(
  config: ReportConfig,
  vouchers: ExpenseVoucher[],
  vendorRows: VendorDetailRow[],
  gstRows: GstInputRow[],
  tdsRows: TdsReportRow[],
  payableRows: PayableRow[]
): ReportPreview {
  if (config.key === "vendor-wise-expense") {
    return {
      ...config,
      headers: ["Vendor Name", "GSTIN", "PAN", "Payment Terms", "Total Expense Value", "Total Paid", "Outstanding Payable"],
      rows: vendorRows.map((row) => ({
        id: row.id,
        date: "",
        vendorName: row.vendorName,
        category: "",
        values: [row.vendorName, row.gstin, row.pan, row.paymentTerms, formatCurrency(row.totalExpenseValue), formatCurrency(row.totalPaid), formatCurrency(row.outstandingPayable)],
      })),
      emptyMessage: "No vendor-wise expense rows are available.",
    };
  }

  if (config.key === "gst-input-summary") {
    return {
      ...config,
      headers: ["Invoice Date", "Vendor Name", "Invoice Number", "Expense Category", "GST Rate", "CGST", "SGST", "IGST", "Total Input GST", "ITC Status"],
      rows: gstRows.map((row) => ({
        id: row.id,
        date: row.invoiceDate,
        vendorName: row.vendorName,
        category: row.expenseCategory,
        values: [formatDateForTable(row.invoiceDate), row.vendorName, row.invoiceNumber, row.expenseCategory, `${row.gstRate}%`, formatCurrency(row.cgst), formatCurrency(row.sgst), formatCurrency(row.igst), formatCurrency(row.totalInputGst), row.itcStatus],
      })),
      emptyMessage: "No GST input rows are available.",
    };
  }

  if (config.key === "tds-payable-report") {
    return {
      ...config,
      headers: ["Vendor Name", "PAN", "Expense Category", "TDS Section", "Taxable Amount", "TDS Rate", "TDS Amount", "Payment Date", "TDS Payable Status", "Challan Status"],
      rows: tdsRows.map((row) => ({
        id: row.id,
        date: row.paymentDate,
        vendorName: row.vendorName,
        category: row.expenseCategory,
        values: [row.vendorName, row.pan, row.expenseCategory, row.tdsSection, formatCurrency(row.taxableAmount), `${row.tdsRate}%`, formatCurrency(row.tdsAmount), formatDateForTable(row.paymentDate), row.tdsPayableStatus, row.challanStatus],
      })),
      emptyMessage: "No TDS payable rows are available.",
    };
  }

  if (config.key === "outstanding-payable-report") {
    const rows = payableRows.filter((row) => row.balancePayable > 0);
    return {
      ...config,
      headers: ["Due Date", "Vendor Name", "Voucher Number", "Invoice Number", "Bill Amount", "Net Payable", "Paid Amount", "Balance Payable", "Ageing Days", "Payment Status"],
      rows: rows.map((row) => ({
        id: row.id,
        date: row.dueDate,
        vendorName: row.vendorName,
        category: "",
        values: [formatDateForTable(row.dueDate), row.vendorName, row.voucherNumber, row.invoiceNumber, formatCurrency(row.billAmount), formatCurrency(row.netPayable), formatCurrency(row.paidAmount), formatCurrency(row.balancePayable), `${row.ageingDays} days`, row.paymentStatus],
      })),
      emptyMessage: "No outstanding payables are available.",
    };
  }

  if (config.key === "monthly-expense-report") {
    const grouped = new Map<string, { count: number; taxable: number; gst: number; tds: number; paid: number; outstanding: number }>();
    for (const voucher of vouchers) {
      const key = monthKey(voucher.voucherDate || voucher.invoiceDate);
      const current = grouped.get(key) || { count: 0, taxable: 0, gst: 0, tds: 0, paid: 0, outstanding: 0 };
      current.count += 1;
      current.taxable += voucher.taxableAmount;
      current.gst += voucher.totalGst;
      current.tds += voucher.tdsAmount;
      current.paid += voucher.paidAmount;
      current.outstanding += voucher.balancePayable;
      grouped.set(key, current);
    }
    return {
      ...config,
      headers: ["Month", "Voucher Count", "Taxable Value", "Input GST", "TDS Deducted", "Paid Amount", "Outstanding Amount"],
      rows: Array.from(grouped.entries()).sort(([a], [b]) => b.localeCompare(a)).map(([key, row]) => ({
        id: key,
        date: key === "No date" ? "" : `${key}-01`,
        vendorName: "",
        category: "",
        values: [monthLabel(key), String(row.count), formatCurrency(row.taxable), formatCurrency(row.gst), formatCurrency(row.tds), formatCurrency(row.paid), formatCurrency(row.outstanding)],
      })),
      emptyMessage: "No monthly expense activity is available.",
    };
  }

  if (config.key === "category-wise-expense-report") {
    const rows = expenseCategories.map((category) => {
      const categoryRows = vouchers.filter((voucher) => voucher.expenseCategory === category);
      return {
        category,
        count: categoryRows.length,
        taxable: categoryRows.reduce((sum, row) => sum + row.taxableAmount, 0),
        gst: categoryRows.reduce((sum, row) => sum + row.totalGst, 0),
        total: categoryRows.reduce((sum, row) => sum + row.totalBillAmount, 0),
        outstanding: categoryRows.reduce((sum, row) => sum + row.balancePayable, 0),
      };
    });
    return {
      ...config,
      headers: ["Expense Category", "Expense Ledger", "Voucher Count", "Taxable Value", "Input GST", "Total Expense", "Outstanding Payable"],
      rows: rows.map((row) => ({
        id: row.category,
        date: "",
        vendorName: "",
        category: row.category,
        values: [row.category, ledgersByCategory[row.category], String(row.count), formatCurrency(row.taxable), formatCurrency(row.gst), formatCurrency(row.total), formatCurrency(row.outstanding)],
      })),
      emptyMessage: "No category-wise expense rows are available.",
    };
  }

  return {
    ...config,
    headers: ["Voucher Date", "Voucher Number", "Vendor Name", "Expense Category", "Invoice Number", "Taxable Amount", "Total GST", "Total Bill Amount", "TDS Amount", "Net Payable", "Paid Amount", "Balance Payable", "Payment Status"],
    rows: vouchers.map((row) => ({
      id: row.id,
      date: row.voucherDate,
      vendorName: row.vendorName,
      category: row.expenseCategory,
      values: [formatDateForTable(row.voucherDate), row.voucherNumber, row.vendorName, row.expenseCategory, row.invoiceNumber, formatCurrency(row.taxableAmount), formatCurrency(row.totalGst), formatCurrency(row.totalBillAmount), formatCurrency(row.tdsAmount), formatCurrency(row.netPayable), formatCurrency(row.paidAmount), formatCurrency(row.balancePayable), row.paymentStatus],
    })),
    emptyMessage: "No expense vouchers are available.",
  };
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

function EmptyState({ title = "No expense data available", message }: { title?: string; message: string }) {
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

function StatusPill({ status }: { status: PaymentStatus | ItcStatus | TdsPayableStatus | ChallanStatus | YesNo }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
        (status === "Paid" || status === "Eligible" || status === "No") && "bg-emerald-50 text-emerald-700",
        (status === "Partly Paid" || status === "Payable" || status === "Pending") && "bg-blue-50 text-blue-700",
        status === "Unpaid" && "bg-amber-50 text-amber-700",
        (status === "Overdue" || status === "Ineligible" || status === "Yes") && "bg-rose-50 text-rose-700",
        status === "Not Applicable" && "bg-slate-100 text-slate-600"
      )}
    >
      {status}
    </span>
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
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean;
  includePlaceholder?: boolean;
  disabled?: boolean;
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
  vendorAccessor,
  categoryAccessor,
  statusAccessor,
  suggestedVendors = [],
  suggestedCategories = [],
  suggestedStatuses = [],
  onExportExcel,
  onExportPdf,
  minWidth = "1180px",
}: {
  title: string;
  rows: T[];
  columns: TableColumn<T>[];
  emptyMessage: string;
  dateAccessor?: (row: T) => string;
  vendorAccessor?: (row: T) => string;
  categoryAccessor?: (row: T) => string;
  statusAccessor?: (row: T) => string;
  suggestedVendors?: string[];
  suggestedCategories?: string[];
  suggestedStatuses?: string[];
  onExportExcel?: () => void;
  onExportPdf?: () => void;
  minWidth?: string;
}) {
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("all");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 5;

  const vendorOptions = useMemo(() => uniqueSorted([...suggestedVendors, ...rows.map((row) => vendorAccessor?.(row) || "")]), [rows, suggestedVendors, vendorAccessor]);
  const categoryOptions = useMemo(() => uniqueSorted([...suggestedCategories, ...rows.map((row) => categoryAccessor?.(row) || "")]), [categoryAccessor, rows, suggestedCategories]);
  const statusOptions = useMemo(() => uniqueSorted([...suggestedStatuses, ...rows.map((row) => statusAccessor?.(row) || "")]), [rows, statusAccessor, suggestedStatuses]);

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return rows.filter((row) => {
      const rowDate = dateAccessor ? parseDateValue(dateAccessor(row)) : null;
      return (
        (!normalizedQuery || rowText(row).toLowerCase().includes(normalizedQuery)) &&
        (vendor === "all" || vendorAccessor?.(row) === vendor) &&
        (category === "all" || categoryAccessor?.(row) === category) &&
        (status === "all" || statusAccessor?.(row) === status) &&
        (!dateAccessor || from === null || (rowDate !== null && rowDate >= from)) &&
        (!dateAccessor || to === null || (rowDate !== null && rowDate <= to))
      );
    });
  }, [category, categoryAccessor, dateAccessor, fromDate, query, rows, status, statusAccessor, toDate, vendor, vendorAccessor]);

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
          <input
            value={query}
            onChange={(event) => resetPage(() => setQuery(event.target.value))}
            placeholder={`Search ${title.toLowerCase()}`}
            className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
          />
        </div>
        {vendorAccessor ? (
          <select value={vendor} onChange={(event) => resetPage(() => setVendor(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-48" aria-label={`${title} vendor filter`}>
            <option value="all">All vendors</option>
            {vendorOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {categoryAccessor ? (
          <select value={category} onChange={(event) => resetPage(() => setCategory(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-48" aria-label={`${title} category filter`}>
            <option value="all">All categories</option>
            {categoryOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {statusAccessor ? (
          <select value={status} onChange={(event) => resetPage(() => setStatus(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-44" aria-label={`${title} status filter`}>
            <option value="all">All statuses</option>
            {statusOptions.map((value) => <option key={value} value={value}>{value}</option>)}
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

function AttachmentList({
  attachments,
  onAttach,
  onRemove,
  onView,
  onDownload,
}: {
  attachments: ExpenseAttachment[];
  onAttach?: (files: FileList | null) => void;
  onRemove?: (id: string) => void;
  onView?: (attachment: ExpenseAttachment) => void;
  onDownload?: (attachment: ExpenseAttachment) => void;
}) {
  return (
    <div className="space-y-3">
      {onAttach ? (
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition hover:bg-slate-100">
          <Paperclip className="h-5 w-5 text-slate-500" />
          <span className="mt-2 text-xs font-semibold text-slate-700">Attach File</span>
          <span className="mt-1 text-[11px] text-slate-500">Vendor invoice, payment proof, agreement, approval copy, PDF, image, Excel, or Word</span>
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

function CalculationSummary({ calculation }: { calculation: ExpenseCalculation }) {
  const rows = [
    ["Taxable Amount", calculation.taxableAmount],
    ["CGST", calculation.cgst],
    ["SGST", calculation.sgst],
    ["IGST", calculation.igst],
    ["Total GST", calculation.totalGst],
    ["Total Bill Amount", calculation.totalBillAmount],
    ["TDS Amount", calculation.tdsAmount],
    ["TCS Amount", calculation.tcsAmount],
    ["Net Payable", calculation.netPayable],
    ["Paid Amount", calculation.paidAmount],
    ["Balance Payable", calculation.balancePayable],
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
        <StatusPill status={calculation.paymentStatus} />
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <span className="text-xs text-slate-500">Ageing Days</span>
        <span className="text-xs font-bold text-slate-900">{calculation.ageingDays} days</span>
      </div>
    </div>
  );
}

function AccountingEntryPreview({
  vendorName,
  ledger,
  calculation,
  paymentMode,
}: {
  vendorName: string;
  ledger: string;
  calculation: ExpenseCalculation;
  paymentMode: string;
}) {
  const partyName = vendorName.trim() || "Vendor";
  const creditAccount = calculation.balancePayable > 0 ? `${partyName} A/c` : paymentMode === "Cash" ? "Cash A/c" : "Bank A/c";
  const entries = [
    [`${ledger || "Expense"} A/c Dr`, calculation.taxableAmount],
    calculation.totalGst > 0 ? ["Input GST A/c Dr", calculation.totalGst] : null,
    calculation.tcsAmount > 0 ? ["TCS Receivable A/c Dr", calculation.tcsAmount] : null,
    calculation.tdsAmount > 0 ? ["To TDS Payable A/c", calculation.tdsAmount] : null,
    [`To ${creditAccount}`, calculation.netPayable],
    calculation.paidAmount > 0 && calculation.balancePayable > 0 ? [`${partyName} A/c Dr`, calculation.paidAmount] : null,
    calculation.paidAmount > 0 && calculation.balancePayable > 0 ? [`To ${paymentMode === "Cash" ? "Cash" : "Bank"} A/c`, calculation.paidAmount] : null,
  ].filter((row): row is [string, number] => Boolean(row));

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100">
      {entries.map(([label, value], index) => (
        <div key={`${label}-${index}`} className="flex items-center justify-between gap-3 border-b border-white/10 py-1.5 last:border-0">
          <span>{label}</span>
          <span className="font-semibold">{formatCurrency(value)}</span>
        </div>
      ))}
    </div>
  );
}

function ReportDialog({
  report,
  vendors,
  categories,
  onClose,
  onExportExcel,
  onExportPdf,
  onPrint,
}: {
  report: ReportPreview;
  vendors: string[];
  categories: string[];
  onClose: () => void;
  onExportExcel: (rows: ReportRow[]) => void;
  onExportPdf: (rows: ReportRow[]) => void;
  onPrint: (rows: ReportRow[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("all");
  const [category, setCategory] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 6;

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return report.rows.filter((row) => {
      const rowDate = parseDateValue(row.date);
      return (
        (!normalizedQuery || row.values.join(" ").toLowerCase().includes(normalizedQuery)) &&
        (vendor === "all" || row.vendorName === vendor) &&
        (category === "all" || row.category === category) &&
        (!from || (rowDate !== null && rowDate >= (from ?? 0))) &&
        (!to || (rowDate !== null && rowDate <= (to ?? 0)))
      );
    });
  }, [category, fromDate, query, report.rows, toDate, vendor]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filteredRows.slice(start, start + pageSize);

  return (
    <ActionDialog title={report.title} subtitle={report.description} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          <div className="relative xl:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={`Search ${report.title.toLowerCase()}`} className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" />
          </div>
          <select value={vendor} onChange={(event) => { setVendor(event.target.value); setPage(1); }} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-48" aria-label={`${report.title} vendor filter`}>
            <option value="all">All vendors</option>
            {vendors.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200 xl:w-52" aria-label={`${report.title} category filter`}>
            <option value="all">All categories</option>
            {categories.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <div className="grid gap-2 sm:grid-cols-2 xl:w-[300px]">
            <input type="date" aria-label={`${report.title} from date`} value={fromDate} onChange={(event) => { setFromDate(event.target.value); setPage(1); }} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" />
            <input type="date" aria-label={`${report.title} to date`} value={toDate} onChange={(event) => { setToDate(event.target.value); setPage(1); }} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" />
          </div>
          <div className="flex flex-wrap gap-2 xl:ml-auto">
            <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => onExportExcel(filteredRows)} />
            <ActionButton icon={FileDown} label="Export PDF" onClick={() => onExportPdf(filteredRows)} />
            <ActionButton icon={Printer} label="Print" onClick={() => onPrint(filteredRows)} />
          </div>
        </div>
        {pageRows.length === 0 ? (
          <EmptyState message={report.emptyMessage} />
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <div className="overflow-x-auto">
              <table className="min-w-[980px] w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                    {report.headers.map((header) => <th key={header} className="px-3 py-2.5">{header}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100 text-slate-700">
                      {row.values.map((cell, index) => <td key={`${row.id}-${index}`} className="px-3 py-3 align-top">{cell || "-"}</td>)}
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
          </div>
        )}
      </div>
    </ActionDialog>
  );
}

export default function BooksExpensesPage() {
  const toast = useToast();
  const [activeDialog, setActiveDialog] = useState<"voucher" | "view" | "attachments" | "report" | null>(null);
  const [vouchers, setVouchers] = useState<ExpenseVoucher[]>([]);
  const [vendors, setVendors] = useState<ExpenseVendor[]>(readVendorMasters);
  const [expenseForm, setExpenseForm] = useState<ExpenseFormState>(() => createEmptyExpenseForm());
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("expense-register");
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [gstFilters, setGstFilters] = useState({ month: "all", vendor: "all", rate: "all", category: "all" });

  const expenseCalculation = useMemo(() => calculateExpense(expenseForm), [expenseForm]);
  const selectedVoucher = useMemo(() => vouchers.find((row) => row.id === selectedVoucherId) || null, [selectedVoucherId, vouchers]);
  const vendorRows = useMemo(() => deriveVendorRows(vendors, vouchers), [vendors, vouchers]);
  const payableRows = useMemo(() => derivePayableRows(vouchers), [vouchers]);
  const gstRows = useMemo(() => deriveGstRows(vouchers), [vouchers]);
  const tdsRows = useMemo(() => deriveTdsRows(vouchers), [vouchers]);
  const selectedReport = useMemo(() => reportConfigs.find((report) => report.key === selectedReportKey) || reportConfigs[0], [selectedReportKey]);
  const reportPreview = useMemo(() => buildReportPreview(selectedReport, vouchers, vendorRows, gstRows, tdsRows, payableRows), [gstRows, payableRows, selectedReport, tdsRows, vendorRows, vouchers]);
  const suggestedVendorRows = useMemo(() => vendors, [vendors]);
  const vendorLabels = useMemo(() => vendorOptionLabels(suggestedVendorRows), [suggestedVendorRows]);
  const suggestedVendorNames = useMemo(() => uniqueSorted([...suggestedVendorRows.map((row) => row.vendorName), ...vouchers.map((row) => row.vendorName)]), [suggestedVendorRows, vouchers]);
  const suggestedCategoryNames = useMemo(() => uniqueSorted([...expenseCategories, ...vouchers.map((row) => row.expenseCategory)]), [vouchers]);

  const totals = useMemo(() => {
    const totalExpenses = vouchers.reduce((sum, row) => sum + row.totalBillAmount, 0);
    const taxableExpenseValue = vouchers.reduce((sum, row) => sum + row.taxableAmount, 0);
    const inputGstAvailable = vouchers.reduce((sum, row) => sum + (row.itcStatus === "Eligible" ? row.totalGst : 0), 0);
    const tdsDeducted = vouchers.reduce((sum, row) => sum + row.tdsAmount, 0);
    const totalPayables = vouchers.reduce((sum, row) => sum + row.netPayable, 0);
    const paidAmount = vouchers.reduce((sum, row) => sum + row.paidAmount, 0);
    const outstandingAmount = vouchers.reduce((sum, row) => sum + row.balancePayable, 0);
    const overduePayables = vouchers.filter((row) => row.paymentStatus === "Overdue").reduce((sum, row) => sum + row.balancePayable, 0);
    const vendorsCount = new Set(vouchers.map((row) => row.vendorName).filter(Boolean)).size;
    return { totalExpenses, taxableExpenseValue, inputGstAvailable, tdsDeducted, totalPayables, paidAmount, outstandingAmount, overduePayables, voucherCount: vouchers.length, vendorsCount };
  }, [vouchers]);

  const filteredGstRows = useMemo(() => {
    return gstRows.filter((row) => (
      (gstFilters.month === "all" || monthKey(row.invoiceDate) === gstFilters.month) &&
      (gstFilters.vendor === "all" || row.vendorName === gstFilters.vendor) &&
      (gstFilters.rate === "all" || String(row.gstRate) === gstFilters.rate) &&
      (gstFilters.category === "all" || row.expenseCategory === gstFilters.category)
    ));
  }, [gstFilters, gstRows]);

  const gstTotals = useMemo(() => ({
    cgst: filteredGstRows.reduce((sum, row) => sum + row.cgst, 0),
    sgst: filteredGstRows.reduce((sum, row) => sum + row.sgst, 0),
    igst: filteredGstRows.reduce((sum, row) => sum + row.igst, 0),
    total: filteredGstRows.reduce((sum, row) => sum + row.totalInputGst, 0),
  }), [filteredGstRows]);

  const tdsTotals = useMemo(() => {
    const totalDeducted = tdsRows.reduce((sum, row) => sum + row.tdsAmount, 0);
    const tdsPaid = tdsRows.filter((row) => row.tdsPayableStatus === "Paid" || row.challanStatus === "Paid").reduce((sum, row) => sum + row.tdsAmount, 0);
    return { totalDeducted, tdsPaid, tdsPayable: Math.max(0, totalDeducted - tdsPaid) };
  }, [tdsRows]);

  useEffect(() => {
    const reloadVendors = () => setVendors(readVendorMasters());
    window.addEventListener(SELECTED_COMPANY_EVENT, reloadVendors);
    window.addEventListener(SELECTED_BOOK_EVENT, reloadVendors);
    window.addEventListener("storage", reloadVendors);
    window.addEventListener("focus", reloadVendors);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, reloadVendors);
      window.removeEventListener(SELECTED_BOOK_EVENT, reloadVendors);
      window.removeEventListener("storage", reloadVendors);
      window.removeEventListener("focus", reloadVendors);
    };
  }, []);

  function updateExpenseForm<K extends keyof ExpenseFormState>(key: K, value: ExpenseFormState[K]) {
    setExpenseForm((current) => ({ ...current, [key]: value }));
  }

  function applyVendorSelection(value: string) {
    const vendor = findVendorByInput(suggestedVendorRows, value);
    if (!vendor) {
      updateExpenseForm("vendorName", value);
      return;
    }
    setExpenseForm((current) => ({
      ...current,
      vendorName: vendor.vendorName,
      vendorGstin: vendor.gstin,
      vendorPan: vendor.pan,
      vendorAddress: vendor.billingAddress,
      dueDate: current.invoiceDate ? addDays(current.invoiceDate, parseDaysFromTerms(vendor.paymentTerms)) : current.dueDate,
    }));
  }

  function applyExpenseCategory(value: string) {
    const expenseCategory = expenseCategories.includes(value as ExpenseCategory) ? (value as ExpenseCategory) : "";
    setExpenseForm((current) => ({
      ...current,
      expenseCategory,
      expenseLedger: expenseCategory ? ledgersByCategory[expenseCategory] : "",
      tdsApplicable: expenseCategory === "Professional Fees" || expenseCategory === "Rent" || expenseCategory === "Interest on Loan" ? "Yes" : current.tdsApplicable,
      tdsSection:
        expenseCategory === "Professional Fees" ? "194J - Professional Fees"
        : expenseCategory === "Rent" ? "194I - Rent"
        : expenseCategory === "Interest on Loan" ? "194A - Interest"
        : current.tdsSection,
      tdsRate:
        expenseCategory === "Professional Fees" ? "10"
        : expenseCategory === "Rent" ? "10"
        : expenseCategory === "Interest on Loan" ? "10"
        : current.tdsRate,
    }));
  }

  function applyInvoiceDate(value: string) {
    const vendor = suggestedVendorRows.find((row) => row.vendorName === expenseForm.vendorName);
    setExpenseForm((current) => ({
      ...current,
      invoiceDate: value,
      dueDate: value && vendor ? addDays(value, parseDaysFromTerms(vendor.paymentTerms)) : current.dueDate,
    }));
  }

  function applyTdsApplicable(value: string) {
    const tdsApplicable = value === "Yes" ? "Yes" : "No";
    setExpenseForm((current) => ({
      ...current,
      tdsApplicable,
      tdsSection: tdsApplicable === "Yes" ? current.tdsSection : "",
      tdsRate: tdsApplicable === "Yes" ? current.tdsRate : "",
      tdsPayableStatus: tdsApplicable === "Yes" ? current.tdsPayableStatus : "Payable",
      challanStatus: tdsApplicable === "Yes" ? current.challanStatus : "Not Applicable",
    }));
  }

  function attachExpenseFiles(files: FileList | null) {
    if (!files?.length) return;
    const next = Array.from(files).map((file) => ({
      id: createClientId("expense-attachment"),
      name: file.name,
      size: file.size,
      type: file.type,
      uploadedAt: new Date().toISOString(),
      file,
    }));
    setExpenseForm((current) => ({ ...current, attachments: [...current.attachments, ...next] }));
  }

  function removeExpenseAttachment(id: string) {
    setExpenseForm((current) => ({ ...current, attachments: current.attachments.filter((attachment) => attachment.id !== id) }));
  }

  function viewAttachment(attachment: ExpenseAttachment) {
    if (!attachment.file) {
      toast.info("This attachment is available in the current voucher record only.");
      return;
    }
    const url = URL.createObjectURL(attachment.file);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadAttachment(attachment: ExpenseAttachment) {
    if (!attachment.file) {
      toast.info("This attachment does not have a downloadable file object.");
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

  function validateExpenseForm(): string[] {
    const calculation = calculateExpense(expenseForm);
    const errors: string[] = [];
    if (!expenseForm.voucherNumber.trim()) errors.push("Voucher Number is mandatory.");
    if (!expenseForm.voucherDate) errors.push("Voucher Date is mandatory.");
    if (!expenseForm.vendorName.trim()) errors.push("Vendor Name is mandatory.");
    if (!expenseForm.expenseCategory) errors.push("Expense Category is mandatory.");
    if (toNumber(expenseForm.taxableAmount) < 0) errors.push("Taxable Amount cannot be negative.");
    if (toNumber(expenseForm.gstRate) < 0) errors.push("GST Rate cannot be negative.");
    if (toNumber(expenseForm.paidAmount) > calculation.netPayable) errors.push("Paid Amount cannot exceed Net Payable.");
    const invoiceDate = parseDateValue(expenseForm.invoiceDate);
    const dueDate = parseDateValue(expenseForm.dueDate);
    if (invoiceDate !== null && dueDate !== null && dueDate < invoiceDate) errors.push("Due Date cannot be before Invoice Date.");
    if (expenseForm.tdsApplicable === "No" && toNumber(expenseForm.tdsRate) > 0) errors.push("TDS Rate should apply only when TDS Applicable is Yes.");
    if (expenseForm.tdsApplicable === "Yes" && toNumber(expenseForm.tdsRate) < 0) errors.push("TDS Rate cannot be negative.");
    if (expenseForm.tcsApplicable === "Yes" && toNumber(expenseForm.tcsAmount) < 0) errors.push("TCS Amount cannot be negative.");
    if (calculation.taxableAmount <= 0) errors.push("Taxable Amount must be greater than zero.");
    return errors;
  }

  function openVoucherDialog() {
    setEditingVoucherId(null);
    setSelectedVoucherId(null);
    setFormErrors([]);
    setExpenseForm(createEmptyExpenseForm(nextVoucherNumber(vouchers)));
    setActiveDialog("voucher");
  }

  function openEditVoucher(voucher: ExpenseVoucher) {
    setEditingVoucherId(voucher.id);
    setSelectedVoucherId(voucher.id);
    setFormErrors([]);
    setExpenseForm(formFromVoucher(voucher));
    setActiveDialog("voucher");
  }

  function openViewVoucher(voucher?: ExpenseVoucher) {
    const row = voucher || selectedVoucher || vouchers[0];
    if (!row) {
      toast.info("No expense voucher is available to view.");
      return;
    }
    setSelectedVoucherId(row.id);
    setActiveDialog("view");
  }

  function openAttachments(voucher: ExpenseVoucher) {
    setSelectedVoucherId(voucher.id);
    setActiveDialog("attachments");
  }

  function upsertExpenseVoucher() {
    const errors = validateExpenseForm();
    if (errors.length) {
      setFormErrors(errors);
      toast.error(errors[0]);
      return;
    }
    const duplicate = vouchers.some((row) => row.voucherNumber.toLowerCase() === expenseForm.voucherNumber.trim().toLowerCase() && row.id !== editingVoucherId);
    if (duplicate) {
      const nextErrors = ["Voucher Number already exists."];
      setFormErrors(nextErrors);
      toast.error(nextErrors[0]);
      return;
    }
    const nextVoucher = voucherFromForm(expenseForm, expenseCalculation, editingVoucherId || undefined);
    setVouchers((current) => (editingVoucherId ? current.map((row) => (row.id === editingVoucherId ? nextVoucher : row)) : [nextVoucher, ...current]));
    setSelectedVoucherId(nextVoucher.id);
    setEditingVoucherId(null);
    setFormErrors([]);
    setActiveDialog(null);
    toast.success(editingVoucherId ? "Expense voucher updated." : "Expense voucher created.");
  }

  function deleteVoucher(id: string) {
    setVouchers((current) => current.filter((row) => row.id !== id));
    setSelectedVoucherId((current) => (current === id ? null : current));
    toast.success("Expense voucher deleted.");
  }

  function exportVoucherRow(row: ExpenseVoucher) {
    downloadCsv(
      "expense-voucher-row.csv",
      ["Voucher Number", "Voucher Date", "Vendor Name", "Expense Category", "Invoice Number", "Taxable Amount", "CGST", "SGST", "IGST", "Total GST", "Total Bill Amount", "TDS Amount", "Net Payable", "Paid Amount", "Balance Payable", "Payment Status"],
      [[row.voucherNumber, row.voucherDate, row.vendorName, row.expenseCategory, row.invoiceNumber, String(row.taxableAmount), String(row.cgst), String(row.sgst), String(row.igst), String(row.totalGst), String(row.totalBillAmount), String(row.tdsAmount), String(row.netPayable), String(row.paidAmount), String(row.balancePayable), row.paymentStatus]]
    );
    toast.success(`${row.voucherNumber} exported.`);
  }

  function exportRows(filename: string, headers: string[], rows: string[][], message: string) {
    downloadCsv(filename, headers, rows);
    toast.success(message);
  }

  function exportPdfReport(config: ReportConfig, rows: ReportRow[], emptyMessage: string) {
    const preview: ReportPreview = { ...config, headers: buildReportPreview(config, vouchers, vendorRows, gstRows, tdsRows, payableRows).headers, rows, emptyMessage };
    if (printReport(preview, rows)) {
      toast.success(`${config.title} opened for PDF export.`);
      return;
    }
    toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
  }

  function openReport(key: ReportKey) {
    setSelectedReportKey(key);
    setActiveDialog("report");
  }

  const registerColumns: TableColumn<ExpenseVoucher>[] = [
    { key: "voucherNumber", header: "Voucher Number", render: (row) => row.voucherNumber },
    { key: "voucherDate", header: "Voucher Date", render: (row) => formatDateForTable(row.voucherDate) },
    { key: "vendorName", header: "Vendor Name", render: (row) => row.vendorName },
    { key: "expenseCategory", header: "Expense Category", render: (row) => row.expenseCategory },
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => row.invoiceNumber || "-" },
    { key: "taxableAmount", header: "Taxable Amount", className: "text-right", render: (row) => formatCurrency(row.taxableAmount) },
    { key: "cgst", header: "CGST", className: "text-right", render: (row) => formatCurrency(row.cgst) },
    { key: "sgst", header: "SGST", className: "text-right", render: (row) => formatCurrency(row.sgst) },
    { key: "igst", header: "IGST", className: "text-right", render: (row) => formatCurrency(row.igst) },
    { key: "totalGst", header: "Total GST", className: "text-right", render: (row) => formatCurrency(row.totalGst) },
    { key: "totalBillAmount", header: "Total Bill Amount", className: "text-right", render: (row) => formatCurrency(row.totalBillAmount) },
    { key: "tdsAmount", header: "TDS Amount", className: "text-right", render: (row) => formatCurrency(row.tdsAmount) },
    { key: "netPayable", header: "Net Payable", className: "text-right", render: (row) => formatCurrency(row.netPayable) },
    { key: "paidAmount", header: "Paid Amount", className: "text-right", render: (row) => formatCurrency(row.paidAmount) },
    { key: "balancePayable", header: "Balance Payable", className: "text-right", render: (row) => formatCurrency(row.balancePayable) },
    { key: "paymentStatus", header: "Payment Status", render: (row) => <StatusPill status={row.paymentStatus} /> },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          <IconButton icon={Eye} label={`View expense voucher ${row.voucherNumber}`} onClick={() => openViewVoucher(row)} />
          <IconButton icon={Edit3} label={`Edit expense voucher ${row.voucherNumber}`} onClick={() => openEditVoucher(row)} />
          <IconButton icon={Trash2} label={`Delete expense voucher ${row.voucherNumber}`} onClick={() => deleteVoucher(row.id)} />
          <IconButton icon={Download} label={`Export expense voucher ${row.voucherNumber}`} onClick={() => exportVoucherRow(row)} />
          <IconButton icon={Paperclip} label={`Attachments for expense voucher ${row.voucherNumber}`} onClick={() => openAttachments(row)} />
        </div>
      ),
    },
  ];

  const vendorColumns: TableColumn<VendorDetailRow>[] = [
    { key: "vendorName", header: "Vendor Name", render: (row) => row.vendorName },
    { key: "gstin", header: "GSTIN", render: (row) => row.gstin || "-" },
    { key: "pan", header: "PAN", render: (row) => row.pan || "-" },
    { key: "billingAddress", header: "Billing Address", render: (row) => row.billingAddress || "-" },
    { key: "state", header: "State", render: (row) => row.state || "-" },
    { key: "contact", header: "Contact", render: (row) => [row.contactNumber, row.email].filter(Boolean).join(" / ") || "-" },
    { key: "bank", header: "Bank", render: (row) => [row.bankName, row.bankAccountNumber, row.ifscCode].filter(Boolean).join(" / ") || "-" },
    { key: "paymentTerms", header: "Payment Terms", render: (row) => row.paymentTerms || "-" },
    { key: "openingPayable", header: "Opening Payable", className: "text-right", render: (row) => formatCurrency(row.openingPayable) },
    { key: "totalExpenseValue", header: "Total Expense Value", className: "text-right", render: (row) => formatCurrency(row.totalExpenseValue) },
    { key: "totalPaid", header: "Total Paid", className: "text-right", render: (row) => formatCurrency(row.totalPaid) },
    { key: "outstandingPayable", header: "Outstanding Payable", className: "text-right", render: (row) => formatCurrency(row.outstandingPayable) },
  ];

  const payableColumns: TableColumn<PayableRow>[] = [
    { key: "vendorName", header: "Vendor Name", render: (row) => row.vendorName },
    { key: "voucherNumber", header: "Voucher Number", render: (row) => row.voucherNumber },
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => row.invoiceNumber || "-" },
    { key: "invoiceDate", header: "Invoice Date", render: (row) => formatDateForTable(row.invoiceDate) },
    { key: "billAmount", header: "Bill Amount", className: "text-right", render: (row) => formatCurrency(row.billAmount) },
    { key: "tdsAmount", header: "TDS Amount", className: "text-right", render: (row) => formatCurrency(row.tdsAmount) },
    { key: "netPayable", header: "Net Payable", className: "text-right", render: (row) => formatCurrency(row.netPayable) },
    { key: "paidAmount", header: "Paid Amount", className: "text-right", render: (row) => formatCurrency(row.paidAmount) },
    { key: "balancePayable", header: "Balance Payable", className: "text-right", render: (row) => formatCurrency(row.balancePayable) },
    { key: "dueDate", header: "Due Date", render: (row) => formatDateForTable(row.dueDate) },
    { key: "ageingDays", header: "Ageing Days", render: (row) => `${row.ageingDays} days` },
    { key: "paymentStatus", header: "Payment Status", render: (row) => <StatusPill status={row.paymentStatus} /> },
    { key: "paymentMode", header: "Payment Mode", render: (row) => row.paymentMode || "-" },
    { key: "lastPaymentDate", header: "Last Payment Date", render: (row) => formatDateForTable(row.lastPaymentDate) },
  ];

  const gstColumns: TableColumn<GstInputRow>[] = [
    { key: "vendorName", header: "Vendor Name", render: (row) => row.vendorName },
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => row.invoiceNumber || "-" },
    { key: "invoiceDate", header: "Invoice Date", render: (row) => formatDateForTable(row.invoiceDate) },
    { key: "expenseCategory", header: "Expense Category", render: (row) => row.expenseCategory },
    { key: "gstRate", header: "GST Rate", render: (row) => `${row.gstRate}%` },
    { key: "cgst", header: "CGST Total", className: "text-right", render: (row) => formatCurrency(row.cgst) },
    { key: "sgst", header: "SGST Total", className: "text-right", render: (row) => formatCurrency(row.sgst) },
    { key: "igst", header: "IGST Total", className: "text-right", render: (row) => formatCurrency(row.igst) },
    { key: "totalInputGst", header: "Total Input GST Available", className: "text-right", render: (row) => formatCurrency(row.totalInputGst) },
    { key: "itcStatus", header: "ITC Eligible / Ineligible", render: (row) => <StatusPill status={row.itcStatus} /> },
  ];

  const tdsColumns: TableColumn<TdsReportRow>[] = [
    { key: "vendorName", header: "Vendor Name", render: (row) => row.vendorName },
    { key: "pan", header: "PAN", render: (row) => row.pan || "-" },
    { key: "expenseCategory", header: "Expense Category", render: (row) => row.expenseCategory },
    { key: "tdsSection", header: "TDS Section", render: (row) => row.tdsSection || "-" },
    { key: "taxableAmount", header: "Taxable Amount", className: "text-right", render: (row) => formatCurrency(row.taxableAmount) },
    { key: "tdsRate", header: "TDS Rate", render: (row) => `${row.tdsRate}%` },
    { key: "tdsAmount", header: "TDS Amount", className: "text-right", render: (row) => formatCurrency(row.tdsAmount) },
    { key: "paymentDate", header: "Payment Date", render: (row) => formatDateForTable(row.paymentDate) },
    { key: "tdsPayableStatus", header: "TDS Payable Status", render: (row) => <StatusPill status={row.tdsPayableStatus} /> },
    { key: "challanStatus", header: "Challan Status", render: (row) => <StatusPill status={row.challanStatus} /> },
  ];

  const selectedVoucherCalculation = selectedVoucher ? calculationFromVoucher(selectedVoucher) : null;
  const monthOptions = useMemo(
    () => uniqueSorted([...financialYearMonthOptions(), ...gstRows.map((row) => monthKey(row.invoiceDate)).filter((row) => row !== "No date")]),
    [gstRows]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase text-slate-500">Books / Expenses</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Expenses</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Record business expenses, input GST, TDS/TCS, vendor payables, attachments, accounting entries, and expense reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={Plus} label="Create Expense Voucher" variant="primary" onClick={openVoucherDialog} />
          <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportRows("expense-register.csv", ["Voucher Number", "Voucher Date", "Vendor Name", "Expense Category", "Invoice Number", "Taxable Amount", "CGST", "SGST", "IGST", "Total GST", "Total Bill Amount", "TDS Amount", "Net Payable", "Paid Amount", "Balance Payable", "Payment Status"], vouchers.map((row) => [row.voucherNumber, row.voucherDate, row.vendorName, row.expenseCategory, row.invoiceNumber, String(row.taxableAmount), String(row.cgst), String(row.sgst), String(row.igst), String(row.totalGst), String(row.totalBillAmount), String(row.tdsAmount), String(row.netPayable), String(row.paidAmount), String(row.balancePayable), row.paymentStatus]), "Expense register exported.")} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <SummaryCard label="Total Expenses" value={formatCurrency(totals.totalExpenses)} icon={IndianRupee} />
        <SummaryCard label="Taxable Expense Value" value={formatCurrency(totals.taxableExpenseValue)} icon={ReceiptText} />
        <SummaryCard label="Input GST Available" value={formatCurrency(totals.inputGstAvailable)} icon={ShieldCheck} />
        <SummaryCard label="TDS Deducted" value={formatCurrency(totals.tdsDeducted)} icon={FileText} />
        <SummaryCard label="Total Payables" value={formatCurrency(totals.totalPayables)} icon={WalletCards} />
        <SummaryCard label="Paid Amount" value={formatCurrency(totals.paidAmount)} icon={CreditCard} />
        <SummaryCard label="Outstanding Amount" value={formatCurrency(totals.outstandingAmount)} icon={BriefcaseBusiness} />
        <SummaryCard label="Overdue Payables" value={formatCurrency(totals.overduePayables)} icon={CalendarDays} />
        <SummaryCard label="Number of Expense Vouchers" value={String(totals.voucherCount)} icon={FileSpreadsheet} />
        <SummaryCard label="Number of Vendors" value={String(totals.vendorsCount)} icon={WalletCards} />
      </div>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Expense Register" subtitle="Voucher list with search, vendor/category/status filters, date range, pagination, row actions, and exports." icon={ReceiptText} />
        <DataTable
          title="Expense Register"
          rows={vouchers}
          columns={registerColumns}
          emptyMessage="Create an expense voucher to start tracking cost-side transactions."
          dateAccessor={(row) => row.voucherDate}
          vendorAccessor={(row) => row.vendorName}
          categoryAccessor={(row) => row.expenseCategory}
          statusAccessor={(row) => row.paymentStatus}
          suggestedVendors={suggestedVendorNames}
          suggestedCategories={suggestedCategoryNames}
          suggestedStatuses={paymentStatusOptions}
          onExportExcel={() => exportRows("expense-register.csv", ["Voucher Number", "Voucher Date", "Vendor Name", "Expense Category", "Invoice Number", "Taxable Amount", "CGST", "SGST", "IGST", "Total GST", "Total Bill Amount", "TDS Amount", "Net Payable", "Paid Amount", "Balance Payable", "Payment Status"], vouchers.map((row) => [row.voucherNumber, row.voucherDate, row.vendorName, row.expenseCategory, row.invoiceNumber, String(row.taxableAmount), String(row.cgst), String(row.sgst), String(row.igst), String(row.totalGst), String(row.totalBillAmount), String(row.tdsAmount), String(row.netPayable), String(row.paidAmount), String(row.balancePayable), row.paymentStatus]), "Expense register exported.")}
          onExportPdf={() => exportPdfReport(reportConfigs[0], buildReportPreview(reportConfigs[0], vouchers, vendorRows, gstRows, tdsRows, payableRows).rows, "No expense vouchers are available.")}
          minWidth="1900px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Vendor Details" subtitle="Vendor master details, bank details, opening payable, expense value, paid amount, and outstanding payable." icon={WalletCards} />
        <DataTable
          title="Vendor Details"
          rows={vendorRows}
          columns={vendorColumns}
          emptyMessage="No vendor master data is available."
          vendorAccessor={(row) => row.vendorName}
          suggestedVendors={suggestedVendorNames}
          onExportExcel={() => exportRows("expense-vendors.csv", ["Vendor Name", "GSTIN", "PAN", "Billing Address", "State", "Contact Number", "Email", "Bank Name", "Bank Account Number", "IFSC", "Payment Terms", "Opening Payable", "Total Expense Value", "Total Paid", "Outstanding Payable"], vendorRows.map((row) => [row.vendorName, row.gstin, row.pan, row.billingAddress, row.state, row.contactNumber, row.email, row.bankName, row.bankAccountNumber, row.ifscCode, row.paymentTerms, String(row.openingPayable), String(row.totalExpenseValue), String(row.totalPaid), String(row.outstandingPayable)]), "Vendor details exported.")}
          onExportPdf={() => exportPdfReport(reportConfigs[1], buildReportPreview(reportConfigs[1], vouchers, vendorRows, gstRows, tdsRows, payableRows).rows, "No vendor-wise expense rows are available.")}
          minWidth="1560px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Payables / Outstanding" subtitle="Vendor balances, due dates, ageing days, payment status, payment mode, and last payment date." icon={CreditCard} />
        <DataTable
          title="Payables / Outstanding"
          rows={payableRows}
          columns={payableColumns}
          emptyMessage="No payables are available yet."
          dateAccessor={(row) => row.dueDate}
          vendorAccessor={(row) => row.vendorName}
          statusAccessor={(row) => row.paymentStatus}
          suggestedVendors={suggestedVendorNames}
          suggestedStatuses={paymentStatusOptions}
          onExportExcel={() => exportRows("expense-payables.csv", ["Vendor Name", "Voucher Number", "Invoice Number", "Invoice Date", "Bill Amount", "TDS Amount", "Net Payable", "Paid Amount", "Balance Payable", "Due Date", "Ageing Days", "Payment Status", "Payment Mode", "Last Payment Date"], payableRows.map((row) => [row.vendorName, row.voucherNumber, row.invoiceNumber, row.invoiceDate, String(row.billAmount), String(row.tdsAmount), String(row.netPayable), String(row.paidAmount), String(row.balancePayable), row.dueDate, String(row.ageingDays), row.paymentStatus, row.paymentMode, row.lastPaymentDate]), "Payables exported.")}
          onExportPdf={() => exportPdfReport(reportConfigs[4], buildReportPreview(reportConfigs[4], vouchers, vendorRows, gstRows, tdsRows, payableRows).rows, "No outstanding payables are available.")}
          minWidth="1550px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="GST Input Summary" subtitle="Vendor-wise, category-wise, GST rate-wise, and ITC status view of input GST." icon={ShieldCheck} />
        <div className="border-b border-slate-100 px-4 py-3">
          <div className="grid gap-2 md:grid-cols-4">
            <select value={gstFilters.month} onChange={(event) => setGstFilters((current) => ({ ...current, month: event.target.value }))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="GST month filter">
              <option value="all">All months</option>
              {monthOptions.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}
            </select>
            <select value={gstFilters.vendor} onChange={(event) => setGstFilters((current) => ({ ...current, vendor: event.target.value }))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="GST vendor filter">
              <option value="all">All vendors</option>
              {suggestedVendorNames.map((vendor) => <option key={vendor} value={vendor}>{vendor}</option>)}
            </select>
            <select value={gstFilters.rate} onChange={(event) => setGstFilters((current) => ({ ...current, rate: event.target.value }))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="GST rate filter">
              <option value="all">All GST rates</option>
              {gstRateOptions.map((rate) => <option key={rate} value={rate}>{rate}%</option>)}
            </select>
            <select value={gstFilters.category} onChange={(event) => setGstFilters((current) => ({ ...current, category: event.target.value }))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-slate-200" aria-label="GST category filter">
              <option value="all">All categories</option>
              {suggestedCategoryNames.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <SummaryCard label="CGST Total" value={formatCurrency(gstTotals.cgst)} icon={ShieldCheck} />
            <SummaryCard label="SGST Total" value={formatCurrency(gstTotals.sgst)} icon={ShieldCheck} />
            <SummaryCard label="IGST Total" value={formatCurrency(gstTotals.igst)} icon={ShieldCheck} />
            <SummaryCard label="Total Input GST Available" value={formatCurrency(gstTotals.total)} icon={ShieldCheck} />
          </div>
          <div className="mt-3 grid gap-3 xl:grid-cols-3">
            {[
              { title: "Vendor-wise Input GST", rows: groupTotals(filteredGstRows, (row) => row.vendorName, (row) => row.totalInputGst) },
              { title: "Expense category-wise Input GST", rows: groupTotals(filteredGstRows, (row) => row.expenseCategory, (row) => row.totalInputGst) },
              { title: "GST rate-wise summary", rows: groupTotals(filteredGstRows, (row) => `${row.gstRate}%`, (row) => row.totalInputGst) },
            ].map((block) => (
              <div key={block.title} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <h3 className="text-xs font-bold text-slate-900">{block.title}</h3>
                <div className="mt-2 space-y-1.5">
                  {block.rows.length ? block.rows.map(([label, value]) => (
                    <div key={label} className="flex items-center justify-between gap-3 text-xs">
                      <span className="text-slate-500">{label}</span>
                      <span className="font-semibold text-slate-900">{formatCurrency(value)}</span>
                    </div>
                  )) : <p className="text-xs text-slate-500">No GST rows.</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
        <DataTable
          title="GST Input Summary"
          rows={filteredGstRows}
          columns={gstColumns}
          emptyMessage="No GST input data is available."
          dateAccessor={(row) => row.invoiceDate}
          vendorAccessor={(row) => row.vendorName}
          categoryAccessor={(row) => row.expenseCategory}
          statusAccessor={(row) => row.itcStatus}
          suggestedVendors={suggestedVendorNames}
          suggestedCategories={suggestedCategoryNames}
          suggestedStatuses={itcStatusOptions}
          onExportExcel={() => exportRows("expense-gst-input-summary.csv", ["Vendor Name", "Invoice Number", "Invoice Date", "Expense Category", "GST Rate", "CGST", "SGST", "IGST", "Total Input GST", "ITC Status"], filteredGstRows.map((row) => [row.vendorName, row.invoiceNumber, row.invoiceDate, row.expenseCategory, String(row.gstRate), String(row.cgst), String(row.sgst), String(row.igst), String(row.totalInputGst), row.itcStatus]), "GST input summary exported.")}
          onExportPdf={() => exportPdfReport(reportConfigs[2], buildReportPreview(reportConfigs[2], vouchers, vendorRows, filteredGstRows, tdsRows, payableRows).rows, "No GST input rows are available.")}
          minWidth="1180px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="TDS Payable Report" subtitle="TDS deductions with PAN, section, rate, payable status, and challan status." icon={FileText} />
        <div className="grid gap-3 border-b border-slate-100 px-4 py-3 sm:grid-cols-3">
          <SummaryCard label="Total TDS Deducted" value={formatCurrency(tdsTotals.totalDeducted)} icon={FileText} />
          <SummaryCard label="TDS Paid" value={formatCurrency(tdsTotals.tdsPaid)} icon={ShieldCheck} />
          <SummaryCard label="TDS Payable" value={formatCurrency(tdsTotals.tdsPayable)} icon={WalletCards} />
        </div>
        <DataTable
          title="TDS Payable Report"
          rows={tdsRows}
          columns={tdsColumns}
          emptyMessage="No TDS deductions are available."
          dateAccessor={(row) => row.paymentDate}
          vendorAccessor={(row) => row.vendorName}
          categoryAccessor={(row) => row.expenseCategory}
          statusAccessor={(row) => row.tdsPayableStatus}
          suggestedVendors={suggestedVendorNames}
          suggestedCategories={suggestedCategoryNames}
          suggestedStatuses={tdsPayableStatusOptions}
          onExportExcel={() => exportRows("expense-tds-payable-report.csv", ["Vendor Name", "PAN", "Expense Category", "TDS Section", "Taxable Amount", "TDS Rate", "TDS Amount", "Payment Date", "TDS Payable Status", "Challan Status"], tdsRows.map((row) => [row.vendorName, row.pan, row.expenseCategory, row.tdsSection, String(row.taxableAmount), String(row.tdsRate), String(row.tdsAmount), row.paymentDate, row.tdsPayableStatus, row.challanStatus]), "TDS payable report exported.")}
          onExportPdf={() => exportPdfReport(reportConfigs[3], buildReportPreview(reportConfigs[3], vouchers, vendorRows, gstRows, tdsRows, payableRows).rows, "No TDS payable rows are available.")}
          minWidth="1180px"
        />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Expense Reports" subtitle="Report previews with date, vendor, category filters, Excel/PDF export, and print option." icon={BarChart3} />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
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
        <ActionDialog title={editingVoucherId ? "Edit Expense Voucher" : "Create Expense Voucher"} subtitle="Enter vendor, GST, TDS/TCS, payment, attachment, and accounting details." onClose={() => { setActiveDialog(null); setEditingVoucherId(null); setFormErrors([]); }}>
          <div className="space-y-4">
            {formErrors.length ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                <p className="text-xs font-bold text-rose-700">Validation messages</p>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-rose-700">
                  {formErrors.map((error) => <li key={error}>{error}</li>)}
                </ul>
              </div>
            ) : null}
            <FormSection title="Voucher Details" icon={ReceiptText}>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField label="Voucher Number" value={expenseForm.voucherNumber} onChange={(value) => updateExpenseForm("voucherNumber", value)} required />
                <FormField label="Voucher Date" type="date" value={expenseForm.voucherDate} onChange={(value) => updateExpenseForm("voucherDate", value)} required />
                <SearchableSelectField label="Vendor Name" value={expenseForm.vendorName} onChange={applyVendorSelection} options={vendorLabels} required />
                <FormField label="Vendor GSTIN" value={expenseForm.vendorGstin} onChange={(value) => updateExpenseForm("vendorGstin", value.toUpperCase())} />
                <FormField label="Vendor PAN" value={expenseForm.vendorPan} onChange={(value) => updateExpenseForm("vendorPan", value.toUpperCase())} />
                <TextAreaField label="Vendor Address" value={expenseForm.vendorAddress} onChange={(value) => updateExpenseForm("vendorAddress", value)} />
              </div>
            </FormSection>

            <FormSection title="Expense Details" icon={BriefcaseBusiness}>
              <div className="grid gap-3 md:grid-cols-3">
                <SelectField label="Expense Category" value={expenseForm.expenseCategory} onChange={applyExpenseCategory} options={expenseCategories.map((category) => ({ value: category, label: category }))} required />
                <FormField label="Expense Ledger" value={expenseForm.expenseLedger} onChange={(value) => updateExpenseForm("expenseLedger", value)} />
                <FormField label="Invoice Number" value={expenseForm.invoiceNumber} onChange={(value) => updateExpenseForm("invoiceNumber", value)} />
                <FormField label="Invoice Date" type="date" value={expenseForm.invoiceDate} onChange={applyInvoiceDate} />
                <SelectField label="GST Tax Treatment" value={expenseForm.gstTaxTreatment} onChange={(value) => updateExpenseForm("gstTaxTreatment", value as GstTaxTreatment)} options={[{ value: "Intra-state", label: "Intra-state" }, { value: "Inter-state", label: "Inter-state" }]} includePlaceholder={false} />
                <FormField label="Taxable Amount" type="number" value={expenseForm.taxableAmount} onChange={(value) => updateExpenseForm("taxableAmount", value)} required />
                <SelectField label="GST Rate" value={expenseForm.gstRate} onChange={(value) => updateExpenseForm("gstRate", value)} options={gstRateOptions.map((rate) => ({ value: rate, label: `${rate}%` }))} includePlaceholder={false} />
                <SelectField label="ITC Eligible / Ineligible" value={expenseForm.itcStatus} onChange={(value) => updateExpenseForm("itcStatus", value as ItcStatus)} options={[{ value: "Eligible", label: "Eligible" }, { value: "Ineligible", label: "Ineligible" }]} includePlaceholder={false} />
                <TextAreaField label="Expense Description" value={expenseForm.expenseDescription} onChange={(value) => updateExpenseForm("expenseDescription", value)} />
              </div>
            </FormSection>

            <FormSection title="GST Input, TDS / TCS" icon={ShieldCheck}>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField label="CGST" value={formatCurrency(expenseCalculation.cgst)} readOnly />
                <FormField label="SGST" value={formatCurrency(expenseCalculation.sgst)} readOnly />
                <FormField label="IGST" value={formatCurrency(expenseCalculation.igst)} readOnly />
                <FormField label="Total GST" value={formatCurrency(expenseCalculation.totalGst)} readOnly />
                <FormField label="Total Bill Amount" value={formatCurrency(expenseCalculation.totalBillAmount)} readOnly />
                <SelectField label="TDS Applicable" value={expenseForm.tdsApplicable} onChange={applyTdsApplicable} options={[{ value: "No", label: "No" }, { value: "Yes", label: "Yes" }]} includePlaceholder={false} />
                <SelectField label="TDS Section" value={expenseForm.tdsSection} onChange={(value) => updateExpenseForm("tdsSection", value)} options={tdsSections.map((section) => ({ value: section, label: section }))} disabled={expenseForm.tdsApplicable === "No"} />
                <FormField label="TDS Rate" type="number" value={expenseForm.tdsApplicable === "Yes" ? expenseForm.tdsRate : ""} onChange={(value) => updateExpenseForm("tdsRate", value)} readOnly={expenseForm.tdsApplicable === "No"} />
                <FormField label="TDS Amount" value={formatCurrency(expenseCalculation.tdsAmount)} readOnly />
                <SelectField label="TCS Applicable" value={expenseForm.tcsApplicable} onChange={(value) => updateExpenseForm("tcsApplicable", value as YesNo)} options={[{ value: "No", label: "No" }, { value: "Yes", label: "Yes" }]} includePlaceholder={false} />
                <FormField label="TCS Amount" type="number" value={expenseForm.tcsApplicable === "Yes" ? expenseForm.tcsAmount : ""} onChange={(value) => updateExpenseForm("tcsAmount", value)} readOnly={expenseForm.tcsApplicable === "No"} />
                <FormField label="Net Payable" value={formatCurrency(expenseCalculation.netPayable)} readOnly />
              </div>
            </FormSection>

            <FormSection title="Payment Tracking" icon={CreditCard}>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField label="Paid Amount" type="number" value={expenseForm.paidAmount} onChange={(value) => updateExpenseForm("paidAmount", value)} />
                <FormField label="Balance Payable" value={formatCurrency(expenseCalculation.balancePayable)} readOnly />
                <SelectField label="Payment Mode" value={expenseForm.paymentMode} onChange={(value) => updateExpenseForm("paymentMode", value)} options={paymentModes.map((mode) => ({ value: mode, label: mode }))} />
                <FormField label="Payment Date" type="date" value={expenseForm.paymentDate} onChange={(value) => updateExpenseForm("paymentDate", value)} />
                <FormField label="Due Date" type="date" value={expenseForm.dueDate} onChange={(value) => updateExpenseForm("dueDate", value)} />
                <FormField label="Payment Status" value={expenseCalculation.paymentStatus} readOnly />
                <FormField label="Ageing Days" value={`${expenseCalculation.ageingDays} days`} readOnly />
                <SelectField label="TDS Payable Status" value={expenseForm.tdsPayableStatus} onChange={(value) => updateExpenseForm("tdsPayableStatus", value as TdsPayableStatus)} options={[{ value: "Payable", label: "Payable" }, { value: "Paid", label: "Paid" }]} includePlaceholder={false} disabled={expenseForm.tdsApplicable === "No"} />
                <SelectField label="Challan Status" value={expenseForm.challanStatus} onChange={(value) => updateExpenseForm("challanStatus", value as ChallanStatus)} options={challanStatusOptions.map((status) => ({ value: status, label: status }))} includePlaceholder={false} disabled={expenseForm.tdsApplicable === "No"} />
                <TextAreaField label="Remarks" value={expenseForm.remarks} onChange={(value) => updateExpenseForm("remarks", value)} />
              </div>
            </FormSection>

            <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
              <FormSection title="Attach Supporting Bills" icon={Upload}>
                <AttachmentList attachments={expenseForm.attachments} onAttach={attachExpenseFiles} onRemove={removeExpenseAttachment} onView={viewAttachment} onDownload={downloadAttachment} />
              </FormSection>
              <div className="space-y-4">
                <FormSection title="Calculation Summary" icon={IndianRupee}>
                  <CalculationSummary calculation={expenseCalculation} />
                </FormSection>
                <FormSection title="Accounting Entry Preview" icon={FileText}>
                  <AccountingEntryPreview vendorName={expenseForm.vendorName} ledger={expenseForm.expenseLedger || (expenseForm.expenseCategory ? ledgersByCategory[expenseForm.expenseCategory] : "Expense")} calculation={expenseCalculation} paymentMode={expenseForm.paymentMode} />
                </FormSection>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={() => setActiveDialog(null)} />
              <ActionButton icon={Save} label={editingVoucherId ? "Update" : "Save Voucher"} variant="primary" onClick={upsertExpenseVoucher} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view" && selectedVoucher && selectedVoucherCalculation ? (
        <ActionDialog title="View Expense Voucher" subtitle={`Voucher ${selectedVoucher.voucherNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <DetailRow label="Voucher Number" value={selectedVoucher.voucherNumber} />
              <DetailRow label="Voucher Date" value={formatDateForTable(selectedVoucher.voucherDate)} />
              <DetailRow label="Vendor Name" value={selectedVoucher.vendorName} />
              <DetailRow label="Expense Category" value={selectedVoucher.expenseCategory} />
              <DetailRow label="Invoice Number" value={selectedVoucher.invoiceNumber} />
              <DetailRow label="Invoice Date" value={formatDateForTable(selectedVoucher.invoiceDate)} />
              <DetailRow label="Total Bill Amount" value={formatCurrency(selectedVoucher.totalBillAmount)} />
              <DetailRow label="Payment Status" value={selectedVoucher.paymentStatus} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <FormSection title="Calculation Summary" icon={IndianRupee}>
                <CalculationSummary calculation={selectedVoucherCalculation} />
              </FormSection>
              <FormSection title="Accounting Entry Preview" icon={FileText}>
                <AccountingEntryPreview vendorName={selectedVoucher.vendorName} ledger={selectedVoucher.expenseLedger} calculation={selectedVoucherCalculation} paymentMode={selectedVoucher.paymentMode} />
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
          vendors={suggestedVendorNames}
          categories={suggestedCategoryNames}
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
