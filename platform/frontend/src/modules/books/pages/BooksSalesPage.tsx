import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Paperclip,
  Plus,
  ReceiptText,
  RotateCcw,
  Save,
  Search,
  Send,
  Table2,
  Trash2,
  WalletCards,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { useAuth } from "../../../contexts/AuthContext";
import api from "../../../lib/api";
import { cn } from "../../../lib/utils";

type SalesInvoiceLine = {
  id: string;
  itemName: string;
  description: string;
  hsnSac: string;
  quantity: number;
  unit: string;
  rate: number;
  discount: number;
  gstRate: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalAmount: number;
};

type SalesInvoice = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  customerGstin: string;
  customerContactNumber?: string;
  customerEmail?: string;
  customerAddress: string;
  description: string;
  taxableValue: number;
  gstRate: string;
  cgst: number;
  sgst: number;
  igst: number;
  totalInvoiceValue: number;
  paymentStatus: "Paid" | "Draft" | "Submitted" | "Partly Paid" | "Unpaid" | "Overdue";
  remarks: string;
  orderNumber?: string;
  dispatchFromName?: string;
  dispatchFromAddress?: string;
  dispatchFromGstin?: string;
  dispatchFromState?: string;
  dispatchFromStateCode?: string;
  dispatchFromContact?: string;
  billingAddress?: string;
  shippingAddress?: string;
  salesPerson?: string;
  salesDoneBy?: string;
  amountReceived?: number;
  balanceReceivable?: number;
  dueDate?: string;
  creditPeriod?: number;
  invoiceItems?: SalesInvoiceLine[];
};

type CustomerAddressOption = {
  id: string;
  type: string;
  addressLine: string;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  gstin?: string;
};

type CustomerMaster = {
  id: string;
  name: string;
  legalName: string;
  tradeName: string;
  gstin: string;
  state: string;
  contactNumber: string;
  email: string;
  aliases: string[];
  creditPeriod: string;
  billingAddresses: CustomerAddressOption[];
  shippingAddresses: CustomerAddressOption[];
};

type KycPartyApiRow = {
  id: number | string;
  party_type?: string | null;
  legal_name?: string | null;
  trade_name?: string | null;
  gstin?: string | null;
  pan?: string | null;
  state?: string | null;
  state_code?: string | null;
  address?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  email?: string | null;
  mobile?: string | null;
  phone?: string | null;
  contact?: string | null;
  contact_person?: string | null;
  payment_terms?: string | null;
  credit_terms?: string | null;
  is_active?: boolean | null;
  extra_details?: Record<string, unknown> | null;
  [key: string]: unknown;
};

type DispatchFromOption = {
  id: string;
  label: string;
  name: string;
  address: string;
  gstin: string;
  state: string;
  stateCode: string;
  contact: string;
};

type InvoiceSeriesOption = {
  id: string;
  label: string;
  prefix: string;
  suffix: string;
  runningNumber: number;
  paddingDigits: number;
  editable: boolean;
};

type SalesPersonOption = {
  id: string;
  name: string;
  employeeCode: string;
  department: string;
};

type InvoiceItem = {
  id: string;
  itemName: string;
  description: string;
  hsnSac: string;
  quantity: string;
  unit: string;
  rate: string;
  discount: string;
  gstRate: string;
};

type InvoiceAttachment = {
  id: string;
  name: string;
  size: number;
  type: string;
  file?: File;
};

type InvoiceCalculations = {
  itemTaxableValue: number;
  subtotal: number;
  discount: number;
  invoiceDiscount: number;
  shippingCharges: number;
  tdsTcsAmount: number;
  roundOff: number;
  totalTaxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  outputGstPayable: number;
  finalInvoiceValue: number;
  amountReceived: number;
  balanceReceivable: number;
};

type CustomerDetail = {
  id: string;
  customerName: string;
  gstin: string;
  billingAddress: string;
  state: string;
  contactNumber: string;
  email: string;
  invoiceCount: number;
  totalSalesValue: number;
  outstandingAmount: number;
};

type GstSummary = {
  id: string;
  classification: "B2B" | "B2C" | "Export" | "SEZ";
  rateWiseSummary: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  outputGstPayable: number;
};

type ReceivableRow = {
  id: string;
  customerName: string;
  invoiceNumber: string;
  invoiceAmount: number;
  amountReceived: number;
  balanceReceivable: number;
  dueDate: string;
  ageingDays: number;
  status: SalesInvoice["paymentStatus"];
};

type CreditNote = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  creditNoteNumber: string;
  creditNoteDate: string;
  originalInvoiceNumber: string;
  customerName: string;
  reason: string;
  taxableValueReduction: number;
  gstReduction: number;
  totalCreditNoteValue: number;
};

type CreditNoteFormState = {
  creditNoteNumber: string;
  creditNoteDate: string;
  originalInvoiceNumber: string;
  customerName: string;
  reason: string;
  taxableValueReduction: string;
  gstReduction: string;
  totalCreditNoteValue: string;
};

type InvoiceFormState = {
  invoiceNumber: string;
  invoiceDate: string;
  invoiceSeriesId: string;
  invoicePrefix: string;
  invoiceRunningNumber: string;
  invoiceNumberEditable: boolean;
  customerMasterId: string;
  customerName: string;
  customerGstin: string;
  customerContactNumber: string;
  customerEmail: string;
  customerAddress: string;
  billingAddressId: string;
  billingAddress: string;
  shippingAddressId: string;
  shippingAddress: string;
  sameAsBilling: boolean;
  dispatchFromId: string;
  dispatchFromName: string;
  dispatchFromAddress: string;
  dispatchFromGstin: string;
  dispatchFromState: string;
  dispatchFromStateCode: string;
  dispatchFromContact: string;
  orderNumber: string;
  salesPersonId: string;
  salesPersonName: string;
  salesDoneBy: string;
  description: string;
  taxableValue: string;
  gstRate: string;
  cgst: string;
  sgst: string;
  igst: string;
  subtotal: string;
  invoiceDiscount: string;
  shippingCharges: string;
  tdsTcsType: "None" | "TDS" | "TCS";
  tdsTcsAmount: string;
  roundOff: string;
  totalInvoiceValue: string;
  paymentStatus: SalesInvoice["paymentStatus"];
  amountReceived: string;
  balanceReceivable: string;
  dueDate: string;
  creditPeriod: string;
  receivableStatus: SalesInvoice["paymentStatus"];
  items: InvoiceItem[];
  attachments: InvoiceAttachment[];
  remarks: string;
};

type BooksSalesInvoiceApiRow = {
  id: number | string;
  companyId?: number | null;
  company_id?: number | null;
  entityBookId?: number | null;
  entity_book_id?: number | null;
  invoiceNumber?: string | null;
  invoice_number?: string | null;
  invoiceDate?: string | null;
  invoice_date?: string | null;
  customerName?: string | null;
  customer_name?: string | null;
  customerGstin?: string | null;
  customer_gstin?: string | null;
  customerAddress?: string | null;
  customer_address?: string | null;
  customerContactNumber?: string | null;
  customer_contact_number?: string | null;
  customerEmail?: string | null;
  customer_email?: string | null;
  description?: string | null;
  taxableValue?: number | string | null;
  taxable_value?: number | string | null;
  gstRate?: string | null;
  gst_rate?: string | null;
  cgst?: number | string | null;
  sgst?: number | string | null;
  igst?: number | string | null;
  totalInvoiceValue?: number | string | null;
  total_invoice_value?: number | string | null;
  paymentStatus?: string | null;
  payment_status?: string | null;
  remarks?: string | null;
  [key: string]: unknown;
};

type BooksCreditNoteApiRow = {
  id: number | string;
  company_id?: number | null;
  entity_book_id?: number | null;
  credit_note_number?: string | null;
  credit_note_date?: string | null;
  original_invoice_number?: string | null;
  customer_name?: string | null;
  reason?: string | null;
  taxable_value_reduction?: number | string | null;
  gst_reduction?: number | string | null;
  total_credit_note_value?: number | string | null;
};

type SalesReportKey =
  | "sales-register"
  | "customer-wise-sales"
  | "gst-sales-summary"
  | "outstanding-receivables"
  | "monthly-sales-report";

type SalesReportConfig = {
  key: SalesReportKey;
  title: string;
  description: string;
};

