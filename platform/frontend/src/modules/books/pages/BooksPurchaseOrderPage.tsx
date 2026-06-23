import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  BadgeCheck,
  Banknote,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Hash,
  MapPin,
  PackageCheck,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  Save,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { cn } from "../../../lib/utils";

type PurchaseOrderStatus =
  | "Draft"
  | "Approved"
  | "Sent to Supplier"
  | "Partly Received"
  | "Fully Received"
  | "Invoiced"
  | "Cancelled"
  | "Closed";

type GstTreatment = "Intra-state" | "Inter-state";
type ReceiptType = "Goods Receipt" | "Service Receipt";

type SupplierMaster = {
  id: string;
  supplierName: string;
  supplierInvoiceNumber?: string;
  supplierGstin: string;
  supplierState: string;
  stateCode: string;
  gstRegistrationType?: string;
  contactNumber: string;
  email: string;
  supplierAddress: string;
  isActive?: boolean;
};

type SalesPersonMaster = {
  id: string;
  personName: string;
  employeeCode: string;
  department: string;
  phone: string;
  email: string;
  isActive?: boolean;
};

type DispatchAddress = {
  id: string;
  addressCode: string;
  addressLabel: string;
  legalName: string;
  gstin: string;
  contactName: string;
  phone: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
  isDefault?: boolean;
  isActive?: boolean;
};

type InvoiceSeriesMaster = {
  id: string;
  seriesName: string;
  prefix: string;
  suffix: string;
  nextNumber: number;
  paddingDigits: number;
  editableNumber: boolean;
  isActive?: boolean;
};

type ItemServiceMaster = {
  id: string;
  name: string;
  description: string;
  hsnSac: string;
  unit: string;
  rate: number;
  gstRate: string;
};

type PurchaseOrderItem = {
  id: string;
  itemServiceName: string;
  description: string;
  hsnSac: string;
  quantity: number;
  unit: string;
  rate: number;
  discount: number;
  gstRate: string;
  receivedQuantity: number;
};

type PurchaseOrderFormItem = Omit<PurchaseOrderItem, "quantity" | "rate" | "discount" | "receivedQuantity"> & {
  quantity: string;
  rate: string;
  discount: string;
};

type ReceiptLine = {
  itemId: string;
  itemServiceName: string;
  orderedQuantity: number;
  receivedQuantity: number;
  pendingQuantity: number;
};

type PurchaseOrderReceipt = {
  id: string;
  poNumber: string;
  supplierName: string;
  receiptDate: string;
  receiptType: ReceiptType;
  remarks: string;
  lines: ReceiptLine[];
};

type PurchaseOrder = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  supplierName: string;
  supplierGstin: string;
  supplierAddress: string;
  supplierState: string;
  stateCode: string;
  contactNumber: string;
  email: string;
  supplierReference: string;
  poNumber: string;
  poDate: string;
  expectedDeliveryDate: string;
  supplierQuoteRef: string;
  purchasePerson: string;
  deliveryLocation: string;
  deliveryTerms: string;
  paymentTerms: string;
  creditPeriod: number;
  gstTreatment: GstTreatment;
  remarks: string;
  items: PurchaseOrderItem[];
  freightCharges: number;
  otherCharges: number;
  roundOff: number;
  advancePaid: number;
  status: PurchaseOrderStatus;
  invoicedValue: number;
  receipts: PurchaseOrderReceipt[];
  createdAt: string;
  updatedAt: string;
};

type PurchaseOrderForm = {
  supplierName: string;
  supplierGstin: string;
  supplierAddress: string;
  supplierState: string;
  stateCode: string;
  contactNumber: string;
  email: string;
  supplierReference: string;
  poNumber: string;
  poDate: string;
  expectedDeliveryDate: string;
  supplierQuoteRef: string;
  purchasePerson: string;
  deliveryLocation: string;
  deliveryTerms: string;
  paymentTerms: string;
  creditPeriod: string;
  gstTreatment: GstTreatment;
  remarks: string;
  items: PurchaseOrderFormItem[];
  freightCharges: string;
  otherCharges: string;
  roundOff: string;
  advancePaid: string;
};

type PurchaseOrderCalculation = {
  subtotal: number;
  totalDiscount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  freightCharges: number;
  otherCharges: number;
  roundOff: number;
  totalPoValue: number;
  advancePaid: number;
  balancePayable: number;
};

type TableColumn<T> = {
  key: string;
  header: string;
  className?: string;
  render: (row: T) => ReactNode;
};

type ReportKey =
  | "purchase-order-register"
  | "pending-po-report"
  | "supplier-wise-po-report"
  | "status-wise-po-report"
  | "purchase-person-wise-po-report"
  | "pending-invoice-report"
  | "cancelled-po-report";

type ReportConfig = {
  key: ReportKey;
  title: string;
  description: string;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";

const DISPATCH_STORAGE_PREFIX = "books_dispatch_from_addresses";
const SALES_PERSON_STORAGE_PREFIX = "books_sales_persons";
const INVOICE_SERIES_STORAGE_PREFIX = "books_invoice_series";
const SUPPLIER_STORAGE_PREFIX = "books_suppliers";
const PURCHASE_ORDER_STORAGE_PREFIX = "books_purchase_orders";
const PURCHASE_INVOICE_STORAGE_PREFIX = "books_purchase_invoices";

const gstRateOptions = ["0", "3", "5", "12", "18", "28"];
const unitOptions = ["Nos", "Kg", "Ltr", "Mtr", "Box", "Set", "Hour", "Day", "Service"];
const receiptTypeOptions: ReceiptType[] = ["Goods Receipt", "Service Receipt"];
const statusOptions: PurchaseOrderStatus[] = [
  "Draft",
  "Approved",
  "Sent to Supplier",
  "Partly Received",
  "Fully Received",
  "Invoiced",
  "Cancelled",
  "Closed",
];

const paymentTermOptions = [
  { value: "Due on Receipt", creditPeriod: 0 },
  { value: "7 Days", creditPeriod: 7 },
  { value: "15 Days", creditPeriod: 15 },
  { value: "30 Days", creditPeriod: 30 },
  { value: "45 Days", creditPeriod: 45 },
  { value: "60 Days", creditPeriod: 60 },
  { value: "90 Days", creditPeriod: 90 },
];

const deliveryTermOptions = [
  "Ex-Works",
  "FOR Destination",
  "Door Delivery",
  "Supplier Transport",
  "Buyer Pickup",
  "Milestone Delivery",
  "Service Completion",
];

const fallbackItems: ItemServiceMaster[] = [
  { id: "item-steel", name: "Raw Material", description: "Raw material purchase", hsnSac: "7208", unit: "Kg", rate: 100, gstRate: "18" },
  { id: "item-packing", name: "Packing Material", description: "Packing consumables", hsnSac: "3923", unit: "Box", rate: 750, gstRate: "18" },
  { id: "item-consulting", name: "Professional Service", description: "Professional service charges", hsnSac: "9983", unit: "Service", rate: 5000, gstRate: "18" },
  { id: "item-freight", name: "Freight Service", description: "Freight inward service", hsnSac: "9965", unit: "Service", rate: 1500, gstRate: "5" },
];

const reports: ReportConfig[] = [
  { key: "purchase-order-register", title: "Purchase Order Register", description: "All purchase orders with value, GST, receipt, and invoice status." },
  { key: "pending-po-report", title: "Pending PO Report", description: "Orders pending receipt or invoice." },
  { key: "supplier-wise-po-report", title: "Supplier-wise PO Report", description: "Supplier level order value and pending invoice value." },
  { key: "status-wise-po-report", title: "Status-wise PO Report", description: "Purchase orders grouped by current status." },
  { key: "purchase-person-wise-po-report", title: "Purchase Person-wise PO Report", description: "Purchase order ownership and pending value." },
  { key: "pending-invoice-report", title: "Pending Invoice Report", description: "Received or open orders not fully invoiced." },
  { key: "cancelled-po-report", title: "Cancelled PO Report", description: "Cancelled purchase orders and values." },
];

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readScope() {
  return {
    companyId: parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY)),
    entityBookId: parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY)),
  };
}

function scopedStorageKey(prefix: string, companyId: number | null, entityBookId: number | null) {
  return `${prefix}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function toNumber(value: unknown): number {
  const parsed = Number(String(value ?? "").replace(/[,%\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function toPositiveNumber(value: unknown): number {
  return Math.max(0, toNumber(value));
}

function formatCurrency(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `Rs. ${safeValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatNumber(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return safeValue.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function formatDate(value: string): string {
  if (!value) return "-";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function parseDateValue(value: string): number | null {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

function readJsonArray(key: string): unknown[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      for (const childKey of ["rows", "data", "records", "items", "orders", "purchaseOrders", "purchase_orders"]) {
        if (Array.isArray(record[childKey])) return record[childKey] as unknown[];
      }
    }
  } catch {
    return [];
  }
  return [];
}

function scopedCandidateKeys(prefix: string, companyId: number | null, entityBookId: number | null): string[] {
  const keys = [
    scopedStorageKey(prefix, companyId, entityBookId),
    scopedStorageKey(prefix, companyId, null),
    scopedStorageKey(prefix, null, null),
  ];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(`${prefix}:`) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

function readScopedRows<T>(
  prefix: string,
  companyId: number | null,
  entityBookId: number | null,
  normalize: (value: unknown) => T | null,
  keyForDedupe: (row: T) => string
): T[] {
  const rows: T[] = [];
  const seen = new Set<string>();
  for (const key of scopedCandidateKeys(prefix, companyId, entityBookId)) {
    for (const raw of readJsonArray(key)) {
      const row = normalize(raw);
      if (!row) continue;
      const dedupeKey = keyForDedupe(row).toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(row);
    }
  }
  return rows;
}

function normalizeSupplier(value: unknown): SupplierMaster | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const supplierName = String(row.supplierName || row.supplier_name || row.name || "").trim();
  if (!supplierName) return null;
  return {
    id: String(row.id || createId("supplier")),
    supplierName,
    supplierInvoiceNumber: String(row.supplierInvoiceNumber || row.supplier_invoice_number || ""),
    supplierGstin: String(row.supplierGstin || row.supplier_gstin || row.gstin || "").trim().toUpperCase(),
    supplierState: String(row.supplierState || row.supplier_state || row.state || "").trim(),
    stateCode: String(row.stateCode || row.state_code || "").trim(),
    gstRegistrationType: String(row.gstRegistrationType || row.gst_registration_type || ""),
    contactNumber: String(row.contactNumber || row.contact_number || row.phone || row.mobile || "").trim(),
    email: String(row.email || "").trim(),
    supplierAddress: String(row.supplierAddress || row.supplier_address || row.address || "").trim(),
    isActive: row.isActive !== false && row.is_active !== false,
  };
}

function normalizeSalesPerson(value: unknown): SalesPersonMaster | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const personName = String(row.personName || row.person_name || row.name || "").trim();
  if (!personName) return null;
  return {
    id: String(row.id || createId("person")),
    personName,
    employeeCode: String(row.employeeCode || row.employee_code || "").trim(),
    department: String(row.department || "").trim(),
    phone: String(row.phone || row.mobile || "").trim(),
    email: String(row.email || "").trim(),
    isActive: row.isActive !== false && row.is_active !== false,
  };
}

function normalizeDispatch(value: unknown): DispatchAddress | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const addressLabel = String(row.addressLabel || row.address_label || row.label || row.legalName || row.legal_name || "").trim();
  const addressLine1 = String(row.addressLine1 || row.address_line_1 || row.address || "").trim();
  const city = String(row.city || "").trim();
  if (!addressLabel && !addressLine1 && !city) return null;
  return {
    id: String(row.id || createId("dispatch")),
    addressCode: String(row.addressCode || row.address_code || "").trim(),
    addressLabel: addressLabel || addressLine1 || city,
    legalName: String(row.legalName || row.legal_name || "").trim(),
    gstin: String(row.gstin || "").trim().toUpperCase(),
    contactName: String(row.contactName || row.contact_name || "").trim(),
    phone: String(row.phone || "").trim(),
    email: String(row.email || "").trim(),
    addressLine1,
    addressLine2: String(row.addressLine2 || row.address_line_2 || "").trim(),
    city,
    state: String(row.state || "").trim(),
    pincode: String(row.pincode || "").trim(),
    country: String(row.country || "India").trim(),
    isDefault: row.isDefault === true || row.is_default === true,
    isActive: row.isActive !== false && row.is_active !== false,
  };
}

function normalizeSeries(value: unknown): InvoiceSeriesMaster | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const seriesName = String(row.seriesName || row.series_name || row.name || "").trim();
  if (!seriesName && !row.prefix) return null;
  return {
    id: String(row.id || createId("series")),
    seriesName: seriesName || "Purchase Order",
    prefix: String(row.prefix || "PO-"),
    suffix: String(row.suffix || ""),
    nextNumber: Math.max(1, Math.trunc(toNumber(row.nextNumber || row.next_number || 1))),
    paddingDigits: Math.max(1, Math.trunc(toNumber(row.paddingDigits || row.padding_digits || 4))),
    editableNumber: row.editableNumber === true || row.editable_number === true,
    isActive: row.isActive !== false && row.is_active !== false,
  };
}

