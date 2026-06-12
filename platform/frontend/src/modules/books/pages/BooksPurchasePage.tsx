import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  PackageCheck,
  Paperclip,
  Plus,
  ReceiptText,
  RotateCcw,
  Save,
  Search,
  ShoppingCart,
  Table2,
  Trash2,
  WalletCards,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { cn } from "../../../lib/utils";

type PurchaseType =
  | "Goods Purchase"
  | "Service Purchase"
  | "Expense Purchase"
  | "Fixed Asset Purchase"
  | "Raw Material Purchase"
  | "Consumables Purchase";

type ItcStatus = "Eligible" | "Blocked" | "Ineligible" | "Pending Review";
type ReverseChargeOption = "Yes" | "No";
type PaymentStatus = "Paid" | "Partly Paid" | "Unpaid" | "Overdue";
type GstTaxTreatment = "Intra-state" | "Inter-state";

type PurchaseItem = {
  id: string;
  description: string;
  hsnSac: string;
  quantity: string;
  unit: string;
  rate: string;
  gstRate: string;
};

type PurchaseAttachment = {
  id: string;
  name: string;
  size: number;
  type: string;
  file?: File;
};

type SupplierMaster = {
  id: string;
  supplierName: string;
  supplierInvoiceNumber: string;
  gstin: string;
  address: string;
  state: string;
  stateCode: string;
  contactNumber: string;
  email: string;
  paymentTerms: string;
  defaultLedger: string;
  gstRegistrationType: string;
};

type PurchaseInvoice = {
  id: string;
  supplierName: string;
  supplierGstin: string;
  supplierAddress: string;
  supplierState: string;
  supplierStateCode: string;
  contactNumber: string;
  email: string;
  gstRegistrationType: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  edoxEntryNumber: string;
  gstTaxTreatment: GstTaxTreatment;
  purchaseType: PurchaseType;
  itemDescription: string;
  hsnSac: string;
  quantity: number;
  unit: string;
  rate: number;
  taxableValue: number;
  gstRate: string;
  cgstInput: number;
  sgstInput: number;
  igstInput: number;
  totalInvoiceValue: number;
  paymentTerms: string;
  dueDate: string;
  remarks: string;
  itcStatus: ItcStatus;
  reverseCharge: ReverseChargeOption;
  rcmTaxLiability: number;
  paymentMade: number;
  balancePayable: number;
  paymentStatus: PaymentStatus;
  placeOfSupply: string;
  ledger: string;
  items: PurchaseItem[];
  attachments: PurchaseAttachment[];
};

type PurchaseFormState = {
  supplierName: string;
  supplierGstin: string;
  supplierAddress: string;
  supplierState: string;
  supplierStateCode: string;
  contactNumber: string;
  email: string;
  gstRegistrationType: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  edoxEntryNumber: string;
  gstTaxTreatment: GstTaxTreatment;
  purchaseType: PurchaseType;
  ledger: string;
  paymentTerms: string;
  dueDate: string;
  placeOfSupply: string;
  itcStatus: ItcStatus;
  reverseCharge: ReverseChargeOption;
  rcmTaxLiability: string;
  paymentMade: string;
  paymentStatus: PaymentStatus;
  remarks: string;
  items: PurchaseItem[];
  attachments: PurchaseAttachment[];
};

type DebitNote = {
  id: string;
  debitNoteNumber: string;
  debitNoteDate: string;
  originalPurchaseInvoiceNumber: string;
  supplierName: string;
  reason: string;
  taxableValueReduction: number;
  gstReduction: number;
  totalDebitNoteValue: number;
  remarks: string;
};

type DebitNoteFormState = {
  debitNoteNumber: string;
  debitNoteDate: string;
  originalPurchaseInvoiceNumber: string;
  supplierName: string;
  reason: string;
  taxableValueReduction: string;
  gstReduction: string;
  totalDebitNoteValue: string;
  remarks: string;
};

type PurchaseCalculation = {
  taxableValue: number;
  cgstInput: number;
  sgstInput: number;
  igstInput: number;
  totalInputGst: number;
  eligibleItc: number;
  blockedItc: number;
  reverseChargeTax: number;
  totalInvoiceValue: number;
  paymentMade: number;
  balancePayable: number;
};

type SupplierDetailRow = {
  id: string;
  supplierName: string;
  gstin: string;
  address: string;
  contactDetails: string;
  invoiceNumber: string;
  invoiceDate: string;
  paymentTerms: string;
  totalPurchaseValue: number;
  outstandingPayable: number;
};

type GstInputRow = {
  id: string;
  cgstInput: number;
  sgstInput: number;
  igstInput: number;
  eligibleItc: number;
  blockedItc: number;
  reverseChargeTax: number;
  rateWiseSummary: string;
  supplierGstin: string;
  invoiceDate: string;
  invoiceNumber: string;
  placeOfSupply: string;
  itcStatus: ItcStatus;
  reverseCharge: ReverseChargeOption;
};

type PayableRow = {
  id: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  invoiceAmount: number;
  paymentMade: number;
  balancePayable: number;
  dueDate: string;
  ageingDays: number;
  paymentStatus: PaymentStatus;
};

type ClassificationRow = {
  id: string;
  purchaseType: PurchaseType;
  ledger: string;
  transactionCount: number;
  taxableValue: number;
  totalInvoiceValue: number;
};

type TableColumn<T> = {
  key: string;
  header: string;
  className?: string;
  render: (row: T) => string | JSX.Element;
};

type FilterOption<T> = {
  key: string;
  label: string;
  matches: (row: T) => boolean;
};

type PurchaseReportKey =
  | "purchase-register"
  | "supplier-wise-purchase"
  | "gst-itc-summary"
  | "payables-outstanding"
  | "monthly-purchase-report"
  | "purchase-return-report"
  | "debit-note-register"
  | "rcm-purchase-report"
  | "itc-eligibility-report";

type PurchaseReportConfig = {
  key: PurchaseReportKey;
  title: string;
  description: string;
};

type PurchaseReportPreview = PurchaseReportConfig & {
  headers: string[];
  rows: string[][];
  dateIndex?: number;
  emptyMessage: string;
};

const purchaseTypes: PurchaseType[] = [
  "Goods Purchase",
  "Service Purchase",
  "Expense Purchase",
  "Fixed Asset Purchase",
  "Raw Material Purchase",
  "Consumables Purchase",
];

const ledgersByPurchaseType: Record<PurchaseType, string> = {
  "Goods Purchase": "Purchase Ledger",
  "Service Purchase": "Service Expense Ledger",
  "Expense Purchase": "Expense Ledger",
  "Fixed Asset Purchase": "Fixed Asset Ledger",
  "Raw Material Purchase": "Raw Material Ledger",
  "Consumables Purchase": "Consumables Ledger",
};

const itcStatuses: ItcStatus[] = ["Eligible", "Blocked", "Ineligible", "Pending Review"];
const reverseChargeOptions: ReverseChargeOption[] = ["No", "Yes"];
const paymentStatuses: PaymentStatus[] = ["Paid", "Partly Paid", "Unpaid", "Overdue"];
const gstTaxTreatmentOptions: GstTaxTreatment[] = ["Intra-state", "Inter-state"];
const defaultGstRate = "18";
const gstRateOptions = ["0", "3", "5", "12", "18", "28"];
const paymentTermOptions = ["Due on Receipt", "7 Days", "15 Days", "30 Days", "45 Days", "60 Days", "90 Days"];
const debitNoteReasons = [
  "Supplier issued wrong quantity",
  "Goods returned",
  "Rate difference",
  "Quality issue",
  "Invoice value correction",
  "GST correction",
];

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const BOOKS_SUPPLIER_STORAGE_PREFIX = "books_suppliers";

type BooksSupplierStorageRow = {
  id?: string;
  supplierName?: string;
  supplier_name?: string;
  supplierInvoiceNumber?: string;
  supplier_invoice_number?: string;
  invoiceNumber?: string;
  invoice_number?: string;
  supplierGstin?: string;
  supplier_gstin?: string;
  gstin?: string;
  supplierState?: string;
  supplier_state?: string;
  state?: string;
  stateCode?: string;
  state_code?: string;
  contactNumber?: string;
  contact_number?: string;
  mobile?: string;
  phone?: string;
  email?: string;
  supplierAddress?: string;
  supplier_address?: string;
  address?: string;
  gstRegistrationType?: string;
  gst_registration_type?: string;
  paymentTerms?: string;
  payment_terms?: string;
  defaultLedger?: string;
  default_ledger?: string;
  isActive?: boolean;
  is_active?: boolean;
};

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getSupplierStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${BOOKS_SUPPLIER_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function readSupplierMasters(): SupplierMaster[] {
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  const keys = [
    getSupplierStorageKey(companyId, entityBookId),
    getSupplierStorageKey(companyId, null),
    getSupplierStorageKey(null, null),
  ];
  const rows: SupplierMaster[] = [];

  for (const key of keys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as BooksSupplierStorageRow;
        if (row.isActive === false || row.is_active === false) continue;
        const supplierName = String(row.supplierName || row.supplier_name || "").trim();
        if (!supplierName) continue;
        const gstin = String(row.supplierGstin || row.supplier_gstin || row.gstin || "").trim().toUpperCase();
        rows.push({
          id: String(row.id || `${key}-${rows.length}`),
          supplierName,
          supplierInvoiceNumber: String(row.supplierInvoiceNumber || row.supplier_invoice_number || row.invoiceNumber || row.invoice_number || "").trim(),
          gstin,
          address: String(row.supplierAddress || row.supplier_address || row.address || "").trim(),
          state: String(row.supplierState || row.supplier_state || row.state || "").trim(),
          stateCode: String(row.stateCode || row.state_code || "").trim(),
          contactNumber: String(row.contactNumber || row.contact_number || row.mobile || row.phone || "").trim(),
          email: String(row.email || "").trim(),
          paymentTerms: String(row.paymentTerms || row.payment_terms || "").trim(),
          defaultLedger: String(row.defaultLedger || row.default_ledger || `Sundry Creditors - ${supplierName}`).trim(),
          gstRegistrationType: String(row.gstRegistrationType || row.gst_registration_type || "").trim(),
        });
      }
    } catch {
      // Ignore invalid local master data; the Purchase form can still accept manual supplier entry.
    }
  }

  const seen = new Set<string>();
  return rows.filter((row) => {
    const dedupeKey = `${row.supplierName}|${row.gstin}`.toLowerCase();
    if (seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);
    return true;
  });
}

function createClientId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

function newPurchaseItem(values: Partial<PurchaseItem> = {}): PurchaseItem {
  return {
    id: createClientId("purchase-item"),
    description: "",
    hsnSac: "",
    quantity: "1",
    unit: "Nos",
    rate: "",
    gstRate: defaultGstRate,
    ...values,
  };
}

function initialPurchaseInvoices(): PurchaseInvoice[] {
  return [];
}

function initialDebitNotes(): DebitNote[] {
  return [];
}

function createEmptyPurchaseForm(entryNumber = "EDOX-PUR-0001"): PurchaseFormState {
  return {
    supplierName: "",
    supplierGstin: "",
    supplierAddress: "",
    supplierState: "",
    supplierStateCode: "",
    contactNumber: "",
    email: "",
    gstRegistrationType: "",
    supplierInvoiceNumber: "",
    supplierInvoiceDate: "",
    edoxEntryNumber: entryNumber,
    gstTaxTreatment: "Intra-state",
    purchaseType: "Goods Purchase",
    ledger: ledgersByPurchaseType["Goods Purchase"],
    paymentTerms: "",
    dueDate: "",
    placeOfSupply: "",
    itcStatus: "Eligible",
    reverseCharge: "No",
    rcmTaxLiability: "",
    paymentMade: "",
    paymentStatus: "Unpaid",
    remarks: "",
    items: [newPurchaseItem()],
    attachments: [],
  };
}

const emptyDebitNoteForm: DebitNoteFormState = {
  debitNoteNumber: "",
  debitNoteDate: "",
  originalPurchaseInvoiceNumber: "",
  supplierName: "",
  reason: "",
  taxableValueReduction: "",
  gstReduction: "",
  totalDebitNoteValue: "",
  remarks: "",
};

const purchaseReports: PurchaseReportConfig[] = [
  { key: "purchase-register", title: "Purchase Register", description: "Invoice-wise purchases with GST and payable status." },
  { key: "supplier-wise-purchase", title: "Supplier-wise Purchase", description: "Supplier level purchase value and outstanding balance." },
  { key: "gst-itc-summary", title: "GST ITC Summary", description: "Input GST, ITC eligibility, and rate-wise summary." },
  { key: "payables-outstanding", title: "Payables / Outstanding", description: "Supplier balances, due dates, and ageing." },
  { key: "monthly-purchase-report", title: "Monthly Purchase Report", description: "Month-wise taxable value, GST, and payments." },
  { key: "purchase-return-report", title: "Purchase Return Report", description: "Purchase returns and debit note impact." },
  { key: "debit-note-register", title: "Debit Note Register", description: "Debit note list with taxable and GST reductions." },
  { key: "rcm-purchase-report", title: "RCM Purchase Report", description: "Reverse charge purchases and RCM tax impact." },
  { key: "itc-eligibility-report", title: "ITC Eligibility Report", description: "Eligible, blocked, ineligible, and review ITC records." },
];