type SalesReportPreview = SalesReportConfig & {
  headers: string[];
  rows: string[][];
  emptyMessage: string;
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

const invoices: SalesInvoice[] = [];
const creditNotes: CreditNote[] = [];
const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const BOOKS_DISPATCH_ADDRESS_STORAGE_PREFIX = "books_dispatch_from_addresses";
const BOOKS_SALES_PERSON_STORAGE_PREFIX = "books_sales_persons";
const BOOKS_INVOICE_SERIES_STORAGE_PREFIX = "books_invoice_series";

const fallbackDispatchFromOptions: DispatchFromOption[] = [
  {
    id: "dispatch-ho",
    label: "Head Office",
    name: "Head Office",
    address: "8th Floor, EDOX Business Centre, Hyderabad",
    gstin: "36ABCDE1234F1Z5",
    state: "Telangana",
    stateCode: "36",
    contact: "+91 90000 00001",
  },
  {
    id: "dispatch-wh",
    label: "Main Warehouse",
    name: "Main Warehouse",
    address: "Plot 42, Industrial Estate, Medchal",
    gstin: "36ABCDE1234F1Z5",
    state: "Telangana",
    stateCode: "36",
    contact: "+91 90000 00002",
  },
];

const invoiceUnitOptions = ["Nos", "Kg", "Ltr", "Mtr", "Box", "Hours"];
const invoiceGstRateOptions = ["0", "3", "5", "12", "18", "28"];

const manualInvoiceSeriesOption: InvoiceSeriesOption = {
  id: "manual",
  label: "Manual Series",
  prefix: "",
  suffix: "",
  runningNumber: 1,
  paddingDigits: 3,
  editable: true,
};

function newInvoiceItem(): InvoiceItem {
  return {
    id: createClientId("item"),
    itemName: "",
    description: "",
    hsnSac: "",
    quantity: "1",
    unit: "Nos",
    rate: "",
    discount: "",
    gstRate: "18",
  };
}

const emptyInvoiceForm: InvoiceFormState = {
  invoiceNumber: "",
  invoiceDate: "",
  invoiceSeriesId: "",
  invoicePrefix: "",
  invoiceRunningNumber: "",
  invoiceNumberEditable: true,
  customerMasterId: "",
  customerName: "",
  customerGstin: "",
  customerContactNumber: "",
  customerEmail: "",
  customerAddress: "",
  billingAddressId: "",
  billingAddress: "",
  shippingAddressId: "",
  shippingAddress: "",
  sameAsBilling: false,
  dispatchFromId: "",
  dispatchFromName: "",
  dispatchFromAddress: "",
  dispatchFromGstin: "",
  dispatchFromState: "",
  dispatchFromStateCode: "",
  dispatchFromContact: "",
  orderNumber: "",
  salesPersonId: "",
  salesPersonName: "",
  salesDoneBy: "",
  description: "",
  taxableValue: "",
  gstRate: "",
  cgst: "",
  sgst: "",
  igst: "",
  subtotal: "",
  invoiceDiscount: "",
  shippingCharges: "",
  tdsTcsType: "None",
  tdsTcsAmount: "",
  roundOff: "",
  totalInvoiceValue: "",
  paymentStatus: "Draft",
  amountReceived: "",
  balanceReceivable: "",
  dueDate: "",
  creditPeriod: "",
  receivableStatus: "Draft",
  items: [newInvoiceItem()],
  attachments: [],
  remarks: "",
};

const emptyCreditNoteForm: CreditNoteFormState = {
  creditNoteNumber: "",
  creditNoteDate: "",
  originalInvoiceNumber: "",
  customerName: "",
  reason: "",
  taxableValueReduction: "",
  gstReduction: "",
  totalCreditNoteValue: "",
};

const reports: SalesReportConfig[] = [
  { key: "sales-register", title: "Sales Register", description: "Invoice-wise sales with GST and receivable status." },
  { key: "customer-wise-sales", title: "Customer-wise Sales", description: "Customer level revenue, invoice count, and outstanding value." },
  { key: "gst-sales-summary", title: "GST Sales Summary", description: "Rate-wise and classification-wise output GST." },
  { key: "outstanding-receivables", title: "Outstanding Receivables", description: "Pending customer balances and ageing buckets." },
  { key: "monthly-sales-report", title: "Monthly Sales Report", description: "Period-wise revenue, tax, collection, and credit notes." },
];

function formatCurrency(value: number): string {
  return `Rs. ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function cleanNumberInput(value: unknown): string {
  return String(value ?? "").replace(/Rs\./gi, "").replace(/[,%\s]/g, "");
}

function toNumber(value: string): number {
  {
    const parsed = Number(cleanNumberInput(value));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Number(String(value || "").replace(/[,%₹\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function toApiNumber(value: unknown): number {
  {
    const parsed = Number(cleanNumberInput(value));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Number(String(value ?? "").replace(/[,%₹\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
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

function readStringField(row: Record<string, unknown>, keys: string[]): string {
  return String(readRecordField(row, keys) ?? "").trim();
}

function readNumberField(row: Record<string, unknown>, keys: string[], fallback = 0): number {
  const value = readRecordField(row, keys);
  return value === undefined ? fallback : toApiNumber(value);
}

function readArrayField(row: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = row[key];
    if (Array.isArray(value)) return value;
  }
  return [];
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

function getBooksApiScope() {
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  return {
    company_id: companyId,
    entity_book_id: companyId && entityBookId ? entityBookId : null,
  };
}

function getBooksApiParams() {
  const scope = getBooksApiScope();
  return Object.fromEntries(Object.entries(scope).filter(([, value]) => value !== null));
}

function getDispatchStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${BOOKS_DISPATCH_ADDRESS_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function getSalesPersonStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${BOOKS_SALES_PERSON_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function getInvoiceSeriesStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${BOOKS_INVOICE_SERIES_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function readDispatchFromOptions(): DispatchFromOption[] {
  const scope = getBooksApiScope();
  const keys = [
    getDispatchStorageKey(scope.company_id, scope.entity_book_id),
    getDispatchStorageKey(scope.company_id, null),
    getDispatchStorageKey(null, null),
  ];
  const rows: DispatchFromOption[] = [];

  for (const key of keys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const label = String(row.addressLabel || row.label || row.name || "").trim();
        const name = String(row.legalName || row.name || label || "").trim();
        const address = [row.addressLine1, row.addressLine2, row.city, row.state, row.pincode, row.country]
          .map((value) => String(value || "").trim())
          .filter(Boolean)
          .join(", ");
        if (!label && !name && !address) continue;
        rows.push({
          id: String(row.id || `${key}-${rows.length}`),
          label: label || name || `Our Address ${rows.length + 1}`,
          name: name || label || `Our Address ${rows.length + 1}`,
          address,
          gstin: String(row.gstin || "").trim().toUpperCase(),
          state: String(row.state || "").trim(),
          stateCode: String(row.stateCode || row.state_code || "").trim(),
          contact: [row.contactName, row.phone, row.email].map((value) => String(value || "").trim()).filter(Boolean).join(" / "),
        });
      }
    } catch {
      // Ignore invalid local master data; fallback rows keep the workflow usable.
    }
  }

  const seen = new Set<string>();
  return [...rows, ...fallbackDispatchFromOptions].filter((row) => {
    const key = `${row.name}|${row.address}|${row.gstin}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readSalesPersonOptions(): SalesPersonOption[] {
  const scope = getBooksApiScope();
  const keys = [
    getSalesPersonStorageKey(scope.company_id, scope.entity_book_id),
    getSalesPersonStorageKey(scope.company_id, null),
    getSalesPersonStorageKey(null, null),
  ];
  const rows: SalesPersonOption[] = [];

  for (const key of keys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        if (row.isActive === false) continue;
        const name = String(row.personName || row.name || "").trim();
        if (!name) continue;
        rows.push({
          id: String(row.id || `${key}-${rows.length}`),
          name,
          employeeCode: String(row.employeeCode || row.employee_code || "").trim(),
          department: String(row.department || "").trim(),
        });
      }
    } catch {
      // Ignore invalid local master data; an empty list is a valid state.
    }
  }

  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.name}|${row.employeeCode}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readInvoiceSeriesOptions(): InvoiceSeriesOption[] {
  const scope = getBooksApiScope();
  const keys = [
    getInvoiceSeriesStorageKey(scope.company_id, scope.entity_book_id),
    getInvoiceSeriesStorageKey(scope.company_id, null),
    getInvoiceSeriesStorageKey(null, null),
  ];
  const rows: InvoiceSeriesOption[] = [];

  for (const key of keys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        if (row.isActive === false) continue;
        const seriesName = String(row.seriesName || row.name || "").trim();
        if (!seriesName) continue;
        const prefix = String(row.prefix || "").trim().toUpperCase();
        const suffix = String(row.suffix || "").trim().toUpperCase();
        const runningNumber = Math.max(1, Math.trunc(Number(row.nextNumber || row.runningNumber || 1)) || 1);
        const paddingDigits = Math.max(1, Math.trunc(Number(row.paddingDigits || 3)) || 3);
        const previewNumber = `${prefix}${String(runningNumber).padStart(paddingDigits, "0")}${suffix}`;
        rows.push({
          id: String(row.id || `${key}-${rows.length}`),
          label: `${seriesName} - ${previewNumber}`,
          prefix,
          suffix,
          runningNumber,
          paddingDigits,
          editable: row.editableNumber === true || row.editable === true,
        });
      }
    } catch {
      // Ignore invalid local master data; the manual option keeps the workflow usable.
    }
  }

  const seen = new Set<string>();
  return [...rows, manualInvoiceSeriesOption].filter((row) => {
    const key = `${row.id}|${row.prefix}|${row.suffix}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function addressLabel(address: CustomerAddressOption): string {
  return `${address.type} - ${address.addressLine}, ${address.city}, ${address.state} ${address.pincode}`;
}

function addressToText(address: CustomerAddressOption | null | undefined): string {
  if (!address) return "";
  return [address.type, address.addressLine, address.city, address.state, address.pincode]
    .filter(Boolean)
    .join(", ");
}

function invoiceSeriesNextNumber(series: InvoiceSeriesOption, rows: SalesInvoice[]): string {
  if (series.id === "manual") return "";
  const prefix = series.prefix;
  const suffix = series.suffix;
  const matchingNumbers = rows
    .map((row) => row.invoiceNumber)
    .filter((invoiceNumber) => invoiceNumber.startsWith(prefix) && (!suffix || invoiceNumber.endsWith(suffix)))
    .map((invoiceNumber) => {
      const withoutPrefix = invoiceNumber.slice(prefix.length);
      const runningPart = suffix ? withoutPrefix.slice(0, -suffix.length) : withoutPrefix;
      return Number(runningPart);
    })
    .filter((value) => Number.isFinite(value));
  const next = Math.max(series.runningNumber - 1, ...matchingNumbers) + 1;
  return `${prefix}${String(next).padStart(series.paddingDigits, "0")}${suffix}`;
}

function getItemGrossValue(item: InvoiceItem): number {
  return Math.max(0, toNumber(item.quantity) * toNumber(item.rate));
}

function getItemDiscountValue(item: InvoiceItem): number {
  return Math.min(getItemGrossValue(item), Math.max(0, toNumber(item.discount)));
}

function getItemTaxableValue(item: InvoiceItem): number {
  return Math.max(0, getItemGrossValue(item) - getItemDiscountValue(item));
}

function normalizeGstStateCode(value: string): string {
  const match = String(value || "").trim().match(/^\d{2}/);
  return match?.[0] || "";
}

function isInterStateInvoice(form: InvoiceFormState): boolean {
  const dispatchStateCode = normalizeGstStateCode(form.dispatchFromStateCode) || normalizeGstStateCode(form.dispatchFromGstin);
  const customerStateCode = normalizeGstStateCode(form.customerGstin);
  if (dispatchStateCode && customerStateCode) return dispatchStateCode !== customerStateCode;
  return toNumber(form.igst) > 0 && toNumber(form.cgst) <= 0 && toNumber(form.sgst) <= 0;
}

function getItemTaxParts(item: InvoiceItem, interState = false) {
  const taxableValue = getItemTaxableValue(item);
  const gstRate = toNumber(item.gstRate);
  const totalGst = taxableValue * gstRate / 100;
  return {
    taxableValue,
    cgst: interState ? 0 : totalGst / 2,
    sgst: interState ? 0 : totalGst / 2,
    igst: interState ? totalGst : 0,
    totalAmount: taxableValue + totalGst,
  };
}

function invoiceLineFromItem(item: InvoiceItem, interState = false): SalesInvoiceLine {
  const tax = getItemTaxParts(item, interState);
  return {
    id: item.id,
    itemName: item.itemName.trim(),
    description: item.description.trim(),
    hsnSac: item.hsnSac.trim(),
    quantity: toNumber(item.quantity) || 1,
    unit: item.unit.trim() || "Nos",
    rate: toNumber(item.rate),
    discount: toNumber(item.discount),
    gstRate: item.gstRate.trim(),
    taxableValue: tax.taxableValue,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
    totalAmount: tax.totalAmount,
  };
}

function calculateInvoice(form: InvoiceFormState): InvoiceCalculations {
  const interState = isInterStateInvoice(form);
  const itemRows = form.items.filter((item) => item.itemName.trim() || item.description.trim() || toNumber(item.rate) > 0);
  const itemSubtotal = itemRows.reduce((sum, item) => sum + getItemGrossValue(item), 0);
  const itemDiscount = itemRows.reduce((sum, item) => sum + getItemDiscountValue(item), 0);
  const itemTaxableValue = itemRows.reduce((sum, item) => sum + getItemTaxableValue(item), 0);
  const legacyTaxable = toNumber(form.taxableValue);
  const subtotal = itemSubtotal > 0 ? itemSubtotal : toNumber(form.subtotal) || legacyTaxable;
  const itemTax = itemRows.reduce(
    (acc, item) => {
      const tax = getItemTaxParts(item, interState);
      acc.cgst += tax.cgst;
      acc.sgst += tax.sgst;
      acc.igst += tax.igst;
      return acc;
    },
    { cgst: 0, sgst: 0, igst: 0 }
  );
  const cgst = itemTaxableValue > 0 ? itemTax.cgst : toNumber(form.cgst);
  const sgst = itemTaxableValue > 0 ? itemTax.sgst : toNumber(form.sgst);
  const igst = itemTaxableValue > 0 ? itemTax.igst : toNumber(form.igst);
  const invoiceDiscount = itemRows.length ? itemDiscount : toNumber(form.invoiceDiscount);
  const shippingCharges = toNumber(form.shippingCharges);
  const tdsTcsAmount = toNumber(form.tdsTcsAmount);
  const roundOff = toNumber(form.roundOff);
  const outputGstPayable = cgst + sgst + igst;
  const tdsTcsImpact = form.tdsTcsType === "TDS" ? -tdsTcsAmount : form.tdsTcsType === "TCS" ? tdsTcsAmount : 0;
  const finalInvoiceValue = Math.max(0, subtotal - invoiceDiscount + shippingCharges + outputGstPayable + tdsTcsImpact + roundOff);
  const amountReceived = toNumber(form.amountReceived);
  return {
    itemTaxableValue,
    subtotal,
    discount: invoiceDiscount,
    invoiceDiscount,
    shippingCharges,
    tdsTcsAmount,
    roundOff,
    totalTaxableValue: Math.max(0, subtotal - invoiceDiscount + shippingCharges),
    cgst,
    sgst,
    igst,
    outputGstPayable,
    finalInvoiceValue,
    amountReceived,
    balanceReceivable: Math.max(0, finalInvoiceValue - amountReceived),
  };
}

function calculationFromInvoice(row: SalesInvoice): InvoiceCalculations {
  const outputGstPayable = row.cgst + row.sgst + row.igst;
  const amountReceived = row.amountReceived ?? (row.paymentStatus === "Paid" ? row.totalInvoiceValue : 0);
  return {
    itemTaxableValue: row.taxableValue,
    subtotal: row.taxableValue,
    discount: 0,
    invoiceDiscount: 0,
    shippingCharges: 0,
    tdsTcsAmount: 0,
    roundOff: 0,
    totalTaxableValue: row.taxableValue,
    cgst: row.cgst,
    sgst: row.sgst,
    igst: row.igst,
    outputGstPayable,
    finalInvoiceValue: row.totalInvoiceValue,
    amountReceived,
    balanceReceivable: row.balanceReceivable ?? Math.max(0, row.totalInvoiceValue - amountReceived),
  };
}

function formatInvoiceMoney(value: number): string {
  return `Rs. ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function parseGstRate(value: string): number {
  const match = String(value || "").match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function salesPersonDisplay(person: SalesPersonOption | undefined): string {
  if (!person) return "";
  const details = [person.employeeCode, person.department].filter(Boolean).join(", ");
  return `${person.name}${details ? ` (${details})` : ""}`;
}

function invoiceTerms(invoice: SalesInvoice): string {
  if (invoice.creditPeriod && invoice.creditPeriod > 0) return `Net ${invoice.creditPeriod}`;
  return invoice.paymentStatus === "Paid" ? "Paid" : "Due on Receipt";
}

function invoiceDueDate(invoice: SalesInvoice): string {
  if (invoice.dueDate) return invoice.dueDate;
  if (invoice.invoiceDate && invoice.creditPeriod && invoice.creditPeriod > 0) {
    return addDaysToDate(invoice.invoiceDate, invoice.creditPeriod) || invoice.invoiceDate;
  }
  return invoice.invoiceDate;
}

const onesWords = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const teenWords = ["Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const tensWords = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function wordsUnderHundred(value: number): string {
  if (value <= 0) return "";
  if (value < 10) return onesWords[value];
  if (value < 20) return teenWords[value - 10];
  return [tensWords[Math.floor(value / 10)], onesWords[value % 10]].filter(Boolean).join(" ");
}

function wordsUnderThousand(value: number): string {
  const hundred = Math.floor(value / 100);
  const rest = value % 100;
  return [hundred ? `${onesWords[hundred]} Hundred` : "", wordsUnderHundred(rest)].filter(Boolean).join(" ");
}

function numberToIndianWords(value: number): string {
  const amount = Math.round(Math.max(0, value));
  if (!amount) return "Zero";
  const chunks: Array<[number, string]> = [
    [10000000, "Crore"],
    [100000, "Lakh"],
    [1000, "Thousand"],
    [1, ""],
  ];
  let remaining = amount;
  const words: string[] = [];
  for (const [unit, label] of chunks) {
    const part = Math.floor(remaining / unit);
    if (part) {
      words.push(`${wordsUnderThousand(part)}${label ? ` ${label}` : ""}`);
      remaining %= unit;
    }
  }
  return words.join(" ");
}

function invoiceInitials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "TX";
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("") || "TX";
}

function invoicePlaceOfSupply(invoice: SalesInvoice): string {
  const code = invoice.customerGstin.trim().slice(0, 2);
  const state = stateFromGstin(invoice.customerGstin);
  if (state && code) return `${state} (${code})`;
  return state || code || "-";
}

function InvoiceInfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[118px_10px_1fr] gap-1 border-b border-slate-300 px-2 py-1 last:border-b-0">
      <span className="text-slate-700">{label}</span>
      <span className="text-slate-700">:</span>
      <span className="font-semibold text-slate-950">{value || "-"}</span>
    </div>
  );
}

function InvoiceAddressBlock({
  title,
  name,
  address,
  gstin,
  phone,
  email,
}: {
  title: string;
  name: string;
  address: string;
  gstin?: string;
  phone?: string;
  email?: string;
}) {
  return (
    <div className="min-h-[145px] border-r border-slate-300 last:border-r-0">
      <div className="border-b border-slate-300 bg-slate-100 px-2 py-1 font-bold text-slate-900">{title}</div>
      <div className="space-y-0.5 px-2 py-2">
        <p className="font-bold uppercase text-sky-700">{name || "-"}</p>
        <p className="whitespace-pre-line leading-5 text-slate-900">{address || "-"}</p>
        {gstin ? <p className="font-semibold">GSTIN {gstin}</p> : null}
        <p>India</p>
        {phone ? <p>Phone {phone}</p> : null}
        {email ? <p>Email {email}</p> : null}
      </div>
    </div>
  );
}