function normalizePurchaseOrder(value: unknown): PurchaseOrder | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const poNumber = String(row.poNumber || row.po_number || "").trim();
  if (!poNumber) return null;
  const itemsRaw = Array.isArray(row.items) ? row.items : [];
  const items = itemsRaw.map(normalizePurchaseOrderItem).filter((item): item is PurchaseOrderItem => Boolean(item));
  return {
    id: String(row.id || createId("po")),
    companyId: parseStoredPositiveInt(String(row.companyId || row.company_id || "")),
    entityBookId: parseStoredPositiveInt(String(row.entityBookId || row.entity_book_id || "")),
    supplierName: String(row.supplierName || row.supplier_name || "").trim(),
    supplierGstin: String(row.supplierGstin || row.supplier_gstin || "").trim().toUpperCase(),
    supplierAddress: String(row.supplierAddress || row.supplier_address || "").trim(),
    supplierState: String(row.supplierState || row.supplier_state || "").trim(),
    stateCode: String(row.stateCode || row.state_code || "").trim(),
    contactNumber: String(row.contactNumber || row.contact_number || "").trim(),
    email: String(row.email || "").trim(),
    supplierReference: String(row.supplierReference || row.supplier_reference || "").trim(),
    poNumber,
    poDate: String(row.poDate || row.po_date || "").trim(),
    expectedDeliveryDate: String(row.expectedDeliveryDate || row.expected_delivery_date || "").trim(),
    supplierQuoteRef: String(row.supplierQuoteRef || row.supplier_quote_ref || "").trim(),
    purchasePerson: String(row.purchasePerson || row.purchase_person || "").trim(),
    deliveryLocation: String(row.deliveryLocation || row.delivery_location || "").trim(),
    deliveryTerms: String(row.deliveryTerms || row.delivery_terms || "").trim(),
    paymentTerms: String(row.paymentTerms || row.payment_terms || "").trim(),
    creditPeriod: toPositiveNumber(row.creditPeriod || row.credit_period),
    gstTreatment: row.gstTreatment === "Inter-state" || row.gst_treatment === "Inter-state" ? "Inter-state" : "Intra-state",
    remarks: String(row.remarks || "").trim(),
    items,
    freightCharges: toPositiveNumber(row.freightCharges || row.freight_charges),
    otherCharges: toPositiveNumber(row.otherCharges || row.other_charges),
    roundOff: toNumber(row.roundOff || row.round_off),
    advancePaid: toPositiveNumber(row.advancePaid || row.advance_paid),
    status: statusOptions.includes(row.status as PurchaseOrderStatus) ? (row.status as PurchaseOrderStatus) : "Draft",
    invoicedValue: toPositiveNumber(row.invoicedValue || row.invoiced_value),
    receipts: Array.isArray(row.receipts)
      ? row.receipts.map(normalizeReceipt).filter((receipt): receipt is PurchaseOrderReceipt => Boolean(receipt))
      : [],
    createdAt: String(row.createdAt || row.created_at || new Date().toISOString()),
    updatedAt: String(row.updatedAt || row.updated_at || new Date().toISOString()),
  };
}

function normalizePurchaseOrderItem(value: unknown): PurchaseOrderItem | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const itemServiceName = String(row.itemServiceName || row.item_service_name || row.name || row.description || "").trim();
  if (!itemServiceName && !row.description) return null;
  return {
    id: String(row.id || createId("po-item")),
    itemServiceName,
    description: String(row.description || "").trim(),
    hsnSac: String(row.hsnSac || row.hsn_sac || "").trim(),
    quantity: toPositiveNumber(row.quantity),
    unit: String(row.unit || "Nos").trim(),
    rate: toPositiveNumber(row.rate),
    discount: toPositiveNumber(row.discount),
    gstRate: String(row.gstRate || row.gst_rate || "18").trim(),
    receivedQuantity: toPositiveNumber(row.receivedQuantity || row.received_quantity),
  };
}

function normalizeReceipt(value: unknown): PurchaseOrderReceipt | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const receiptDate = String(row.receiptDate || row.receipt_date || "").trim();
  const lines = Array.isArray(row.lines)
    ? row.lines.map((line) => {
        const item = line as Record<string, unknown>;
        return {
          itemId: String(item.itemId || item.item_id || ""),
          itemServiceName: String(item.itemServiceName || item.item_service_name || ""),
          orderedQuantity: toPositiveNumber(item.orderedQuantity || item.ordered_quantity),
          receivedQuantity: toPositiveNumber(item.receivedQuantity || item.received_quantity),
          pendingQuantity: toPositiveNumber(item.pendingQuantity || item.pending_quantity),
        };
      })
    : [];
  if (!receiptDate && !lines.length) return null;
  return {
    id: String(row.id || createId("receipt")),
    poNumber: String(row.poNumber || row.po_number || ""),
    supplierName: String(row.supplierName || row.supplier_name || ""),
    receiptDate,
    receiptType: row.receiptType === "Service Receipt" || row.receipt_type === "Service Receipt" ? "Service Receipt" : "Goods Receipt",
    remarks: String(row.remarks || ""),
    lines,
  };
}

function readPurchaseOrders(storageKey: string): PurchaseOrder[] {
  return readJsonArray(storageKey).map(normalizePurchaseOrder).filter((row): row is PurchaseOrder => Boolean(row));
}

function stripOrderForStorage(order: PurchaseOrder): PurchaseOrder {
  return order;
}

function stateCodeFromGstin(gstin: string): string {
  const match = gstin.trim().match(/^\d{2}/);
  return match ? match[0] : "";
}

function buildAddressLabel(address: DispatchAddress): string {
  return [
    address.addressLabel || address.legalName || address.addressCode,
    address.city,
    address.state,
  ]
    .filter(Boolean)
    .join(" - ");
}

function getActiveSeries(seriesRows: InvoiceSeriesMaster[]): InvoiceSeriesMaster | null {
  return (
    seriesRows.find((row) => row.isActive !== false && /purchase\s*order|po/i.test(`${row.seriesName} ${row.prefix}`)) ||
    seriesRows.find((row) => row.isActive !== false) ||
    null
  );
}

function nextPurchaseOrderNumber(orders: PurchaseOrder[], seriesRows: InvoiceSeriesMaster[]): string {
  const series = getActiveSeries(seriesRows);
  if (series) {
    const prefix = series.prefix || "PO-";
    const suffix = series.suffix || "";
    const matchingNumbers = orders
      .map((order) => order.poNumber)
      .filter((number) => number.startsWith(prefix) && (!suffix || number.endsWith(suffix)))
      .map((number) => {
        const withoutPrefix = number.slice(prefix.length);
        const withoutSuffix = suffix ? withoutPrefix.slice(0, -suffix.length) : withoutPrefix;
        return toNumber(withoutSuffix);
      })
      .filter((number) => number > 0);
    const nextNumber = Math.max(series.nextNumber, matchingNumbers.length ? Math.max(...matchingNumbers) + 1 : series.nextNumber);
    return `${prefix}${String(nextNumber).padStart(series.paddingDigits || 4, "0")}${suffix}`;
  }
  return `PO-${String(orders.length + 1).padStart(4, "0")}`;
}

function newFormItem(values: Partial<PurchaseOrderFormItem> = {}): PurchaseOrderFormItem {
  return {
    id: createId("po-form-item"),
    itemServiceName: "",
    description: "",
    hsnSac: "",
    quantity: "1",
    unit: "Nos",
    rate: "",
    discount: "",
    gstRate: "18",
    ...values,
  };
}

function createEmptyForm(poNumber: string): PurchaseOrderForm {
  return {
    supplierName: "",
    supplierGstin: "",
    supplierAddress: "",
    supplierState: "",
    stateCode: "",
    contactNumber: "",
    email: "",
    supplierReference: "",
    poNumber,
    poDate: todayIso(),
    expectedDeliveryDate: "",
    supplierQuoteRef: "",
    purchasePerson: "",
    deliveryLocation: "",
    deliveryTerms: "",
    paymentTerms: "",
    creditPeriod: "",
    gstTreatment: "Intra-state",
    remarks: "",
    items: [newFormItem()],
    freightCharges: "",
    otherCharges: "",
    roundOff: "",
    advancePaid: "",
  };
}

function formFromOrder(order: PurchaseOrder): PurchaseOrderForm {
  return {
    supplierName: order.supplierName,
    supplierGstin: order.supplierGstin,
    supplierAddress: order.supplierAddress,
    supplierState: order.supplierState,
    stateCode: order.stateCode,
    contactNumber: order.contactNumber,
    email: order.email,
    supplierReference: order.supplierReference,
    poNumber: order.poNumber,
    poDate: order.poDate,
    expectedDeliveryDate: order.expectedDeliveryDate,
    supplierQuoteRef: order.supplierQuoteRef,
    purchasePerson: order.purchasePerson,
    deliveryLocation: order.deliveryLocation,
    deliveryTerms: order.deliveryTerms,
    paymentTerms: order.paymentTerms,
    creditPeriod: String(order.creditPeriod || ""),
    gstTreatment: order.gstTreatment,
    remarks: order.remarks,
    items: order.items.map((item) => ({
      id: item.id,
      itemServiceName: item.itemServiceName,
      description: item.description,
      hsnSac: item.hsnSac,
      quantity: String(item.quantity || ""),
      unit: item.unit,
      rate: String(item.rate || ""),
      discount: String(item.discount || ""),
      gstRate: item.gstRate,
    })),
    freightCharges: String(order.freightCharges || ""),
    otherCharges: String(order.otherCharges || ""),
    roundOff: String(order.roundOff || ""),
    advancePaid: String(order.advancePaid || ""),
  };
}