function formatCurrency(value: number): string {
  return `Rs. ${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function formatCurrencyWithPaise(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `Rs. ${safeValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDateForTable(value: string): string {
  if (!value) return "-";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function hasNumericValue(value: string | number | undefined | null): boolean {
  const normalized = String(value ?? "").replace(/[,%\s]/g, "");
  return normalized !== "" && Number.isFinite(Number(normalized));
}

function toNumber(value: string | number | undefined | null): number {
  const parsed = Number(String(value ?? "").replace(/[,%\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function getItemGrossValue(item: PurchaseItem): number {
  return toNumber(item.quantity) * toNumber(item.rate);
}

function isInterStateTreatment(treatment: GstTaxTreatment): boolean {
  return treatment === "Inter-state";
}

function isEligibleItcStatus(status: ItcStatus): boolean {
  return status === "Eligible" || status === "Pending Review";
}

function isBlockedItcStatus(status: ItcStatus): boolean {
  return status === "Blocked" || status === "Ineligible";
}

function effectiveGstRate(item: PurchaseItem): string {
  return hasNumericValue(item.gstRate) ? item.gstRate : defaultGstRate;
}

function getItemTaxParts(item: PurchaseItem, interState: boolean) {
  const taxableValue = getItemGrossValue(item);
  const gstRate = toNumber(effectiveGstRate(item));
  const gstAmount = taxableValue * (gstRate / 100);
  return {
    taxableValue,
    cgst: interState ? 0 : gstAmount / 2,
    sgst: interState ? 0 : gstAmount / 2,
    igst: interState ? gstAmount : 0,
    totalAmount: taxableValue + gstAmount,
  };
}

function calculatePurchase(form: PurchaseFormState): PurchaseCalculation {
  const interState = isInterStateTreatment(form.gstTaxTreatment);
  const lineTotals = form.items.map((item) => getItemTaxParts(item, interState));
  const taxableValue = lineTotals.reduce((sum, row) => sum + row.taxableValue, 0);
  const cgstInput = lineTotals.reduce((sum, row) => sum + row.cgst, 0);
  const sgstInput = lineTotals.reduce((sum, row) => sum + row.sgst, 0);
  const igstInput = lineTotals.reduce((sum, row) => sum + row.igst, 0);
  const totalInputGst = cgstInput + sgstInput + igstInput;
  const blockedItc = isBlockedItcStatus(form.itcStatus) ? totalInputGst : 0;
  const eligibleItc = isEligibleItcStatus(form.itcStatus) ? totalInputGst : 0;
  const reverseChargeTax = form.reverseCharge === "Yes" ? toNumber(form.rcmTaxLiability) || totalInputGst : 0;
  const totalInvoiceValue = taxableValue + totalInputGst;
  const paymentMade = Math.min(toNumber(form.paymentMade), totalInvoiceValue);
  const balancePayable = Math.max(0, totalInvoiceValue - paymentMade);
  return { taxableValue, cgstInput, sgstInput, igstInput, totalInputGst, eligibleItc, blockedItc, reverseChargeTax, totalInvoiceValue, paymentMade, balancePayable };
}

function calculationFromInvoice(invoice: PurchaseInvoice): PurchaseCalculation {
  const totalInputGst = invoice.cgstInput + invoice.sgstInput + invoice.igstInput;
  return {
    taxableValue: invoice.taxableValue,
    cgstInput: invoice.cgstInput,
    sgstInput: invoice.sgstInput,
    igstInput: invoice.igstInput,
    totalInputGst,
    eligibleItc: isEligibleItcStatus(invoice.itcStatus) ? totalInputGst : 0,
    blockedItc: isBlockedItcStatus(invoice.itcStatus) ? totalInputGst : 0,
    reverseChargeTax: invoice.reverseCharge === "Yes" ? invoice.rcmTaxLiability || totalInputGst : 0,
    totalInvoiceValue: invoice.totalInvoiceValue,
    paymentMade: invoice.paymentMade,
    balancePayable: invoice.balancePayable,
  };
}

function rowText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(rowText).join(" ");
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(rowText).join(" ");
  return String(value);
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

function overdueDays(dueDate: string, balance: number): number {
  if (balance <= 0) return 0;
  const due = parseDateValue(dueDate);
  if (!due) return 0;
  return Math.max(0, Math.floor((currentDateStart() - due) / 86400000));
}

function payableAgeingDays(invoiceDate: string, dueDate: string, balance: number): number {
  if (balance <= 0) return 0;
  const basisDate = parseDateValue(invoiceDate) ?? parseDateValue(dueDate);
  if (!basisDate) return 0;
  return Math.max(0, Math.floor((currentDateStart() - basisDate) / 86400000));
}

function parseDaysFromTerms(paymentTerms: string): number {
  const match = paymentTerms.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function paymentTermSelectOptions(current: string) {
  const normalized = current.trim();
  if (normalized && !paymentTermOptions.includes(normalized)) {
    return [normalized, ...paymentTermOptions];
  }
  return paymentTermOptions;
}

function addDays(dateValue: string, days: number): string {
  const parsed = new Date(`${dateValue}T00:00:00`);
  if (!dateValue || Number.isNaN(parsed.getTime())) return "";
  parsed.setDate(parsed.getDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function nextEdoxEntryNumber(rows: PurchaseInvoice[]): string {
  return `EDOX-PUR-${String(rows.length + 1).padStart(4, "0")}`;
}

function supplierOptionLabels(suppliers: SupplierMaster[]): string[] {
  return suppliers.map((supplier) => `${supplier.supplierName} - ${supplier.gstin}`);
}

function findSupplierByInput(suppliers: SupplierMaster[], value: string): SupplierMaster | undefined {
  const normalized = value.trim().toLowerCase();
  return suppliers.find((supplier) => {
    const label = `${supplier.supplierName} - ${supplier.gstin}`.toLowerCase();
    return normalized === supplier.supplierName.toLowerCase() || normalized === supplier.gstin.toLowerCase() || normalized === label;
  });
}

function statusFromPayment(totalInvoiceValue: number, paymentMade: number, dueDate: string, selectedStatus: PaymentStatus): PaymentStatus {
  if (selectedStatus === "Overdue") return "Overdue";
  if (totalInvoiceValue > 0 && paymentMade >= totalInvoiceValue) return "Paid";
  if (paymentMade > 0) return "Partly Paid";
  if (overdueDays(dueDate, totalInvoiceValue - paymentMade) > 0) return "Overdue";
  return selectedStatus || "Unpaid";
}

function rateWiseSummary(invoice: PurchaseInvoice): string {
  const rates = new Map<string, number>();
  for (const item of invoice.items) {
    const key = `${toNumber(effectiveGstRate(item))}%`;
    rates.set(key, (rates.get(key) || 0) + getItemGrossValue(item));
  }
  if (!rates.size) return `${invoice.gstRate}%: ${formatCurrency(invoice.taxableValue)}`;
  return Array.from(rates.entries())
    .map(([rate, taxable]) => `${rate}: ${formatCurrency(taxable)}`)
    .join(", ");
}

function deriveSupplierRows(invoices: PurchaseInvoice[]): SupplierDetailRow[] {
  const grouped = new Map<string, SupplierDetailRow>();
  for (const invoice of invoices) {
    const current = grouped.get(invoice.supplierName) || {
      id: invoice.supplierName,
      supplierName: invoice.supplierName,
      gstin: invoice.supplierGstin,
      address: invoice.supplierAddress,
      contactDetails: [invoice.contactNumber, invoice.email].filter(Boolean).join(" / "),
      invoiceNumber: invoice.supplierInvoiceNumber,
      invoiceDate: invoice.supplierInvoiceDate,
      paymentTerms: invoice.paymentTerms,
      totalPurchaseValue: 0,
      outstandingPayable: 0,
    };
    if (invoice.supplierInvoiceDate >= current.invoiceDate) {
      current.invoiceNumber = invoice.supplierInvoiceNumber;
      current.invoiceDate = invoice.supplierInvoiceDate;
    }
    current.totalPurchaseValue += invoice.totalInvoiceValue;
    current.outstandingPayable += invoice.balancePayable;
    grouped.set(invoice.supplierName, current);
  }
  return Array.from(grouped.values());
}

function deriveGstRows(invoices: PurchaseInvoice[]): GstInputRow[] {
  return invoices.map((invoice) => {
    const totalInputGst = invoice.cgstInput + invoice.sgstInput + invoice.igstInput;
    return {
      id: invoice.id,
      cgstInput: invoice.cgstInput,
      sgstInput: invoice.sgstInput,
      igstInput: invoice.igstInput,
      eligibleItc: isEligibleItcStatus(invoice.itcStatus) ? totalInputGst : 0,
      blockedItc: isBlockedItcStatus(invoice.itcStatus) ? totalInputGst : 0,
      reverseChargeTax: invoice.reverseCharge === "Yes" ? invoice.rcmTaxLiability || totalInputGst : 0,
      rateWiseSummary: rateWiseSummary(invoice),
      supplierGstin: invoice.supplierGstin,
      invoiceDate: invoice.supplierInvoiceDate,
      invoiceNumber: invoice.supplierInvoiceNumber,
      placeOfSupply: invoice.placeOfSupply,
      itcStatus: invoice.itcStatus,
      reverseCharge: invoice.reverseCharge,
    };
  });
}

function derivePayables(invoices: PurchaseInvoice[]): PayableRow[] {
  return invoices.map((invoice) => ({
    id: invoice.id,
    supplierName: invoice.supplierName,
    invoiceNumber: invoice.supplierInvoiceNumber,
    invoiceDate: invoice.supplierInvoiceDate,
    invoiceAmount: invoice.totalInvoiceValue,
    paymentMade: invoice.paymentMade,
    balancePayable: invoice.balancePayable,
    dueDate: invoice.dueDate,
    ageingDays: payableAgeingDays(invoice.supplierInvoiceDate, invoice.dueDate, invoice.balancePayable),
    paymentStatus: invoice.paymentStatus,
  }));
}

function deriveClassificationRows(invoices: PurchaseInvoice[]): ClassificationRow[] {
  return purchaseTypes.map((purchaseType) => {
    const rows = invoices.filter((invoice) => invoice.purchaseType === purchaseType);
    return {
      id: purchaseType,
      purchaseType,
      ledger: ledgersByPurchaseType[purchaseType],
      transactionCount: rows.length,
      taxableValue: rows.reduce((sum, row) => sum + row.taxableValue, 0),
      totalInvoiceValue: rows.reduce((sum, row) => sum + row.totalInvoiceValue, 0),
    };
  });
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

function printReport(report: PurchaseReportPreview): boolean {
  const popup = window.open("", "_blank", "noopener,noreferrer,width=1100,height=720");
  if (!popup) return false;
  const headerCells = report.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const bodyRows = report.rows.length
    ? report.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell || "-")}</td>`).join("")}</tr>`)
        .join("")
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
        <table>
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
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

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
          <p className="mt-2 text-lg font-bold text-slate-900">{value}</p>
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
  actions?: JSX.Element;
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

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-[150px] flex-col items-center justify-center p-6 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        <Table2 className="h-4 w-4" />
      </div>
      <p className="mt-3 text-sm font-semibold text-slate-700">No purchase data available</p>
      <p className="mt-1 max-w-sm text-xs text-slate-500">{message}</p>
    </div>
  );
}

function StatusPill({ status }: { status: PaymentStatus | ItcStatus | ReverseChargeOption }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
        status === "Paid" || status === "Eligible" || status === "No" ? "bg-emerald-50 text-emerald-700" : "",
        status === "Partly Paid" || status === "Pending Review" ? "bg-blue-50 text-blue-700" : "",
        status === "Unpaid" ? "bg-amber-50 text-amber-700" : "",
        status === "Overdue" || status === "Blocked" || status === "Ineligible" || status === "Yes" ? "bg-rose-50 text-rose-700" : ""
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

function TextAreaField({
  label,
  value,
  onChange,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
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

function GenericSelectField({
  label,
  value,
  onChange,
  options,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean;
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
        <option value="">Select</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SearchableSelectField({
  label,
  value,
  onChange,
  options,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  required?: boolean;
}) {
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

function ActionDialog({
  title,
  subtitle,
  children,
  onClose,
}: {
  title: string;
  subtitle: string;
  children: JSX.Element;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/35 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-6xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function FormSection({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: JSX.Element;
}) {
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
  filters,
  emptyMessage,
  onExport,
  dateAccessor,
  minWidth = "1180px",
}: {
  title: string;
  rows: T[];
  columns: TableColumn<T>[];
  filters?: FilterOption<T>[];
  emptyMessage: string;
  onExport?: () => void;
  dateAccessor?: (row: T) => string;
  minWidth?: string;
}) {
  const [query, setQuery] = useState("");
  const [filterKey, setFilterKey] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 5;

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const selectedFilter = filters?.find((filter) => filter.key === filterKey);
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return rows.filter((row) => {
      const matchesSearch = !normalizedQuery || rowText(row).toLowerCase().includes(normalizedQuery);
      const matchesFilter = !selectedFilter || selectedFilter.matches(row);
      const rowDate = dateAccessor ? parseDateValue(dateAccessor(row)) : null;
      const matchesFrom = !dateAccessor || from === null || (rowDate !== null && rowDate >= from);
      const matchesTo = !dateAccessor || to === null || (rowDate !== null && rowDate <= to);
      return matchesSearch && matchesFilter && matchesFrom && matchesTo;
    });
  }, [dateAccessor, filterKey, filters, fromDate, query, rows, toDate]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filteredRows.slice(start, start + pageSize);

  function updateQuery(value: string) {
    setQuery(value);
    setPage(1);
  }

  function updateFilter(value: string) {
    setFilterKey(value);
    setPage(1);
  }

  function updateFromDate(value: string) {
    setFromDate(value);
    setPage(1);
  }

  function updateToDate(value: string) {
    setToDate(value);
    setPage(1);
  }

  return (
    <div>
      <div className="flex flex-col gap-2 px-4 py-3 xl:flex-row xl:items-center">
        <div className="relative xl:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            placeholder={`Search ${title.toLowerCase()}`}
            className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
          />
        </div>
        {filters?.length ? (
          <select
            value={filterKey}
            onChange={(event) => updateFilter(event.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200 xl:w-52"
          >
            <option value="all">All records</option>
            {filters.map((filter) => (
              <option key={filter.key} value={filter.key}>
                {filter.label}
              </option>
            ))}
          </select>
        ) : null}
        {dateAccessor ? (
          <div className="grid gap-2 sm:grid-cols-2 xl:w-[300px]">
            <input
              type="date"
              aria-label={`${title} from date`}
              value={fromDate}
              onChange={(event) => updateFromDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
            />
            <input
              type="date"
              aria-label={`${title} to date`}
              value={toDate}
              onChange={(event) => updateToDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
            />
          </div>
        ) : null}
        <div className="flex gap-2 xl:ml-auto">
          <ActionButton icon={Download} label="Export" onClick={onExport} />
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
                  {columns.map((column) => (
                    <th key={column.key} className={cn("px-3 py-2.5", column.className)}>
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition-colors hover:bg-slate-50">
                    {columns.map((column) => (
                      <td key={column.key} className={cn("px-3 py-3 align-top", column.className)}>
                        {column.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
            <span>
              Showing {start + 1}-{Math.min(start + pageRows.length, filteredRows.length)} of {filteredRows.length}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={safePage === 1}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <span className="px-2 text-slate-600">
                {safePage} / {pageCount}
              </span>
              <button
                type="button"
                onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                disabled={safePage === pageCount}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function PurchaseItemsTable({
  items,
  interState,
  onChange,
  onAdd,
  onRemove,
}: {
  items: PurchaseItem[];
  interState: boolean;
  onChange: (id: string, key: keyof PurchaseItem, value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-[1120px] w-full text-xs">
          <thead>
            <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
              <th className="px-2 py-2">Item / Service Description</th>
              <th className="px-2 py-2">HSN / SAC</th>
              <th className="px-2 py-2">Quantity</th>
              <th className="px-2 py-2">Unit</th>
              <th className="px-2 py-2">Rate</th>
              <th className="px-2 py-2">Taxable Value</th>
              <th className="px-2 py-2">GST Rate</th>
              <th className="px-2 py-2">CGST Input</th>
              <th className="px-2 py-2">SGST Input</th>
              <th className="px-2 py-2">IGST Input</th>
              <th className="px-2 py-2">Total</th>
              <th className="px-2 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const tax = getItemTaxParts(item, interState);
              return (
                <tr key={item.id} className="border-t border-slate-100 align-top">
                  {(["description", "hsnSac", "quantity", "unit", "rate"] as (keyof PurchaseItem)[]).map((key) => (
                    <td key={key} className="px-2 py-2">
                      <input
                        aria-label={`${key} ${index + 1}`}
                        value={item[key]}
                        onChange={(event) => onChange(item.id, key, event.target.value)}
                        className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                      />
                    </td>
                  ))}
                  <td className="px-2 py-2 font-semibold text-slate-900">{formatCurrencyWithPaise(tax.taxableValue)}</td>
                  <td className="px-2 py-2">
                    <select
                      aria-label={`Item GST rate ${index + 1}`}
                      value={effectiveGstRate(item)}
                      onChange={(event) => onChange(item.id, "gstRate", event.target.value)}
                      className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                    >
                      {gstRateOptions.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}%
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">{formatCurrencyWithPaise(tax.cgst)}</td>
                  <td className="px-2 py-2">{formatCurrencyWithPaise(tax.sgst)}</td>
                  <td className="px-2 py-2">{formatCurrencyWithPaise(tax.igst)}</td>
                  <td className="px-2 py-2 font-semibold text-slate-900">{formatCurrencyWithPaise(tax.totalAmount)}</td>
                  <td className="px-2 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                      aria-label={`Remove purchase item ${index + 1}`}
                      title="Delete"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        onClick={onAdd}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
      >
        <Plus className="h-3.5 w-3.5" />
        Add Item
      </button>
    </div>
  );
}

function AttachmentList({
  attachments,
  onAttach,
  onRemove,
}: {
  attachments: PurchaseAttachment[];
  onAttach: (files: FileList | null) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="space-y-3">
      <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition hover:bg-slate-100">
        <Paperclip className="h-5 w-5 text-slate-500" />
        <span className="mt-2 text-xs font-semibold text-slate-700">Attach File</span>
        <span className="mt-1 text-[11px] text-slate-500">PDF, JPG, PNG, XLSX, or DOCX</span>
        <input
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(event) => onAttach(event.target.files)}
          className="sr-only"
        />
      </label>
      {attachments.length ? (
        <div className="space-y-2">
          {attachments.map((attachment) => (
            <div key={attachment.id} className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 sm:flex-row sm:items-center">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900">{attachment.name}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{formatFileSize(attachment.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => onRemove(attachment.id)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700 sm:ml-auto"
                aria-label={`Remove ${attachment.name}`}
                title="Delete"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">No supporting file attached.</p>
      )}
    </div>
  );
}

function CalculationSummary({ calculation }: { calculation: PurchaseCalculation }) {
  const rows = [
    ["Taxable Value", calculation.taxableValue],
    ["CGST Input", calculation.cgstInput],
    ["SGST Input", calculation.sgstInput],
    ["IGST Input", calculation.igstInput],
    ["Total Input GST", calculation.totalInputGst],
    ["Eligible ITC", calculation.eligibleItc],
    ["Blocked ITC", calculation.blockedItc],
    ["Reverse Charge Tax", calculation.reverseChargeTax],
    ["Total Invoice Value", calculation.totalInvoiceValue],
    ["Payment Made", calculation.paymentMade],
    ["Balance Payable", calculation.balancePayable],
  ];
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={String(label)} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="text-xs text-slate-500">{label}</span>
          <span className="text-xs font-bold text-slate-900">{formatCurrencyWithPaise(Number(value))}</span>
        </div>
      ))}
    </div>
  );
}

function PurchaseAccountingPreview({
  supplierName,
  ledger,
  calculation,
  debitNoteValue = 0,
}: {
  supplierName: string;
  ledger: string;
  calculation: PurchaseCalculation;
  debitNoteValue?: number;
}) {
  const partyName = supplierName.trim() || "Supplier";
  const entries = [
    [`${ledger || "Purchase"} A/c Dr`, calculation.taxableValue],
    calculation.eligibleItc > 0 ? ["Input GST A/c Dr", calculation.eligibleItc] : null,
    calculation.blockedItc > 0 ? ["Blocked ITC / Expense A/c Dr", calculation.blockedItc] : null,
    [`To ${partyName} A/c`, calculation.totalInvoiceValue],
    calculation.reverseChargeTax > 0 ? ["RCM Input GST A/c Dr", calculation.reverseChargeTax] : null,
    calculation.reverseChargeTax > 0 ? ["To RCM GST Payable A/c", calculation.reverseChargeTax] : null,
    calculation.paymentMade > 0 ? [`${partyName} A/c Dr`, calculation.paymentMade] : null,
    calculation.paymentMade > 0 ? ["To Bank A/c", calculation.paymentMade] : null,
    debitNoteValue > 0 ? [`${partyName} A/c Dr`, debitNoteValue] : null,
    debitNoteValue > 0 ? ["To Purchase Return / Debit Note A/c", debitNoteValue] : null,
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

function buildReportPreview(
  selectedReport: PurchaseReportConfig,
  invoices: PurchaseInvoice[],
  supplierRows: SupplierDetailRow[],
  gstRows: GstInputRow[],
  payableRows: PayableRow[],
  debitNotes: DebitNote[]
): PurchaseReportPreview {
  if (selectedReport.key === "supplier-wise-purchase") {
    return {
      ...selectedReport,
      headers: ["Supplier Name", "GSTIN", "Payment Terms", "Total Purchase Value", "Outstanding Payable"],
      rows: supplierRows.map((row) => [row.supplierName, row.gstin, row.paymentTerms, formatCurrency(row.totalPurchaseValue), formatCurrency(row.outstandingPayable)]),
      emptyMessage: "No supplier-wise purchase rows are available.",
    };
  }

  if (selectedReport.key === "gst-itc-summary") {
    return {
      ...selectedReport,
      headers: ["Invoice Date", "Invoice Number", "Supplier GSTIN", "Rate-wise Summary", "CGST", "SGST", "IGST", "Eligible ITC", "Blocked ITC", "ITC Status"],
      rows: gstRows.map((row) => [
        formatDateForTable(row.invoiceDate),
        row.invoiceNumber,
        row.supplierGstin,
        row.rateWiseSummary,
        formatCurrency(row.cgstInput),
        formatCurrency(row.sgstInput),
        formatCurrency(row.igstInput),
        formatCurrency(row.eligibleItc),
        formatCurrency(row.blockedItc),
        row.itcStatus,
      ]),
      dateIndex: 0,
      emptyMessage: "No GST ITC summary is available.",
    };
  }

  if (selectedReport.key === "payables-outstanding") {
    return {
      ...selectedReport,
      headers: ["Due Date", "Supplier Name", "Invoice Number", "Invoice Amount", "Payment Made", "Balance Payable", "Ageing Days", "Payment Status"],
      rows: payableRows.map((row) => [
        formatDateForTable(row.dueDate),
        row.supplierName,
        row.invoiceNumber,
        formatCurrency(row.invoiceAmount),
        formatCurrency(row.paymentMade),
        formatCurrency(row.balancePayable),
        `${row.ageingDays} days`,
        row.paymentStatus,
      ]),
      dateIndex: 0,
      emptyMessage: "No payable rows are available.",
    };
  }

  if (selectedReport.key === "monthly-purchase-report") {
    const months = new Map<string, { invoices: number; taxable: number; inputGst: number; paid: number; outstanding: number; debitNotes: number }>();
    for (const invoice of invoices) {
      const key = monthKey(invoice.supplierInvoiceDate);
      const current = months.get(key) || { invoices: 0, taxable: 0, inputGst: 0, paid: 0, outstanding: 0, debitNotes: 0 };
      current.invoices += 1;
      current.taxable += invoice.taxableValue;
      current.inputGst += invoice.cgstInput + invoice.sgstInput + invoice.igstInput;
      current.paid += invoice.paymentMade;
      current.outstanding += invoice.balancePayable;
      months.set(key, current);
    }
    for (const note of debitNotes) {
      const key = monthKey(note.debitNoteDate);
      const current = months.get(key) || { invoices: 0, taxable: 0, inputGst: 0, paid: 0, outstanding: 0, debitNotes: 0 };
      current.debitNotes += note.totalDebitNoteValue;
      months.set(key, current);
    }
    return {
      ...selectedReport,
      headers: ["Month", "Invoice Count", "Taxable Value", "Input GST", "Paid Amount", "Outstanding", "Debit Notes"],
      rows: Array.from(months.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, row]) => [
          monthLabel(key),
          String(row.invoices),
          formatCurrency(row.taxable),
          formatCurrency(row.inputGst),
          formatCurrency(row.paid),
          formatCurrency(row.outstanding),
          formatCurrency(row.debitNotes),
        ]),
      emptyMessage: "No monthly purchase activity is available.",
    };
  }

  if (selectedReport.key === "purchase-return-report" || selectedReport.key === "debit-note-register") {
    return {
      ...selectedReport,
      headers: ["Debit Note Date", "Debit Note Number", "Original Invoice Number", "Supplier Name", "Reason", "Taxable Reduction", "GST Reduction", "Debit Note Value"],
      rows: debitNotes.map((row) => [
        formatDateForTable(row.debitNoteDate),
        row.debitNoteNumber,
        row.originalPurchaseInvoiceNumber,
        row.supplierName,
        row.reason,
        formatCurrency(row.taxableValueReduction),
        formatCurrency(row.gstReduction),
        formatCurrency(row.totalDebitNoteValue),
      ]),
      dateIndex: 0,
      emptyMessage: "No purchase returns or debit notes are available.",
    };
  }

  if (selectedReport.key === "rcm-purchase-report") {
    const rcmRows = invoices.filter((row) => row.reverseCharge === "Yes");
    return {
      ...selectedReport,
      headers: ["Invoice Date", "Supplier Name", "Invoice Number", "Taxable Value", "Input GST", "RCM Tax Liability", "ITC Status"],
      rows: rcmRows.map((row) => [
        formatDateForTable(row.supplierInvoiceDate),
        row.supplierName,
        row.supplierInvoiceNumber,
        formatCurrency(row.taxableValue),
        formatCurrency(row.cgstInput + row.sgstInput + row.igstInput),
        formatCurrency(row.rcmTaxLiability),
        row.itcStatus,
      ]),
      dateIndex: 0,
      emptyMessage: "No reverse charge purchases are available.",
    };
  }

  if (selectedReport.key === "itc-eligibility-report") {
    return {
      ...selectedReport,
      headers: ["Invoice Date", "Invoice Number", "Supplier Name", "Supplier GSTIN", "Input GST", "Eligible ITC", "Blocked ITC", "ITC Status"],
      rows: gstRows.map((row) => {
        const invoice = invoices.find((item) => item.id === row.id);
        return [
          formatDateForTable(row.invoiceDate),
          row.invoiceNumber,
          invoice?.supplierName || "",
          row.supplierGstin,
          formatCurrency(row.cgstInput + row.sgstInput + row.igstInput),
          formatCurrency(row.eligibleItc),
          formatCurrency(row.blockedItc),
          row.itcStatus,
        ];
      }),
      dateIndex: 0,
      emptyMessage: "No ITC eligibility rows are available.",
    };
  }

  return {
    ...selectedReport,
    headers: ["Date", "Supplier Name", "Supplier GSTIN", "Invoice Number", "EDOX Entry Number", "Purchase Type", "Taxable Value", "Input GST", "Total Invoice Value", "ITC Status", "Payment Status"],
    rows: invoices.map((row) => [
      formatDateForTable(row.supplierInvoiceDate),
      row.supplierName,
      row.supplierGstin,
      row.supplierInvoiceNumber,
      row.edoxEntryNumber,
      row.purchaseType,
      formatCurrency(row.taxableValue),
      formatCurrency(row.cgstInput + row.sgstInput + row.igstInput),
      formatCurrency(row.totalInvoiceValue),
      row.itcStatus,
      row.paymentStatus,
    ]),
    dateIndex: 0,
    emptyMessage: "No purchase invoices are available.",
  };
}

function ReportDialog({
  report,
  onClose,
  onExportExcel,
  onExportPdf,
}: {
  report: PurchaseReportPreview;
  onClose: () => void;
  onExportExcel: () => void;
  onExportPdf: () => void;
}) {
  const [query, setQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 6;

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return report.rows.filter((row) => {
      const matchesSearch = !normalizedQuery || row.join(" ").toLowerCase().includes(normalizedQuery);
      const rowDate = report.dateIndex === undefined ? null : parseDateValue(row[report.dateIndex]);
      const matchesFrom = report.dateIndex === undefined || from === null || (rowDate !== null && rowDate >= from);
      const matchesTo = report.dateIndex === undefined || to === null || (rowDate !== null && rowDate <= to);
      return matchesSearch && matchesFrom && matchesTo;
    });
  }, [fromDate, query, report.dateIndex, report.rows, toDate]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filteredRows.slice(start, start + pageSize);

  return (
    <ActionDialog title={report.title} subtitle={report.description} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <div className="relative md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder={`Search ${report.title.toLowerCase()}`}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
            />
          </div>
          {report.dateIndex !== undefined ? (
            <div className="grid gap-2 sm:grid-cols-2 md:w-[300px]">
              <input
                type="date"
                aria-label={`${report.title} from date`}
                value={fromDate}
                onChange={(event) => {
                  setFromDate(event.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
              />
              <input
                type="date"
                aria-label={`${report.title} to date`}
                value={toDate}
                onChange={(event) => {
                  setToDate(event.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
              />
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2 md:ml-auto">
            <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={onExportExcel} />
            <ActionButton icon={FileDown} label="Export PDF" onClick={onExportPdf} />
          </div>
        </div>

        {pageRows.length === 0 ? (
          <EmptyState message={report.emptyMessage} />
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <div className="overflow-x-auto">
              <table className="min-w-[920px] w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                    {report.headers.map((header) => (
                      <th key={header} className="px-3 py-2.5">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row, rowIndex) => (
                    <tr key={`${report.key}-${rowIndex}`} className="border-t border-slate-100 text-slate-700">
                      {row.map((cell, cellIndex) => (
                        <td key={`${report.key}-${rowIndex}-${cellIndex}`} className="px-3 py-3 align-top">
                          {cell || "-"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
              <span>
                Showing {start + 1}-{Math.min(start + pageRows.length, filteredRows.length)} of {filteredRows.length}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                  disabled={safePage === 1}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <span className="px-2 text-slate-600">
                  {safePage} / {pageCount}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                  disabled={safePage === pageCount}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ActionDialog>
  );
}

export default function BooksPurchasePage() {
  const toast = useToast();
  const [activeDialog, setActiveDialog] = useState<"invoice" | "view-invoice" | "debit-note" | "view-debit-note" | "report" | null>(null);
  const [invoiceRows, setInvoiceRows] = useState<PurchaseInvoice[]>(initialPurchaseInvoices);
  const [debitNoteRows, setDebitNoteRows] = useState<DebitNote[]>(initialDebitNotes);
  const [purchaseForm, setPurchaseForm] = useState<PurchaseFormState>(() => createEmptyPurchaseForm("EDOX-PUR-0001"));
  const [debitNoteForm, setDebitNoteForm] = useState<DebitNoteFormState>(emptyDebitNoteForm);
  const [supplierMasters, setSupplierMasters] = useState<SupplierMaster[]>(readSupplierMasters);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [selectedDebitNoteId, setSelectedDebitNoteId] = useState<string | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<PurchaseReportKey>("purchase-register");
  const [formErrors, setFormErrors] = useState<string[]>([]);

  const supplierSelectOptions = useMemo(() => supplierOptionLabels(supplierMasters), [supplierMasters]);
  const purchaseCalculation = useMemo(() => calculatePurchase(purchaseForm), [purchaseForm]);
  const supplierRows = useMemo(() => deriveSupplierRows(invoiceRows), [invoiceRows]);
  const gstRows = useMemo(() => deriveGstRows(invoiceRows), [invoiceRows]);
  const payableRows = useMemo(() => derivePayables(invoiceRows), [invoiceRows]);
  const classificationRows = useMemo(() => deriveClassificationRows(invoiceRows), [invoiceRows]);
  const selectedInvoice = useMemo(() => invoiceRows.find((row) => row.id === selectedInvoiceId) || null, [invoiceRows, selectedInvoiceId]);
  const selectedDebitNote = useMemo(() => debitNoteRows.find((row) => row.id === selectedDebitNoteId) || null, [debitNoteRows, selectedDebitNoteId]);
  const selectedReport = useMemo(() => purchaseReports.find((report) => report.key === selectedReportKey) || purchaseReports[0], [selectedReportKey]);
  const reportPreview = useMemo(
    () => buildReportPreview(selectedReport, invoiceRows, supplierRows, gstRows, payableRows, debitNoteRows),
    [debitNoteRows, gstRows, invoiceRows, payableRows, selectedReport, supplierRows]
  );
  const accountingPreviewInvoice = selectedInvoice || invoiceRows[0] || null;
  const accountingPreviewCalculation = useMemo(() => (accountingPreviewInvoice ? calculationFromInvoice(accountingPreviewInvoice) : null), [accountingPreviewInvoice]);
  const selectedInvoiceDebitNoteValue = accountingPreviewInvoice
    ? debitNoteRows
        .filter((row) => row.originalPurchaseInvoiceNumber === accountingPreviewInvoice.supplierInvoiceNumber)
        .reduce((sum, row) => sum + row.totalDebitNoteValue, 0)
    : 0;

  const totals = useMemo(() => {
    const totalPurchases = invoiceRows.reduce((sum, row) => sum + row.totalInvoiceValue, 0);
    const taxableValue = invoiceRows.reduce((sum, row) => sum + row.taxableValue, 0);
    const inputGst = invoiceRows.reduce((sum, row) => sum + row.cgstInput + row.sgstInput + row.igstInput, 0);
    const eligibleItc = gstRows.reduce((sum, row) => sum + row.eligibleItc, 0);
    const blockedItc = gstRows.reduce((sum, row) => sum + row.blockedItc, 0);
    const reverseChargePurchases = gstRows.reduce((sum, row) => sum + row.reverseChargeTax, 0);
    const totalPayables = invoiceRows.reduce((sum, row) => sum + row.totalInvoiceValue, 0);
    const paidAmount = invoiceRows.reduce((sum, row) => sum + row.paymentMade, 0);
    const outstandingPayables = invoiceRows.reduce((sum, row) => sum + row.balancePayable, 0);
    const debitNotesIssued = debitNoteRows.reduce((sum, row) => sum + row.totalDebitNoteValue, 0);
    return { totalPurchases, taxableValue, inputGst, eligibleItc, blockedItc, reverseChargePurchases, totalPayables, paidAmount, outstandingPayables, debitNotesIssued };
  }, [debitNoteRows, gstRows, invoiceRows]);

  useEffect(() => {
    const reloadSuppliers = () => setSupplierMasters(readSupplierMasters());
    window.addEventListener(SELECTED_COMPANY_EVENT, reloadSuppliers);
    window.addEventListener(SELECTED_BOOK_EVENT, reloadSuppliers);
    window.addEventListener("storage", reloadSuppliers);
    window.addEventListener("focus", reloadSuppliers);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, reloadSuppliers);
      window.removeEventListener(SELECTED_BOOK_EVENT, reloadSuppliers);
      window.removeEventListener("storage", reloadSuppliers);
      window.removeEventListener("focus", reloadSuppliers);
    };
  }, []);

  const registerFilters: FilterOption<PurchaseInvoice>[] = [
    { key: "paid", label: "Paid", matches: (row) => row.paymentStatus === "Paid" },
    { key: "partly-paid", label: "Partly Paid", matches: (row) => row.paymentStatus === "Partly Paid" },
    { key: "unpaid", label: "Unpaid", matches: (row) => row.paymentStatus === "Unpaid" },
    { key: "overdue", label: "Overdue", matches: (row) => row.paymentStatus === "Overdue" },
    { key: "eligible-itc", label: "Eligible ITC", matches: (row) => row.itcStatus === "Eligible" },
    { key: "blocked-itc", label: "Blocked ITC", matches: (row) => row.itcStatus === "Blocked" || row.itcStatus === "Ineligible" },
    { key: "reverse-charge", label: "Reverse Charge", matches: (row) => row.reverseCharge === "Yes" },
  ];

  const payableFilters: FilterOption<PayableRow>[] = [
    { key: "paid", label: "Paid", matches: (row) => row.paymentStatus === "Paid" },
    { key: "partly-paid", label: "Partly Paid", matches: (row) => row.paymentStatus === "Partly Paid" },
    { key: "unpaid", label: "Unpaid", matches: (row) => row.paymentStatus === "Unpaid" },
    { key: "overdue", label: "Overdue", matches: (row) => row.paymentStatus === "Overdue" },
    { key: "ageing-30", label: "Ageing > 30 Days", matches: (row) => row.ageingDays > 30 },
    { key: "due-this-month", label: "Due This Month", matches: (row) => monthKey(row.dueDate) === monthKey(new Date().toISOString().slice(0, 10)) },
    ...supplierRows.map((supplier) => ({
      key: `supplier-${supplier.id}`,
      label: supplier.supplierName,
      matches: (row: PayableRow) => row.supplierName === supplier.supplierName,
    })),
  ];

  const purchaseColumns: TableColumn<PurchaseInvoice>[] = [
    { key: "date", header: "Date", render: (row) => formatDateForTable(row.supplierInvoiceDate) },
    { key: "supplierName", header: "Supplier Name", render: (row) => row.supplierName },
    { key: "supplierGstin", header: "Supplier GSTIN", render: (row) => row.supplierGstin },
    { key: "invoiceNumber", header: "Supplier Invoice Number", render: (row) => row.supplierInvoiceNumber },
    { key: "entryNumber", header: "EDOX Entry Number", render: (row) => row.edoxEntryNumber },
    { key: "purchaseType", header: "Purchase Type", render: (row) => row.purchaseType },
    { key: "taxable", header: "Taxable Value", className: "text-right", render: (row) => formatCurrency(row.taxableValue) },
    { key: "cgst", header: "CGST", className: "text-right", render: (row) => formatCurrency(row.cgstInput) },
    { key: "sgst", header: "SGST", className: "text-right", render: (row) => formatCurrency(row.sgstInput) },
    { key: "igst", header: "IGST", className: "text-right", render: (row) => formatCurrency(row.igstInput) },
    { key: "total", header: "Total Invoice Value", className: "text-right", render: (row) => formatCurrency(row.totalInvoiceValue) },
    { key: "itcStatus", header: "ITC Status", render: (row) => <StatusPill status={row.itcStatus} /> },
    { key: "paymentStatus", header: "Payment Status", render: (row) => <StatusPill status={row.paymentStatus} /> },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="flex justify-end gap-1">
          <button type="button" onClick={() => openViewInvoice(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="View">
            <Eye className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => openEditInvoice(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="Edit">
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => deleteInvoice(row.id)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-700 cursor-pointer" title="Delete">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => exportInvoiceRow(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="Download">
            <Download className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => exportInvoiceRow(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="Export">
            <FileDown className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const supplierColumns: TableColumn<SupplierDetailRow>[] = [
    { key: "supplierName", header: "Supplier Name", render: (row) => row.supplierName },
    { key: "gstin", header: "GSTIN", render: (row) => row.gstin },
    { key: "address", header: "Address", render: (row) => row.address },
    { key: "contact", header: "Contact Details", render: (row) => row.contactDetails },
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => row.invoiceNumber },
    { key: "invoiceDate", header: "Invoice Date", render: (row) => formatDateForTable(row.invoiceDate) },
    { key: "paymentTerms", header: "Payment Terms", render: (row) => row.paymentTerms },
    { key: "value", header: "Total Purchase Value", className: "text-right", render: (row) => formatCurrency(row.totalPurchaseValue) },
    { key: "outstanding", header: "Outstanding Payable", className: "text-right", render: (row) => formatCurrency(row.outstandingPayable) },
  ];

  const gstColumns: TableColumn<GstInputRow>[] = [
    { key: "cgst", header: "CGST Input", className: "text-right", render: (row) => formatCurrency(row.cgstInput) },
    { key: "sgst", header: "SGST Input", className: "text-right", render: (row) => formatCurrency(row.sgstInput) },
    { key: "igst", header: "IGST Input", className: "text-right", render: (row) => formatCurrency(row.igstInput) },
    { key: "eligible", header: "Eligible ITC", className: "text-right", render: (row) => formatCurrency(row.eligibleItc) },
    { key: "blocked", header: "Blocked ITC", className: "text-right", render: (row) => formatCurrency(row.blockedItc) },
    { key: "rcm", header: "Reverse Charge Tax", className: "text-right", render: (row) => formatCurrency(row.reverseChargeTax) },
    { key: "summary", header: "GST Rate-wise Summary", render: (row) => row.rateWiseSummary },
    { key: "gstin", header: "Supplier GSTIN", render: (row) => row.supplierGstin },
    { key: "invoiceDate", header: "Invoice Date", render: (row) => formatDateForTable(row.invoiceDate) },
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => row.invoiceNumber },
    { key: "place", header: "Place of Supply", render: (row) => row.placeOfSupply },
    { key: "status", header: "ITC Status", render: (row) => <StatusPill status={row.itcStatus} /> },
    { key: "reverseCharge", header: "Reverse Charge", render: (row) => <StatusPill status={row.reverseCharge} /> },
  ];

  const payableColumns: TableColumn<PayableRow>[] = [
    { key: "supplier", header: "Supplier Name", render: (row) => row.supplierName },
    { key: "invoice", header: "Invoice Number", render: (row) => row.invoiceNumber },
    { key: "invoiceDate", header: "Invoice Date", render: (row) => formatDateForTable(row.invoiceDate) },
    { key: "amount", header: "Invoice Amount", className: "text-right", render: (row) => formatCurrency(row.invoiceAmount) },
    { key: "paid", header: "Payment Made", className: "text-right", render: (row) => formatCurrency(row.paymentMade) },
    { key: "balance", header: "Balance Payable", className: "text-right", render: (row) => formatCurrency(row.balancePayable) },
    { key: "dueDate", header: "Due Date", render: (row) => formatDateForTable(row.dueDate) },
    { key: "ageing", header: "Ageing Days", render: (row) => `${row.ageingDays} days` },
    { key: "status", header: "Payment Status", render: (row) => <StatusPill status={row.paymentStatus} /> },
  ];

  const debitNoteColumns: TableColumn<DebitNote>[] = [
    { key: "number", header: "Debit Note Number", render: (row) => row.debitNoteNumber },
    { key: "date", header: "Debit Note Date", render: (row) => formatDateForTable(row.debitNoteDate) },
    { key: "original", header: "Original Purchase Invoice Number", render: (row) => row.originalPurchaseInvoiceNumber },
    { key: "supplier", header: "Supplier Name", render: (row) => row.supplierName },
    { key: "reason", header: "Reason", render: (row) => row.reason },
    { key: "taxable", header: "Taxable Value Reduction", className: "text-right", render: (row) => formatCurrency(row.taxableValueReduction) },
    { key: "gst", header: "GST Reduction", className: "text-right", render: (row) => formatCurrency(row.gstReduction) },
    { key: "total", header: "Total Debit Note Value", className: "text-right", render: (row) => formatCurrency(row.totalDebitNoteValue) },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="flex justify-end gap-1">
          <button type="button" onClick={() => openViewDebitNote(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="View Debit Note">
            <Eye className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => openEditDebitNote(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="Edit">
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => exportDebitNoteRow(row)} className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer" title="Export">
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  function updatePurchaseForm(key: keyof PurchaseFormState, value: string | PurchaseItem[] | PurchaseAttachment[]) {
    setPurchaseForm((current) => ({ ...current, [key]: value } as PurchaseFormState));
  }

  function applySupplierSelection(value: string) {
    const supplier = findSupplierByInput(supplierMasters, value);
    if (!supplier) {
      updatePurchaseForm("supplierName", value);
      return;
    }
    setPurchaseForm((current) => ({
      ...current,
      supplierName: supplier.supplierName,
      supplierInvoiceNumber: current.supplierInvoiceNumber || supplier.supplierInvoiceNumber,
      supplierGstin: supplier.gstin,
      supplierAddress: supplier.address,
      supplierState: supplier.state,
      supplierStateCode: supplier.stateCode,
      contactNumber: supplier.contactNumber,
      email: supplier.email,
      gstRegistrationType: supplier.gstRegistrationType,
      paymentTerms: supplier.paymentTerms,
      ledger: current.ledger || supplier.defaultLedger,
      placeOfSupply: current.placeOfSupply || supplier.state,
      dueDate: current.supplierInvoiceDate ? addDays(current.supplierInvoiceDate, parseDaysFromTerms(supplier.paymentTerms)) : current.dueDate,
    }));
  }

  function applyPurchaseType(value: string) {
    const purchaseType = (purchaseTypes.includes(value as PurchaseType) ? value : "Goods Purchase") as PurchaseType;
    setPurchaseForm((current) => ({ ...current, purchaseType, ledger: ledgersByPurchaseType[purchaseType] }));
  }

  function applyInvoiceDate(value: string) {
    setPurchaseForm((current) => ({
      ...current,
      supplierInvoiceDate: value,
      dueDate: current.paymentTerms ? addDays(value, parseDaysFromTerms(current.paymentTerms)) : current.dueDate,
    }));
  }

  function applyPaymentTerms(value: string) {
    setPurchaseForm((current) => ({
      ...current,
      paymentTerms: value,
      dueDate: current.supplierInvoiceDate ? addDays(current.supplierInvoiceDate, parseDaysFromTerms(value)) : current.dueDate,
    }));
  }

  function applyItcStatus(value: string) {
    const itcStatus = (itcStatuses.includes(value as ItcStatus) ? value : "Eligible") as ItcStatus;
    setPurchaseForm((current) => ({
      ...current,
      itcStatus,
    }));
  }

  function updatePurchaseItem(id: string, key: keyof PurchaseItem, value: string) {
    setPurchaseForm((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, [key]: value } : item)),
    }));
  }

  function addPurchaseItem() {
    setPurchaseForm((current) => ({ ...current, items: [...current.items, newPurchaseItem()] }));
  }

  function removePurchaseItem(id: string) {
    setPurchaseForm((current) => ({ ...current, items: current.items.length > 1 ? current.items.filter((item) => item.id !== id) : current.items }));
  }

  function attachPurchaseFiles(files: FileList | null) {
    if (!files?.length) return;
    const next = Array.from(files).map((file) => ({
      id: createClientId("purchase-attachment"),
      name: file.name,
      size: file.size,
      type: file.type,
      file,
    }));
    setPurchaseForm((current) => ({ ...current, attachments: [...current.attachments, ...next] }));
  }

  function removePurchaseAttachment(id: string) {
    setPurchaseForm((current) => ({ ...current, attachments: current.attachments.filter((attachment) => attachment.id !== id) }));
  }

  function validatePurchaseForm(strict: boolean): string[] {
    const calculation = calculatePurchase(purchaseForm);
    const errors: string[] = [];
    if (!purchaseForm.supplierName.trim()) errors.push("Supplier Name is mandatory.");
    if (!purchaseForm.supplierInvoiceNumber.trim()) errors.push("Supplier Invoice Number is mandatory.");
    if (strict && !purchaseForm.supplierInvoiceDate) errors.push("Supplier Invoice Date is mandatory.");
    if (strict && !purchaseForm.purchaseType) errors.push("Purchase Type is mandatory.");
    if (strict && purchaseForm.items.length === 0) errors.push("At least one item/service row is mandatory.");
    if (strict && calculation.taxableValue <= 0) errors.push("Taxable Value must be greater than zero.");
    if (strict && purchaseForm.items.some((item) => toNumber(effectiveGstRate(item)) < 0)) errors.push("GST Rate is mandatory.");
    if (strict && calculation.totalInvoiceValue <= 0) errors.push("Total Invoice Value must be greater than zero.");
    if (strict && !purchaseForm.itcStatus) errors.push("ITC Eligibility Status is mandatory.");
    if (strict && !purchaseForm.paymentStatus) errors.push("Payment Status is mandatory.");
    return errors;
  }

  function invoiceFromForm(existingId?: string): PurchaseInvoice {
    const calculation = calculatePurchase(purchaseForm);
    const firstItem = purchaseForm.items[0] || newPurchaseItem();
    const paymentStatus = statusFromPayment(calculation.totalInvoiceValue, calculation.paymentMade, purchaseForm.dueDate, purchaseForm.paymentStatus);
    return {
      id: existingId || createClientId("purchase-invoice"),
      supplierName: purchaseForm.supplierName.trim(),
      supplierGstin: purchaseForm.supplierGstin.trim().toUpperCase(),
      supplierAddress: purchaseForm.supplierAddress.trim(),
      supplierState: purchaseForm.supplierState.trim(),
      supplierStateCode: purchaseForm.supplierStateCode.trim(),
      contactNumber: purchaseForm.contactNumber.trim(),
      email: purchaseForm.email.trim(),
      gstRegistrationType: purchaseForm.gstRegistrationType.trim(),
      supplierInvoiceNumber: purchaseForm.supplierInvoiceNumber.trim(),
      supplierInvoiceDate: purchaseForm.supplierInvoiceDate,
      edoxEntryNumber: purchaseForm.edoxEntryNumber.trim() || nextEdoxEntryNumber(invoiceRows),
      gstTaxTreatment: purchaseForm.gstTaxTreatment,
      purchaseType: purchaseForm.purchaseType,
      itemDescription: firstItem.description,
      hsnSac: firstItem.hsnSac,
      quantity: toNumber(firstItem.quantity),
      unit: firstItem.unit,
      rate: toNumber(firstItem.rate),
      taxableValue: calculation.taxableValue,
      gstRate: effectiveGstRate(firstItem),
      cgstInput: calculation.cgstInput,
      sgstInput: calculation.sgstInput,
      igstInput: calculation.igstInput,
      totalInvoiceValue: calculation.totalInvoiceValue,
      paymentTerms: purchaseForm.paymentTerms,
      dueDate: purchaseForm.dueDate,
      remarks: purchaseForm.remarks,
      itcStatus: purchaseForm.itcStatus,
      reverseCharge: purchaseForm.reverseCharge,
      rcmTaxLiability: calculation.reverseChargeTax,
      paymentMade: calculation.paymentMade,
      balancePayable: calculation.balancePayable,
      paymentStatus,
      placeOfSupply: purchaseForm.placeOfSupply,
      ledger: purchaseForm.ledger,
      items: purchaseForm.items.map((item) => ({ ...item, gstRate: effectiveGstRate(item) })),
      attachments: purchaseForm.attachments,
    };
  }

  function formFromInvoice(invoice: PurchaseInvoice): PurchaseFormState {
    return {
      supplierName: invoice.supplierName,
      supplierGstin: invoice.supplierGstin,
      supplierAddress: invoice.supplierAddress,
      supplierState: invoice.supplierState,
      supplierStateCode: invoice.supplierStateCode,
      contactNumber: invoice.contactNumber,
      email: invoice.email,
      gstRegistrationType: invoice.gstRegistrationType,
      supplierInvoiceNumber: invoice.supplierInvoiceNumber,
      supplierInvoiceDate: invoice.supplierInvoiceDate,
      edoxEntryNumber: invoice.edoxEntryNumber,
      gstTaxTreatment: invoice.gstTaxTreatment || (invoice.igstInput > 0 ? "Inter-state" : "Intra-state"),
      purchaseType: invoice.purchaseType,
      ledger: invoice.ledger,
      paymentTerms: invoice.paymentTerms,
      dueDate: invoice.dueDate,
      placeOfSupply: invoice.placeOfSupply,
      itcStatus: invoice.itcStatus,
      reverseCharge: invoice.reverseCharge,
      rcmTaxLiability: invoice.rcmTaxLiability ? String(invoice.rcmTaxLiability) : "",
      paymentMade: invoice.paymentMade ? String(invoice.paymentMade) : "",
      paymentStatus: invoice.paymentStatus,
      remarks: invoice.remarks,
      items: invoice.items.length
        ? invoice.items.map((item) => ({ ...item, id: createClientId("purchase-item"), gstRate: effectiveGstRate(item) }))
        : [
            newPurchaseItem({
              description: invoice.itemDescription,
              hsnSac: invoice.hsnSac,
              quantity: String(invoice.quantity),
              unit: invoice.unit,
              rate: String(invoice.rate),
              gstRate: hasNumericValue(invoice.gstRate) ? invoice.gstRate : defaultGstRate,
            }),
          ],
      attachments: invoice.attachments,
    };
  }

  function openInvoiceDialog() {
    setEditingInvoiceId(null);
    setFormErrors([]);
    setPurchaseForm(createEmptyPurchaseForm(nextEdoxEntryNumber(invoiceRows)));
    setActiveDialog("invoice");
  }

  function closeInvoiceDialog() {
    setActiveDialog(null);
    setEditingInvoiceId(null);
    setFormErrors([]);
  }

  function openEditInvoice(invoice: PurchaseInvoice) {
    setEditingInvoiceId(invoice.id);
    setSelectedInvoiceId(invoice.id);
    setFormErrors([]);
    setPurchaseForm(formFromInvoice(invoice));
    setActiveDialog("invoice");
  }

  function openViewInvoice(invoice?: PurchaseInvoice) {
    const row = invoice || selectedInvoice || invoiceRows[0];
    if (!row) {
      toast.info("No purchase invoice is available to view.");
      return;
    }
    setSelectedInvoiceId(row.id);
    setActiveDialog("view-invoice");
  }

  function upsertPurchaseInvoice(strict: boolean) {
    const errors = validatePurchaseForm(strict);
    if (errors.length) {
      setFormErrors(errors);
      toast.error(errors[0]);
      return;
    }
    const duplicate = invoiceRows.some(
      (row) =>
        row.supplierInvoiceNumber.toLowerCase() === purchaseForm.supplierInvoiceNumber.trim().toLowerCase()
        && row.id !== editingInvoiceId
    );
    if (duplicate) {
      const errorsNext = ["Supplier Invoice Number already exists."];
      setFormErrors(errorsNext);
      toast.error(errorsNext[0]);
      return;
    }
    const nextInvoice = invoiceFromForm(editingInvoiceId || undefined);
    setInvoiceRows((current) => (editingInvoiceId ? current.map((row) => (row.id === editingInvoiceId ? nextInvoice : row)) : [nextInvoice, ...current]));
    setSelectedInvoiceId(nextInvoice.id);
    setActiveDialog(null);
    setEditingInvoiceId(null);
    setFormErrors([]);
    toast.success(strict ? "Purchase entry created." : "Purchase invoice draft saved.");
  }

  function previewPurchaseEntry() {
    setFormErrors([]);
    toast.info("Accounting entry preview refreshed.");
  }

  function deleteInvoice(id: string) {
    setInvoiceRows((current) => current.filter((row) => row.id !== id));
    setSelectedInvoiceId((current) => (current === id ? null : current));
    toast.success("Purchase invoice deleted.");
  }

  function exportInvoiceRow(row: PurchaseInvoice) {
    downloadCsv(
      "purchase-invoice-row.csv",
      ["Date", "Supplier Name", "Supplier GSTIN", "Invoice Number", "EDOX Entry Number", "Purchase Type", "Taxable Value", "CGST", "SGST", "IGST", "Total Invoice Value", "ITC Status", "Payment Status"],
      [[row.supplierInvoiceDate, row.supplierName, row.supplierGstin, row.supplierInvoiceNumber, row.edoxEntryNumber, row.purchaseType, String(row.taxableValue), String(row.cgstInput), String(row.sgstInput), String(row.igstInput), String(row.totalInvoiceValue), row.itcStatus, row.paymentStatus]]
    );
    toast.success(`${row.supplierInvoiceNumber} exported.`);
  }

  function exportPurchaseRegister() {
    downloadCsv(
      "purchase-register.csv",
      ["Date", "Supplier Name", "Supplier GSTIN", "Invoice Number", "EDOX Entry Number", "Purchase Type", "Taxable Value", "CGST", "SGST", "IGST", "Total Invoice Value", "ITC Status", "Payment Status"],
      invoiceRows.map((row) => [row.supplierInvoiceDate, row.supplierName, row.supplierGstin, row.supplierInvoiceNumber, row.edoxEntryNumber, row.purchaseType, String(row.taxableValue), String(row.cgstInput), String(row.sgstInput), String(row.igstInput), String(row.totalInvoiceValue), row.itcStatus, row.paymentStatus])
    );
    toast.success(invoiceRows.length ? "Purchase register exported." : "Purchase register template downloaded.");
  }

  function exportSuppliers() {
    downloadCsv(
      "purchase-supplier-details.csv",
      ["Supplier Name", "GSTIN", "Address", "Contact Details", "Invoice Number", "Invoice Date", "Payment Terms", "Total Purchase Value", "Outstanding Payable"],
      supplierRows.map((row) => [row.supplierName, row.gstin, row.address, row.contactDetails, row.invoiceNumber, row.invoiceDate, row.paymentTerms, String(row.totalPurchaseValue), String(row.outstandingPayable)])
    );
    toast.success("Supplier details exported.");
  }

  function exportGstRows() {
    downloadCsv(
      "purchase-gst-itc-summary.csv",
      ["Invoice Number", "Supplier GSTIN", "CGST", "SGST", "IGST", "Eligible ITC", "Blocked ITC", "Reverse Charge Tax", "ITC Status"],
      gstRows.map((row) => [row.invoiceNumber, row.supplierGstin, String(row.cgstInput), String(row.sgstInput), String(row.igstInput), String(row.eligibleItc), String(row.blockedItc), String(row.reverseChargeTax), row.itcStatus])
    );
    toast.success("GST ITC summary exported.");
  }

  function exportPayables() {
    downloadCsv(
      "purchase-payables.csv",
      ["Supplier Name", "Invoice Number", "Invoice Date", "Invoice Amount", "Payment Made", "Balance Payable", "Due Date", "Ageing Days", "Payment Status"],
      payableRows.map((row) => [row.supplierName, row.invoiceNumber, row.invoiceDate, String(row.invoiceAmount), String(row.paymentMade), String(row.balancePayable), row.dueDate, String(row.ageingDays), row.paymentStatus])
    );
    toast.success("Payables exported.");
  }

  function openDebitNoteDialog() {
    setSelectedDebitNoteId(null);
    setDebitNoteForm({
      ...emptyDebitNoteForm,
      debitNoteNumber: `DN-PUR-${String(debitNoteRows.length + 1).padStart(4, "0")}`,
      debitNoteDate: new Date().toISOString().slice(0, 10),
      originalPurchaseInvoiceNumber: selectedInvoice?.supplierInvoiceNumber || "",
      supplierName: selectedInvoice?.supplierName || "",
    });
    setActiveDialog("debit-note");
  }

  function openEditDebitNote(note: DebitNote) {
    setSelectedDebitNoteId(note.id);
    setDebitNoteForm({
      debitNoteNumber: note.debitNoteNumber,
      debitNoteDate: note.debitNoteDate,
      originalPurchaseInvoiceNumber: note.originalPurchaseInvoiceNumber,
      supplierName: note.supplierName,
      reason: note.reason,
      taxableValueReduction: String(note.taxableValueReduction),
      gstReduction: String(note.gstReduction),
      totalDebitNoteValue: String(note.totalDebitNoteValue),
      remarks: note.remarks,
    });
    setActiveDialog("debit-note");
  }

  function openViewDebitNote(note?: DebitNote) {
    const row = note || selectedDebitNote || debitNoteRows[0];
    if (!row) {
      toast.info("No debit note is available to view.");
      return;
    }
    setSelectedDebitNoteId(row.id);
    setActiveDialog("view-debit-note");
  }

  function updateDebitNoteForm(key: keyof DebitNoteFormState, value: string) {
    setDebitNoteForm((current) => ({ ...current, [key]: value }));
  }

  function applyOriginalInvoiceForDebitNote(value: string) {
    const invoice = invoiceRows.find((row) => row.supplierInvoiceNumber === value);
    setDebitNoteForm((current) => ({
      ...current,
      originalPurchaseInvoiceNumber: value,
      supplierName: invoice?.supplierName || current.supplierName,
    }));
  }

  function submitDebitNote() {
    if (!debitNoteForm.debitNoteNumber.trim() || !debitNoteForm.debitNoteDate || !debitNoteForm.originalPurchaseInvoiceNumber.trim() || !debitNoteForm.supplierName.trim()) {
      toast.error("Debit note number, date, original invoice number, and supplier name are required.");
      return;
    }
    if (toNumber(debitNoteForm.taxableValueReduction) <= 0 || toNumber(debitNoteForm.totalDebitNoteValue) <= 0) {
      toast.error("Taxable value reduction and total debit note value must be greater than zero.");
      return;
    }
    const nextNote: DebitNote = {
      id: selectedDebitNoteId || createClientId("debit-note"),
      debitNoteNumber: debitNoteForm.debitNoteNumber.trim(),
      debitNoteDate: debitNoteForm.debitNoteDate,
      originalPurchaseInvoiceNumber: debitNoteForm.originalPurchaseInvoiceNumber.trim(),
      supplierName: debitNoteForm.supplierName.trim(),
      reason: debitNoteForm.reason.trim(),
      taxableValueReduction: toNumber(debitNoteForm.taxableValueReduction),
      gstReduction: toNumber(debitNoteForm.gstReduction),
      totalDebitNoteValue: toNumber(debitNoteForm.totalDebitNoteValue),
      remarks: debitNoteForm.remarks.trim(),
    };
    setDebitNoteRows((current) => (selectedDebitNoteId ? current.map((row) => (row.id === selectedDebitNoteId ? nextNote : row)) : [nextNote, ...current]));
    setSelectedDebitNoteId(nextNote.id);
    setActiveDialog(null);
    toast.success(selectedDebitNoteId ? "Debit note updated." : "Debit note created.");
  }

  function exportDebitNotes() {
    downloadCsv(
      "purchase-debit-notes.csv",
      ["Debit Note Number", "Debit Note Date", "Original Invoice Number", "Supplier Name", "Reason", "Taxable Reduction", "GST Reduction", "Debit Note Value"],
      debitNoteRows.map((row) => [row.debitNoteNumber, row.debitNoteDate, row.originalPurchaseInvoiceNumber, row.supplierName, row.reason, String(row.taxableValueReduction), String(row.gstReduction), String(row.totalDebitNoteValue)])
    );
    toast.success("Debit notes exported.");
  }

  function exportDebitNoteRow(row: DebitNote) {
    downloadCsv(
      "purchase-debit-note-row.csv",
      ["Debit Note Number", "Debit Note Date", "Original Invoice Number", "Supplier Name", "Reason", "Taxable Reduction", "GST Reduction", "Debit Note Value"],
      [[row.debitNoteNumber, row.debitNoteDate, row.originalPurchaseInvoiceNumber, row.supplierName, row.reason, String(row.taxableValueReduction), String(row.gstReduction), String(row.totalDebitNoteValue)]]
    );
    toast.success(`${row.debitNoteNumber} exported.`);
  }

  function openPurchaseReport(key: PurchaseReportKey) {
    setSelectedReportKey(key);
    setActiveDialog("report");
  }

  function exportPurchaseReport(format: "excel" | "pdf", preview = reportPreview) {
    if (format === "excel") {
      downloadCsv(`${preview.key}.csv`, preview.headers, preview.rows);
      toast.success(`${preview.title} exported.`);
      return;
    }
    if (printReport(preview)) {
      toast.success(`${preview.title} opened for PDF export.`);
      return;
    }
    toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase text-slate-500">Books / Overview</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Purchase</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Record supplier bills, input GST, ITC, payables, debit notes, classification, and purchase reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={Plus} label="Add Purchase Invoice" variant="primary" onClick={openInvoiceDialog} />
          <ActionButton icon={FileSpreadsheet} label="Preview Entry" onClick={() => openViewInvoice()} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <SummaryCard label="Total Purchases" value={formatCurrency(totals.totalPurchases)} icon={ShoppingCart} />
        <SummaryCard label="Total Taxable Value" value={formatCurrency(totals.taxableValue)} icon={FileText} />
        <SummaryCard label="Input GST / ITC" value={formatCurrency(totals.inputGst)} icon={ClipboardCheck} />
        <SummaryCard label="Eligible ITC" value={formatCurrency(totals.eligibleItc)} icon={PackageCheck} />
        <SummaryCard label="Blocked ITC" value={formatCurrency(totals.blockedItc)} icon={AlertTriangle} />
        <SummaryCard label="Reverse Charge Purchases" value={formatCurrency(totals.reverseChargePurchases)} icon={RotateCcw} />
        <SummaryCard label="Total Payables" value={formatCurrency(totals.totalPayables)} icon={WalletCards} />
        <SummaryCard label="Paid Amount" value={formatCurrency(totals.paidAmount)} icon={CreditCard} />
        <SummaryCard label="Outstanding Payables" value={formatCurrency(totals.outstandingPayables)} icon={ReceiptText} />
        <SummaryCard label="Debit Notes Issued" value={formatCurrency(totals.debitNotesIssued)} icon={FileDown} />
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Create Purchase Invoice"
          subtitle="Record supplier bills for goods, services, expenses, raw materials, consumables, or fixed assets."
          icon={ReceiptText}
          actions={
            <>
              <ActionButton icon={Plus} label="Add Purchase Invoice" variant="primary" onClick={openInvoiceDialog} />
              <ActionButton icon={Save} label="Save Draft" onClick={openInvoiceDialog} />
              <ActionButton icon={FileSpreadsheet} label="Preview Entry" onClick={() => openViewInvoice()} />
            </>
          }
        />
        <div className="grid gap-3 p-4 md:grid-cols-3">
          <DetailRow label="Next EDOX Entry Number" value={nextEdoxEntryNumber(invoiceRows)} />
          <DetailRow label="Default Ledger Mapping" value={ledgersByPurchaseType["Goods Purchase"]} />
          <DetailRow label="Supplier Master Rows" value={String(supplierMasters.length)} />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Purchase Invoice Register" subtitle="Search, filter, date range, edit, delete, download, and export supplier invoices." icon={Table2} />
        <DataTable
          title="Purchase Register"
          rows={invoiceRows}
          columns={purchaseColumns}
          filters={registerFilters}
          emptyMessage="Create a purchase invoice or adjust the current search, date range, and filter."
          onExport={exportPurchaseRegister}
          dateAccessor={(row) => row.supplierInvoiceDate}
          minWidth="1460px"
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Supplier Details" subtitle="Supplier master information, invoice history, payment terms, and outstanding payable." icon={WalletCards} />
        <DataTable
          title="Supplier Details"
          rows={supplierRows}
          columns={supplierColumns}
          emptyMessage="No supplier records match the current search."
          onExport={exportSuppliers}
          minWidth="1180px"
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="GST Input / ITC Summary" subtitle="Track input GST, eligible ITC, blocked ITC, reverse charge, and GST rate-wise details." icon={ClipboardCheck} />
        <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-4">
          <SummaryCard label="Total Input GST" value={formatCurrency(totals.inputGst)} icon={FileText} />
          <SummaryCard label="Eligible ITC" value={formatCurrency(totals.eligibleItc)} icon={PackageCheck} />
          <SummaryCard label="Blocked ITC" value={formatCurrency(totals.blockedItc)} icon={AlertTriangle} />
          <SummaryCard label="Reverse Charge Tax" value={formatCurrency(totals.reverseChargePurchases)} icon={RotateCcw} />
        </div>
        <DataTable
          title="GST Input Details"
          rows={gstRows}
          columns={gstColumns}
          filters={[
            { key: "eligible", label: "Eligible", matches: (row) => row.itcStatus === "Eligible" },
            { key: "blocked", label: "Blocked", matches: (row) => row.itcStatus === "Blocked" },
            { key: "ineligible", label: "Ineligible", matches: (row) => row.itcStatus === "Ineligible" },
            { key: "pending", label: "Pending Review", matches: (row) => row.itcStatus === "Pending Review" },
            { key: "rcm", label: "Reverse Charge", matches: (row) => row.reverseCharge === "Yes" },
          ]}
          emptyMessage="No GST input rows match the current search or filter."
          onExport={exportGstRows}
          dateAccessor={(row) => row.invoiceDate}
          minWidth="1420px"
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Payables / Outstanding" subtitle="Track supplier balances, due dates, ageing, and payment status." icon={CreditCard} />
        <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-3">
          <SummaryCard label="Invoice Value" value={formatCurrency(payableRows.reduce((sum, row) => sum + row.invoiceAmount, 0))} icon={ReceiptText} />
          <SummaryCard label="Payment Made" value={formatCurrency(totals.paidAmount)} icon={CreditCard} />
          <SummaryCard label="Balance Payable" value={formatCurrency(totals.outstandingPayables)} icon={WalletCards} />
        </div>
        <DataTable
          title="Payables"
          rows={payableRows}
          columns={payableColumns}
          filters={payableFilters}
          emptyMessage="No payable rows match the supplier, due date, status, ageing, month, or search filters."
          onExport={exportPayables}
          dateAccessor={(row) => row.dueDate}
          minWidth="1120px"
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Purchase Return / Debit Note"
          subtitle="Record goods returned to suppliers or invoice value reductions."
          icon={RotateCcw}
          actions={
            <>
              <ActionButton icon={Plus} label="Create Debit Note" variant="primary" onClick={openDebitNoteDialog} />
              <ActionButton icon={Eye} label="View Debit Note" onClick={() => openViewDebitNote()} />
              <ActionButton icon={Download} label="Export" onClick={exportDebitNotes} />
            </>
          }
        />
        <DataTable
          title="Debit Notes"
          rows={debitNoteRows}
          columns={debitNoteColumns}
          emptyMessage="No debit notes are available for the current search."
          onExport={exportDebitNotes}
          dateAccessor={(row) => row.debitNoteDate}
          minWidth="1220px"
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Expense / Goods / Asset Classification" subtitle="Map purchase classifications to accounting ledgers for reporting." icon={PackageCheck} />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
          {classificationRows.map((row) => (
            <div key={row.id} className="rounded-lg border border-slate-200 bg-white p-4 transition hover:border-slate-300 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{row.purchaseType}</p>
                  <p className="mt-1 text-xs text-slate-500">{row.ledger}</p>
                </div>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <PackageCheck className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                <DetailRow label="Entries" value={String(row.transactionCount)} />
                <DetailRow label="Taxable" value={formatCurrency(row.taxableValue)} />
                <DetailRow label="Total" value={formatCurrency(row.totalInvoiceValue)} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Purchase Reports"
          subtitle="Generate purchase, supplier, GST ITC, payables, debit note, RCM, and eligibility reports."
          icon={BarChart3}
          actions={
            <>
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportPurchaseReport("excel")} />
              <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportPurchaseReport("pdf")} />
            </>
          }
        />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
          {purchaseReports.map((report) => (
            <button
              key={report.key}
              type="button"
              onClick={() => openPurchaseReport(report.key)}
              className="min-h-[128px] rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <BarChart3 className="h-4 w-4" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-900">{report.title}</p>
              <p className="mt-1 text-xs text-slate-500">{report.description}</p>
            </button>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Accounting Entry Preview" subtitle="Automatic accounting impact for purchase, input GST, payment, debit note, blocked ITC, and reverse charge." icon={FileSpreadsheet} />
        <div className="p-4">
          {accountingPreviewInvoice && accountingPreviewCalculation ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
              <div className="grid gap-3 md:grid-cols-2">
                <DetailRow label="Supplier Invoice Number" value={accountingPreviewInvoice.supplierInvoiceNumber} />
                <DetailRow label="Supplier" value={accountingPreviewInvoice.supplierName} />
                <DetailRow label="Purchase Type" value={accountingPreviewInvoice.purchaseType} />
                <DetailRow label="Taxable Value" value={formatCurrency(accountingPreviewInvoice.taxableValue)} />
                <DetailRow label="Input GST" value={formatCurrency(accountingPreviewInvoice.cgstInput + accountingPreviewInvoice.sgstInput + accountingPreviewInvoice.igstInput)} />
                <DetailRow label="Final Invoice Value" value={formatCurrency(accountingPreviewInvoice.totalInvoiceValue)} />
              </div>
              <PurchaseAccountingPreview
                supplierName={accountingPreviewInvoice.supplierName}
                ledger={accountingPreviewInvoice.ledger}
                calculation={accountingPreviewCalculation}
                debitNoteValue={selectedInvoiceDebitNoteValue}
              />
            </div>
          ) : (
            <EmptyState message="Create a purchase invoice to preview the accounting entry." />
          )}
        </div>
      </section>

      {activeDialog === "invoice" ? (
        <ActionDialog
          title={editingInvoiceId ? "Edit Purchase Invoice" : "Create Purchase Invoice"}
          subtitle={editingInvoiceId ? "Update the supplier bill and refresh purchase registers." : "Enter supplier invoice details and create the purchase accounting entry."}
          onClose={closeInvoiceDialog}
        >
          <div className="space-y-4">
            {formErrors.length ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {formErrors.map((error) => (
                  <p key={error}>{error}</p>
                ))}
              </div>
            ) : null}

            <FormSection title="Supplier Details" icon={WalletCards}>
              <div className="grid gap-3 md:grid-cols-2">
                <SearchableSelectField label="Supplier Name" value={purchaseForm.supplierName} onChange={applySupplierSelection} options={supplierSelectOptions} required />
                <p className="self-end text-[11px] text-slate-500">{supplierMasters.length} supplier master rows available</p>
                <FormField label="Supplier GSTIN" value={purchaseForm.supplierGstin} onChange={(value) => updatePurchaseForm("supplierGstin", value)} />
                <FormField label="Supplier State" value={purchaseForm.supplierState} onChange={(value) => updatePurchaseForm("supplierState", value)} />
                <FormField label="State Code" value={purchaseForm.supplierStateCode} onChange={(value) => updatePurchaseForm("supplierStateCode", value)} />
                <FormField label="GST Registration Type" value={purchaseForm.gstRegistrationType} onChange={(value) => updatePurchaseForm("gstRegistrationType", value)} />
                <FormField label="Contact Number" value={purchaseForm.contactNumber} onChange={(value) => updatePurchaseForm("contactNumber", value)} />
                <FormField label="Email" type="email" value={purchaseForm.email} onChange={(value) => updatePurchaseForm("email", value)} />
                <div className="md:col-span-2">
                  <TextAreaField label="Supplier Address" value={purchaseForm.supplierAddress} onChange={(value) => updatePurchaseForm("supplierAddress", value)} />
                </div>
              </div>
            </FormSection>

            <FormSection title="Invoice Details and Classification" icon={ReceiptText}>
              <div className="grid gap-3 md:grid-cols-4">
                <FormField label="Supplier Invoice Number" value={purchaseForm.supplierInvoiceNumber} onChange={(value) => updatePurchaseForm("supplierInvoiceNumber", value)} required />
                <FormField label="Supplier Invoice Date" type="date" value={purchaseForm.supplierInvoiceDate} onChange={applyInvoiceDate} required />
                <FormField label="EDOX Entry Number" value={purchaseForm.edoxEntryNumber} onChange={(value) => updatePurchaseForm("edoxEntryNumber", value)} />
                <GenericSelectField label="GST Tax Treatment" value={purchaseForm.gstTaxTreatment} onChange={(value) => updatePurchaseForm("gstTaxTreatment", value)} options={gstTaxTreatmentOptions.map((value) => ({ value, label: value === "Intra-state" ? "Intra-state (CGST + SGST)" : "Inter-state (IGST)" }))} />
                <GenericSelectField label="Purchase Type" value={purchaseForm.purchaseType} onChange={applyPurchaseType} options={purchaseTypes.map((value) => ({ value, label: value }))} required />
                <GenericSelectField label="Default Ledger" value={purchaseForm.ledger} onChange={(value) => updatePurchaseForm("ledger", value)} options={purchaseTypes.map((type) => ({ value: ledgersByPurchaseType[type], label: ledgersByPurchaseType[type] }))} />
                <GenericSelectField label="Payment Terms" value={purchaseForm.paymentTerms} onChange={applyPaymentTerms} options={paymentTermSelectOptions(purchaseForm.paymentTerms).map((value) => ({ value, label: value }))} />
                <FormField label="Due Date" type="date" value={purchaseForm.dueDate} onChange={(value) => updatePurchaseForm("dueDate", value)} />
                <FormField label="Place of Supply" value={purchaseForm.placeOfSupply} onChange={(value) => updatePurchaseForm("placeOfSupply", value)} />
                <GenericSelectField label="Payment Status" value={purchaseForm.paymentStatus} onChange={(value) => updatePurchaseForm("paymentStatus", value)} options={paymentStatuses.map((value) => ({ value, label: value }))} required />
              </div>
            </FormSection>

            <FormSection title="Item / Service Details" icon={Table2}>
              <PurchaseItemsTable
                items={purchaseForm.items}
                interState={isInterStateTreatment(purchaseForm.gstTaxTreatment)}
                onChange={updatePurchaseItem}
                onAdd={addPurchaseItem}
                onRemove={removePurchaseItem}
              />
            </FormSection>

            <FormSection title="GST Input / ITC Details" icon={ClipboardCheck}>
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
                <div className="grid gap-3 md:grid-cols-2">
                  <FormField label="Taxable Value" value={purchaseCalculation.taxableValue.toFixed(2)} readOnly />
                  <GenericSelectField
                    label="GST Rate"
                    value={purchaseForm.items[0] ? effectiveGstRate(purchaseForm.items[0]) : defaultGstRate}
                    onChange={(value) => updatePurchaseItem(purchaseForm.items[0]?.id || "", "gstRate", value)}
                    options={gstRateOptions.map((rate) => ({ value: rate, label: `${rate}%` }))}
                    required
                  />
                  <FormField label="CGST Input" value={purchaseCalculation.cgstInput.toFixed(2)} readOnly />
                  <FormField label="SGST Input" value={purchaseCalculation.sgstInput.toFixed(2)} readOnly />
                  <FormField label="IGST Input" value={purchaseCalculation.igstInput.toFixed(2)} readOnly />
                  <FormField label="Total Invoice Value" value={purchaseCalculation.totalInvoiceValue.toFixed(2)} readOnly />
                  <GenericSelectField label="ITC Eligibility Status" value={purchaseForm.itcStatus} onChange={applyItcStatus} options={itcStatuses.map((value) => ({ value, label: value }))} required />
                  <GenericSelectField label="Reverse Charge" value={purchaseForm.reverseCharge} onChange={(value) => updatePurchaseForm("reverseCharge", value)} options={reverseChargeOptions.map((value) => ({ value, label: value }))} />
                  {purchaseForm.reverseCharge === "Yes" ? (
                    <FormField label="RCM Tax Liability" type="number" value={purchaseForm.rcmTaxLiability} onChange={(value) => updatePurchaseForm("rcmTaxLiability", value)} />
                  ) : null}
                  <FormField label="Eligible ITC" value={purchaseCalculation.eligibleItc.toFixed(2)} readOnly />
                  <FormField label="Blocked ITC" value={purchaseCalculation.blockedItc.toFixed(2)} readOnly />
                </div>
                <CalculationSummary calculation={purchaseCalculation} />
              </div>
            </FormSection>

            <FormSection title="Payable Tracking" icon={CreditCard}>
              <div className="grid gap-3 md:grid-cols-4">
                <FormField label="Invoice Amount" value={purchaseCalculation.totalInvoiceValue.toFixed(2)} readOnly />
                <FormField label="Payment Made" type="number" value={purchaseForm.paymentMade} onChange={(value) => updatePurchaseForm("paymentMade", value)} />
                <FormField label="Balance Payable" value={purchaseCalculation.balancePayable.toFixed(2)} readOnly />
                <FormField label="Ageing Days" value={`${payableAgeingDays(purchaseForm.supplierInvoiceDate, purchaseForm.dueDate, purchaseCalculation.balancePayable)} days`} readOnly />
              </div>
            </FormSection>

            <FormSection title="Attachments" icon={Paperclip}>
              <AttachmentList attachments={purchaseForm.attachments} onAttach={attachPurchaseFiles} onRemove={removePurchaseAttachment} />
            </FormSection>

            <FormSection title="Accounting Entry Preview" icon={FileSpreadsheet}>
              <PurchaseAccountingPreview supplierName={purchaseForm.supplierName} ledger={purchaseForm.ledger} calculation={purchaseCalculation} />
            </FormSection>

            <TextAreaField label="Remarks" value={purchaseForm.remarks} onChange={(value) => updatePurchaseForm("remarks", value)} />

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={closeInvoiceDialog} />
              <ActionButton icon={Save} label="Save Draft" onClick={() => upsertPurchaseInvoice(false)} />
              <ActionButton icon={Plus} label={editingInvoiceId ? "Update" : "Submit"} variant="primary" onClick={() => upsertPurchaseInvoice(true)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view-invoice" && selectedInvoice ? (
        <ActionDialog title="View Purchase Invoice" subtitle={`Invoice ${selectedInvoice.supplierInvoiceNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <DetailRow label="Supplier Name" value={selectedInvoice.supplierName} />
              <DetailRow label="Supplier GSTIN" value={selectedInvoice.supplierGstin} />
              <DetailRow label="Supplier Invoice Number" value={selectedInvoice.supplierInvoiceNumber} />
              <DetailRow label="Invoice Date" value={formatDateForTable(selectedInvoice.supplierInvoiceDate)} />
              <DetailRow label="EDOX Entry Number" value={selectedInvoice.edoxEntryNumber} />
              <DetailRow label="Purchase Type" value={selectedInvoice.purchaseType} />
              <DetailRow label="Taxable Value" value={formatCurrency(selectedInvoice.taxableValue)} />
              <DetailRow label="Input GST" value={formatCurrency(selectedInvoice.cgstInput + selectedInvoice.sgstInput + selectedInvoice.igstInput)} />
              <DetailRow label="Total Invoice Value" value={formatCurrency(selectedInvoice.totalInvoiceValue)} />
              <DetailRow label="Payment Made" value={formatCurrency(selectedInvoice.paymentMade)} />
              <DetailRow label="Balance Payable" value={formatCurrency(selectedInvoice.balancePayable)} />
              <DetailRow label="ITC Status" value={selectedInvoice.itcStatus} />
            </div>
            <PurchaseAccountingPreview
              supplierName={selectedInvoice.supplierName}
              ledger={selectedInvoice.ledger}
              calculation={calculationFromInvoice(selectedInvoice)}
              debitNoteValue={debitNoteRows.filter((row) => row.originalPurchaseInvoiceNumber === selectedInvoice.supplierInvoiceNumber).reduce((sum, row) => sum + row.totalDebitNoteValue, 0)}
            />
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={Download} label="Download" onClick={() => exportInvoiceRow(selectedInvoice)} />
              <ActionButton icon={Edit3} label="Edit" variant="primary" onClick={() => openEditInvoice(selectedInvoice)} />
              <ActionButton icon={X} label="Close" onClick={() => setActiveDialog(null)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "debit-note" ? (
        <ActionDialog title={selectedDebitNoteId ? "Edit Debit Note" : "Create Debit Note"} subtitle="Record a purchase return, rate difference, quality issue, GST correction, or invoice value correction." onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Debit Note Number" value={debitNoteForm.debitNoteNumber} onChange={(value) => updateDebitNoteForm("debitNoteNumber", value)} required />
              <FormField label="Debit Note Date" type="date" value={debitNoteForm.debitNoteDate} onChange={(value) => updateDebitNoteForm("debitNoteDate", value)} required />
              <GenericSelectField
                label="Original Purchase Invoice Number"
                value={debitNoteForm.originalPurchaseInvoiceNumber}
                onChange={applyOriginalInvoiceForDebitNote}
                options={invoiceRows.map((row) => ({ value: row.supplierInvoiceNumber, label: `${row.supplierInvoiceNumber} - ${row.supplierName}` }))}
                required
              />
              <FormField label="Supplier Name" value={debitNoteForm.supplierName} onChange={(value) => updateDebitNoteForm("supplierName", value)} required />
              <GenericSelectField label="Reason" value={debitNoteForm.reason} onChange={(value) => updateDebitNoteForm("reason", value)} options={debitNoteReasons.map((value) => ({ value, label: value }))} />
              <FormField label="Taxable Value Reduction" type="number" value={debitNoteForm.taxableValueReduction} onChange={(value) => updateDebitNoteForm("taxableValueReduction", value)} required />
              <FormField label="GST Reduction" type="number" value={debitNoteForm.gstReduction} onChange={(value) => updateDebitNoteForm("gstReduction", value)} />
              <FormField label="Total Debit Note Value" type="number" value={debitNoteForm.totalDebitNoteValue} onChange={(value) => updateDebitNoteForm("totalDebitNoteValue", value)} required />
              <div className="md:col-span-2">
                <TextAreaField label="Remarks" value={debitNoteForm.remarks} onChange={(value) => updateDebitNoteForm("remarks", value)} />
              </div>
            </div>
            <FormSection title="Accounting Impact Preview" icon={FileSpreadsheet}>
              <PurchaseAccountingPreview
                supplierName={debitNoteForm.supplierName}
                ledger="Purchase Return / Debit Note"
                calculation={{
                  taxableValue: 0,
                  cgstInput: 0,
                  sgstInput: 0,
                  igstInput: 0,
                  totalInputGst: 0,
                  eligibleItc: 0,
                  blockedItc: 0,
                  reverseChargeTax: 0,
                  totalInvoiceValue: 0,
                  paymentMade: 0,
                  balancePayable: 0,
                }}
                debitNoteValue={toNumber(debitNoteForm.totalDebitNoteValue)}
              />
            </FormSection>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={() => setActiveDialog(null)} />
              <ActionButton icon={Plus} label={selectedDebitNoteId ? "Update Debit Note" : "Create Debit Note"} variant="primary" onClick={submitDebitNote} />
              <ActionButton icon={Download} label="Export" onClick={exportDebitNotes} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view-debit-note" && selectedDebitNote ? (
        <ActionDialog title="View Debit Note" subtitle={`Debit note ${selectedDebitNote.debitNoteNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <DetailRow label="Debit Note Number" value={selectedDebitNote.debitNoteNumber} />
              <DetailRow label="Debit Note Date" value={formatDateForTable(selectedDebitNote.debitNoteDate)} />
              <DetailRow label="Original Purchase Invoice Number" value={selectedDebitNote.originalPurchaseInvoiceNumber} />
              <DetailRow label="Supplier Name" value={selectedDebitNote.supplierName} />
              <DetailRow label="Reason" value={selectedDebitNote.reason} />
              <DetailRow label="Taxable Value Reduction" value={formatCurrency(selectedDebitNote.taxableValueReduction)} />
              <DetailRow label="GST Reduction" value={formatCurrency(selectedDebitNote.gstReduction)} />
              <DetailRow label="Total Debit Note Value" value={formatCurrency(selectedDebitNote.totalDebitNoteValue)} />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={Download} label="Export" onClick={() => exportDebitNoteRow(selectedDebitNote)} />
              <ActionButton icon={X} label="Close" onClick={() => setActiveDialog(null)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "report" ? (
        <ReportDialog
          report={reportPreview}
          onClose={() => setActiveDialog(null)}
          onExportExcel={() => exportPurchaseReport("excel", reportPreview)}
          onExportPdf={() => exportPurchaseReport("pdf", reportPreview)}
        />
      ) : null}
    </div>
  );
}