function TaxInvoicePreview({
  invoice,
  fallbackDispatch,
  fallbackSalesPerson,
  fallbackDoneBy,
}: {
  invoice: SalesInvoice;
  fallbackDispatch?: DispatchFromOption;
  fallbackSalesPerson?: string;
  fallbackDoneBy?: string;
}) {
  const calculation = calculationFromInvoice(invoice);
  const companyName = invoice.dispatchFromName || fallbackDispatch?.name || "Company Name";
  const companyAddress = invoice.dispatchFromAddress || fallbackDispatch?.address || "";
  const companyGstin = invoice.dispatchFromGstin || fallbackDispatch?.gstin || "";
  const companyState = invoice.dispatchFromState || fallbackDispatch?.state || "";
  const companyContact = invoice.dispatchFromContact || fallbackDispatch?.contact || "";
  const billAddress = invoice.billingAddress || invoice.customerAddress || "";
  const shipAddress = invoice.shippingAddress || billAddress;
  const resolvedSalesPerson = invoice.salesPerson || fallbackSalesPerson || fallbackDoneBy || "Self";
  const resolvedDoneBy = invoice.salesDoneBy || fallbackDoneBy || resolvedSalesPerson || "Self";
  const resolvedTerms = invoiceTerms(invoice);
  const resolvedDueDate = invoiceDueDate(invoice);
  const gstRate = parseGstRate(invoice.gstRate);
  const cgstRate = invoice.cgst ? gstRate / 2 : 0;
  const sgstRate = invoice.sgst ? gstRate / 2 : 0;
  const igstRate = invoice.igst ? gstRate : 0;
  const invoiceLines = invoice.invoiceItems?.length
    ? invoice.invoiceItems
    : [{
        id: "line-1",
        itemName: invoice.description || "Sales Item",
        description: invoice.description,
        hsnSac: "",
        quantity: 1,
        unit: "Nos",
        rate: invoice.taxableValue,
        discount: 0,
        gstRate: invoice.gstRate,
        taxableValue: invoice.taxableValue,
        cgst: invoice.cgst,
        sgst: invoice.sgst,
        igst: invoice.igst,
        totalAmount: invoice.totalInvoiceValue,
      }];
  const totalQuantity = invoiceLines.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <div className="overflow-auto rounded-lg bg-slate-100 p-3">
      <div className="relative mx-auto min-w-[920px] max-w-[980px] border border-slate-400 bg-white font-serif text-[12px] leading-4 text-slate-950 shadow-sm">
        <div className="absolute -left-8 top-3 rotate-[-45deg] bg-sky-500 px-8 py-1 text-xs font-bold uppercase text-white">
          {invoice.paymentStatus}
        </div>

        <div className="grid grid-cols-[180px_1fr_260px] border-b border-slate-400">
          <div className="flex min-h-[170px] items-center justify-center border-r border-slate-400 p-4">
            <div className="text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-xl border-2 border-slate-900 text-2xl font-black text-slate-900">
                {invoiceInitials(companyName)}
              </div>
              <p className="mt-3 text-lg font-black uppercase tracking-wide">{companyName.split(/\s+/)[0] || "Company"}</p>
            </div>
          </div>
          <div className="min-h-[170px] p-3">
            <h2 className="text-xl font-black uppercase leading-5">{companyName}</h2>
            <p className="mt-2 whitespace-pre-line leading-5">{companyAddress || "-"}</p>
            {companyState ? <p className="mt-1">{companyState}</p> : null}
            {companyGstin ? <p className="mt-1 font-semibold">GSTIN {companyGstin}</p> : null}
            {companyContact ? <p className="mt-1">{companyContact}</p> : null}
          </div>
          <div className="flex items-center justify-center p-4 text-right">
            <h1 className="text-4xl font-normal uppercase tracking-wide">Tax Invoice</h1>
          </div>
        </div>

        <div className="grid grid-cols-2 border-b border-slate-400">
          <div className="border-r border-slate-400">
            <InvoiceInfoRow label="Invoice No" value={invoice.invoiceNumber} />
            <InvoiceInfoRow label="Invoice Date" value={formatDateForTable(invoice.invoiceDate)} />
            <InvoiceInfoRow label="Terms" value={resolvedTerms} />
            <InvoiceInfoRow label="Due Date" value={formatDateForTable(resolvedDueDate)} />
            <InvoiceInfoRow label="P.O.#" value={invoice.orderNumber || "-"} />
            <InvoiceInfoRow label="Payment Status" value={invoice.paymentStatus} />
          </div>
          <div>
            <InvoiceInfoRow label="Place Of Supply" value={invoicePlaceOfSupply(invoice)} />
            <InvoiceInfoRow label="Sales person" value={resolvedSalesPerson} />
            <InvoiceInfoRow label="Done by" value={resolvedDoneBy} />
            <InvoiceInfoRow label="Customer GSTIN" value={invoice.customerGstin || "-"} />
          </div>
        </div>

        <div className="grid grid-cols-2 border-b border-slate-400">
          <InvoiceAddressBlock
            title="Bill To"
            name={invoice.customerName}
            address={billAddress}
            gstin={invoice.customerGstin}
            phone={invoice.customerContactNumber}
            email={invoice.customerEmail}
          />
          <InvoiceAddressBlock
            title="Ship To"
            name={invoice.customerName}
            address={shipAddress}
            gstin={invoice.customerGstin}
            phone={invoice.customerContactNumber}
            email={invoice.customerEmail}
          />
        </div>

        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border-b border-r border-slate-400 px-2 py-2 text-center">Sl.No</th>
              <th className="border-b border-r border-slate-400 px-2 py-2 text-left">Item & Description</th>
              <th className="border-b border-r border-slate-400 px-2 py-2 text-center">HSN/SAC</th>
              <th className="border-b border-r border-slate-400 px-2 py-2 text-right">Qty</th>
              <th className="border-b border-r border-slate-400 px-2 py-2 text-right">Rate</th>
              <th className="border-b border-slate-400 px-2 py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoiceLines.map((line, index) => (
              <tr key={line.id || `${line.itemName}-${index}`} className="min-h-[70px]">
                <td className="border-r border-slate-400 px-2 py-3 text-center align-top">{index + 1}</td>
                <td className="border-r border-slate-400 px-2 py-3 align-top">
                  <p className="font-semibold uppercase">{line.itemName || line.description || "Sales Item"}</p>
                  {line.description && line.description !== line.itemName ? <p className="mt-1">{line.description}</p> : null}
                  {line.gstRate ? <p className="mt-2 text-[11px] text-slate-600">GST Rate: {line.gstRate}</p> : null}
                </td>
                <td className="border-r border-slate-400 px-2 py-3 text-center align-top">{line.hsnSac || "-"}</td>
                <td className="border-r border-slate-400 px-2 py-3 text-right align-top">
                  {line.quantity.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  <br />
                  {line.unit || "Nos"}
                </td>
                <td className="border-r border-slate-400 px-2 py-3 text-right align-top">{formatInvoiceMoney(line.rate)}</td>
                <td className="px-2 py-3 text-right align-top">{formatInvoiceMoney(line.taxableValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-[1fr_380px] border-t border-slate-400">
          <div className="min-h-[260px] border-r border-slate-400 p-3">
            <p>Items in Total {totalQuantity.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
            <p className="mt-4 font-semibold">Total In Words</p>
            <p className="mt-1 font-bold italic">Indian Rupee {numberToIndianWords(invoice.totalInvoiceValue)} Only</p>
            <p className="mt-8">Notes</p>
            <p>{invoice.remarks || "Thanks for your business."}</p>
            <div className="mt-6 space-y-1 font-bold">
              <p>BANK NAME : -</p>
              <p>ACCOUNT NUMBER : -</p>
              <p>IFSC CODE : -</p>
            </div>
          </div>
          <div>
            <div className="space-y-1 p-3">
              <div className="flex justify-between"><span>Sub Total</span><span>{formatInvoiceMoney(invoice.taxableValue)}</span></div>
              <div className="flex justify-between"><span>Total Taxable Amount</span><span>{formatInvoiceMoney(calculation.totalTaxableValue)}</span></div>
              {calculation.discount ? <div className="flex justify-between"><span>Discount</span><span>{formatInvoiceMoney(calculation.discount)}</span></div> : null}
              {invoice.cgst ? <div className="flex justify-between"><span>CGST{cgstRate ? ` (${cgstRate}%)` : ""}</span><span>{formatInvoiceMoney(invoice.cgst)}</span></div> : null}
              {invoice.sgst ? <div className="flex justify-between"><span>SGST{sgstRate ? ` (${sgstRate}%)` : ""}</span><span>{formatInvoiceMoney(invoice.sgst)}</span></div> : null}
              {invoice.igst ? <div className="flex justify-between"><span>IGST{igstRate ? ` (${igstRate}%)` : ""}</span><span>{formatInvoiceMoney(invoice.igst)}</span></div> : null}
              <div className="flex justify-between border-t border-slate-300 pt-2 font-bold"><span>Total</span><span>{formatInvoiceMoney(invoice.totalInvoiceValue)}</span></div>
              <div className="flex justify-between text-slate-700"><span>Amount Received</span><span>{formatInvoiceMoney(calculation.amountReceived)}</span></div>
              <div className="flex justify-between text-base font-black"><span>Balance Due</span><span>{formatInvoiceMoney(calculation.balanceReceivable)}</span></div>
            </div>
            <div className="mt-8 flex h-32 items-end justify-center border-t border-slate-400 p-3 text-center">
              <p>Authorized Signature</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-[150px_1fr] gap-5 border-t border-slate-400 p-4">
          <div
            className="h-28 w-28 border border-slate-400"
            style={{
              backgroundImage:
                "linear-gradient(45deg, #0f172a 25%, transparent 25%), linear-gradient(-45deg, #0f172a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #0f172a 75%), linear-gradient(-45deg, transparent 75%, #0f172a 75%)",
              backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
              backgroundSize: "8px 8px",
            }}
          />
          <div className="space-y-2 pt-1">
            <p><span className="inline-block w-20">IRN :</span><span className="font-bold">-</span></p>
            <p><span className="inline-block w-20">Ack No. :</span><span className="font-bold">-</span></p>
            <p><span className="inline-block w-20">Ack Date :</span><span className="font-bold">-</span></p>
            <p className="pt-2 text-slate-500">e-Invoicing detail(s) generated from the Government's e-Invoicing system.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMoneyForInput(value: number): string {
  return Number.isFinite(value) && value > 0 ? value.toFixed(2) : "";
}

function normalizePaymentStatus(value: unknown): SalesInvoice["paymentStatus"] {
  const normalized = String(value || "").trim();
  if (normalized === "Paid") return "Paid";
  if (normalized === "Draft" || normalized === "Unpaid") return "Draft";
  if (normalized === "Submitted" || normalized === "Partly Paid" || normalized === "Overdue") return "Submitted";
  return "Draft";
}

function apiPaymentStatus(value: SalesInvoice["paymentStatus"]): string {
  if (value === "Paid") return "Paid";
  if (value === "Submitted") return "Partly Paid";
  return "Unpaid";
}

function invoiceLineFromApiItem(value: unknown, index: number, rowGstRate: string): SalesInvoiceLine {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const quantity = readNumberField(row, ["quantity", "qty"], 1) || 1;
  const rate = readNumberField(row, ["rate", "unitRate", "unit_rate"]);
  const discount = readNumberField(row, ["discount", "discountAmount", "discount_amount"]);
  const taxableValue = readNumberField(row, ["taxableValue", "taxable_value", "amount"], Math.max(0, quantity * rate - discount));
  const cgst = readNumberField(row, ["cgst"]);
  const sgst = readNumberField(row, ["sgst"]);
  const igst = readNumberField(row, ["igst"]);
  return {
    id: String(readRecordField(row, ["id"]) || createClientId(`api-sales-line-${index}`)),
    itemName: readStringField(row, ["itemName", "item_name", "name"]) || readStringField(row, ["description"]),
    description: readStringField(row, ["description", "itemDescription", "item_description"]),
    hsnSac: readStringField(row, ["hsnSac", "hsn_sac", "hsn", "sac"]),
    quantity,
    unit: readStringField(row, ["unit", "uom"]) || "Nos",
    rate: rate || taxableValue,
    discount,
    gstRate: readStringField(row, ["gstRate", "gst_rate", "taxRate", "tax_rate", "rate"]) || rowGstRate,
    taxableValue,
    cgst,
    sgst,
    igst,
    totalAmount: readNumberField(row, ["totalAmount", "total_amount", "lineTotal", "line_total"], taxableValue + cgst + sgst + igst),
  };
}

function invoiceFromApi(row: BooksSalesInvoiceApiRow): SalesInvoice {
  const record = row as Record<string, unknown>;
  const taxableValue = readNumberField(record, ["taxableValue", "taxable_value", "taxableAmount", "taxable_amount", "subtotal", "sub_total"]);
  const cgst = readNumberField(record, ["cgst", "outputCgst", "output_cgst"]);
  const sgst = readNumberField(record, ["sgst", "outputSgst", "output_sgst"]);
  const igst = readNumberField(record, ["igst", "outputIgst", "output_igst"]);
  const totalInvoiceValue = readNumberField(
    record,
    ["totalInvoiceValue", "total_invoice_value", "invoiceValue", "invoice_value", "finalInvoiceValue", "final_invoice_value", "totalAmount", "total_amount", "amount"],
    taxableValue + cgst + sgst + igst
  );
  const amountReceived = readNumberField(record, ["amountReceived", "amount_received", "paidAmount", "paid_amount"], 0);
  const gstRate = readStringField(record, ["gstRate", "gst_rate", "taxRate", "tax_rate", "rate"]);
  const invoiceItems = readArrayField(record, ["invoiceItems", "invoice_items", "items", "lineItems", "line_items"]).map((item, index) =>
    invoiceLineFromApiItem(item, index, gstRate)
  );
  return {
    id: String(row.id),
    companyId: parseStoredPositiveInt(String(readRecordField(record, ["companyId", "company_id"]) ?? "")),
    entityBookId: parseStoredPositiveInt(String(readRecordField(record, ["entityBookId", "entity_book_id"]) ?? "")),
    invoiceNumber: readStringField(record, ["invoiceNumber", "invoice_number", "invoice.number", "billNumber", "bill_number", "bill.number", "voucherNumber", "voucher_number", "voucher.number", "voucherReference", "voucher_reference", "referenceNumber", "reference_number"]),
    invoiceDate: readStringField(record, ["invoiceDate", "invoice_date", "invoice.date", "voucherDate", "voucher_date", "voucher.date", "date"]),
    customerName: readStringField(record, ["customerName", "customer_name", "customer.name", "customer.legal_name", "customer.legalName", "partyName", "party_name", "party.name", "buyerName", "buyer_name", "buyer.name", "receiverName", "receiver_name", "receiver.name"]),
    customerGstin: readStringField(record, ["customerGstin", "customer_gstin", "customer.gstin", "partyGstin", "party_gstin", "party.gstin", "buyerGstin", "buyer_gstin", "buyer.gstin", "receiverGstin", "receiver_gstin", "receiver.gstin", "gstin"]).toUpperCase(),
    customerContactNumber: readStringField(record, ["customerContactNumber", "customer_contact_number", "customer.contactNumber", "customer.contact_number", "customer.mobile", "customer.phone", "contactNumber", "contact_number", "mobile", "phone"]),
    customerEmail: readStringField(record, ["customerEmail", "customer_email", "customer.email", "email"]),
    customerAddress: readStringField(record, ["customerAddress", "customer_address", "customer.address", "billingAddress", "billing_address", "billing.address", "buyerAddress", "buyer_address", "buyer.address", "receiverAddress", "receiver_address", "receiver.address", "address"]),
    description: readStringField(record, ["description", "itemDescription", "item_description", "particulars", "narration"]),
    taxableValue,
    gstRate,
    cgst,
    sgst,
    igst,
    totalInvoiceValue,
    paymentStatus: normalizePaymentStatus(readRecordField(record, ["paymentStatus", "payment_status", "status"])),
    remarks: readStringField(record, ["remarks", "notes", "narration"]),
    orderNumber: readStringField(record, ["orderNumber", "order_number", "poNumber", "po_number"]),
    dispatchFromName: readStringField(record, ["dispatchFromName", "dispatch_from_name"]),
    dispatchFromAddress: readStringField(record, ["dispatchFromAddress", "dispatch_from_address"]),
    dispatchFromGstin: readStringField(record, ["dispatchFromGstin", "dispatch_from_gstin"]),
    dispatchFromState: readStringField(record, ["dispatchFromState", "dispatch_from_state"]),
    dispatchFromStateCode: readStringField(record, ["dispatchFromStateCode", "dispatch_from_state_code"]),
    dispatchFromContact: readStringField(record, ["dispatchFromContact", "dispatch_from_contact"]),
    billingAddress: readStringField(record, ["billingAddress", "billing_address"]),
    shippingAddress: readStringField(record, ["shippingAddress", "shipping_address"]),
    salesPerson: readStringField(record, ["salesPerson", "sales_person", "salesPersonName", "sales_person_name"]),
    salesDoneBy: readStringField(record, ["salesDoneBy", "sales_done_by"]),
    amountReceived,
    balanceReceivable: readNumberField(record, ["balanceReceivable", "balance_receivable", "outstandingAmount", "outstanding_amount"], Math.max(0, totalInvoiceValue - amountReceived)),
    dueDate: readStringField(record, ["dueDate", "due_date"]),
    creditPeriod: readNumberField(record, ["creditPeriod", "credit_period"], 0) || undefined,
    invoiceItems: invoiceItems.length ? invoiceItems : undefined,
  };
}

function creditNoteFromApi(row: BooksCreditNoteApiRow): CreditNote {
  return {
    id: String(row.id),
    companyId: parseStoredPositiveInt(row.company_id == null ? null : String(row.company_id)),
    entityBookId: parseStoredPositiveInt(row.entity_book_id == null ? null : String(row.entity_book_id)),
    creditNoteNumber: String(row.credit_note_number || ""),
    creditNoteDate: String(row.credit_note_date || ""),
    originalInvoiceNumber: String(row.original_invoice_number || ""),
    customerName: String(row.customer_name || ""),
    reason: String(row.reason || ""),
    taxableValueReduction: toApiNumber(row.taxable_value_reduction),
    gstReduction: toApiNumber(row.gst_reduction),
    totalCreditNoteValue: toApiNumber(row.total_credit_note_value),
  };
}

function apiErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const response = (error as { response?: { data?: { detail?: unknown } } }).response;
    const detail = response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) => {
          if (!item || typeof item !== "object") return "";
          const row = item as { loc?: unknown[]; msg?: unknown };
          const field = Array.isArray(row.loc) ? row.loc.filter((part) => part !== "body").join(".") : "";
          const message = String(row.msg || "").trim();
          return [field, message].filter(Boolean).join(": ");
        })
        .filter(Boolean);
      if (messages.length) return messages.join("; ");
    }
  }
  return fallback;
}