function getLineParts(
  item: Pick<PurchaseOrderItem, "quantity" | "rate" | "discount" | "gstRate"> | Pick<PurchaseOrderFormItem, "quantity" | "rate" | "discount" | "gstRate">,
  treatment: GstTreatment
) {
  const quantity = toPositiveNumber(item.quantity);
  const rate = toPositiveNumber(item.rate);
  const grossValue = quantity * rate;
  const discount = Math.min(toPositiveNumber(item.discount), grossValue);
  const taxableValue = Math.max(0, grossValue - discount);
  const gstRate = toPositiveNumber(item.gstRate);
  const gstAmount = taxableValue * (gstRate / 100);
  const interState = treatment === "Inter-state";
  const cgst = interState ? 0 : gstAmount / 2;
  const sgst = interState ? 0 : gstAmount / 2;
  const igst = interState ? gstAmount : 0;
  return {
    grossValue,
    discount,
    taxableValue,
    cgst,
    sgst,
    igst,
    totalLineValue: taxableValue + cgst + sgst + igst,
  };
}

function calculateOrder(
  source: Pick<PurchaseOrder, "items" | "gstTreatment" | "freightCharges" | "otherCharges" | "roundOff" | "advancePaid"> | PurchaseOrderForm
): PurchaseOrderCalculation {
  const lineParts = source.items.map((item) => getLineParts(item, source.gstTreatment));
  const subtotal = lineParts.reduce((sum, row) => sum + row.grossValue, 0);
  const totalDiscount = lineParts.reduce((sum, row) => sum + row.discount, 0);
  const taxableValue = lineParts.reduce((sum, row) => sum + row.taxableValue, 0);
  const cgst = lineParts.reduce((sum, row) => sum + row.cgst, 0);
  const sgst = lineParts.reduce((sum, row) => sum + row.sgst, 0);
  const igst = lineParts.reduce((sum, row) => sum + row.igst, 0);
  const totalGst = cgst + sgst + igst;
  const freightCharges = toPositiveNumber(source.freightCharges);
  const otherCharges = toPositiveNumber(source.otherCharges);
  const roundOff = toNumber(source.roundOff);
  const totalPoValue = Math.max(0, taxableValue + totalGst + freightCharges + otherCharges + roundOff);
  const advancePaid = Math.min(toPositiveNumber(source.advancePaid), totalPoValue);
  const balancePayable = Math.max(0, totalPoValue - advancePaid);
  return { subtotal, totalDiscount, taxableValue, cgst, sgst, igst, totalGst, freightCharges, otherCharges, roundOff, totalPoValue, advancePaid, balancePayable };
}

function orderedQuantity(order: PurchaseOrder): number {
  return order.items.reduce((sum, item) => sum + item.quantity, 0);
}

function receivedQuantity(order: PurchaseOrder): number {
  return order.items.reduce((sum, item) => sum + item.receivedQuantity, 0);
}

function orderReceivedValue(order: PurchaseOrder): number {
  return order.items.reduce((sum, item) => {
    const line = getLineParts(item, order.gstTreatment);
    const ratio = item.quantity > 0 ? Math.min(item.receivedQuantity / item.quantity, 1) : 0;
    return sum + line.totalLineValue * ratio;
  }, 0);
}

function pendingInvoiceValue(order: PurchaseOrder): number {
  return Math.max(0, calculateOrder(order).totalPoValue - order.invoicedValue);
}

function isPendingOrder(order: PurchaseOrder): boolean {
  if (order.status === "Cancelled" || order.status === "Closed") return false;
  return receivedQuantity(order) < orderedQuantity(order) || pendingInvoiceValue(order) > 0;
}

function createCleanOrder(form: PurchaseOrderForm, existing: PurchaseOrder | null, scope: ReturnType<typeof readScope>): PurchaseOrder {
  const now = new Date().toISOString();
  const items = form.items.map((item) => ({
    id: item.id || createId("po-item"),
    itemServiceName: item.itemServiceName.trim(),
    description: item.description.trim(),
    hsnSac: item.hsnSac.trim(),
    quantity: toPositiveNumber(item.quantity),
    unit: item.unit.trim() || "Nos",
    rate: toPositiveNumber(item.rate),
    discount: toPositiveNumber(item.discount),
    gstRate: item.gstRate.trim() || "0",
    receivedQuantity: existing?.items.find((existingItem) => existingItem.id === item.id)?.receivedQuantity || 0,
  }));
  return {
    id: existing?.id || createId("po"),
    companyId: scope.companyId,
    entityBookId: scope.entityBookId,
    supplierName: form.supplierName.trim(),
    supplierGstin: form.supplierGstin.trim().toUpperCase(),
    supplierAddress: form.supplierAddress.trim(),
    supplierState: form.supplierState.trim(),
    stateCode: form.stateCode.trim() || stateCodeFromGstin(form.supplierGstin),
    contactNumber: form.contactNumber.trim(),
    email: form.email.trim(),
    supplierReference: form.supplierReference.trim(),
    poNumber: form.poNumber.trim(),
    poDate: form.poDate,
    expectedDeliveryDate: form.expectedDeliveryDate,
    supplierQuoteRef: form.supplierQuoteRef.trim(),
    purchasePerson: form.purchasePerson.trim(),
    deliveryLocation: form.deliveryLocation.trim(),
    deliveryTerms: form.deliveryTerms.trim(),
    paymentTerms: form.paymentTerms.trim(),
    creditPeriod: toPositiveNumber(form.creditPeriod),
    gstTreatment: form.gstTreatment,
    remarks: form.remarks.trim(),
    items,
    freightCharges: toPositiveNumber(form.freightCharges),
    otherCharges: toPositiveNumber(form.otherCharges),
    roundOff: toNumber(form.roundOff),
    advancePaid: toPositiveNumber(form.advancePaid),
    status: existing?.status || "Draft",
    invoicedValue: existing?.invoicedValue || 0,
    receipts: existing?.receipts || [],
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function validateForm(form: PurchaseOrderForm, orders: PurchaseOrder[], editingId: string | null): string[] {
  const errors: string[] = [];
  const calculation = calculateOrder(form);
  if (!form.supplierName.trim()) errors.push("Supplier Name is mandatory.");
  if (!form.poNumber.trim()) errors.push("Purchase Order Number is mandatory.");
  if (!form.poDate) errors.push("PO Date is mandatory.");
  if (!form.items.length) errors.push("At least one item/service row is mandatory.");
  if (orders.some((order) => order.id !== editingId && order.poNumber.trim().toLowerCase() === form.poNumber.trim().toLowerCase())) {
    errors.push("Purchase Order Number already exists.");
  }
  for (const [index, item] of form.items.entries()) {
    const lineNumber = index + 1;
    const grossValue = toPositiveNumber(item.quantity) * toPositiveNumber(item.rate);
    if (!item.itemServiceName.trim()) errors.push(`Item / Service Name is mandatory in row ${lineNumber}.`);
    if (toPositiveNumber(item.quantity) <= 0) errors.push(`Quantity must be greater than 0 in row ${lineNumber}.`);
    if (toNumber(item.rate) < 0) errors.push(`Rate cannot be negative in row ${lineNumber}.`);
    if (toPositiveNumber(item.discount) > grossValue) errors.push(`Discount cannot exceed item value in row ${lineNumber}.`);
    if (toNumber(item.gstRate) < 0) errors.push(`GST Rate cannot be negative in row ${lineNumber}.`);
  }
  const poDate = parseDateValue(form.poDate);
  const expectedDate = parseDateValue(form.expectedDeliveryDate);
  if (poDate !== null && expectedDate !== null && expectedDate < poDate) {
    errors.push("Expected Delivery Date cannot be before PO Date.");
  }
  if (toPositiveNumber(form.advancePaid) > calculation.totalPoValue) {
    errors.push("Advance Paid cannot exceed Total PO Value.");
  }
  return errors;
}

function validateReceipt(order: PurchaseOrder, quantities: Record<string, string>): string[] {
  const errors: string[] = [];
  for (const item of order.items) {
    const receivedNow = toPositiveNumber(quantities[item.id]);
    const pending = Math.max(0, item.quantity - item.receivedQuantity);
    if (receivedNow > pending) {
      errors.push(`Received quantity cannot exceed pending quantity for ${item.itemServiceName}.`);
    }
  }
  if (!order.items.some((item) => toPositiveNumber(quantities[item.id]) > 0)) {
    errors.push("Enter received quantity for at least one item.");
  }
  return errors;
}

function updateStatusAfterReceipt(order: PurchaseOrder): PurchaseOrderStatus {
  const totalOrdered = orderedQuantity(order);
  const totalReceived = receivedQuantity(order);
  if (totalReceived <= 0) return order.status === "Approved" ? "Approved" : "Sent to Supplier";
  if (totalOrdered > 0 && totalReceived >= totalOrdered) return "Fully Received";
  return "Partly Received";
}

function rowText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(rowText).join(" ");
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(rowText).join(" ");
  return String(value);
}

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const csv = [headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function openPrintable(title: string, description: string, headers: string[], rows: Array<Array<string | number>>): boolean {
  const printable = window.open("", "_blank", "noopener,noreferrer,width=1100,height=760");
  if (!printable) return false;
  printable.document.write(`
    <html>
      <head>
        <title>${title}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
          h1 { margin: 0; font-size: 22px; }
          p { margin: 6px 0 18px; color: #475569; font-size: 12px; }
          table { border-collapse: collapse; width: 100%; font-size: 11px; }
          th, td { border: 1px solid #e2e8f0; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f8fafc; color: #475569; text-transform: uppercase; }
        </style>
      </head>
      <body>
        <h1>${title}</h1>
        <p>${description}</p>
        <table>
          <thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead>
          <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </body>
    </html>
  `);
  printable.document.close();
  printable.focus();
  return true;
}

function buildRegisterRows(orders: PurchaseOrder[]) {
  return orders.map((order) => {
    const calculation = calculateOrder(order);
    return [
      order.poNumber,
      formatDate(order.poDate),
      order.supplierName,
      order.supplierGstin || "-",
      formatNumber(orderedQuantity(order)),
      formatCurrency(calculation.taxableValue),
      formatCurrency(calculation.totalGst),
      formatCurrency(calculation.totalPoValue),
      formatCurrency(calculation.advancePaid),
      formatCurrency(calculation.balancePayable),
      formatDate(order.expectedDeliveryDate),
      order.purchasePerson || "-",
      order.status,
    ];
  });
}

function getReportRows(report: ReportConfig, orders: PurchaseOrder[]) {
  if (report.key === "pending-po-report") {
    const rows = orders.filter((order) => isPendingOrder(order) || order.status === "Cancelled");
    return {
      headers: ["PO Number", "PO Date", "Supplier", "Total PO Value", "Received Value", "Invoiced Value", "Pending Invoice", "Expected Delivery", "Status"],
      rows: rows.map((order) => {
        const total = calculateOrder(order).totalPoValue;
        return [
          order.poNumber,
          formatDate(order.poDate),
          order.supplierName,
          formatCurrency(total),
          formatCurrency(orderReceivedValue(order)),
          formatCurrency(order.invoicedValue),
          formatCurrency(pendingInvoiceValue(order)),
          formatDate(order.expectedDeliveryDate),
          order.status,
        ];
      }),
    };
  }

  if (report.key === "supplier-wise-po-report") {
    const grouped = new Map<string, { count: number; total: number; received: number; invoiced: number; pending: number }>();
    for (const order of orders) {
      const key = order.supplierName || "Unassigned Supplier";
      const current = grouped.get(key) || { count: 0, total: 0, received: 0, invoiced: 0, pending: 0 };
      current.count += 1;
      current.total += calculateOrder(order).totalPoValue;
      current.received += orderReceivedValue(order);
      current.invoiced += order.invoicedValue;
      current.pending += pendingInvoiceValue(order);
      grouped.set(key, current);
    }
    return {
      headers: ["Supplier", "PO Count", "Total PO Value", "Received Value", "Invoiced Value", "Pending Invoice Value"],
      rows: Array.from(grouped.entries()).map(([supplier, row]) => [
        supplier,
        row.count,
        formatCurrency(row.total),
        formatCurrency(row.received),
        formatCurrency(row.invoiced),
        formatCurrency(row.pending),
      ]),
    };
  }

  if (report.key === "status-wise-po-report") {
    return {
      headers: ["Status", "PO Count", "Total PO Value", "Pending Invoice Value"],
      rows: statusOptions.map((status) => {
        const statusOrders = orders.filter((order) => order.status === status);
        return [
          status,
          statusOrders.length,
          formatCurrency(statusOrders.reduce((sum, order) => sum + calculateOrder(order).totalPoValue, 0)),
          formatCurrency(statusOrders.reduce((sum, order) => sum + pendingInvoiceValue(order), 0)),
        ];
      }),
    };
  }

  if (report.key === "purchase-person-wise-po-report") {
    const grouped = new Map<string, { count: number; total: number; pending: number }>();
    for (const order of orders) {
      const key = order.purchasePerson || "Unassigned";
      const current = grouped.get(key) || { count: 0, total: 0, pending: 0 };
      current.count += 1;
      current.total += calculateOrder(order).totalPoValue;
      current.pending += pendingInvoiceValue(order);
      grouped.set(key, current);
    }
    return {
      headers: ["Purchase Person", "PO Count", "Total PO Value", "Pending Invoice Value"],
      rows: Array.from(grouped.entries()).map(([person, row]) => [person, row.count, formatCurrency(row.total), formatCurrency(row.pending)]),
    };
  }

  if (report.key === "pending-invoice-report") {
    return {
      headers: ["PO Number", "Supplier", "Status", "Total PO Value", "Invoiced Value", "Pending Invoice Value"],
      rows: orders
        .filter((order) => pendingInvoiceValue(order) > 0 && order.status !== "Cancelled")
        .map((order) => [
          order.poNumber,
          order.supplierName,
          order.status,
          formatCurrency(calculateOrder(order).totalPoValue),
          formatCurrency(order.invoicedValue),
          formatCurrency(pendingInvoiceValue(order)),
        ]),
    };
  }

  if (report.key === "cancelled-po-report") {
    return {
      headers: ["PO Number", "PO Date", "Supplier", "Total PO Value", "Remarks"],
      rows: orders
        .filter((order) => order.status === "Cancelled")
        .map((order) => [order.poNumber, formatDate(order.poDate), order.supplierName, formatCurrency(calculateOrder(order).totalPoValue), order.remarks || "-"]),
    };
  }

  return {
    headers: ["PO Number", "PO Date", "Supplier", "GSTIN", "Quantity", "Taxable Value", "GST Amount", "Total PO Value", "Advance Paid", "Balance Payable", "Expected Delivery", "Purchase Person", "Status"],
    rows: buildRegisterRows(orders),
  };
}

function buildPurchaseInvoiceFromOrder(order: PurchaseOrder) {
  const calculation = calculateOrder(order);
  const firstItem = order.items[0] || {
    itemServiceName: "",
    description: "",
    hsnSac: "",
    quantity: 0,
    unit: "",
    rate: 0,
    discount: 0,
    gstRate: "0",
  };
  const invoiceNumber = `PI-${order.poNumber.replace(/[^A-Za-z0-9]/g, "-")}`;
  return {
    id: createId("purchase-invoice"),
    supplierName: order.supplierName,
    supplierGstin: order.supplierGstin,
    supplierAddress: order.supplierAddress,
    supplierState: order.supplierState,
    supplierStateCode: order.stateCode,
    contactNumber: order.contactNumber,
    email: order.email,
    gstRegistrationType: "",
    supplierInvoiceNumber: invoiceNumber,
    supplierInvoiceDate: todayIso(),
    edoxEntryNumber: invoiceNumber,
    gstTaxTreatment: order.gstTreatment,
    purchaseType: "Goods Purchase",
    itemDescription: firstItem.description || firstItem.itemServiceName,
    hsnSac: firstItem.hsnSac,
    quantity: firstItem.quantity,
    unit: firstItem.unit,
    rate: firstItem.rate,
    taxableValue: calculation.taxableValue,
    gstRate: firstItem.gstRate,
    cgstInput: calculation.cgst,
    sgstInput: calculation.sgst,
    igstInput: calculation.igst,
    totalInvoiceValue: calculation.totalPoValue,
    paymentTerms: order.paymentTerms,
    dueDate: order.expectedDeliveryDate,
    remarks: `Converted from Purchase Order ${order.poNumber}`,
    itcStatus: "Eligible",
    reverseCharge: "No",
    rcmTaxLiability: 0,
    paymentMade: order.advancePaid,
    balancePayable: Math.max(0, calculation.totalPoValue - order.advancePaid),
    paymentStatus: order.advancePaid >= calculation.totalPoValue ? "Paid" : "Submitted",
    placeOfSupply: order.supplierState,
    ledger: "Purchase Ledger",
    items: order.items.map((item) => ({
      id: createId("purchase-item"),
      description: item.description || item.itemServiceName,
      hsnSac: item.hsnSac,
      quantity: String(item.quantity),
      unit: item.unit,
      rate: String(item.rate),
      gstRate: item.gstRate,
    })),
    attachments: [],
    purchaseOrderNumber: order.poNumber,
    poReference: order.poNumber,
  };
}

function statusBadgeClass(status: PurchaseOrderStatus): string {
  if (status === "Draft") return "bg-slate-100 text-slate-700";
  if (status === "Approved") return "bg-blue-50 text-blue-700";
  if (status === "Sent to Supplier") return "bg-indigo-50 text-indigo-700";
  if (status === "Partly Received") return "bg-amber-50 text-amber-700";
  if (status === "Fully Received") return "bg-emerald-50 text-emerald-700";
  if (status === "Invoiced") return "bg-teal-50 text-teal-700";
  if (status === "Cancelled") return "bg-rose-50 text-rose-700";
  return "bg-zinc-100 text-zinc-700";
}

export default function BooksPurchaseOrderPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [scope, setScope] = useState(readScope);
  const initialStorageKey = scopedStorageKey(PURCHASE_ORDER_STORAGE_PREFIX, scope.companyId, scope.entityBookId);
  const [activeStorageKey, setActiveStorageKey] = useState(initialStorageKey);
  const [orders, setOrders] = useState<PurchaseOrder[]>(() => readPurchaseOrders(initialStorageKey));
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [receiptOrderId, setReceiptOrderId] = useState<string | null>(null);
  const [convertOrderId, setConvertOrderId] = useState<string | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("purchase-order-register");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showOrderForm, setShowOrderForm] = useState(false);

  const suppliers = useMemo(
    () =>
      readScopedRows(SUPPLIER_STORAGE_PREFIX, scope.companyId, scope.entityBookId, normalizeSupplier, (row) => row.id).filter(
        (row) => row.isActive !== false
      ),
    [scope.companyId, scope.entityBookId]
  );
  const salesPeople = useMemo(
    () =>
      readScopedRows(SALES_PERSON_STORAGE_PREFIX, scope.companyId, scope.entityBookId, normalizeSalesPerson, (row) => row.id).filter(
        (row) => row.isActive !== false
      ),
    [scope.companyId, scope.entityBookId]
  );
  const dispatchAddresses = useMemo(
    () =>
      readScopedRows(DISPATCH_STORAGE_PREFIX, scope.companyId, scope.entityBookId, normalizeDispatch, (row) => row.id).filter(
        (row) => row.isActive !== false
      ),
    [scope.companyId, scope.entityBookId]
  );
  const invoiceSeriesRows = useMemo(
    () =>
      readScopedRows(INVOICE_SERIES_STORAGE_PREFIX, scope.companyId, scope.entityBookId, normalizeSeries, (row) => row.id).filter(
        (row) => row.isActive !== false
      ),
    [scope.companyId, scope.entityBookId]
  );
  const itemMasters = useMemo(() => fallbackItems, []);
  const [form, setForm] = useState<PurchaseOrderForm>(() => createEmptyForm(nextPurchaseOrderNumber(orders, invoiceSeriesRows)));

  const selectedOrder = useMemo(() => orders.find((order) => order.id === selectedOrderId) || null, [orders, selectedOrderId]);
  const receiptOrder = useMemo(() => orders.find((order) => order.id === receiptOrderId) || null, [orders, receiptOrderId]);
  const convertOrder = useMemo(() => orders.find((order) => order.id === convertOrderId) || null, [orders, convertOrderId]);
  const editingOrder = useMemo(() => orders.find((order) => order.id === editingOrderId) || null, [editingOrderId, orders]);
  const calculation = useMemo(() => calculateOrder(form), [form]);
  const selectedReport = reports.find((report) => report.key === selectedReportKey) || reports[0];

  useEffect(() => {
    function handleScopeChange() {
      setScope(readScope());
    }
    window.addEventListener(SELECTED_COMPANY_EVENT, handleScopeChange);
    window.addEventListener(SELECTED_BOOK_EVENT, handleScopeChange);
    window.addEventListener("storage", handleScopeChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleScopeChange);
      window.removeEventListener(SELECTED_BOOK_EVENT, handleScopeChange);
      window.removeEventListener("storage", handleScopeChange);
    };
  }, []);

  useEffect(() => {
    const nextKey = scopedStorageKey(PURCHASE_ORDER_STORAGE_PREFIX, scope.companyId, scope.entityBookId);
    setActiveStorageKey(nextKey);
    const nextOrders = readPurchaseOrders(nextKey);
    setOrders(nextOrders);
    setEditingOrderId(null);
    setShowOrderForm(false);
    setForm(createEmptyForm(nextPurchaseOrderNumber(nextOrders, invoiceSeriesRows)));
  }, [invoiceSeriesRows, scope.companyId, scope.entityBookId]);

  useEffect(() => {
    localStorage.setItem(activeStorageKey, JSON.stringify(orders.map(stripOrderForStorage)));
  }, [activeStorageKey, orders]);

  const summaryCards = useMemo(() => {
    const totalPoValue = orders.reduce((sum, order) => sum + calculateOrder(order).totalPoValue, 0);
    const pendingValue = orders.reduce((sum, order) => sum + pendingInvoiceValue(order), 0);
    return [
      { label: "Total Purchase Orders", value: formatNumber(orders.length), icon: ClipboardCheck },
      { label: "Draft Orders", value: formatNumber(orders.filter((order) => order.status === "Draft").length), icon: FileText },
      { label: "Approved Orders", value: formatNumber(orders.filter((order) => order.status === "Approved").length), icon: BadgeCheck },
      { label: "Sent to Supplier", value: formatNumber(orders.filter((order) => order.status === "Sent to Supplier").length), icon: Send },
      { label: "Partly Received", value: formatNumber(orders.filter((order) => order.status === "Partly Received").length), icon: Truck },
      { label: "Fully Received", value: formatNumber(orders.filter((order) => order.status === "Fully Received").length), icon: PackageCheck },
      { label: "Invoiced Orders", value: formatNumber(orders.filter((order) => order.status === "Invoiced").length), icon: ReceiptText },
      { label: "Cancelled Orders", value: formatNumber(orders.filter((order) => order.status === "Cancelled").length), icon: X },
      { label: "Pending Orders", value: formatNumber(orders.filter(isPendingOrder).length), icon: AlertCircle },
      { label: "Total PO Value", value: formatCurrency(totalPoValue), icon: Banknote },
      { label: "Pending Invoice Value", value: formatCurrency(pendingValue), icon: FileSpreadsheet },
    ];
  }, [orders]);

  function resetForm() {
    setEditingOrderId(null);
    setForm(createEmptyForm(nextPurchaseOrderNumber(orders, invoiceSeriesRows)));
  }

  function openCreateOrderForm() {
    setEditingOrderId(null);
    setForm(createEmptyForm(nextPurchaseOrderNumber(orders, invoiceSeriesRows)));
    setShowOrderForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeOrderForm() {
    resetForm();
    setShowOrderForm(false);
  }

  function updateForm<K extends keyof PurchaseOrderForm>(key: K, value: PurchaseOrderForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function applySupplier(value: string) {
    const supplier = suppliers.find((row) => row.supplierName === value);
    setForm((current) => ({
      ...current,
      supplierName: value,
      supplierGstin: supplier?.supplierGstin || current.supplierGstin,
      supplierAddress: supplier?.supplierAddress || current.supplierAddress,
      supplierState: supplier?.supplierState || current.supplierState,
      stateCode: supplier?.stateCode || stateCodeFromGstin(supplier?.supplierGstin || "") || current.stateCode,
      contactNumber: supplier?.contactNumber || current.contactNumber,
      email: supplier?.email || current.email,
      supplierReference: supplier?.supplierInvoiceNumber || current.supplierReference,
    }));
  }

  function applyPaymentTerms(value: string) {
    const terms = paymentTermOptions.find((row) => row.value === value);
    setForm((current) => ({
      ...current,
      paymentTerms: value,
      creditPeriod: terms ? String(terms.creditPeriod) : current.creditPeriod,
    }));
  }

  function applyItemSelection(itemId: string, itemName: string) {
    const item = itemMasters.find((row) => row.name === itemName);
    setForm((current) => ({
      ...current,
      items: current.items.map((row) =>
        row.id === itemId
          ? {
              ...row,
              itemServiceName: itemName,
              description: item?.description || row.description,
              hsnSac: item?.hsnSac || row.hsnSac,
              unit: item?.unit || row.unit,
              rate: item ? String(item.rate) : row.rate,
              gstRate: item?.gstRate || row.gstRate,
            }
          : row
      ),
    }));
  }

  function updateItem(id: string, key: keyof PurchaseOrderFormItem, value: string) {
    if (key === "itemServiceName") {
      applyItemSelection(id, value);
      return;
    }
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, [key]: value } : item)),
    }));
  }

  function addItem() {
    setForm((current) => ({ ...current, items: [...current.items, newFormItem()] }));
  }

  function removeItem(id: string) {
    setForm((current) => ({
      ...current,
      items: current.items.length > 1 ? current.items.filter((item) => item.id !== id) : current.items,
    }));
  }

  function saveOrder() {
    const errors = validateForm(form, orders, editingOrderId);
    if (errors.length) {
      toast.error(errors[0]);
      return;
    }
    setBusyAction("save");
    const existing = editingOrderId ? orders.find((order) => order.id === editingOrderId) || null : null;
    const cleaned = createCleanOrder(form, existing, scope);
    setOrders((current) => (existing ? current.map((order) => (order.id === existing.id ? cleaned : order)) : [cleaned, ...current]));
    setEditingOrderId(null);
    setForm(createEmptyForm(nextPurchaseOrderNumber(existing ? orders : [cleaned, ...orders], invoiceSeriesRows)));
    setShowOrderForm(false);
    setBusyAction(null);
    toast.success(existing ? "Purchase Order updated." : "Purchase Order saved as Draft.");
  }

  function editOrder(order: PurchaseOrder) {
    setEditingOrderId(order.id);
    setForm(formFromOrder(order));
    setShowOrderForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function deleteOrder(order: PurchaseOrder) {
    if (order.invoicedValue > 0 || order.status === "Invoiced") {
      toast.error("Cannot delete Purchase Order if invoice already exists against it.");
      return;
    }
    setOrders((current) => current.filter((row) => row.id !== order.id));
    if (editingOrderId === order.id) resetForm();
    toast.success("Purchase Order deleted.");
  }

  function setOrderStatus(order: PurchaseOrder, status: PurchaseOrderStatus, successMessage: string) {
    if (order.status === "Cancelled" && status !== "Closed") {
      toast.error("Cancelled Purchase Order cannot be moved to another status.");
      return;
    }
    setBusyAction(`${status}-${order.id}`);
    setOrders((current) =>
      current.map((row) => (row.id === order.id ? { ...row, status, updatedAt: new Date().toISOString() } : row))
    );
    setBusyAction(null);
    toast.success(successMessage);
  }

  function openReceipt(order: PurchaseOrder) {
    if (order.status === "Cancelled") {
      toast.error("Cannot mark receipt for a Cancelled Purchase Order.");
      return;
    }
    setReceiptOrderId(order.id);
  }

  function convertToInvoice(order: PurchaseOrder) {
    if (order.status === "Cancelled") {
      toast.error("Cannot convert Cancelled Purchase Order into Purchase Invoice.");
      return;
    }
    setConvertOrderId(order.id);
  }

  function confirmInvoiceConversion(order: PurchaseOrder) {
    const invoice = buildPurchaseInvoiceFromOrder(order);
    const invoiceKey = scopedStorageKey(PURCHASE_INVOICE_STORAGE_PREFIX, scope.companyId, scope.entityBookId);
    const existingInvoices = readJsonArray(invoiceKey);
    if (existingInvoices.some((row) => String((row as Record<string, unknown>).purchaseOrderNumber || (row as Record<string, unknown>).poReference || "") === order.poNumber)) {
      toast.error("A Purchase Invoice already exists for this Purchase Order.");
      return;
    }
    setBusyAction(`convert-${order.id}`);
    localStorage.setItem(invoiceKey, JSON.stringify([invoice, ...existingInvoices]));
    const totalPoValue = calculateOrder(order).totalPoValue;
    setOrders((current) =>
      current.map((row) =>
        row.id === order.id
          ? { ...row, status: "Invoiced", invoicedValue: totalPoValue, updatedAt: new Date().toISOString() }
          : row
      )
    );
    setConvertOrderId(null);
    setBusyAction(null);
    toast.success("Purchase Order converted into Purchase Invoice.");
  }

  function exportRegister(format: "excel" | "pdf" | "print", rows = orders) {
    const headers = ["PO Number", "PO Date", "Supplier", "GSTIN", "Quantity", "Taxable Value", "GST Amount", "Total PO Value", "Advance Paid", "Balance Payable", "Expected Delivery", "Purchase Person", "Status"];
    const exportRows = buildRegisterRows(rows);
    if (format === "excel") {
      downloadCsv("purchase-order-register.csv", headers, exportRows);
      toast.success("Purchase Order Register exported.");
      return;
    }
    if (openPrintable("Purchase Order Register", "Purchase order register export preview.", headers, exportRows)) {
      toast.success(format === "pdf" ? "Purchase Order Register opened for PDF export." : "Purchase Order Register opened for printing.");
    } else {
      toast.error("Unable to open print view. Please allow pop-ups and try again.");
    }
  }

  function exportReport(format: "excel" | "pdf" | "print", reportOrders: PurchaseOrder[]) {
    const preview = getReportRows(selectedReport, reportOrders);
    const filename = `${selectedReport.key}.csv`;
    if (format === "excel") {
      downloadCsv(filename, preview.headers, preview.rows);
      toast.success(`${selectedReport.title} exported.`);
      return;
    }
    if (openPrintable(selectedReport.title, selectedReport.description, preview.headers, preview.rows)) {
      toast.success(`${selectedReport.title} opened.`);
    } else {
      toast.error("Unable to open report print view. Please allow pop-ups and try again.");
    }
  }

  const purchaseOrderColumns: TableColumn<PurchaseOrder>[] = [
    {
      key: "po",
      header: "Purchase Order",
      render: (order) => (
        <div>
          <button type="button" onClick={() => setSelectedOrderId(order.id)} className="font-semibold text-slate-900 hover:text-slate-600">
            {order.poNumber}
          </button>
          <p className="mt-1 text-[11px] text-slate-500">{formatDate(order.poDate)}</p>
        </div>
      ),
    },
    {
      key: "supplier",
      header: "Supplier",
      render: (order) => (
        <div>
          <p className="font-medium text-slate-900">{order.supplierName}</p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">{order.supplierGstin || "-"}</p>
        </div>
      ),
    },
    { key: "qty", header: "Total Quantity", className: "text-right", render: (order) => formatNumber(orderedQuantity(order)) },
    { key: "taxable", header: "Taxable Value", className: "text-right", render: (order) => formatCurrency(calculateOrder(order).taxableValue) },
    { key: "gst", header: "GST Amount", className: "text-right", render: (order) => formatCurrency(calculateOrder(order).totalGst) },
    { key: "total", header: "Total PO Value", className: "text-right", render: (order) => formatCurrency(calculateOrder(order).totalPoValue) },
    { key: "advance", header: "Advance Paid", className: "text-right", render: (order) => formatCurrency(order.advancePaid) },
    { key: "balance", header: "Balance Payable", className: "text-right", render: (order) => formatCurrency(calculateOrder(order).balancePayable) },
    { key: "delivery", header: "Expected Delivery", render: (order) => formatDate(order.expectedDeliveryDate) },
    { key: "person", header: "Purchase Person", render: (order) => order.purchasePerson || "-" },
    { key: "status", header: "Status", render: (order) => <StatusBadge status={order.status} /> },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (order) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <IconButton title="View" icon={Eye} onClick={() => setSelectedOrderId(order.id)} />
          <IconButton title="Edit" icon={Edit3} onClick={() => editOrder(order)} />
          <IconButton title="Approve" icon={BadgeCheck} onClick={() => setOrderStatus(order, "Approved", "Purchase Order approved.")} disabled={order.status !== "Draft"} />
          <IconButton title="Send to Supplier" icon={Send} onClick={() => setOrderStatus(order, "Sent to Supplier", "Purchase Order marked as sent to supplier.")} disabled={order.status === "Cancelled" || order.status === "Invoiced"} />
          <IconButton title="Mark Receipt" icon={Truck} onClick={() => openReceipt(order)} disabled={order.status === "Cancelled" || order.status === "Invoiced"} />
          <IconButton title="Cancel" icon={X} onClick={() => setOrderStatus(order, "Cancelled", "Purchase Order cancelled.")} disabled={order.status === "Invoiced" || order.status === "Closed"} />
          <IconButton title="Convert to Purchase Invoice" icon={ReceiptText} onClick={() => convertToInvoice(order)} disabled={order.status === "Cancelled" || order.status === "Invoiced"} />
          <IconButton title="Print" icon={Printer} onClick={() => printSingleOrder(order)} />
          <IconButton title="Delete" icon={Trash2} onClick={() => deleteOrder(order)} disabled={order.status === "Invoiced" || order.invoicedValue > 0} danger />
        </div>
      ),
    },
  ];

  function printSingleOrder(order: PurchaseOrder) {
    const headers = ["Item / Service", "HSN / SAC", "Quantity", "Unit", "Rate", "Discount", "Taxable", "GST", "Total"];
    const rows = order.items.map((item) => {
      const line = getLineParts(item, order.gstTreatment);
      return [
        item.itemServiceName,
        item.hsnSac || "-",
        formatNumber(item.quantity),
        item.unit,
        formatCurrency(item.rate),
        formatCurrency(item.discount),
        formatCurrency(line.taxableValue),
        formatCurrency(line.cgst + line.sgst + line.igst),
        formatCurrency(line.totalLineValue),
      ];
    });
    if (openPrintable(`Purchase Order ${order.poNumber}`, `${order.supplierName} | ${formatDate(order.poDate)}`, headers, rows)) {
      toast.success(`${order.poNumber} opened for printing.`);
    } else {
      toast.error("Unable to open print view. Please allow pop-ups and try again.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase text-slate-500">Books / Purchase Order</p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">Purchase Order</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Confirm supplier orders before purchase invoice creation, track receipts, and monitor pending invoice value.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton icon={Plus} label="Create Purchase Order" onClick={openCreateOrderForm} primary />
          <ActionButton icon={Download} label="Export Excel" onClick={() => exportRegister("excel")} />
          <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportRegister("pdf")} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-6">
        {summaryCards.map((card) => (
          <SummaryCard key={card.label} {...card} />
        ))}
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <p>
            Purchase Order does not create accounting impact. Accounting entry will be passed only after creating Purchase Invoice.
          </p>
        </div>
      </div>

      {showOrderForm ? (
        <Dialog
          title={editingOrder ? `Edit ${editingOrder.poNumber}` : "Create Purchase Order"}
          subtitle="Use existing Books Masters wherever available for supplier, numbering, person, and delivery location values."
          onClose={closeOrderForm}
        >
          <div className="space-y-4">
            <FormSection title="Supplier Details" icon={FileText}>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <SelectField
                  label="Supplier Name"
                  value={form.supplierName}
                  onChange={applySupplier}
                  required
                  options={suppliers.map((supplier) => ({ value: supplier.supplierName, label: supplier.supplierName }))}
                  mastersPath="/module/books/masters/suppliers"
                  placeholder={suppliers.length ? "Select supplier" : "No supplier master found"}
                />
                <Field label="Supplier GSTIN" value={form.supplierGstin} onChange={(value) => updateForm("supplierGstin", value.toUpperCase())} />
                <Field label="Supplier State" value={form.supplierState} onChange={(value) => updateForm("supplierState", value)} />
                <Field label="State Code" value={form.stateCode} onChange={(value) => updateForm("stateCode", value)} />
                <Field label="Contact Number" value={form.contactNumber} onChange={(value) => updateForm("contactNumber", value)} />
                <Field label="Email" type="email" value={form.email} onChange={(value) => updateForm("email", value)} />
                <Field label="Supplier KYC / Master Ref" value={form.supplierReference} onChange={(value) => updateForm("supplierReference", value)} />
                <TextAreaField label="Supplier Address" value={form.supplierAddress} onChange={(value) => updateForm("supplierAddress", value)} />
              </div>
            </FormSection>

          <FormSection title="Purchase Order Details" icon={Hash}>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <Field label="Purchase Order Number" value={form.poNumber} onChange={(value) => updateForm("poNumber", value)} required mastersPath="/module/books/masters/invoice-series" />
              <Field label="PO Date" type="date" value={form.poDate} onChange={(value) => updateForm("poDate", value)} required />
              <Field label="Expected Delivery Date" type="date" value={form.expectedDeliveryDate} onChange={(value) => updateForm("expectedDeliveryDate", value)} />
              <Field label="Supplier Quote / Reference Number" value={form.supplierQuoteRef} onChange={(value) => updateForm("supplierQuoteRef", value)} />
              <SelectField
                label="Purchase Person"
                value={form.purchasePerson}
                onChange={(value) => updateForm("purchasePerson", value)}
                options={salesPeople.map((person) => ({ value: person.personName, label: `${person.personName}${person.employeeCode ? ` (${person.employeeCode})` : ""}` }))}
                mastersPath="/module/books/masters/sales-person"
              />
              <SelectField
                label="Delivery Location"
                value={form.deliveryLocation}
                onChange={(value) => updateForm("deliveryLocation", value)}
                options={dispatchAddresses.map((address) => ({ value: buildAddressLabel(address), label: buildAddressLabel(address) }))}
                mastersPath="/module/books/masters/dispatch-from"
              />
              <SelectField
                label="Delivery Terms"
                value={form.deliveryTerms}
                onChange={(value) => updateForm("deliveryTerms", value)}
                options={deliveryTermOptions.map((value) => ({ value, label: value }))}
                mastersPath="/module/books/masters"
              />
              <SelectField
                label="Payment Terms"
                value={form.paymentTerms}
                onChange={applyPaymentTerms}
                options={paymentTermOptions.map((row) => ({ value: row.value, label: row.value }))}
                mastersPath="/module/books/masters"
              />
              <Field label="Credit Period" type="number" value={form.creditPeriod} onChange={(value) => updateForm("creditPeriod", value)} />
              <SelectField
                label="GST Tax Treatment"
                value={form.gstTreatment}
                onChange={(value) => updateForm("gstTreatment", value as GstTreatment)}
                options={[
                  { value: "Intra-state", label: "Intra-state (CGST + SGST)" },
                  { value: "Inter-state", label: "Inter-state (IGST)" },
                ]}
                includePlaceholder={false}
              />
              <TextAreaField label="Remarks" value={form.remarks} onChange={(value) => updateForm("remarks", value)} />
            </div>
          </FormSection>

          <FormSection title="Item / Service Details" icon={PackageCheck}>
            <PurchaseOrderItemsTable
              items={form.items}
              gstTreatment={form.gstTreatment}
              itemMasters={itemMasters}
              onChange={updateItem}
              onAdd={addItem}
              onRemove={removeItem}
            />
          </FormSection>

          <div className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
            <FormSection title="Charges and Advance" icon={Banknote}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Freight / Delivery Charges" type="number" value={form.freightCharges} onChange={(value) => updateForm("freightCharges", value)} />
                <Field label="Other Charges" type="number" value={form.otherCharges} onChange={(value) => updateForm("otherCharges", value)} />
                <Field label="Round Off" type="number" value={form.roundOff} onChange={(value) => updateForm("roundOff", value)} />
                <Field label="Advance Paid, if any" type="number" value={form.advancePaid} onChange={(value) => updateForm("advancePaid", value)} />
              </div>
            </FormSection>
            <FormSection title="Purchase Order Value Summary" icon={FileSpreadsheet}>
              <CalculationSummary calculation={calculation} />
            </FormSection>
          </div>

          <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
            <ActionButton icon={X} label="Cancel" onClick={closeOrderForm} />
            <ActionButton icon={RotateCcw} label="Clear" onClick={resetForm} />
            <ActionButton icon={Save} label={busyAction === "save" ? "Saving..." : editingOrder ? "Update Purchase Order" : "Save Purchase Order"} onClick={saveOrder} primary disabled={busyAction === "save"} />
          </div>
          </div>
        </Dialog>
      ) : null}

      <section className="rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Pending Purchase Orders" subtitle="Orders not yet received, partly received, pending invoice, cancelled, and supplier-wise pending values." icon={AlertCircle} />
        <PendingOrdersTable orders={orders} onView={(order) => setSelectedOrderId(order.id)} onConvert={convertToInvoice} />
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Goods Receipt / Service Receipt Tracking" subtitle="Receipt quantities tracked against Purchase Orders update Partly Received and Fully Received status." icon={Truck} />
        <ReceiptTrackingTable orders={orders} onMarkReceipt={openReceipt} />
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Purchase Order Register" subtitle="Search, filter, paginate, export, print, and manage Purchase Orders." icon={ClipboardCheck} />
        <PurchaseOrderRegisterTable
          rows={orders}
          columns={purchaseOrderColumns}
          suppliers={suppliers.map((supplier) => supplier.supplierName)}
          salesPeople={salesPeople.map((person) => person.personName)}
          onExportExcel={(rows) => exportRegister("excel", rows)}
          onExportPdf={(rows) => exportRegister("pdf", rows)}
          onPrint={(rows) => exportRegister("print", rows)}
        />
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <SectionHeader title="Purchase Order Reports" subtitle="Register, pending, supplier-wise, status-wise, purchase person-wise, pending invoice, and cancelled PO reports." icon={FileSpreadsheet} />
        <ReportsPanel
          orders={orders}
          selectedReport={selectedReport}
          selectedReportKey={selectedReportKey}
          onSelectReport={setSelectedReportKey}
          suppliers={suppliers.map((supplier) => supplier.supplierName)}
          salesPeople={salesPeople.map((person) => person.personName)}
          onExport={exportReport}
        />
      </section>

      {selectedOrder ? <OrderViewDialog order={selectedOrder} onClose={() => setSelectedOrderId(null)} onPrint={printSingleOrder} /> : null}
      {receiptOrder ? (
        <ReceiptDialog
          order={receiptOrder}
          onClose={() => setReceiptOrderId(null)}
          onSave={(receiptDate, receiptType, remarks, quantities) => {
            const errors = validateReceipt(receiptOrder, quantities);
            if (errors.length) {
              toast.error(errors[0]);
              return;
            }
            const receiptLines: ReceiptLine[] = receiptOrder.items
              .map((item) => {
                const receivedNow = toPositiveNumber(quantities[item.id]);
                return {
                  itemId: item.id,
                  itemServiceName: item.itemServiceName,
                  orderedQuantity: item.quantity,
                  receivedQuantity: receivedNow,
                  pendingQuantity: Math.max(0, item.quantity - item.receivedQuantity - receivedNow),
                };
              })
              .filter((line) => line.receivedQuantity > 0);
            const receipt: PurchaseOrderReceipt = {
              id: createId("po-receipt"),
              poNumber: receiptOrder.poNumber,
              supplierName: receiptOrder.supplierName,
              receiptDate,
              receiptType,
              remarks,
              lines: receiptLines,
            };
            const updatedItems = receiptOrder.items.map((item) => ({
              ...item,
              receivedQuantity: item.receivedQuantity + toPositiveNumber(quantities[item.id]),
            }));
            const draftOrder = { ...receiptOrder, items: updatedItems, receipts: [receipt, ...receiptOrder.receipts] };
            setOrders((current) =>
              current.map((order) =>
                order.id === receiptOrder.id
                  ? { ...draftOrder, status: updateStatusAfterReceipt(draftOrder), updatedAt: new Date().toISOString() }
                  : order
              )
            );
            setReceiptOrderId(null);
            toast.success("Receipt marked against Purchase Order.");
          }}
        />
      ) : null}
      {convertOrder ? (
        <ConvertInvoiceDialog
          order={convertOrder}
          busy={busyAction === `convert-${convertOrder.id}`}
          onClose={() => setConvertOrderId(null)}
          onConfirm={() => confirmInvoiceConversion(convertOrder)}
          onOpenPurchase={() => navigate("/module/books/purchase")}
        />
      ) : null}
    </div>
  );
}

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <p className="mt-3 text-lg font-bold text-slate-900">{value}</p>
    </div>
  );
}