function formatDateForTable(value: string): string {
  if (!value) return "";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function monthKey(value: string): string {
  if (!value || value.length < 7) return "Unscheduled";
  return value.slice(0, 7);
}

function monthLabel(value: string): string {
  if (value === "Unscheduled") return value;
  const parsed = new Date(`${value}-01T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function stateFromGstin(gstin: string): string {
  const code = gstin.trim().slice(0, 2);
  const states: Record<string, string> = {
    "36": "Telangana",
    "07": "Delhi",
    "24": "Gujarat",
    "27": "Maharashtra",
    "29": "Karnataka",
    "33": "Tamil Nadu",
  };
  return states[code] || "";
}

function stateCodeFromGstin(gstin: string): string {
  return gstin.trim().slice(0, 2);
}

function extractPincode(address: string): string {
  const match = address.match(/\b\d{6}\b/);
  return match?.[0] || "";
}

function cleanText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((item) => cleanText(item)).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  return String(value).trim();
}

function normalizeLookup(value: unknown): string {
  return cleanText(value).replace(/\s+/g, " ").toLowerCase();
}

function uniqueNonEmptyStrings(values: unknown[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    const text = cleanText(value);
    const key = normalizeLookup(text);
    if (!text || seen.has(key)) continue;
    seen.add(key);
    output.push(text);
  }
  return output;
}

function kycExtraDetails(row: KycPartyApiRow): Record<string, unknown> {
  const details = row.extra_details;
  return details && typeof details === "object" && !Array.isArray(details) ? details : {};
}

function readKycText(row: KycPartyApiRow, keys: string[]): string {
  const direct = row as Record<string, unknown>;
  const details = kycExtraDetails(row);
  for (const key of keys) {
    const directValue = cleanText(direct[key]);
    if (directValue) return directValue;
    const detailValue = cleanText(details[key]);
    if (detailValue) return detailValue;
  }
  return "";
}

function addressOptionFromKyc(row: KycPartyApiRow, type: string, addressValue?: string): CustomerAddressOption | null {
  const address = cleanText(addressValue) || readKycText(row, ["address", "customer_address", "party_address"]);
  if (!address) return null;
  const gstin = readKycText(row, ["gstin", "customer_gstin", "party_gstin"]).toUpperCase();
  const state = readKycText(row, ["state", "state_name", "party_state", "place_of_supply"]) || stateFromGstin(gstin);
  const stateCode = readKycText(row, ["state_code", "place_of_supply_code"]) || stateCodeFromGstin(gstin);
  return {
    id: `${row.id}-${type.toLowerCase().replace(/\s+/g, "-")}`,
    type,
    addressLine: address,
    city: "",
    state,
    stateCode,
    pincode: extractPincode(address),
    gstin,
  };
}

function dedupeAddressOptions(options: Array<CustomerAddressOption | null>): CustomerAddressOption[] {
  const seen = new Set<string>();
  const output: CustomerAddressOption[] = [];
  for (const option of options) {
    if (!option) continue;
    const key = normalizeLookup(`${option.addressLine}|${option.state}|${option.stateCode}|${option.pincode}|${option.gstin}`);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(option);
  }
  return output;
}

function creditPeriodFromKyc(row: KycPartyApiRow): string {
  const value = readKycText(row, ["credit_terms", "payment_terms", "credit_period", "credit_days", "payment_days"]);
  const match = value.match(/\d+/);
  return match?.[0] || "";
}

function normalizeKycCustomer(row: KycPartyApiRow): CustomerMaster | null {
  const legalName = readKycText(row, ["legal_name", "customer_name", "party_name", "name", "ledger_name"]);
  const tradeName = readKycText(row, ["trade_name", "display_name", "mailing_name"]);
  const name = legalName || tradeName;
  if (!name) return null;
  const gstin = readKycText(row, ["gstin", "customer_gstin", "party_gstin"]).toUpperCase();
  const defaultAddress = addressOptionFromKyc(row, "KYC Address", readKycText(row, ["address", "customer_address", "party_address"]));
  const billingAddress = addressOptionFromKyc(
    row,
    "Billing Address",
    readKycText(row, ["billing_address", "bill_to_address", "bill_to", "customer_address", "address"])
  );
  const shippingAddress = addressOptionFromKyc(
    row,
    "Shipping Address",
    readKycText(row, ["shipping_address", "ship_to_address", "ship_to", "customer_address", "address"])
  );
  const billingAddresses = dedupeAddressOptions([billingAddress, defaultAddress]);
  const shippingAddresses = dedupeAddressOptions([shippingAddress, billingAddress, defaultAddress]);
  return {
    id: String(row.id),
    name,
    legalName,
    tradeName,
    gstin,
    state: readKycText(row, ["state", "state_name", "party_state", "place_of_supply"]) || stateFromGstin(gstin),
    contactNumber: readKycText(row, ["mobile", "contact", "contact_number", "phone", "party_contact", "ledger_mobile"]),
    email: readKycText(row, ["email", "customer_email", "party_email", "ledger_email"]),
    aliases: uniqueNonEmptyStrings([name, legalName, tradeName, gstin, row.id]),
    creditPeriod: creditPeriodFromKyc(row),
    billingAddresses,
    shippingAddresses,
  };
}

function normalizeKycCustomers(payload: unknown): CustomerMaster[] {
  if (!Array.isArray(payload)) return [];
  const rows = payload
    .map((row) => normalizeKycCustomer(row as KycPartyApiRow))
    .filter((row): row is CustomerMaster => Boolean(row));
  const deduped = new Map<string, CustomerMaster>();
  for (const row of rows) {
    const key = normalizeLookup(row.gstin || row.id || row.name);
    if (!deduped.has(key)) deduped.set(key, row);
  }
  return Array.from(deduped.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function customerNameCounts(customers: CustomerMaster[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const customer of customers) {
    const key = normalizeLookup(customer.name);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function customerOptionLabel(customer: CustomerMaster, counts: Map<string, number>): string {
  const isDuplicateName = (counts.get(normalizeLookup(customer.name)) || 0) > 1;
  if (!isDuplicateName) return customer.name;
  const suffix = customer.gstin || customer.contactNumber || customer.email || `KYC #${customer.id}`;
  return `${customer.name} - ${suffix}`;
}

function customerInputAliases(customer: CustomerMaster, counts: Map<string, number>): string[] {
  return uniqueNonEmptyStrings([
    ...customer.aliases,
    customerOptionLabel(customer, counts),
    customer.gstin ? `${customer.name} - ${customer.gstin}` : "",
    customer.gstin && customer.legalName ? `${customer.legalName} - ${customer.gstin}` : "",
    customer.gstin && customer.tradeName ? `${customer.tradeName} - ${customer.gstin}` : "",
    customer.gstin ? `${customer.name} (${customer.gstin})` : "",
    `KYC #${customer.id}`,
  ]);
}

function customerOptionLabels(customers: CustomerMaster[]): string[] {
  const counts = customerNameCounts(customers);
  return customers.map((customer) => customerOptionLabel(customer, counts));
}

function findCustomerByInput(customers: CustomerMaster[], value: string): CustomerMaster | null {
  const key = normalizeLookup(value);
  if (!key) return null;
  const counts = customerNameCounts(customers);
  return customers.find((customer) => customerInputAliases(customer, counts).some((alias) => normalizeLookup(alias) === key)) || null;
}

function formatDateInputValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDaysToDate(value: string, days: number): string {
  if (!value || !Number.isFinite(days) || days <= 0) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() + days);
  return formatDateInputValue(date);
}

const customerAutofillFields = [
  "customerMasterId",
  "customerName",
  "customerGstin",
  "customerContactNumber",
  "customerEmail",
  "customerAddress",
  "billingAddressId",
  "billingAddress",
  "shippingAddressId",
  "shippingAddress",
  "sameAsBilling",
  "creditPeriod",
  "dueDate",
] as const satisfies ReadonlyArray<keyof InvoiceFormState>;

function invoiceFormWithCustomer(current: InvoiceFormState, customer: CustomerMaster): InvoiceFormState {
  const billingAddress = customer.billingAddresses[0] || null;
  const shippingAddress = customer.shippingAddresses[0] || billingAddress;
  const billingAddressText = addressToText(billingAddress);
  const shippingAddressText = addressToText(shippingAddress);
  const sameAsBilling = !shippingAddressText || normalizeLookup(shippingAddressText) === normalizeLookup(billingAddressText);
  const creditPeriod = customer.creditPeriod || current.creditPeriod;
  const creditDays = Number(creditPeriod);
  const dueDate = customer.creditPeriod ? addDaysToDate(current.invoiceDate, creditDays) || current.dueDate : current.dueDate;

  return {
    ...current,
    customerMasterId: customer.id,
    customerName: customer.name,
    customerGstin: customer.gstin,
    customerContactNumber: customer.contactNumber,
    customerEmail: customer.email,
    customerAddress: billingAddressText,
    billingAddressId: billingAddress?.id || "",
    billingAddress: billingAddressText,
    shippingAddressId: shippingAddress?.id || "",
    shippingAddress: shippingAddressText || billingAddressText,
    sameAsBilling,
    creditPeriod,
    dueDate,
  };
}

function hasSameCustomerAutofill(current: InvoiceFormState, next: InvoiceFormState): boolean {
  return customerAutofillFields.every((field) => current[field] === next[field]);
}

function deriveCustomers(rows: SalesInvoice[]): CustomerDetail[] {
  const map = new Map<string, CustomerDetail>();
  for (const row of rows) {
    const key = `${row.customerName}|${row.customerGstin}`;
    const current = map.get(key);
    if (current) {
      current.invoiceCount += 1;
      current.totalSalesValue += row.totalInvoiceValue;
      current.outstandingAmount += row.balanceReceivable ?? (row.paymentStatus === "Paid" ? 0 : row.totalInvoiceValue);
      continue;
    }
    map.set(key, {
      id: key,
      customerName: row.customerName,
      gstin: row.customerGstin,
      billingAddress: row.billingAddress || row.customerAddress,
      state: stateFromGstin(row.customerGstin),
      contactNumber: "",
      email: "",
      invoiceCount: 1,
      totalSalesValue: row.totalInvoiceValue,
      outstandingAmount: row.balanceReceivable ?? (row.paymentStatus === "Paid" ? 0 : row.totalInvoiceValue),
    });
  }
  return Array.from(map.values());
}

function deriveGstRows(rows: SalesInvoice[]): GstSummary[] {
  const map = new Map<string, GstSummary>();
  for (const row of rows) {
    const classification: GstSummary["classification"] = row.customerGstin ? "B2B" : "B2C";
    const key = `${classification}|${row.gstRate || "0%"}`;
    const current = map.get(key);
    const outputGstPayable = row.cgst + row.sgst + row.igst;
    if (current) {
      current.taxableValue += row.taxableValue;
      current.cgst += row.cgst;
      current.sgst += row.sgst;
      current.igst += row.igst;
      current.outputGstPayable += outputGstPayable;
      continue;
    }
    map.set(key, {
      id: key,
      classification,
      rateWiseSummary: `${row.gstRate || "0%"} sales`,
      taxableValue: row.taxableValue,
      cgst: row.cgst,
      sgst: row.sgst,
      igst: row.igst,
      outputGstPayable,
    });
  }
  return Array.from(map.values());
}

function deriveReceivables(rows: SalesInvoice[]): ReceivableRow[] {
  return rows.map((row) => {
    const amountReceived = row.amountReceived ?? (row.paymentStatus === "Paid" ? row.totalInvoiceValue : 0);
    const dueDate = row.dueDate || "";
    const ageingDays = dueDate
      ? Math.max(0, Math.floor((Date.now() - new Date(`${dueDate}T00:00:00`).getTime()) / (1000 * 60 * 60 * 24)))
      : 0;
    return {
      id: row.id,
      customerName: row.customerName,
      invoiceNumber: row.invoiceNumber,
      invoiceAmount: row.totalInvoiceValue,
      amountReceived,
      balanceReceivable: row.balanceReceivable ?? Math.max(0, row.totalInvoiceValue - amountReceived),
      dueDate,
      ageingDays,
      status: row.paymentStatus,
    };
  });
}

function downloadCsv(filename: string, headers: string[], rows: string[][] = []) {
  const escapeCell = (value: string) => {
    const normalized = String(value ?? "");
    return /[",\n\r]/.test(normalized) ? `"${normalized.replace(/"/g, '""')}"` : normalized;
  };
  const csv = [headers, ...rows].map((row) => row.map(escapeCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openPrintableReport(report: SalesReportPreview): boolean {
  const popup = window.open("", "_blank", "width=1120,height=760");
  if (!popup) return false;
  const headerCells = report.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const bodyRows = report.rows.length
    ? report.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
        .join("")
    : `<tr><td colspan="${report.headers.length || 1}">${escapeHtml(report.emptyMessage)}</td></tr>`;
  popup.document.write(`
    <!doctype html>
    <html>
      <head>
        <title>${escapeHtml(report.title)}</title>
        <style>
          body { font-family: Arial, sans-serif; color: #0f172a; margin: 24px; }
          h1 { font-size: 20px; margin: 0 0 6px; }
          p { color: #475569; margin: 0 0 18px; font-size: 12px; }
          table { border-collapse: collapse; width: 100%; font-size: 11px; }
          th, td { border: 1px solid #dbe3ef; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f8fafc; color: #475569; text-transform: uppercase; font-size: 10px; }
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

function rowText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(rowText).join(" ");
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(rowText).join(" ");
  return String(value);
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

function StatusPill({ status }: { status: SalesInvoice["paymentStatus"] | ReceivableRow["status"] }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
        status === "Paid" && "bg-emerald-50 text-emerald-700",
        status === "Draft" && "bg-slate-100 text-slate-700",
        status === "Submitted" && "bg-indigo-50 text-indigo-700",
        status === "Partly Paid" && "bg-blue-50 text-blue-700",
        status === "Unpaid" && "bg-amber-50 text-amber-700",
        status === "Overdue" && "bg-rose-50 text-rose-700"
      )}
    >
      {status}
    </span>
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
      <p className="mt-3 text-sm font-semibold text-slate-700">No sales data available</p>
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
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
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

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: SalesInvoice["paymentStatus"]) => void;
  options: SalesInvoice["paymentStatus"][];
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as SalesInvoice["paymentStatus"])}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function GenericSelectField({
  label,
  value,
  onChange,
  options,
  required = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        disabled={disabled}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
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
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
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
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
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

function ToggleField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-300"
      />
      {label}
    </label>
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

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-[10px] font-semibold uppercase text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-slate-900">{value || "-"}</p>
    </div>
  );
}

function InvoiceSection({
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

function InvoiceItemsTable({
  items,
  interState,
  onChange,
  onAdd,
  onRemove,
}: {
  items: InvoiceItem[];
  interState: boolean;
  onChange: (id: string, key: keyof InvoiceItem, value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-[1180px] w-full text-xs">
          <thead>
            <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
              <th className="px-2 py-2">Item / Service Name</th>
              <th className="px-2 py-2">Description</th>
              <th className="px-2 py-2">HSN/SAC</th>
              <th className="px-2 py-2">Quantity</th>
              <th className="px-2 py-2">Unit</th>
              <th className="px-2 py-2">Rate</th>
              <th className="px-2 py-2">Discount</th>
              <th className="px-2 py-2">Taxable Value</th>
              <th className="px-2 py-2">GST Rate</th>
              <th className="px-2 py-2">CGST</th>
              <th className="px-2 py-2">SGST</th>
              <th className="px-2 py-2">IGST</th>
              <th className="px-2 py-2">Total Amount</th>
              <th className="px-2 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const tax = getItemTaxParts(item, interState);
              const rowIndex = items.indexOf(item) + 1;
              return (
                <tr key={item.id} className="border-t border-slate-100 align-top">
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Item / Service Name ${rowIndex}`}
                      value={item.itemName}
                      onChange={(event) => onChange(item.id, "itemName", event.target.value)}
                      className="h-8 w-44 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Description ${rowIndex}`}
                      value={item.description}
                      onChange={(event) => onChange(item.id, "description", event.target.value)}
                      className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`HSN/SAC ${rowIndex}`}
                      value={item.hsnSac}
                      onChange={(event) => onChange(item.id, "hsnSac", event.target.value)}
                      className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Quantity ${rowIndex}`}
                      type="number"
                      min="0"
                      value={item.quantity}
                      onChange={(event) => onChange(item.id, "quantity", event.target.value)}
                      className="h-8 w-20 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <select
                      aria-label={`Unit ${rowIndex}`}
                      value={item.unit}
                      onChange={(event) => onChange(item.id, "unit", event.target.value)}
                      className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    >
                      {invoiceUnitOptions.includes(item.unit) ? null : <option value={item.unit}>{item.unit}</option>}
                      {invoiceUnitOptions.map((unit) => (
                        <option key={unit} value={unit}>
                          {unit}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Rate ${rowIndex}`}
                      type="number"
                      min="0"
                      value={item.rate}
                      onChange={(event) => onChange(item.id, "rate", event.target.value)}
                      className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Discount ${rowIndex}`}
                      type="number"
                      min="0"
                      value={item.discount}
                      onChange={(event) => onChange(item.id, "discount", event.target.value)}
                      className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2 font-semibold text-slate-900">{formatCurrency(tax.taxableValue)}</td>
                  <td className="px-2 py-2">
                    <select
                      aria-label={`GST Rate ${rowIndex}`}
                      value={item.gstRate}
                      onChange={(event) => onChange(item.id, "gstRate", event.target.value)}
                      className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
                    >
                      {invoiceGstRateOptions.includes(item.gstRate) ? null : <option value={item.gstRate}>{item.gstRate}%</option>}
                      {invoiceGstRateOptions.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}%
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">{formatCurrency(tax.cgst)}</td>
                  <td className="px-2 py-2">{formatCurrency(tax.sgst)}</td>
                  <td className="px-2 py-2">{formatCurrency(tax.igst)}</td>
                  <td className="px-2 py-2 font-semibold text-slate-900">{formatCurrency(tax.totalAmount)}</td>
                  <td className="px-2 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                      aria-label={`Remove Item ${rowIndex}`}
                      title="Remove Item"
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
  onPreview,
}: {
  attachments: InvoiceAttachment[];
  onAttach: (files: FileList | null) => void;
  onRemove: (id: string) => void;
  onPreview: (attachment: InvoiceAttachment) => void;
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
              <div className="flex gap-1.5 sm:ml-auto">
                <button
                  type="button"
                  onClick={() => onPreview(attachment)}
                  className="h-8 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                >
                  Preview
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(attachment.id)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                  aria-label={`Remove ${attachment.name}`}
                  title="Remove"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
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

function CalculationSummary({ calculation }: { calculation: InvoiceCalculations }) {
  const rows = [
    ["Subtotal", calculation.subtotal],
    ["Discount", -calculation.invoiceDiscount],
    ["Shipping Charges", calculation.shippingCharges],
    ["TDS / TCS", calculation.tdsTcsAmount],
    ["Round Off", calculation.roundOff],
    ["Grand Total", calculation.finalInvoiceValue],
    ["Total Taxable Value", calculation.totalTaxableValue],
    ["Total CGST", calculation.cgst],
    ["Total SGST", calculation.sgst],
    ["Total IGST", calculation.igst],
    ["Output GST Payable", calculation.outputGstPayable],
    ["Final Invoice Value", calculation.finalInvoiceValue],
  ];
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={String(label)} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="text-xs text-slate-500">{label}</span>
          <span className="text-xs font-bold text-slate-900">{formatCurrency(Number(value))}</span>
        </div>
      ))}
    </div>
  );
}

function AccountingPreview({
  customerName,
  calculation,
}: {
  customerName: string;
  calculation: InvoiceCalculations;
}) {
  const partyName = customerName.trim() || "Customer";
  const entries = [
    [`${partyName} A/c Dr`, calculation.finalInvoiceValue],
    ["To Sales A/c", calculation.totalTaxableValue],
    calculation.outputGstPayable > 0 ? ["To Output GST A/c", calculation.outputGstPayable] : null,
    calculation.shippingCharges > 0 ? ["To Shipping Charges A/c", calculation.shippingCharges] : null,
    calculation.invoiceDiscount > 0 ? ["Discount Allowed A/c Dr", calculation.invoiceDiscount] : null,
    calculation.roundOff !== 0 ? [calculation.roundOff > 0 ? "To Round Off A/c" : "Round Off A/c Dr", Math.abs(calculation.roundOff)] : null,
  ].filter((row): row is [string, number] => Boolean(row));

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100">
      {entries.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3 border-b border-white/10 py-1.5 last:border-0">
          <span>{label}</span>
          <span className="font-semibold">{formatCurrency(value)}</span>
        </div>
      ))}
    </div>
  );
}

function DataTable<T extends { id: string }>({
  title,
  rows,
  columns,
  filters,
  emptyMessage,
  onExport,
}: {
  title: string;
  rows: T[];
  columns: TableColumn<T>[];
  filters?: FilterOption<T>[];
  emptyMessage: string;
  onExport?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filterKey, setFilterKey] = useState("all");
  const [page, setPage] = useState(1);
  const pageSize = 4;

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const selectedFilter = filters?.find((filter) => filter.key === filterKey);
    return rows.filter((row) => {
      const matchesSearch = !normalizedQuery || rowText(row).toLowerCase().includes(normalizedQuery);
      const matchesFilter = !selectedFilter || selectedFilter.matches(row);
      return matchesSearch && matchesFilter;
    });
  }, [filterKey, filters, query, rows]);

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

  return (
    <div>
      <div className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center">
        <div className="relative md:w-72">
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
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200 md:w-48"
          >
            <option value="all">All records</option>
            {filters.map((filter) => (
              <option key={filter.key} value={filter.key}>
                {filter.label}
              </option>
            ))}
          </select>
        ) : null}
        <div className="flex gap-2 md:ml-auto">
          <ActionButton icon={Download} label="Export" onClick={onExport} />
        </div>
      </div>

      {pageRows.length === 0 ? (
        <EmptyState message={emptyMessage} />
      ) : (
        <>
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="min-w-[1180px] w-full text-xs">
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

const statusFilters: FilterOption<SalesInvoice>[] = [
  { key: "paid", label: "Paid", matches: (row) => row.paymentStatus === "Paid" },
  { key: "draft", label: "Draft", matches: (row) => row.paymentStatus === "Draft" },
  { key: "submitted", label: "Submitted", matches: (row) => row.paymentStatus === "Submitted" },
];

const receivableFilters: FilterOption<ReceivableRow>[] = [
  { key: "paid", label: "Paid", matches: (row) => row.status === "Paid" },
  { key: "draft", label: "Draft", matches: (row) => row.status === "Draft" },
  { key: "submitted", label: "Submitted", matches: (row) => row.status === "Submitted" },
];

export default function BooksSalesPage() {
  const toast = useToast();
  const { user } = useAuth();
  const [activeDialog, setActiveDialog] = useState<"invoice" | "credit-note" | "view-invoice" | "view-credit-note" | "sales-report" | null>(null);
  const [invoiceRows, setInvoiceRows] = useState<SalesInvoice[]>(invoices);
  const [invoiceLoading, setInvoiceLoading] = useState(true);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [savingInvoice, setSavingInvoice] = useState(false);
  const [creditNoteRows, setCreditNoteRows] = useState<CreditNote[]>(creditNotes);
  const [creditNoteLoading, setCreditNoteLoading] = useState(true);
  const [creditNoteError, setCreditNoteError] = useState<string | null>(null);
  const [savingCreditNote, setSavingCreditNote] = useState(false);
  const [customerMasters, setCustomerMasters] = useState<CustomerMaster[]>([]);
  const [customerMasterLoading, setCustomerMasterLoading] = useState(false);
  const [customerMasterError, setCustomerMasterError] = useState<string | null>(null);
  const [invoiceForm, setInvoiceForm] = useState<InvoiceFormState>(emptyInvoiceForm);
  const [creditNoteForm, setCreditNoteForm] = useState<CreditNoteFormState>(emptyCreditNoteForm);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [selectedCreditNoteId, setSelectedCreditNoteId] = useState<string | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<SalesReportKey>("sales-register");

  const dispatchFromOptions = useMemo(() => readDispatchFromOptions(), [activeDialog, invoiceRows.length]);
  const invoiceSeriesMasters = useMemo(() => readInvoiceSeriesOptions(), [activeDialog, invoiceRows.length]);
  const salesPersonOptions = useMemo(() => readSalesPersonOptions(), [activeDialog, invoiceRows.length]);
  const invoiceCalculation = useMemo(() => calculateInvoice(invoiceForm), [invoiceForm]);
  const hasInvoiceItemCalculation = useMemo(
    () => invoiceForm.items.some((item) => getItemGrossValue(item) > 0 || getItemDiscountValue(item) > 0),
    [invoiceForm.items]
  );
  const selectedCustomer = useMemo(
    () =>
      customerMasters.find((customer) => customer.id === invoiceForm.customerMasterId)
      || findCustomerByInput(customerMasters, invoiceForm.customerName),
    [customerMasters, invoiceForm.customerMasterId, invoiceForm.customerName]
  );
  const customerSelectOptions = useMemo(() => customerOptionLabels(customerMasters), [customerMasters]);
  const billingAddressOptions = selectedCustomer?.billingAddresses || [];
  const shippingAddressOptions = selectedCustomer?.shippingAddresses || [];
  const currentUserName = String(user?.full_name || user?.username || "").trim();
  const canSelectSalesDoneBy = String(user?.role || "").toLowerCase().includes("admin");

  const customerRows = useMemo(() => deriveCustomers(invoiceRows), [invoiceRows]);
  const gstSummaryRows = useMemo(() => deriveGstRows(invoiceRows), [invoiceRows]);
  const receivableRows = useMemo(() => deriveReceivables(invoiceRows), [invoiceRows]);
  const selectedInvoice = useMemo(
    () => invoiceRows.find((row) => row.id === selectedInvoiceId) || null,
    [invoiceRows, selectedInvoiceId]
  );
  const selectedCreditNote = useMemo(
    () => creditNoteRows.find((row) => row.id === selectedCreditNoteId) || null,
    [creditNoteRows, selectedCreditNoteId]
  );
  const selectedReport = useMemo(
    () => reports.find((report) => report.key === selectedReportKey) || reports[0],
    [selectedReportKey]
  );
  const accountingPreviewInvoice = selectedInvoice || invoiceRows[0] || null;
  const accountingPreviewCalculation = useMemo(
    () => (accountingPreviewInvoice ? calculationFromInvoice(accountingPreviewInvoice) : null),
    [accountingPreviewInvoice]
  );

  const totals = useMemo(() => {
    const totalSales = invoiceRows.reduce((sum, row) => sum + row.totalInvoiceValue, 0);
    const taxableValue = invoiceRows.reduce((sum, row) => sum + row.taxableValue, 0);
    const outputGst = gstSummaryRows.reduce((sum, row) => sum + row.outputGstPayable, 0);
    const totalReceivables = receivableRows.reduce((sum, row) => sum + row.balanceReceivable, 0);
    const amountReceived = receivableRows.reduce((sum, row) => sum + row.amountReceived, 0);
    const creditNoteValue = creditNoteRows.reduce((sum, row) => sum + row.totalCreditNoteValue, 0);
    const overdueCustomers = new Set(receivableRows.filter((row) => row.status === "Overdue").map((row) => row.customerName)).size;
    return { totalSales, taxableValue, outputGst, totalReceivables, amountReceived, creditNoteValue, overdueCustomers };
  }, [creditNoteRows, gstSummaryRows, invoiceRows, receivableRows]);

  const reportPreview = useMemo<SalesReportPreview>(() => {
    if (selectedReport.key === "customer-wise-sales") {
      return {
        ...selectedReport,
        headers: ["Customer Name", "GSTIN", "State", "Invoice Count", "Total Sales Value", "Outstanding Amount"],
        rows: customerRows.map((row) => [
          row.customerName,
          row.gstin,
          row.state,
          String(row.invoiceCount),
          formatCurrency(row.totalSalesValue),
          formatCurrency(row.outstandingAmount),
        ]),
        emptyMessage: "No customer-wise sales are available yet.",
      };
    }

    if (selectedReport.key === "gst-sales-summary") {
      return {
        ...selectedReport,
        headers: ["Classification", "GST Rate-wise Summary", "Taxable Value", "CGST", "SGST", "IGST", "Output GST Payable"],
        rows: gstSummaryRows.map((row) => [
          row.classification,
          row.rateWiseSummary,
          formatCurrency(row.taxableValue),
          formatCurrency(row.cgst),
          formatCurrency(row.sgst),
          formatCurrency(row.igst),
          formatCurrency(row.outputGstPayable),
        ]),
        emptyMessage: "No GST sales summary is available yet.",
      };
    }

    if (selectedReport.key === "outstanding-receivables") {
      return {
        ...selectedReport,
        headers: ["Customer Name", "Invoice Number", "Invoice Amount", "Amount Received", "Balance Receivable", "Due Date", "Ageing Days", "Status"],
        rows: receivableRows.map((row) => [
          row.customerName,
          row.invoiceNumber,
          formatCurrency(row.invoiceAmount),
          formatCurrency(row.amountReceived),
          formatCurrency(row.balanceReceivable),
          row.dueDate,
          `${row.ageingDays} days`,
          row.status,
        ]),
        emptyMessage: "No outstanding receivables are available yet.",
      };
    }

    if (selectedReport.key === "monthly-sales-report") {
      const creditNotesByMonth = new Map<string, number>();
      for (const row of creditNoteRows) {
        const key = monthKey(row.creditNoteDate);
        creditNotesByMonth.set(key, (creditNotesByMonth.get(key) || 0) + row.totalCreditNoteValue);
      }
      const months = new Map<string, { sales: number; taxable: number; outputGst: number; received: number; receivable: number; invoiceCount: number; creditNotes: number }>();
      for (const row of invoiceRows) {
        const key = monthKey(row.invoiceDate);
        const current = months.get(key) || { sales: 0, taxable: 0, outputGst: 0, received: 0, receivable: 0, invoiceCount: 0, creditNotes: 0 };
        const amountReceived = row.amountReceived ?? (row.paymentStatus === "Paid" ? row.totalInvoiceValue : 0);
        current.sales += row.totalInvoiceValue;
        current.taxable += row.taxableValue;
        current.outputGst += row.cgst + row.sgst + row.igst;
        current.received += amountReceived;
        current.receivable += row.balanceReceivable ?? Math.max(0, row.totalInvoiceValue - amountReceived);
        current.invoiceCount += 1;
        months.set(key, current);
      }
      for (const [key, value] of creditNotesByMonth.entries()) {
        const current = months.get(key) || { sales: 0, taxable: 0, outputGst: 0, received: 0, receivable: 0, invoiceCount: 0, creditNotes: 0 };
        current.creditNotes = value;
        months.set(key, current);
      }
      return {
        ...selectedReport,
        headers: ["Month", "Invoice Count", "Total Sales", "Taxable Value", "Output GST", "Amount Received", "Receivables", "Credit Notes"],
        rows: Array.from(months.entries())
          .sort(([a], [b]) => b.localeCompare(a))
          .map(([key, row]) => [
            monthLabel(key),
            String(row.invoiceCount),
            formatCurrency(row.sales),
            formatCurrency(row.taxable),
            formatCurrency(row.outputGst),
            formatCurrency(row.received),
            formatCurrency(row.receivable),
            formatCurrency(row.creditNotes),
          ]),
        emptyMessage: "No monthly sales activity is available yet.",
      };
    }

    return {
      ...selectedReport,
      headers: ["Invoice Number", "Invoice Date", "Customer Name", "Customer GSTIN", "Taxable Value", "GST Rate", "Output GST", "Total Invoice Value", "Payment Status"],
      rows: invoiceRows.map((row) => [
        row.invoiceNumber,
        formatDateForTable(row.invoiceDate),
        row.customerName,
        row.customerGstin,
        formatCurrency(row.taxableValue),
        row.gstRate,
        formatCurrency(row.cgst + row.sgst + row.igst),
        formatCurrency(row.totalInvoiceValue),
        row.paymentStatus,
      ]),
      emptyMessage: "No sales invoices are available yet.",
    };
  }, [creditNoteRows, customerRows, gstSummaryRows, invoiceRows, receivableRows, selectedReport]);

  useEffect(() => {
    let isActive = true;

    async function loadKycCustomers() {
      const scope = getBooksApiScope();
      if (!scope.company_id) {
        setCustomerMasters([]);
        setCustomerMasterError(null);
        setCustomerMasterLoading(false);
        return;
      }

      setCustomerMasterLoading(true);
      setCustomerMasterError(null);
      try {
        const response = await api.get<KycPartyApiRow[]>("/kyc/parties", {
          params: { entity_id: scope.company_id, party_type: "customer" },
        });
        if (!isActive) return;
        setCustomerMasters(normalizeKycCustomers(response.data));
      } catch (error) {
        if (!isActive) return;
        setCustomerMasters([]);
        setCustomerMasterError(apiErrorMessage(error, "Unable to load KYC customers."));
      } finally {
        if (isActive) {
          setCustomerMasterLoading(false);
        }
      }
    }

    void loadKycCustomers();
    const reload = () => void loadKycCustomers();
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener("storage", reload);
    window.addEventListener("focus", reload);
    return () => {
      isActive = false;
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener("storage", reload);
      window.removeEventListener("focus", reload);
    };
  }, []);

  useEffect(() => {
    if (activeDialog !== "invoice" || editingInvoiceId || !selectedCustomer) return;

    setInvoiceForm((current) => {
      const customer =
        customerMasters.find((item) => item.id === current.customerMasterId)
        || findCustomerByInput(customerMasters, current.customerName);
      if (!customer) return current;
      const next = invoiceFormWithCustomer(current, customer);
      return hasSameCustomerAutofill(current, next) ? current : next;
    });
  }, [activeDialog, customerMasters, editingInvoiceId, selectedCustomer]);

  useEffect(() => {
    let isActive = true;

    async function loadSalesInvoices(showToast = false) {
      setInvoiceLoading(true);
      setInvoiceError(null);
      try {
        const response = await api.get<BooksSalesInvoiceApiRow[]>("/books/sales-invoices", {
          params: getBooksApiParams(),
        });
        if (!isActive) return;
        const rows = Array.isArray(response.data) ? response.data.map(invoiceFromApi) : [];
        setInvoiceRows(rows);
        setSelectedInvoiceId((current) => (current && rows.some((row) => row.id === current) ? current : null));
      } catch (error) {
        if (!isActive) return;
        const message = apiErrorMessage(error, "Unable to load sales invoices from the database.");
        setInvoiceRows([]);
        setInvoiceError(message);
        if (showToast) {
          toast.error(message);
        }
      } finally {
        if (isActive) {
          setInvoiceLoading(false);
        }
      }
    }

    void loadSalesInvoices(true);
    const reload = () => void loadSalesInvoices();
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("storage", reload);
    window.addEventListener("focus", reload);
    return () => {
      isActive = false;
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("storage", reload);
      window.removeEventListener("focus", reload);
    };
  }, [toast]);

  useEffect(() => {
    let isActive = true;

    async function loadCreditNotes(showToast = false) {
      setCreditNoteLoading(true);
      setCreditNoteError(null);
      try {
        const response = await api.get<BooksCreditNoteApiRow[]>("/books/credit-notes", {
          params: getBooksApiParams(),
        });
        if (!isActive) return;
        const rows = Array.isArray(response.data) ? response.data.map(creditNoteFromApi) : [];
        setCreditNoteRows(rows);
        setSelectedCreditNoteId((current) => (current && rows.some((row) => row.id === current) ? current : null));
      } catch (error) {
        if (!isActive) return;
        const message = apiErrorMessage(error, "Unable to load credit notes from the database.");
        setCreditNoteRows([]);
        setCreditNoteError(message);
        if (showToast) {
          toast.error(message);
        }
      } finally {
        if (isActive) {
          setCreditNoteLoading(false);
        }
      }
    }

    void loadCreditNotes(true);
    const reload = () => void loadCreditNotes();
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("storage", reload);
    window.addEventListener("focus", reload);
    return () => {
      isActive = false;
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("storage", reload);
      window.removeEventListener("focus", reload);
    };
  }, [toast]);

  function showNoInvoice(message = "No sales invoice is available yet.") {
    toast.info(message);
  }

  function showNoCreditNote(message = "No credit note is available yet.") {
    toast.info(message);
  }

  function exportSalesInvoices() {
    downloadCsv("sales-invoices.csv", [
      "Invoice Number",
      "Invoice Date",
      "Customer Name",
      "Customer GSTIN",
      "Customer Address",
      "Item/Service Description",
      "Taxable Value",
      "GST Rate",
      "CGST",
      "SGST",
      "IGST",
      "Total Invoice Value",
      "Payment Status",
      "Remarks",
    ], invoiceRows.map((row) => [
      row.invoiceNumber,
      row.invoiceDate,
      row.customerName,
      row.customerGstin,
      row.customerAddress,
      row.description,
      String(row.taxableValue),
      row.gstRate,
      String(row.cgst),
      String(row.sgst),
      String(row.igst),
      String(row.totalInvoiceValue),
      row.paymentStatus,
      row.remarks,
    ]));
    toast.success(invoiceRows.length ? "Sales invoices exported." : "Sales invoice export template downloaded.");
  }

  function exportCreditNotes() {
    downloadCsv("sales-credit-notes.csv", [
      "Credit Note Number",
      "Credit Note Date",
      "Original Invoice Number",
      "Customer Name",
      "Reason",
      "Taxable Value Reduction",
      "GST Reduction",
      "Total Credit Note Value",
    ], creditNoteRows.map((row) => [
      row.creditNoteNumber,
      row.creditNoteDate,
      row.originalInvoiceNumber,
      row.customerName,
      row.reason,
      String(row.taxableValueReduction),
      String(row.gstReduction),
      String(row.totalCreditNoteValue),
    ]));
    toast.success("Credit note export template downloaded.");
  }

  function exportCustomers() {
    downloadCsv("sales-customers.csv", [
      "Customer Name",
      "GSTIN",
      "Billing Address",
      "State",
      "Contact Number",
      "Email",
      "Invoice Count",
      "Total Sales Value",
      "Outstanding Amount",
    ], customerRows.map((row) => [
      row.customerName,
      row.gstin,
      row.billingAddress,
      row.state,
      row.contactNumber,
      row.email,
      String(row.invoiceCount),
      String(row.totalSalesValue),
      String(row.outstandingAmount),
    ]));
    toast.success(customerRows.length ? "Customer details exported." : "Customer details export template downloaded.");
  }

  function exportReceivables() {
    downloadCsv("sales-receivables.csv", [
      "Customer Name",
      "Invoice Number",
      "Invoice Amount",
      "Amount Received",
      "Balance Receivable",
      "Due Date",
      "Ageing Days",
      "Status",
    ], receivableRows.map((row) => [
      row.customerName,
      row.invoiceNumber,
      String(row.invoiceAmount),
      String(row.amountReceived),
      String(row.balanceReceivable),
      row.dueDate,
      String(row.ageingDays),
      row.status,
    ]));
    toast.success(receivableRows.length ? "Receivables exported." : "Receivables export template downloaded.");
  }

  function freshInvoiceForm(): InvoiceFormState {
    const defaultSeries = invoiceSeriesMasters.find((series) => series.id !== "manual") || invoiceSeriesMasters[0] || manualInvoiceSeriesOption;
    const generatedNumber = invoiceSeriesNextNumber(defaultSeries, invoiceRows);
    const runningPart = generatedNumber
      ? generatedNumber.slice(defaultSeries.prefix.length, defaultSeries.suffix ? -defaultSeries.suffix.length : undefined)
      : "";
    const defaultDispatch = dispatchFromOptions[0];
    return {
      ...emptyInvoiceForm,
      invoiceDate: new Date().toISOString().slice(0, 10),
      invoiceSeriesId: defaultSeries.id,
      invoicePrefix: defaultSeries.prefix,
      invoiceRunningNumber: runningPart || (defaultSeries.id === "manual" ? "" : String(defaultSeries.runningNumber)),
      invoiceNumberEditable: defaultSeries.editable,
      invoiceNumber: generatedNumber,
      dispatchFromId: defaultDispatch?.id || "",
      dispatchFromName: defaultDispatch?.name || "",
      dispatchFromAddress: defaultDispatch?.address || "",
      dispatchFromGstin: defaultDispatch?.gstin || "",
      dispatchFromState: defaultDispatch?.state || "",
      dispatchFromStateCode: defaultDispatch?.stateCode || "",
      dispatchFromContact: defaultDispatch?.contact || "",
      salesDoneBy: currentUserName,
      items: [newInvoiceItem()],
      attachments: [],
    };
  }

  function updateInvoiceForm<K extends keyof InvoiceFormState>(key: K, value: InvoiceFormState[K]) {
    setInvoiceForm((current) => ({ ...current, [key]: value }));
  }

  function applyInvoiceDate(value: string) {
    setInvoiceForm((current) => ({
      ...current,
      invoiceDate: value,
      dueDate: addDaysToDate(value, Number(current.creditPeriod)) || current.dueDate,
    }));
  }

  function applyCreditPeriod(value: string) {
    setInvoiceForm((current) => ({
      ...current,
      creditPeriod: value,
      dueDate: addDaysToDate(current.invoiceDate, Number(value)) || current.dueDate,
    }));
  }

  function applyCustomerSelection(value: string) {
    const customer = findCustomerByInput(customerMasters, value);
    if (!customer) {
      setInvoiceForm((current) => ({
        ...current,
        customerMasterId: "",
        customerName: value,
        customerGstin: "",
        customerContactNumber: "",
        customerEmail: "",
        customerAddress: "",
        billingAddressId: "",
        billingAddress: "",
        shippingAddressId: "",
        shippingAddress: "",
        sameAsBilling: false,
      }));
      return;
    }
    setInvoiceForm((current) => invoiceFormWithCustomer(current, customer));
  }

  function applyBillingAddress(addressId: string) {
    const address = billingAddressOptions.find((item) => item.id === addressId) || null;
    setInvoiceForm((current) => ({
      ...current,
      billingAddressId: addressId,
      billingAddress: addressToText(address),
      customerAddress: addressToText(address) || current.customerAddress,
      shippingAddressId: current.sameAsBilling ? addressId : current.shippingAddressId,
      shippingAddress: current.sameAsBilling ? addressToText(address) : current.shippingAddress,
    }));
  }

  function applyShippingAddress(addressId: string) {
    const address = shippingAddressOptions.find((item) => item.id === addressId) || null;
    setInvoiceForm((current) => ({
      ...current,
      shippingAddressId: addressId,
      shippingAddress: addressToText(address),
      sameAsBilling: false,
    }));
  }

  function applySameAsBilling(checked: boolean) {
    setInvoiceForm((current) => ({
      ...current,
      sameAsBilling: checked,
      shippingAddressId: checked ? current.billingAddressId : current.shippingAddressId,
      shippingAddress: checked ? current.billingAddress : current.shippingAddress,
    }));
  }

  function applyDispatchFrom(value: string) {
    const option = dispatchFromOptions.find((item) => item.id === value);
    setInvoiceForm((current) => ({
      ...current,
      dispatchFromId: value,
      dispatchFromName: option?.name || "",
      dispatchFromAddress: option?.address || "",
      dispatchFromGstin: option?.gstin || "",
      dispatchFromState: option?.state || "",
      dispatchFromStateCode: option?.stateCode || "",
      dispatchFromContact: option?.contact || "",
    }));
  }

  function applyInvoiceSeries(seriesId: string) {
    const series = invoiceSeriesMasters.find((item) => item.id === seriesId);
    if (!series) {
      updateInvoiceForm("invoiceSeriesId", "");
      return;
    }
    const generatedNumber = invoiceSeriesNextNumber(series, invoiceRows);
    const runningPart = generatedNumber
      ? generatedNumber.slice(series.prefix.length, series.suffix ? -series.suffix.length : undefined)
      : "";
    setInvoiceForm((current) => ({
      ...current,
      invoiceSeriesId: series.id,
      invoicePrefix: series.prefix,
      invoiceRunningNumber: runningPart || (series.id === "manual" ? "" : String(series.runningNumber)),
      invoiceNumberEditable: series.editable,
      invoiceNumber: generatedNumber || current.invoiceNumber,
    }));
  }

  function applySalesPerson(value: string) {
    const selected = salesPersonOptions.find((item) => item.id === value);
    setInvoiceForm((current) => ({
      ...current,
      salesPersonId: value,
      salesPersonName: salesPersonDisplay(selected),
    }));
  }

  function updateInvoiceItem(id: string, key: keyof InvoiceItem, value: string) {
    setInvoiceForm((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, [key]: value } : item)),
    }));
  }

  function addInvoiceItem() {
    setInvoiceForm((current) => ({ ...current, items: [...current.items, newInvoiceItem()] }));
  }

  function removeInvoiceItem(id: string) {
    setInvoiceForm((current) => ({
      ...current,
      items: current.items.length > 1 ? current.items.filter((item) => item.id !== id) : [newInvoiceItem()],
    }));
  }

  function attachInvoiceFiles(files: FileList | null) {
    if (!files?.length) return;
    const nextAttachments = Array.from(files).map((file) => ({
      id: createClientId("attachment"),
      name: file.name,
      size: file.size,
      type: file.type,
      file,
    }));
    setInvoiceForm((current) => ({ ...current, attachments: [...current.attachments, ...nextAttachments] }));
  }

  function removeInvoiceAttachment(id: string) {
    setInvoiceForm((current) => ({ ...current, attachments: current.attachments.filter((attachment) => attachment.id !== id) }));
  }

  function previewAttachment(attachment: InvoiceAttachment) {
    if (!attachment.file) {
      toast.error("Preview is available only for newly attached files.");
      return;
    }
    const url = URL.createObjectURL(attachment.file);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  function saveInvoiceDraft() {
    const serializableDraft = {
      ...invoiceForm,
      attachments: invoiceForm.attachments.map(({ file: _file, ...rest }) => rest),
    };
    localStorage.setItem("books_sales_invoice_draft", JSON.stringify(serializableDraft));
    toast.success("Sales invoice draft saved.");
  }

  function buildInvoicePreviewRows() {
    const calculation = calculateInvoice(invoiceForm);
    return [
      ["Invoice Number", invoiceForm.invoiceNumber || "-"],
      ["Invoice Date", invoiceForm.invoiceDate || "-"],
      ["Customer", invoiceForm.customerName || "-"],
      ["Dispatch From", invoiceForm.dispatchFromName || "-"],
      ["Billing Address", invoiceForm.billingAddress || invoiceForm.customerAddress || "-"],
      ["Shipping Address", invoiceForm.shippingAddress || invoiceForm.billingAddress || "-"],
      ["Grand Total", formatCurrency(calculation.finalInvoiceValue)],
      ["Balance Receivable", formatCurrency(calculation.balanceReceivable)],
    ];
  }

  function previewInvoice() {
    const rows = buildInvoicePreviewRows();
    const preview = window.open("", "_blank", "noopener,noreferrer,width=900,height=700");
    if (!preview) {
      toast.error("Unable to open invoice preview. Please allow pop-ups and try again.");
      return;
    }
    preview.document.write(`
      <html>
        <head><title>Invoice Preview</title></head>
        <body style="font-family: Arial, sans-serif; padding: 24px; color: #0f172a;">
          <h1 style="font-size: 22px; margin: 0 0 16px;">Sales Invoice Preview</h1>
          <table style="border-collapse: collapse; width: 100%; font-size: 13px;">
            ${rows.map(([label, value]) => `<tr><td style="border:1px solid #e2e8f0;padding:8px;font-weight:700;background:#f8fafc;width:220px;">${label}</td><td style="border:1px solid #e2e8f0;padding:8px;">${value}</td></tr>`).join("")}
          </table>
        </body>
      </html>
    `);
    preview.document.close();
  }

  function downloadCurrentInvoice() {
    downloadCsv("sales-invoice-preview.csv", ["Field", "Value"], buildInvoicePreviewRows());
    toast.success("Invoice preview downloaded.");
  }

  function updateCreditNoteForm(key: keyof CreditNoteFormState, value: string) {
    setCreditNoteForm((current) => ({ ...current, [key]: value }));
  }

  function formFromInvoice(row: SalesInvoice): InvoiceFormState {
    const base = freshInvoiceForm();
    const record = row as unknown as Record<string, unknown>;
    const invoiceNumber = readStringField(record, ["invoiceNumber", "invoice_number"]) || row.invoiceNumber;
    const invoiceDate = readStringField(record, ["invoiceDate", "invoice_date"]) || row.invoiceDate;
    const customerName = readStringField(record, ["customerName", "customer_name", "partyName", "party_name"]) || row.customerName;
    const customerGstin = readStringField(record, ["customerGstin", "customer_gstin", "partyGstin", "party_gstin", "gstin"]) || row.customerGstin;
    const customerAddress = readStringField(record, ["customerAddress", "customer_address", "billingAddress", "billing_address", "address"]) || row.customerAddress;
    const billingAddress = readStringField(record, ["billingAddress", "billing_address"]) || row.billingAddress || customerAddress;
    const shippingAddress = readStringField(record, ["shippingAddress", "shipping_address"]) || row.shippingAddress || billingAddress || customerAddress;
    const description = readStringField(record, ["description", "itemDescription", "item_description", "particulars"]) || row.description;
    const gstRate = readStringField(record, ["gstRate", "gst_rate", "taxRate", "tax_rate"]) || row.gstRate;
    const taxableValue = readNumberField(record, ["taxableValue", "taxable_value"], row.taxableValue);
    const cgst = readNumberField(record, ["cgst"], row.cgst);
    const sgst = readNumberField(record, ["sgst"], row.sgst);
    const igst = readNumberField(record, ["igst"], row.igst);
    const totalInvoiceValue = readNumberField(record, ["totalInvoiceValue", "total_invoice_value"], row.totalInvoiceValue);
    return {
      ...base,
      invoiceNumber,
      invoiceDate,
      invoiceSeriesId: "",
      customerName,
      customerGstin,
      customerContactNumber: row.customerContactNumber || "",
      customerEmail: row.customerEmail || "",
      customerAddress,
      billingAddress,
      shippingAddress,
      dispatchFromName: row.dispatchFromName || base.dispatchFromName,
      dispatchFromAddress: row.dispatchFromAddress || base.dispatchFromAddress,
      dispatchFromGstin: row.dispatchFromGstin || base.dispatchFromGstin,
      dispatchFromState: row.dispatchFromState || base.dispatchFromState,
      dispatchFromStateCode: row.dispatchFromStateCode || base.dispatchFromStateCode,
      dispatchFromContact: row.dispatchFromContact || base.dispatchFromContact,
      orderNumber: row.orderNumber || "",
      salesPersonName: row.salesPerson || "",
      salesDoneBy: row.salesDoneBy || base.salesDoneBy,
      description,
      taxableValue: String(taxableValue),
      gstRate,
      cgst: String(cgst),
      sgst: String(sgst),
      igst: String(igst),
      subtotal: String(taxableValue),
      totalInvoiceValue: String(totalInvoiceValue),
      paymentStatus: row.paymentStatus,
      amountReceived: String(row.amountReceived || 0),
      balanceReceivable: String(row.balanceReceivable || 0),
      dueDate: row.dueDate || "",
      creditPeriod: row.creditPeriod ? String(row.creditPeriod) : "",
      receivableStatus: row.paymentStatus,
      items: row.invoiceItems?.length
        ? row.invoiceItems.map((item) => ({
            id: item.id || createClientId("item"),
            itemName: item.itemName,
            description: item.description,
            hsnSac: item.hsnSac,
            quantity: String(item.quantity || 1),
            unit: item.unit || "Nos",
            rate: String(item.rate || item.taxableValue || ""),
            discount: item.discount ? String(item.discount) : "",
            gstRate: item.gstRate || row.gstRate,
          }))
        : [
            {
              ...newInvoiceItem(),
              itemName: description || "Sales Item",
              description,
              quantity: "1",
              rate: String(taxableValue),
              gstRate,
            },
          ],
      remarks: row.remarks,
    };
  }

  function openInvoiceDialog() {
    setInvoiceForm(freshInvoiceForm());
    setEditingInvoiceId(null);
    setActiveDialog("invoice");
  }

  function closeInvoiceDialog() {
    setInvoiceForm(freshInvoiceForm());
    setEditingInvoiceId(null);
    setActiveDialog(null);
  }

  function openViewInvoice(row?: SalesInvoice) {
    const target = row || invoiceRows[0];
    if (!target) {
      showNoInvoice("No sales invoice is available to view yet.");
      return;
    }
    setSelectedInvoiceId(target.id);
    setActiveDialog("view-invoice");
  }

  function openEditInvoice(row?: SalesInvoice) {
    const target = row ? invoiceRows.find((item) => String(item.id) === String(row.id)) || row : selectedInvoice || invoiceRows[0];
    if (!target) {
      showNoInvoice("No sales invoice is available to edit yet.");
      return;
    }
    setEditingInvoiceId(target.id);
    setSelectedInvoiceId(target.id);
    setInvoiceForm(formFromInvoice(target));
    setActiveDialog("invoice");
  }

  function openCreditNoteDialog() {
    setCreditNoteForm(emptyCreditNoteForm);
    setActiveDialog("credit-note");
  }

  function closeCreditNoteDialog() {
    setCreditNoteForm(emptyCreditNoteForm);
    setActiveDialog(null);
  }

  function openViewCreditNote(row?: CreditNote) {
    const target = row || creditNoteRows[0];
    if (!target) {
      showNoCreditNote("No credit note is available to view yet.");
      return;
    }
    setSelectedCreditNoteId(target.id);
    setActiveDialog("view-credit-note");
  }

  async function submitSalesInvoice() {
    const calculation = calculateInvoice(invoiceForm);
    const legacyTaxableValue = toNumber(invoiceForm.taxableValue) || calculation.subtotal;
    const taxableValue = calculation.totalTaxableValue || legacyTaxableValue;
    const cgst = calculation.cgst || toNumber(invoiceForm.cgst);
    const sgst = calculation.sgst || toNumber(invoiceForm.sgst);
    const igst = calculation.igst || toNumber(invoiceForm.igst);
    const totalInvoiceValue = calculation.finalInvoiceValue || toNumber(invoiceForm.totalInvoiceValue);
    const invoiceNumber = invoiceForm.invoiceNumber.trim();
    const editingInvoice = editingInvoiceId ? invoiceRows.find((row) => row.id === editingInvoiceId) || null : null;
    const scope = getBooksApiScope();
    const companyId = editingInvoice ? editingInvoice.companyId : scope.company_id;
    const entityBookId = editingInvoice ? editingInvoice.entityBookId : scope.entity_book_id;
    const dispatchFromName = invoiceForm.dispatchFromName.trim() || dispatchFromOptions[0]?.name || "";
    const dispatchFromAddress = invoiceForm.dispatchFromAddress.trim() || dispatchFromOptions[0]?.address || "";
    const billingAddress = invoiceForm.billingAddress.trim() || invoiceForm.customerAddress.trim();
    const shippingAddress = invoiceForm.sameAsBilling ? billingAddress : invoiceForm.shippingAddress.trim() || billingAddress;
    const meaningfulItems = invoiceForm.items.filter((item) => item.itemName.trim() || item.description.trim() || toNumber(item.rate) > 0);
    const hasInvoiceItem = meaningfulItems.length > 0 || Boolean(invoiceForm.description.trim() && legacyTaxableValue > 0);

    if (!invoiceNumber || !invoiceForm.invoiceDate || !invoiceForm.customerName.trim()) {
      toast.error("Invoice number, invoice date, and customer name are required.");
      return;
    }
    if (!dispatchFromName || !dispatchFromAddress) {
      toast.error("Dispatch From - Our Address is required.");
      return;
    }
    if (!billingAddress || !shippingAddress) {
      toast.error("Billing address and shipping address are required.");
      return;
    }
    if (!hasInvoiceItem) {
      toast.error("Add at least one invoice item.");
      return;
    }
    if (taxableValue <= 0 || totalInvoiceValue <= 0) {
      toast.error("Taxable value and total invoice value must be greater than zero.");
      return;
    }
    if (
      invoiceRows.some(
        (row) =>
          row.id !== editingInvoiceId &&
          row.companyId === companyId &&
          row.entityBookId === entityBookId &&
          row.invoiceNumber.toLowerCase() === invoiceNumber.toLowerCase()
      )
    ) {
      toast.error("Invoice number already exists.");
      return;
    }

    const payload = {
      company_id: companyId,
      entity_book_id: entityBookId,
      invoice_number: invoiceNumber,
      invoice_date: invoiceForm.invoiceDate,
      customer_name: invoiceForm.customerName.trim(),
      customer_gstin: invoiceForm.customerGstin.trim() || null,
      customer_address: billingAddress || null,
      description:
        meaningfulItems.map((item) => item.description.trim() || item.itemName.trim()).filter(Boolean).join("; ")
        || invoiceForm.description.trim()
        || null,
      taxable_value: taxableValue,
      gst_rate: meaningfulItems[0]?.gstRate?.trim() || invoiceForm.gstRate.trim() || null,
      cgst,
      sgst,
      igst,
      total_invoice_value: totalInvoiceValue,
      payment_status: apiPaymentStatus(invoiceForm.paymentStatus),
      remarks: invoiceForm.remarks.trim() || null,
    };

    setSavingInvoice(true);
    try {
      const response = editingInvoiceId
        ? await api.put<BooksSalesInvoiceApiRow>(`/books/sales-invoices/${editingInvoiceId}`, payload)
        : await api.post<BooksSalesInvoiceApiRow>("/books/sales-invoices", payload);
      const savedInvoice = invoiceFromApi(response.data);
      const enrichedInvoice: SalesInvoice = {
        ...savedInvoice,
        paymentStatus: invoiceForm.paymentStatus,
        customerContactNumber: invoiceForm.customerContactNumber.trim(),
        customerEmail: invoiceForm.customerEmail.trim(),
        orderNumber: invoiceForm.orderNumber.trim(),
        dispatchFromName,
        dispatchFromAddress,
        dispatchFromGstin: invoiceForm.dispatchFromGstin.trim(),
        dispatchFromState: invoiceForm.dispatchFromState.trim(),
        dispatchFromStateCode: invoiceForm.dispatchFromStateCode.trim(),
        dispatchFromContact: invoiceForm.dispatchFromContact.trim(),
        billingAddress,
        shippingAddress,
        salesPerson: invoiceForm.salesPersonName,
        salesDoneBy: invoiceForm.salesDoneBy,
        amountReceived: calculation.amountReceived,
        balanceReceivable: calculation.balanceReceivable,
        dueDate: invoiceForm.dueDate,
        creditPeriod: toNumber(invoiceForm.creditPeriod),
        invoiceItems: meaningfulItems.length ? meaningfulItems.map((item) => invoiceLineFromItem(item, isInterStateInvoice(invoiceForm))) : undefined,
      };
      setInvoiceRows((current) =>
        editingInvoiceId
          ? current.map((row) => (row.id === editingInvoiceId ? enrichedInvoice : row))
          : [enrichedInvoice, ...current]
      );
      setSelectedInvoiceId(enrichedInvoice.id);
      setInvoiceForm(freshInvoiceForm());
      setEditingInvoiceId(null);
      setActiveDialog(null);
      toast.success(editingInvoiceId ? "Sales invoice updated." : "Sales invoice submitted.");
    } catch (error) {
      toast.error(apiErrorMessage(error, editingInvoiceId ? "Unable to update sales invoice." : "Unable to save sales invoice."));
    } finally {
      setSavingInvoice(false);
    }
  }

  async function submitCreditNote() {
    const taxableValueReduction = toNumber(creditNoteForm.taxableValueReduction);
    const gstReduction = toNumber(creditNoteForm.gstReduction);
    const totalCreditNoteValue = toNumber(creditNoteForm.totalCreditNoteValue);
    const creditNoteNumber = creditNoteForm.creditNoteNumber.trim();
    const originalInvoiceNumber = creditNoteForm.originalInvoiceNumber.trim();
    const customerName = creditNoteForm.customerName.trim();
    const scope = getBooksApiScope();

    if (!creditNoteNumber || !creditNoteForm.creditNoteDate || !originalInvoiceNumber || !customerName) {
      toast.error("Credit note number, date, original invoice number, and customer name are required.");
      return;
    }
    if (taxableValueReduction <= 0 || totalCreditNoteValue <= 0) {
      toast.error("Taxable value reduction and total credit note value must be greater than zero.");
      return;
    }
    if (
      creditNoteRows.some(
        (row) =>
          row.companyId === scope.company_id &&
          row.entityBookId === scope.entity_book_id &&
          row.creditNoteNumber.toLowerCase() === creditNoteNumber.toLowerCase()
      )
    ) {
      toast.error("Credit note number already exists.");
      return;
    }

    const payload = {
      company_id: scope.company_id,
      entity_book_id: scope.entity_book_id,
      credit_note_number: creditNoteNumber,
      credit_note_date: creditNoteForm.creditNoteDate,
      original_invoice_number: originalInvoiceNumber,
      customer_name: customerName,
      reason: creditNoteForm.reason.trim() || null,
      taxable_value_reduction: taxableValueReduction,
      gst_reduction: gstReduction,
      total_credit_note_value: totalCreditNoteValue,
    };

    setSavingCreditNote(true);
    try {
      const response = await api.post<BooksCreditNoteApiRow>("/books/credit-notes", payload);
      const savedCreditNote = creditNoteFromApi(response.data);
      setCreditNoteRows((current) => [savedCreditNote, ...current]);
      setSelectedCreditNoteId(savedCreditNote.id);
      setCreditNoteForm(emptyCreditNoteForm);
      setActiveDialog(null);
      toast.success("Credit note submitted.");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Unable to save credit note."));
    } finally {
      setSavingCreditNote(false);
    }
  }

  function openSalesReport(reportKey: SalesReportKey) {
    setSelectedReportKey(reportKey);
    setActiveDialog("sales-report");
  }

  function exportSalesReport(format: "excel" | "pdf", report: SalesReportPreview = reportPreview) {
    if (format === "excel") {
      downloadCsv(`${report.key}.csv`, report.headers, report.rows);
      toast.success(`${report.title} exported.`);
      return;
    }

    if (openPrintableReport(report)) {
      toast.success(`${report.title} opened for PDF export.`);
      return;
    }
    toast.error("Unable to open the report print view. Please allow pop-ups and try again.");
  }

  const invoiceColumns: TableColumn<SalesInvoice>[] = [
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => <span className="font-semibold text-slate-900">{row.invoiceNumber}</span> },
    { key: "invoiceDate", header: "Invoice Date", render: (row) => formatDateForTable(row.invoiceDate) },
    { key: "customerName", header: "Customer Name", render: (row) => row.customerName },
    { key: "customerGstin", header: "Customer GSTIN", render: (row) => row.customerGstin },
    { key: "customerAddress", header: "Customer Address", render: (row) => row.customerAddress },
    { key: "description", header: "Item/Service Description", render: (row) => row.description },
    { key: "taxableValue", header: "Taxable Value", className: "text-right", render: (row) => formatCurrency(row.taxableValue) },
    { key: "gstRate", header: "GST Rate", render: (row) => row.gstRate },
    { key: "cgst", header: "CGST", className: "text-right", render: (row) => formatCurrency(row.cgst) },
    { key: "sgst", header: "SGST", className: "text-right", render: (row) => formatCurrency(row.sgst) },
    { key: "igst", header: "IGST", className: "text-right", render: (row) => formatCurrency(row.igst) },
    { key: "totalInvoiceValue", header: "Total Invoice Value", className: "text-right", render: (row) => <span className="font-semibold text-slate-900">{formatCurrency(row.totalInvoiceValue)}</span> },
    { key: "paymentStatus", header: "Payment Status", render: (row) => <StatusPill status={row.paymentStatus} /> },
    { key: "remarks", header: "Remarks", render: (row) => row.remarks },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          <button
            type="button"
            onClick={() => openViewInvoice(row)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-950 cursor-pointer"
            aria-label={`View invoice ${row.invoiceNumber}`}
            title="View"
          >
            <Eye className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              downloadCsv("sales-invoice-row.csv", [
                "Invoice Number",
                "Invoice Date",
                "Customer Name",
                "Customer GSTIN",
                "Total Invoice Value",
                "Payment Status",
              ], [[row.invoiceNumber, row.invoiceDate, row.customerName, row.customerGstin, String(row.totalInvoiceValue), row.paymentStatus]]);
              toast.success(`${row.invoiceNumber} downloaded.`);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-950 cursor-pointer"
            aria-label={`Download invoice ${row.invoiceNumber}`}
            title="Download"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => openEditInvoice(row)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-950 cursor-pointer"
            aria-label={`Edit invoice ${row.invoiceNumber}`}
            title="Edit"
          >
            <Edit3 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  const customerColumns: TableColumn<CustomerDetail>[] = [
    { key: "customerName", header: "Customer Name", render: (row) => <span className="font-semibold text-slate-900">{row.customerName}</span> },
    { key: "gstin", header: "GSTIN", render: (row) => row.gstin },
    { key: "billingAddress", header: "Billing Address", render: (row) => row.billingAddress },
    { key: "state", header: "State", render: (row) => row.state },
    { key: "contactNumber", header: "Contact Number", render: (row) => row.contactNumber },
    { key: "email", header: "Email", render: (row) => row.email },
    { key: "invoiceCount", header: "Invoice Count", className: "text-right", render: (row) => row.invoiceCount.toLocaleString("en-IN") },
    { key: "totalSalesValue", header: "Total Sales Value", className: "text-right", render: (row) => formatCurrency(row.totalSalesValue) },
    { key: "outstandingAmount", header: "Outstanding Amount", className: "text-right", render: (row) => formatCurrency(row.outstandingAmount) },
  ];

  const receivableColumns: TableColumn<ReceivableRow>[] = [
    { key: "customerName", header: "Customer Name", render: (row) => <span className="font-semibold text-slate-900">{row.customerName}</span> },
    { key: "invoiceNumber", header: "Invoice Number", render: (row) => row.invoiceNumber },
    { key: "invoiceAmount", header: "Invoice Amount", className: "text-right", render: (row) => formatCurrency(row.invoiceAmount) },
    { key: "amountReceived", header: "Amount Received", className: "text-right", render: (row) => formatCurrency(row.amountReceived) },
    { key: "balanceReceivable", header: "Balance Receivable", className: "text-right", render: (row) => <span className="font-semibold text-slate-900">{formatCurrency(row.balanceReceivable)}</span> },
    { key: "dueDate", header: "Due Date", render: (row) => row.dueDate },
    { key: "ageingDays", header: "Ageing Days", className: "text-right", render: (row) => `${row.ageingDays} days` },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} /> },
  ];

  const creditNoteColumns: TableColumn<CreditNote>[] = [
    { key: "creditNoteNumber", header: "Credit Note Number", render: (row) => <span className="font-semibold text-slate-900">{row.creditNoteNumber}</span> },
    { key: "creditNoteDate", header: "Credit Note Date", render: (row) => row.creditNoteDate },
    { key: "originalInvoiceNumber", header: "Original Invoice Number", render: (row) => row.originalInvoiceNumber },
    { key: "customerName", header: "Customer Name", render: (row) => row.customerName },
    { key: "reason", header: "Reason", render: (row) => row.reason },
    { key: "taxableValueReduction", header: "Taxable Value Reduction", className: "text-right", render: (row) => formatCurrency(row.taxableValueReduction) },
    { key: "gstReduction", header: "GST Reduction", className: "text-right", render: (row) => formatCurrency(row.gstReduction) },
    { key: "totalCreditNoteValue", header: "Total Credit Note Value", className: "text-right", render: (row) => <span className="font-semibold text-slate-900">{formatCurrency(row.totalCreditNoteValue)}</span> },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => openViewCreditNote(row)}
            className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            title="View Credit Note"
          >
            <Eye className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              downloadCsv("sales-credit-note-row.csv", [
                "Credit Note Number",
                "Credit Note Date",
                "Original Invoice Number",
                "Customer Name",
                "Total Credit Note Value",
              ], [[row.creditNoteNumber, row.creditNoteDate, row.originalInvoiceNumber, row.customerName, String(row.totalCreditNoteValue)]]);
              toast.success(`${row.creditNoteNumber} exported.`);
            }}
            className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            title="Export"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase text-slate-500">Books / Overview</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Sales</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Record goods and services sold, customer revenue, output GST, receivables, and credit note impact.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={Plus} label="Create Sales Invoice" variant="primary" onClick={openInvoiceDialog} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
        <SummaryCard label="Total Sales" value={formatCurrency(totals.totalSales)} icon={ReceiptText} />
        <SummaryCard label="Total Taxable Value" value={formatCurrency(totals.taxableValue)} icon={FileText} />
        <SummaryCard label="Output GST Payable" value={formatCurrency(totals.outputGst)} icon={Send} />
        <SummaryCard label="Total Receivables" value={formatCurrency(totals.totalReceivables)} icon={WalletCards} />
        <SummaryCard label="Amount Received" value={formatCurrency(totals.amountReceived)} icon={CreditCard} />
        <SummaryCard label="Credit Notes Issued" value={formatCurrency(totals.creditNoteValue)} icon={RotateCcw} />
        <SummaryCard label="Overdue Customers" value={String(totals.overdueCustomers)} icon={BarChart3} />
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Sales Invoice"
          subtitle="Create invoices for goods or services sold to customers."
          icon={ReceiptText}
        />
        <DataTable
          title="Sales Invoice"
          rows={invoiceRows}
          columns={invoiceColumns}
          filters={statusFilters}
          emptyMessage={
            invoiceLoading
              ? "Loading sales invoices from the database."
              : invoiceError || "Create a sales invoice or adjust the current search and payment status filters."
          }
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Customer Details"
          subtitle="Maintain customer information related to sales."
          icon={WalletCards}
        />
        <DataTable
          title="Customer Details"
          rows={customerRows}
          columns={customerColumns}
          emptyMessage="No customer records match the current search."
          onExport={exportCustomers}
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="GST Details"
          subtitle="Track GST charged on sales and output GST payable."
          icon={Send}
        />
        <div className="grid gap-3 p-4 md:grid-cols-4">
          <SummaryCard label="CGST" value={formatCurrency(gstSummaryRows.reduce((sum, row) => sum + row.cgst, 0))} icon={FileText} />
          <SummaryCard label="SGST" value={formatCurrency(gstSummaryRows.reduce((sum, row) => sum + row.sgst, 0))} icon={FileText} />
          <SummaryCard label="IGST" value={formatCurrency(gstSummaryRows.reduce((sum, row) => sum + row.igst, 0))} icon={FileText} />
          <SummaryCard label="Total Output GST Payable" value={formatCurrency(totals.outputGst)} icon={Send} />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Receivables / Outstanding"
          subtitle="Track money pending from customers after sales invoices are raised."
          icon={CreditCard}
        />
        <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-3">
          <SummaryCard label="Invoice Raised" value={formatCurrency(receivableRows.reduce((sum, row) => sum + row.invoiceAmount, 0))} icon={ReceiptText} />
          <SummaryCard label="Payment Received" value={formatCurrency(totals.amountReceived)} icon={CreditCard} />
          <SummaryCard label="Balance Receivable" value={formatCurrency(totals.totalReceivables)} icon={WalletCards} />
        </div>
        <DataTable
          title="Receivables"
          rows={receivableRows}
          columns={receivableColumns}
          filters={receivableFilters}
          emptyMessage="No receivable rows match the current search or ageing status filter."
          onExport={exportReceivables}
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Sales Return / Credit Note"
          subtitle="Record sales returns, invoice value reduction, or customer adjustments."
          icon={RotateCcw}
          actions={
            <>
              <ActionButton icon={Plus} label="Create Credit Note" variant="primary" onClick={openCreditNoteDialog} />
              <ActionButton icon={Eye} label="View" onClick={() => openViewCreditNote()} />
              <ActionButton icon={Download} label="Export" onClick={exportCreditNotes} />
            </>
          }
        />
        <DataTable
          title="Credit Notes"
          rows={creditNoteRows}
          columns={creditNoteColumns}
          emptyMessage={
            creditNoteLoading
              ? "Loading credit notes from the database."
              : creditNoteError || "No credit notes are available for the current search."
          }
          onExport={exportCreditNotes}
        />
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Sales Reports"
          subtitle="Generate sales, GST, receivable, and monthly reporting outputs."
          icon={BarChart3}
          actions={
            <>
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportSalesReport("excel")} />
              <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportSalesReport("pdf")} />
            </>
          }
        />
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
          {reports.map((report) => (
            <button
              key={report.key}
              type="button"
              onClick={() => openSalesReport(report.key)}
              className="min-h-[132px] rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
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

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <SectionHeader
          title="Accounting Entry Preview"
          subtitle="Automatic sales accounting entry preview based on invoice values."
          icon={FileSpreadsheet}
        />
        <div className="p-4">
          {accountingPreviewInvoice && accountingPreviewCalculation ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="grid gap-3 md:grid-cols-2">
                <DetailRow label="Invoice Number" value={accountingPreviewInvoice.invoiceNumber} />
                <DetailRow label="Customer" value={accountingPreviewInvoice.customerName} />
                <DetailRow label="Taxable Value" value={formatCurrency(accountingPreviewInvoice.taxableValue)} />
                <DetailRow label="Final Invoice Value" value={formatCurrency(accountingPreviewInvoice.totalInvoiceValue)} />
              </div>
              <AccountingPreview customerName={accountingPreviewInvoice.customerName} calculation={accountingPreviewCalculation} />
            </div>
          ) : (
            <EmptyState message="Create a sales invoice to preview the accounting entry." />
          )}
        </div>
      </section>

      {activeDialog === "sales-report" ? (
        <ActionDialog
          title={reportPreview.title}
          subtitle={reportPreview.description}
          onClose={() => setActiveDialog(null)}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap justify-end gap-2">
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportSalesReport("excel", reportPreview)} />
              <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportSalesReport("pdf", reportPreview)} />
            </div>
            {reportPreview.rows.length === 0 ? (
              <EmptyState message={reportPreview.emptyMessage} />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-[760px] w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                      {reportPreview.headers.map((header) => (
                        <th key={header} className="px-3 py-2.5">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {reportPreview.rows.map((row, rowIndex) => (
                      <tr key={`${reportPreview.key}-${rowIndex}`} className="border-t border-slate-100 text-slate-700">
                        {row.map((cell, cellIndex) => (
                          <td key={`${reportPreview.key}-${rowIndex}-${cellIndex}`} className="px-3 py-3 align-top">
                            {cell || "-"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "invoice" ? (
        <ActionDialog
          title={editingInvoiceId ? "Edit Sales Invoice" : "Create Sales Invoice"}
          subtitle={editingInvoiceId ? "Update the invoice details and submit to refresh the Sales table." : "Enter the invoice details and submit to add it to the Sales Invoice table."}
          onClose={closeInvoiceDialog}
        >
          <div className="space-y-4">
            <InvoiceSection title="Customer Details" icon={WalletCards}>
              <div className="grid gap-3 md:grid-cols-2">
                <SearchableSelectField
                  label="Customer Name"
                  value={invoiceForm.customerName}
                  onChange={applyCustomerSelection}
                  options={customerSelectOptions}
                  required
                />
                <p className="self-end text-[11px] text-slate-500">
                  {customerMasterLoading
                    ? "Loading customers from KYC..."
                    : customerMasterError
                      ? customerMasterError
                      : customerMasters.length
                        ? `${customerMasters.length} KYC customer${customerMasters.length === 1 ? "" : "s"} available`
                        : "No KYC customers found for the selected entity."}
                </p>
                <FormField label="Customer GSTIN" value={invoiceForm.customerGstin} onChange={(value) => updateInvoiceForm("customerGstin", value)} />
                <FormField label="Contact Number" value={invoiceForm.customerContactNumber} onChange={(value) => updateInvoiceForm("customerContactNumber", value)} />
                <FormField label="Customer Email" type="email" value={invoiceForm.customerEmail} onChange={(value) => updateInvoiceForm("customerEmail", value)} />
                <div className="md:col-span-2">
                  <TextAreaField label="Customer Address" value={invoiceForm.customerAddress} onChange={(value) => updateInvoiceForm("customerAddress", value)} />
                </div>
              </div>
            </InvoiceSection>

            <InvoiceSection title="Dispatch From - Our Address" icon={Send}>
              <div className="grid gap-3 md:grid-cols-2">
                <GenericSelectField
                  label="Dispatch From"
                  value={invoiceForm.dispatchFromId}
                  onChange={applyDispatchFrom}
                  options={dispatchFromOptions.map((option) => ({ value: option.id, label: `${option.label} - ${option.gstin || option.state}` }))}
                  required
                />
                <FormField label="Dispatch From Name" value={invoiceForm.dispatchFromName} onChange={(value) => updateInvoiceForm("dispatchFromName", value)} />
                <div className="md:col-span-2">
                  <TextAreaField label="Dispatch From Address" value={invoiceForm.dispatchFromAddress} onChange={(value) => updateInvoiceForm("dispatchFromAddress", value)} required />
                </div>
                <FormField label="Dispatch From GSTIN" value={invoiceForm.dispatchFromGstin} onChange={(value) => updateInvoiceForm("dispatchFromGstin", value)} />
                <FormField label="Dispatch From State" value={invoiceForm.dispatchFromState} onChange={(value) => updateInvoiceForm("dispatchFromState", value)} />
                <FormField label="Dispatch From State Code" value={invoiceForm.dispatchFromStateCode} onChange={(value) => updateInvoiceForm("dispatchFromStateCode", value)} />
                <FormField label="Dispatch From Contact" value={invoiceForm.dispatchFromContact} onChange={(value) => updateInvoiceForm("dispatchFromContact", value)} />
              </div>
            </InvoiceSection>

            <InvoiceSection title="Billing Address and Shipping Address" icon={ReceiptText}>
              <div className="grid gap-3 md:grid-cols-2">
                <GenericSelectField
                  label="Billing Address"
                  value={invoiceForm.billingAddressId}
                  onChange={applyBillingAddress}
                  options={billingAddressOptions.map((address) => ({ value: address.id, label: addressLabel(address) }))}
                />
                <GenericSelectField
                  label="Shipping Address"
                  value={invoiceForm.shippingAddressId}
                  onChange={applyShippingAddress}
                  options={shippingAddressOptions.map((address) => ({ value: address.id, label: addressLabel(address) }))}
                  disabled={invoiceForm.sameAsBilling}
                />
                <div className="md:col-span-2">
                  <ToggleField label="Same as billing address" checked={invoiceForm.sameAsBilling} onChange={applySameAsBilling} />
                </div>
                <TextAreaField label="Billing Address Details" value={invoiceForm.billingAddress} onChange={(value) => updateInvoiceForm("billingAddress", value)} />
                <TextAreaField label="Shipping Address Details" value={invoiceForm.shippingAddress} onChange={(value) => updateInvoiceForm("shippingAddress", value)} />
              </div>
            </InvoiceSection>

            <InvoiceSection title="Invoice Series / Invoice Number" icon={FileText}>
              <div className="grid gap-3 md:grid-cols-4">
                <GenericSelectField
                  label="Invoice Series"
                  value={invoiceForm.invoiceSeriesId}
                  onChange={applyInvoiceSeries}
                  options={invoiceSeriesMasters.map((series) => ({ value: series.id, label: series.label }))}
                  required
                />
                <FormField label="Prefix" value={invoiceForm.invoicePrefix} onChange={(value) => updateInvoiceForm("invoicePrefix", value)} />
                <FormField label="Running Number" value={invoiceForm.invoiceRunningNumber} onChange={(value) => updateInvoiceForm("invoiceRunningNumber", value)} />
                <FormField label="Invoice Number" value={invoiceForm.invoiceNumber} onChange={(value) => updateInvoiceForm("invoiceNumber", value)} required />
                <FormField label="Invoice Date" type="date" value={invoiceForm.invoiceDate} onChange={applyInvoiceDate} required />
                <FormField label="Order Number" value={invoiceForm.orderNumber} onChange={(value) => updateInvoiceForm("orderNumber", value)} />
                <SelectField
                  label="Payment Status"
                  value={invoiceForm.paymentStatus}
                  onChange={(value) => updateInvoiceForm("paymentStatus", value)}
                  options={["Paid", "Draft", "Submitted"]}
                />
                <FormField label="Credit Period" type="number" value={invoiceForm.creditPeriod} onChange={applyCreditPeriod} />
                <FormField label="Due Date" type="date" value={invoiceForm.dueDate} onChange={(value) => updateInvoiceForm("dueDate", value)} />
                <GenericSelectField
                  label="Sales Person"
                  value={invoiceForm.salesPersonId}
                  onChange={applySalesPerson}
                  options={salesPersonOptions.map((person) => ({
                    value: person.id,
                    label: salesPersonDisplay(person),
                  }))}
                />
                <GenericSelectField
                  label="Sales Done By"
                  value={invoiceForm.salesDoneBy}
                  onChange={(value) => updateInvoiceForm("salesDoneBy", value)}
                  options={[currentUserName, ...salesPersonOptions.map((person) => person.name)].filter(Boolean).map((name) => ({ value: name, label: name }))}
                  disabled={!canSelectSalesDoneBy}
                />
              </div>
            </InvoiceSection>

            <InvoiceSection title="Invoice Items" icon={Table2}>
              <InvoiceItemsTable
                items={invoiceForm.items}
                interState={isInterStateInvoice(invoiceForm)}
                onChange={updateInvoiceItem}
                onAdd={addInvoiceItem}
                onRemove={removeInvoiceItem}
              />
            </InvoiceSection>

            <InvoiceSection title="Invoice Calculation Section" icon={BarChart3}>
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="grid gap-3 md:grid-cols-2">
                  <FormField
                    label="Subtotal"
                    type="number"
                    value={hasInvoiceItemCalculation ? invoiceCalculation.subtotal.toFixed(2) : formatMoneyForInput(invoiceCalculation.subtotal)}
                    readOnly
                  />
                  <FormField
                    label="Discount"
                    type="number"
                    value={hasInvoiceItemCalculation ? invoiceCalculation.invoiceDiscount.toFixed(2) : formatMoneyForInput(invoiceCalculation.invoiceDiscount)}
                    readOnly
                  />
                  <FormField label="Shipping Charges" type="number" value={invoiceForm.shippingCharges} onChange={(value) => updateInvoiceForm("shippingCharges", value)} />
                  <GenericSelectField
                    label="TDS / TCS"
                    value={invoiceForm.tdsTcsType}
                    onChange={(value) => updateInvoiceForm("tdsTcsType", value as InvoiceFormState["tdsTcsType"])}
                    options={["None", "TDS", "TCS"].map((value) => ({ value, label: value }))}
                  />
                  <FormField label="TDS / TCS Amount" type="number" value={invoiceForm.tdsTcsAmount} onChange={(value) => updateInvoiceForm("tdsTcsAmount", value)} />
                  <FormField label="Round Off" type="number" value={invoiceForm.roundOff} onChange={(value) => updateInvoiceForm("roundOff", value)} />
                </div>
                <CalculationSummary calculation={invoiceCalculation} />
              </div>
            </InvoiceSection>

            <InvoiceSection title="Attach File" icon={Paperclip}>
              <AttachmentList
                attachments={invoiceForm.attachments}
                onAttach={attachInvoiceFiles}
                onRemove={removeInvoiceAttachment}
                onPreview={previewAttachment}
              />
            </InvoiceSection>

            <InvoiceSection title="Accounting Entry Preview" icon={FileSpreadsheet}>
              <AccountingPreview customerName={invoiceForm.customerName} calculation={invoiceCalculation} />
            </InvoiceSection>

            <TextAreaField label="Remarks" value={invoiceForm.remarks} onChange={(value) => updateInvoiceForm("remarks", value)} />

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={closeInvoiceDialog} />
              <ActionButton icon={Save} label="Save Draft" onClick={saveInvoiceDraft} />
              <ActionButton
                icon={Plus}
                label={savingInvoice ? "Saving" : editingInvoiceId ? "Update" : "Submit"}
                variant="primary"
                onClick={() => void submitSalesInvoice()}
                disabled={savingInvoice}
              />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view-invoice" && selectedInvoice ? (
        <ActionDialog
          title="View Invoice"
          subtitle={`Invoice ${selectedInvoice.invoiceNumber}`}
          onClose={() => setActiveDialog(null)}
        >
          <div className="space-y-4">
            <TaxInvoicePreview
              invoice={selectedInvoice}
              fallbackDispatch={dispatchFromOptions[0]}
              fallbackSalesPerson={salesPersonDisplay(salesPersonOptions[0])}
              fallbackDoneBy={currentUserName}
            />
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton
                icon={Download}
                label="Download"
                onClick={() => {
                  downloadCsv("sales-invoice-row.csv", [
                    "Invoice Number",
                    "Invoice Date",
                    "Customer Name",
                    "Customer GSTIN",
                    "Total Invoice Value",
                    "Payment Status",
                  ], [[selectedInvoice.invoiceNumber, selectedInvoice.invoiceDate, selectedInvoice.customerName, selectedInvoice.customerGstin, String(selectedInvoice.totalInvoiceValue), selectedInvoice.paymentStatus]]);
                  toast.success(`${selectedInvoice.invoiceNumber} downloaded.`);
                }}
              />
              <ActionButton icon={Edit3} label="Edit" variant="primary" onClick={() => openEditInvoice(selectedInvoice)} />
              <ActionButton icon={X} label="Close" onClick={() => setActiveDialog(null)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "credit-note" ? (
        <ActionDialog
          title="Create Credit Note"
          subtitle="Draft a credit note against an original sales invoice."
          onClose={closeCreditNoteDialog}
        >
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Credit Note Number" value={creditNoteForm.creditNoteNumber} onChange={(value) => updateCreditNoteForm("creditNoteNumber", value)} required />
              <FormField label="Credit Note Date" type="date" value={creditNoteForm.creditNoteDate} onChange={(value) => updateCreditNoteForm("creditNoteDate", value)} required />
              <FormField label="Original Invoice Number" value={creditNoteForm.originalInvoiceNumber} onChange={(value) => updateCreditNoteForm("originalInvoiceNumber", value)} required />
              <FormField label="Customer Name" value={creditNoteForm.customerName} onChange={(value) => updateCreditNoteForm("customerName", value)} required />
              <FormField label="Reason" value={creditNoteForm.reason} onChange={(value) => updateCreditNoteForm("reason", value)} />
              <FormField label="Taxable Value Reduction" type="number" value={creditNoteForm.taxableValueReduction} onChange={(value) => updateCreditNoteForm("taxableValueReduction", value)} required />
              <FormField label="GST Reduction" type="number" value={creditNoteForm.gstReduction} onChange={(value) => updateCreditNoteForm("gstReduction", value)} />
              <FormField label="Total Credit Note Value" type="number" value={creditNoteForm.totalCreditNoteValue} onChange={(value) => updateCreditNoteForm("totalCreditNoteValue", value)} required />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={closeCreditNoteDialog} />
              <ActionButton
                icon={Plus}
                label={savingCreditNote ? "Saving" : "Submit"}
                variant="primary"
                onClick={() => void submitCreditNote()}
                disabled={savingCreditNote}
              />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view-credit-note" && selectedCreditNote ? (
        <ActionDialog
          title="View Credit Note"
          subtitle={`Credit note ${selectedCreditNote.creditNoteNumber}`}
          onClose={() => setActiveDialog(null)}
        >
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <DetailRow label="Credit Note Number" value={selectedCreditNote.creditNoteNumber} />
              <DetailRow label="Credit Note Date" value={formatDateForTable(selectedCreditNote.creditNoteDate)} />
              <DetailRow label="Original Invoice Number" value={selectedCreditNote.originalInvoiceNumber} />
              <DetailRow label="Customer Name" value={selectedCreditNote.customerName} />
              <DetailRow label="Reason" value={selectedCreditNote.reason} />
              <DetailRow label="Taxable Value Reduction" value={formatCurrency(selectedCreditNote.taxableValueReduction)} />
              <DetailRow label="GST Reduction" value={formatCurrency(selectedCreditNote.gstReduction)} />
              <DetailRow label="Total Credit Note Value" value={formatCurrency(selectedCreditNote.totalCreditNoteValue)} />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Close" onClick={() => setActiveDialog(null)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}
    </div>
  );
}