function SectionHeader({ title, subtitle, icon: Icon }: { title: string; subtitle: string; icon: LucideIcon }) {
  return (
    <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
          <Icon className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-sm font-bold text-slate-900">{title}</h2>
          <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
        </div>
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

function MastersButton({ path }: { path?: string }) {
  const navigate = useNavigate();
  if (!path) return null;
  return (
    <button
      type="button"
      onClick={() => navigate(path)}
      className="mt-1 inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
      title="Open Masters"
      aria-label="Open Masters"
    >
      <ExternalLink className="h-3.5 w-3.5" />
    </button>
  );
}

function Field({
  label,
  value,
  onChange,
  required = false,
  type = "text",
  mastersPath,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  mastersPath?: string;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <div className="flex gap-1.5">
        <input
          type={type}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required={required}
          className="mt-1 h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
        />
        <MastersButton path={mastersPath} />
      </div>
    </label>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block md:col-span-2">
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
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
  mastersPath,
  placeholder = "Select",
  includePlaceholder = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  required?: boolean;
  mastersPath?: string;
  placeholder?: string;
  includePlaceholder?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <div className="flex gap-1.5">
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required={required}
          className="mt-1 h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
        >
          {includePlaceholder ? <option value="">{placeholder}</option> : null}
          {options.map((option) => (
            <option key={`${label}-${option.value}`} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <MastersButton path={mastersPath} />
      </div>
    </label>
  );
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  primary = false,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        primary
          ? "bg-slate-900 text-white hover:bg-slate-800"
          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function IconButton({
  icon: Icon,
  title,
  onClick,
  disabled = false,
  danger = false,
}: {
  icon: LucideIcon;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition disabled:cursor-not-allowed disabled:opacity-35",
        danger ? "hover:bg-rose-50 hover:text-rose-700" : "hover:bg-slate-50 hover:text-slate-900"
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function StatusBadge({ status }: { status: PurchaseOrderStatus }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold", statusBadgeClass(status))}>{status}</span>;
}

function CalculationSummary({ calculation }: { calculation: PurchaseOrderCalculation }) {
  const rows = [
    ["Subtotal", calculation.subtotal],
    ["Total Discount", calculation.totalDiscount],
    ["Taxable Value", calculation.taxableValue],
    ["CGST", calculation.cgst],
    ["SGST", calculation.sgst],
    ["IGST", calculation.igst],
    ["Total GST", calculation.totalGst],
    ["Freight / Delivery Charges", calculation.freightCharges],
    ["Other Charges", calculation.otherCharges],
    ["Round Off", calculation.roundOff],
    ["Total PO Value", calculation.totalPoValue],
    ["Advance Paid", calculation.advancePaid],
    ["Balance Payable", calculation.balancePayable],
  ];
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={String(label)} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="text-xs text-slate-500">{label}</span>
          <span className="text-xs font-bold text-slate-900">{formatCurrency(Number(value))}</span>
        </div>
      ))}
    </div>
  );
}

function PurchaseOrderItemsTable({
  items,
  gstTreatment,
  itemMasters,
  onChange,
  onAdd,
  onRemove,
}: {
  items: PurchaseOrderFormItem[];
  gstTreatment: GstTreatment;
  itemMasters: ItemServiceMaster[];
  onChange: (id: string, key: keyof PurchaseOrderFormItem, value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  const navigate = useNavigate();
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[1320px] text-xs">
          <thead>
            <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
              <th className="px-2 py-2">Item / Service Name *</th>
              <th className="px-2 py-2">Description</th>
              <th className="px-2 py-2">HSN / SAC</th>
              <th className="px-2 py-2">Quantity *</th>
              <th className="px-2 py-2">Unit</th>
              <th className="px-2 py-2">Rate *</th>
              <th className="px-2 py-2">Discount</th>
              <th className="px-2 py-2">Taxable Value</th>
              <th className="px-2 py-2">GST Rate</th>
              <th className="px-2 py-2">CGST</th>
              <th className="px-2 py-2">SGST</th>
              <th className="px-2 py-2">IGST</th>
              <th className="px-2 py-2">Total Line Value</th>
              <th className="px-2 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const line = getLineParts(item, gstTreatment);
              return (
                <tr key={item.id} className="border-t border-slate-100 align-top">
                  <td className="px-2 py-2">
                    <div className="flex gap-1.5">
                      <select
                        aria-label={`Item / Service ${index + 1}`}
                        value={item.itemServiceName}
                        onChange={(event) => onChange(item.id, "itemServiceName", event.target.value)}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                      >
                        <option value="">Select item</option>
                        {itemMasters.map((master) => (
                          <option key={master.id} value={master.name}>
                            {master.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => navigate("/module/books/masters")}
                        className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                        title="Open Masters"
                        aria-label="Open Masters"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                  <EditableCell value={item.description} onChange={(value) => onChange(item.id, "description", value)} label={`Description ${index + 1}`} />
                  <EditableCell value={item.hsnSac} onChange={(value) => onChange(item.id, "hsnSac", value)} label={`HSN ${index + 1}`} />
                  <EditableCell type="number" value={item.quantity} onChange={(value) => onChange(item.id, "quantity", value)} label={`Quantity ${index + 1}`} />
                  <td className="px-2 py-2">
                    <div className="flex gap-1.5">
                      <select
                        aria-label={`Unit ${index + 1}`}
                        value={item.unit}
                        onChange={(event) => onChange(item.id, "unit", event.target.value)}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                      >
                        {unitOptions.map((unit) => (
                          <option key={unit} value={unit}>
                            {unit}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => navigate("/module/books/masters")}
                        className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                        title="Open Masters"
                        aria-label="Open Masters"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                  <EditableCell type="number" value={item.rate} onChange={(value) => onChange(item.id, "rate", value)} label={`Rate ${index + 1}`} />
                  <EditableCell type="number" value={item.discount} onChange={(value) => onChange(item.id, "discount", value)} label={`Discount ${index + 1}`} />
                  <td className="px-2 py-2 font-semibold text-slate-900">{formatCurrency(line.taxableValue)}</td>
                  <td className="px-2 py-2">
                    <select
                      aria-label={`GST Rate ${index + 1}`}
                      value={item.gstRate}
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
                  <td className="px-2 py-2">{formatCurrency(line.cgst)}</td>
                  <td className="px-2 py-2">{formatCurrency(line.sgst)}</td>
                  <td className="px-2 py-2">{formatCurrency(line.igst)}</td>
                  <td className="px-2 py-2 font-semibold text-slate-900">{formatCurrency(line.totalLineValue)}</td>
                  <td className="px-2 py-2 text-right">
                    <IconButton title="Delete row" icon={Trash2} onClick={() => onRemove(item.id)} disabled={items.length <= 1} danger />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ActionButton icon={Plus} label="Add Item" onClick={onAdd} />
    </div>
  );
}

function EditableCell({
  value,
  onChange,
  label,
  type = "text",
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  type?: string;
}) {
  return (
    <td className="px-2 py-2">
      <input
        aria-label={label}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      />
    </td>
  );
}

function PurchaseOrderRegisterTable({
  rows,
  columns,
  suppliers,
  salesPeople,
  onExportExcel,
  onExportPdf,
  onPrint,
}: {
  rows: PurchaseOrder[];
  columns: TableColumn<PurchaseOrder>[];
  suppliers: string[];
  salesPeople: string[];
  onExportExcel: (rows: PurchaseOrder[]) => void;
  onExportPdf: (rows: PurchaseOrder[]) => void;
  onPrint: (rows: PurchaseOrder[]) => void;
}) {
  const filtered = useFilteredOrders(rows, suppliers, salesPeople);
  const pageSize = 6;
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(filtered.rows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.rows.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => setPage(1), [filtered.query, filtered.supplier, filtered.status, filtered.person, filtered.fromDate, filtered.toDate]);

  return (
    <div>
      <FilterBar {...filtered} onExportExcel={() => onExportExcel(filtered.rows)} onExportPdf={() => onExportPdf(filtered.rows)} onPrint={() => onPrint(filtered.rows)} />
      {pageRows.length === 0 ? (
        <EmptyState message="No Purchase Orders found for the selected filters." />
      ) : (
        <>
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="w-full min-w-[1560px] text-xs">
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
                  <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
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
          <Pagination page={safePage} pageCount={pageCount} total={filtered.rows.length} start={(safePage - 1) * pageSize + 1} end={Math.min(safePage * pageSize, filtered.rows.length)} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function useFilteredOrders(rows: PurchaseOrder[], suppliers: string[], salesPeople: string[]) {
  const [query, setQuery] = useState("");
  const [supplier, setSupplier] = useState("");
  const [status, setStatus] = useState("");
  const [person, setPerson] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const from = parseDateValue(fromDate);
    const to = parseDateValue(toDate);
    return rows.filter((row) => {
      const rowDate = parseDateValue(row.poDate);
      return (
        (!normalizedQuery || rowText(row).toLowerCase().includes(normalizedQuery)) &&
        (!supplier || row.supplierName === supplier) &&
        (!status || row.status === status) &&
        (!person || row.purchasePerson === person) &&
        (from === null || (rowDate !== null && rowDate >= from)) &&
        (to === null || (rowDate !== null && rowDate <= to))
      );
    });
  }, [fromDate, person, query, rows, status, supplier, toDate]);
  return { rows: filteredRows, query, setQuery, supplier, setSupplier, status, setStatus, person, setPerson, fromDate, setFromDate, toDate, setToDate, suppliers, salesPeople };
}

function FilterBar({
  query,
  setQuery,
  supplier,
  setSupplier,
  status,
  setStatus,
  person,
  setPerson,
  fromDate,
  setFromDate,
  toDate,
  setToDate,
  suppliers,
  salesPeople,
  onExportExcel,
  onExportPdf,
  onPrint,
}: ReturnType<typeof useFilteredOrders> & {
  onExportExcel: () => void;
  onExportPdf: () => void;
  onPrint: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 xl:flex-row xl:items-center">
      <div className="relative xl:w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search Purchase Orders"
          className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
        />
      </div>
      <SmallSelect label="Supplier" value={supplier} onChange={setSupplier} options={suppliers} />
      <SmallSelect label="Status" value={status} onChange={setStatus} options={statusOptions} />
      <SmallSelect label="Purchase Person" value={person} onChange={setPerson} options={salesPeople} />
      <div className="grid gap-2 sm:grid-cols-2 xl:w-[300px]">
        <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200" aria-label="From date" />
        <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200" aria-label="To date" />
      </div>
      <div className="flex flex-wrap gap-2 xl:ml-auto">
        <ActionButton icon={Download} label="Excel" onClick={onExportExcel} />
        <ActionButton icon={FileDown} label="PDF" onClick={onExportPdf} />
        <ActionButton icon={Printer} label="Print" onClick={onPrint} />
      </div>
    </div>
  );
}

function SmallSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: readonly string[] }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200 xl:w-44"
    >
      <option value="">All {label}</option>
      {options.filter(Boolean).map((option) => (
        <option key={`${label}-${option}`} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}

function Pagination({ page, pageCount, total, start, end, onPage }: { page: number; pageCount: number; total: number; start: number; end: number; onPage: (page: number) => void }) {
  return (
    <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
      <span>
        Showing {total ? start : 0}-{end} of {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => onPage(Math.max(1, page - 1))} disabled={page === 1} className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
          <ChevronLeft className="h-3.5 w-3.5" />
          Prev
        </button>
        <span className="px-2 text-slate-600">
          {page} / {pageCount}
        </span>
        <button type="button" onClick={() => onPage(Math.min(pageCount, page + 1))} disabled={page === pageCount} className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
          Next
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function PendingOrdersTable({ orders, onView, onConvert }: { orders: PurchaseOrder[]; onView: (order: PurchaseOrder) => void; onConvert: (order: PurchaseOrder) => void }) {
  const pendingRows = orders.filter((order) => isPendingOrder(order) || order.status === "Cancelled");
  if (!pendingRows.length) return <EmptyState message="No pending, partly received, pending invoice, or cancelled Purchase Orders." />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1180px] text-xs">
        <thead>
          <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
            {["Purchase Order Number", "PO Date", "Supplier Name", "Total PO Value", "Received Value", "Invoiced Value", "Pending Invoice Value", "Expected Delivery Date", "Status", "Actions"].map((header) => (
              <th key={header} className="px-3 py-2.5">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pendingRows.map((order) => (
            <tr key={order.id} className="border-t border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-3 font-semibold text-slate-900">{order.poNumber}</td>
              <td className="px-3 py-3">{formatDate(order.poDate)}</td>
              <td className="px-3 py-3">{order.supplierName}</td>
              <td className="px-3 py-3">{formatCurrency(calculateOrder(order).totalPoValue)}</td>
              <td className="px-3 py-3">{formatCurrency(orderReceivedValue(order))}</td>
              <td className="px-3 py-3">{formatCurrency(order.invoicedValue)}</td>
              <td className="px-3 py-3 font-semibold text-slate-900">{formatCurrency(pendingInvoiceValue(order))}</td>
              <td className="px-3 py-3">{formatDate(order.expectedDeliveryDate)}</td>
              <td className="px-3 py-3"><StatusBadge status={order.status} /></td>
              <td className="px-3 py-3">
                <div className="flex gap-1.5">
                  <IconButton title="View" icon={Eye} onClick={() => onView(order)} />
                  <IconButton title="Convert to Purchase Invoice" icon={ReceiptText} onClick={() => onConvert(order)} disabled={order.status === "Cancelled" || order.status === "Invoiced"} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReceiptTrackingTable({ orders, onMarkReceipt }: { orders: PurchaseOrder[]; onMarkReceipt: (order: PurchaseOrder) => void }) {
  const rows = orders.flatMap((order) =>
    order.items.map((item) => ({
      id: `${order.id}-${item.id}`,
      order,
      item,
      pending: Math.max(0, item.quantity - item.receivedQuantity),
    }))
  );
  if (!rows.length) return <EmptyState message="Create a Purchase Order to track goods or service receipts." />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1080px] text-xs">
        <thead>
          <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
            {["PO Number", "Supplier Name", "Item / Service", "Ordered Quantity", "Received Quantity", "Pending Quantity", "Latest Receipt Date", "Receipt Type", "Remarks", "Actions"].map((header) => (
              <th key={header} className="px-3 py-2.5">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, order, item, pending }) => {
            const latestReceipt = order.receipts[0];
            return (
              <tr key={id} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="px-3 py-3 font-semibold text-slate-900">{order.poNumber}</td>
                <td className="px-3 py-3">{order.supplierName}</td>
                <td className="px-3 py-3">{item.itemServiceName}</td>
                <td className="px-3 py-3">{formatNumber(item.quantity)}</td>
                <td className="px-3 py-3">{formatNumber(item.receivedQuantity)}</td>
                <td className="px-3 py-3 font-semibold text-slate-900">{formatNumber(pending)}</td>
                <td className="px-3 py-3">{formatDate(latestReceipt?.receiptDate || "")}</td>
                <td className="px-3 py-3">{latestReceipt?.receiptType || "-"}</td>
                <td className="px-3 py-3">{latestReceipt?.remarks || "-"}</td>
                <td className="px-3 py-3">
                  <ActionButton icon={Truck} label="Mark Receipt" onClick={() => onMarkReceipt(order)} disabled={pending <= 0 || order.status === "Cancelled" || order.status === "Invoiced"} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ReportsPanel({
  orders,
  selectedReport,
  selectedReportKey,
  onSelectReport,
  suppliers,
  salesPeople,
  onExport,
}: {
  orders: PurchaseOrder[];
  selectedReport: ReportConfig;
  selectedReportKey: ReportKey;
  onSelectReport: (key: ReportKey) => void;
  suppliers: string[];
  salesPeople: string[];
  onExport: (format: "excel" | "pdf" | "print", rows: PurchaseOrder[]) => void;
}) {
  const filtered = useFilteredOrders(orders, suppliers, salesPeople);
  const preview = getReportRows(selectedReport, filtered.rows);
  return (
    <div>
      <div className="flex flex-col gap-2 px-4 py-3 xl:flex-row xl:items-center">
        <select
          value={selectedReportKey}
          onChange={(event) => onSelectReport(event.target.value as ReportKey)}
          className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200 xl:w-72"
        >
          {reports.map((report) => (
            <option key={report.key} value={report.key}>
              {report.title}
            </option>
          ))}
        </select>
        <FilterBar {...filtered} onExportExcel={() => onExport("excel", filtered.rows)} onExportPdf={() => onExport("pdf", filtered.rows)} onPrint={() => onExport("print", filtered.rows)} />
      </div>
      <div className="border-t border-slate-100 px-4 py-3">
        <p className="text-xs font-semibold text-slate-900">{selectedReport.title}</p>
        <p className="mt-1 text-xs text-slate-500">{selectedReport.description}</p>
      </div>
      {preview.rows.length === 0 ? (
        <EmptyState message="No report rows are available for the selected filters." />
      ) : (
        <div className="overflow-x-auto border-t border-slate-100">
          <table className="w-full min-w-[920px] text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                {preview.headers.map((header) => (
                  <th key={header} className="px-3 py-2.5">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row, rowIndex) => (
                <tr key={`${selectedReport.key}-${rowIndex}`} className="border-t border-slate-100 hover:bg-slate-50">
                  {row.map((cell, cellIndex) => (
                    <td key={`${selectedReport.key}-${rowIndex}-${cellIndex}`} className="px-3 py-3">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function OrderViewDialog({ order, onClose, onPrint }: { order: PurchaseOrder; onClose: () => void; onPrint: (order: PurchaseOrder) => void }) {
  const calculation = calculateOrder(order);
  return (
    <Dialog title={`Purchase Order ${order.poNumber}`} subtitle={`${order.supplierName} | ${formatDate(order.poDate)}`} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Detail label="Status" value={<StatusBadge status={order.status} />} />
          <Detail label="Total PO Value" value={formatCurrency(calculation.totalPoValue)} />
          <Detail label="Pending Invoice Value" value={formatCurrency(pendingInvoiceValue(order))} />
          <Detail label="Supplier GSTIN" value={order.supplierGstin || "-"} />
          <Detail label="Expected Delivery" value={formatDate(order.expectedDeliveryDate)} />
          <Detail label="Purchase Person" value={order.purchasePerson || "-"} />
        </div>
        <div className="rounded-lg border border-slate-200">
          <div className="border-b border-slate-100 px-3 py-2 text-xs font-bold text-slate-900">Items</div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                  {["Item", "HSN / SAC", "Qty", "Received", "Rate", "Discount", "GST", "Line Total"].map((header) => (
                    <th key={header} className="px-3 py-2">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => {
                  const line = getLineParts(item, order.gstTreatment);
                  return (
                    <tr key={item.id} className="border-t border-slate-100">
                      <td className="px-3 py-2">{item.itemServiceName}</td>
                      <td className="px-3 py-2">{item.hsnSac || "-"}</td>
                      <td className="px-3 py-2">{formatNumber(item.quantity)}</td>
                      <td className="px-3 py-2">{formatNumber(item.receivedQuantity)}</td>
                      <td className="px-3 py-2">{formatCurrency(item.rate)}</td>
                      <td className="px-3 py-2">{formatCurrency(item.discount)}</td>
                      <td className="px-3 py-2">{item.gstRate}%</td>
                      <td className="px-3 py-2 font-semibold">{formatCurrency(line.totalLineValue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100">
          <div className="flex items-center justify-between border-b border-white/10 py-1.5">
            <span>Purchase A/c Dr</span>
            <span>{formatCurrency(calculation.taxableValue)}</span>
          </div>
          <div className="flex items-center justify-between border-b border-white/10 py-1.5">
            <span>Input GST A/c Dr</span>
            <span>{formatCurrency(calculation.totalGst)}</span>
          </div>
          <div className="flex items-center justify-between py-1.5">
            <span>To Supplier A/c</span>
            <span>{formatCurrency(calculation.totalPoValue)}</span>
          </div>
          <p className="mt-3 text-[11px] text-slate-300">Preview only. This entry is created only after Purchase Invoice creation.</p>
        </div>
        <div className="flex justify-end gap-2">
          <ActionButton icon={Printer} label="Print" onClick={() => onPrint(order)} />
          <ActionButton icon={X} label="Close" onClick={onClose} />
        </div>
      </div>
    </Dialog>
  );
}

function ReceiptDialog({
  order,
  onClose,
  onSave,
}: {
  order: PurchaseOrder;
  onClose: () => void;
  onSave: (receiptDate: string, receiptType: ReceiptType, remarks: string, quantities: Record<string, string>) => void;
}) {
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [receiptType, setReceiptType] = useState<ReceiptType>("Goods Receipt");
  const [remarks, setRemarks] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(order.items.map((item) => [item.id, ""]))
  );
  return (
    <Dialog title={`Mark Receipt - ${order.poNumber}`} subtitle={`${order.supplierName} | Pending quantities are calculated from ordered minus received quantity.`} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Receipt Date" type="date" value={receiptDate} onChange={setReceiptDate} />
          <SelectField label="Receipt Type" value={receiptType} onChange={(value) => setReceiptType(value as ReceiptType)} options={receiptTypeOptions.map((value) => ({ value, label: value }))} includePlaceholder={false} mastersPath="/module/books/masters" />
          <TextAreaField label="Remarks" value={remarks} onChange={setRemarks} />
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[760px] text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                {["Item / Service", "Ordered Quantity", "Already Received", "Pending Quantity", "Receive Now"].map((header) => (
                  <th key={header} className="px-3 py-2">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium text-slate-900">{item.itemServiceName}</td>
                  <td className="px-3 py-2">{formatNumber(item.quantity)}</td>
                  <td className="px-3 py-2">{formatNumber(item.receivedQuantity)}</td>
                  <td className="px-3 py-2">{formatNumber(Math.max(0, item.quantity - item.receivedQuantity))}</td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      value={quantities[item.id] || ""}
                      onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: event.target.value }))}
                      className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2">
          <ActionButton icon={X} label="Cancel" onClick={onClose} />
          <ActionButton icon={Truck} label="Save Receipt" onClick={() => onSave(receiptDate, receiptType, remarks, quantities)} primary />
        </div>
      </div>
    </Dialog>
  );
}

function ConvertInvoiceDialog({
  order,
  busy,
  onClose,
  onConfirm,
  onOpenPurchase,
}: {
  order: PurchaseOrder;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onOpenPurchase: () => void;
}) {
  const calculation = calculateOrder(order);
  return (
    <Dialog title={`Convert ${order.poNumber} to Purchase Invoice`} subtitle="Supplier, item, GST, payment terms, delivery location, and PO reference will be carried into the invoice record." onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Detail label="Supplier" value={order.supplierName} />
          <Detail label="Supplier GSTIN" value={order.supplierGstin || "-"} />
          <Detail label="PO Reference" value={order.poNumber} />
          <Detail label="Taxable Value" value={formatCurrency(calculation.taxableValue)} />
          <Detail label="Input GST" value={formatCurrency(calculation.totalGst)} />
          <Detail label="Total Invoice Value" value={formatCurrency(calculation.totalPoValue)} />
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          Purchase A/c Dr {formatCurrency(calculation.taxableValue)} | Input GST A/c Dr {formatCurrency(calculation.totalGst)} | To Supplier A/c {formatCurrency(calculation.totalPoValue)}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <ActionButton icon={ShoppingCart} label="Open Purchase Invoice Page" onClick={onOpenPurchase} />
          <ActionButton icon={X} label="Cancel" onClick={onClose} />
          <ActionButton icon={ReceiptText} label={busy ? "Converting..." : "Create Purchase Invoice"} onClick={onConfirm} primary disabled={busy} />
        </div>
      </div>
    </Dialog>
  );
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
      <div className="mt-1 text-xs font-semibold text-slate-900">{value}</div>
    </div>
  );
}

function Dialog({ title, subtitle, children, onClose }: { title: string; subtitle: string; children: ReactNode; onClose: () => void }) {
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

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center px-6 py-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        <ClipboardCheck className="h-5 w-5" />
      </div>
      <p className="mt-3 text-sm font-semibold text-slate-700">{message}</p>
      <p className="mt-1 max-w-md text-xs text-slate-500">Create or adjust Purchase Orders to see records here.</p>
    </div>
  );
}
