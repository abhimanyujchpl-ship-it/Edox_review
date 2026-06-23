import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Ban,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Info,
  PackageCheck,
  Plus,
  Printer,
  RefreshCcw,
  Save,
  Search,
  Send,
  Table2,
  Trash2,
  Truck,
  WalletCards,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { cn } from "../../../lib/utils";

type SalesOrderStatus =
  | "Draft"
  | "Confirmed"
  | "Partly Dispatched"
  | "Fully Dispatched"
  | "Partly Invoiced"
  | "Invoiced"
  | "Cancelled"
  | "Closed";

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
  stateCode: string;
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
  state?: string | null;
  state_code?: string | null;
  address?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  email?: string | null;
  mobile?: string | null;
  phone?: string | null;
  contact?: string | null;
  payment_terms?: string | null;
  credit_terms?: string | null;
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

type SalesPersonOption = {
  id: string;
  name: string;
  employeeCode: string;
  department: string;
};

type SeriesOption = {
  id: string;
  label: string;
  prefix: string;
  suffix: string;
  runningNumber: number;
  paddingDigits: number;
  editable: boolean;
};

type ItemServiceOption = {
  id: string;
  name: string;
  description: string;
  hsnSac: string;
  unit: string;
  rate: number;
  gstRate: string;
};

type SalesOrderLineForm = {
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

type SalesOrderLine = {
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
  totalLineValue: number;
};

type SalesOrder = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  salesOrderNumber: string;
  orderDate: string;
  expectedDeliveryDate: string;
  customerPoNumber: string;
  customerMasterId: string;
  customerName: string;
  customerGstin: string;
  billingAddressId: string;
  billingAddress: string;
  shippingAddressId: string;
  shippingAddress: string;
  customerState: string;
  customerStateCode: string;
  contactNumber: string;
  email: string;
  salesPersonId: string;
  salesPersonName: string;
  salesDoneBy: string;
  dispatchFromId: string;
  dispatchFromName: string;
  dispatchFromAddress: string;
  dispatchFromGstin: string;
  dispatchFromState: string;
  dispatchFromStateCode: string;
  dispatchFromContact: string;
  deliveryTerms: string;
  paymentTerms: string;
  creditPeriod: number;
  advanceReceived: number;
  shippingCharges: number;
  roundOff: number;
  remarks: string;
  status: SalesOrderStatus;
  lines: SalesOrderLine[];
  subtotal: number;
  totalDiscount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  totalOrderValue: number;
  balanceAmount: number;
  dispatchedValue: number;
  invoicedValue: number;
  invoiceNumbers: string[];
  createdAt: string;
  updatedAt: string;
};

type SalesOrderFormState = {
  salesOrderNumber: string;
  orderDate: string;
  expectedDeliveryDate: string;
  customerPoNumber: string;
  customerKycId: string;
  customerMasterId: string;
  customerName: string;
  customerGstin: string;
  billingAddressId: string;
  billingAddress: string;
  shippingAddressId: string;
  shippingAddress: string;
  sameAsBilling: boolean;
  customerState: string;
  customerStateCode: string;
  contactNumber: string;
  email: string;
  orderSeriesId: string;
  orderPrefix: string;
  orderRunningNumber: string;
  salesPersonId: string;
  salesPersonName: string;
  salesDoneBy: string;
  dispatchFromId: string;
  dispatchFromName: string;
  dispatchFromAddress: string;
  dispatchFromGstin: string;
  dispatchFromState: string;
  dispatchFromStateCode: string;
  dispatchFromContact: string;
  deliveryTerms: string;
  paymentTerms: string;
  creditPeriod: string;
  advanceReceived: string;
  shippingCharges: string;
  roundOff: string;
  remarks: string;
  lines: SalesOrderLineForm[];
};

type SalesOrderCalculation = {
  subtotal: number;
  totalDiscount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  shippingCharges: number;
  roundOff: number;
  totalOrderValue: number;
  advanceReceived: number;
  balanceAmount: number;
  interState: boolean;
};

type ConvertFormState = {
  invoiceNumber: string;
  invoiceDate: string;
  invoiceValue: string;
  remarks: string;
};

type ReportKey =
  | "sales-order-register"
  | "pending-order-report"
  | "customer-wise-order-report"
  | "status-wise-order-report"
  | "sales-person-wise-order-report"
  | "pending-invoice-report"
  | "cancelled-order-report";

type ReportPreview = {
  key: ReportKey;
  title: string;
  description: string;
  headers: string[];
  rows: string[][];
  emptyMessage: string;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const SALES_ORDER_STORAGE_PREFIX = "books_sales_orders";
const DISPATCH_STORAGE_PREFIX = "books_dispatch_from_addresses";
const SALES_PERSON_STORAGE_PREFIX = "books_sales_persons";
const INVOICE_SERIES_STORAGE_PREFIX = "books_invoice_series";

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
];

const fallbackPaymentTerms = ["Due on Receipt", "Net 7", "Net 15", "Net 30", "Advance 50%", "Advance 100%"];
const fallbackDeliveryTerms = ["Standard Delivery", "Customer Pickup", "Door Delivery", "Ex Works", "FOB", "CIF"];
const fallbackUnits = ["Nos", "Kg", "Ltr", "Mtr", "Box", "Hours"];
const gstRateOptions = ["0", "3", "5", "12", "18", "28"];
const fallbackItemServiceOptions: ItemServiceOption[] = [
  { id: "item-consulting", name: "Consulting Service", description: "Professional consulting service", hsnSac: "9983", unit: "Hours", rate: 5000, gstRate: "18" },
  { id: "item-subscription", name: "Software Subscription", description: "Software subscription charges", hsnSac: "997331", unit: "Nos", rate: 15000, gstRate: "18" },
  { id: "item-supply", name: "Product Supply", description: "Goods supply", hsnSac: "8471", unit: "Nos", rate: 10000, gstRate: "18" },
];

const reportConfigs: Array<Omit<ReportPreview, "headers" | "rows" | "emptyMessage">> = [
  { key: "sales-order-register", title: "Sales Order Register", description: "Order-wise value, tax, advance, balance, and status." },
  { key: "pending-order-report", title: "Pending Order Report", description: "Orders pending dispatch or invoicing." },
  { key: "customer-wise-order-report", title: "Customer-wise Order Report", description: "Customer totals and pending invoice value." },
  { key: "status-wise-order-report", title: "Status-wise Order Report", description: "Order count and value grouped by workflow status." },
  { key: "sales-person-wise-order-report", title: "Sales Person-wise Order Report", description: "Sales person level order value and pending invoice value." },
  { key: "pending-invoice-report", title: "Pending Invoice Report", description: "Orders with value not yet converted to invoice." },
  { key: "cancelled-order-report", title: "Cancelled Order Report", description: "Cancelled orders with customer and value details." },
];

const statusOptions: SalesOrderStatus[] = [
  "Draft",
  "Confirmed",
  "Partly Dispatched",
  "Fully Dispatched",
  "Partly Invoiced",
  "Invoiced",
  "Cancelled",
  "Closed",
];

const initialLine = (): SalesOrderLineForm => ({
  id: createClientId("so-line"),
  itemName: "",
  description: "",
  hsnSac: "",
  quantity: "1",
  unit: "Nos",
  rate: "",
  discount: "",
  gstRate: "18",
});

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

function getBooksScope() {
  const companyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
  const entityBookId = parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
  return {
    companyId,
    entityBookId: companyId && entityBookId ? entityBookId : null,
  };
}

function getBooksApiParams() {
  const scope = getBooksScope();
  return Object.fromEntries(
    Object.entries({
      company_id: scope.companyId,
      entity_book_id: scope.entityBookId,
    }).filter(([, value]) => value !== null)
  );
}

function storageKey(prefix: string, companyId: number | null, entityBookId: number | null) {
  return `${prefix}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function getScopedKeys(prefix: string): string[] {
  const scope = getBooksScope();
  return [
    storageKey(prefix, scope.companyId, scope.entityBookId),
    storageKey(prefix, scope.companyId, null),
    storageKey(prefix, null, null),
    prefix,
  ];
}

function toNumber(value: unknown): number {
  const parsed = Number(String(value ?? "").replace(/Rs\./gi, "").replace(/[,%\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeMoney(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function formatCurrency(value: number): string {
  return `Rs. ${safeMoney(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatNumber(value: number): string {
  return safeMoney(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function formatDateForTable(value: string): string {
  if (!value) return "-";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function todayInputValue(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function addDaysToDate(value: string, days: number): string {
  if (!value || !Number.isFinite(days) || days <= 0) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() + days);
  return formatDateInputValue(date);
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
  return cleanText(readRecordField(row, keys));
}

function readNumberField(row: Record<string, unknown>, keys: string[], fallback = 0): number {
  const value = readRecordField(row, keys);
  return value === undefined ? fallback : toNumber(value);
}

function stateFromGstin(gstin: string): string {
  const states: Record<string, string> = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "19": "West Bengal",
    "24": "Gujarat",
    "27": "Maharashtra",
    "29": "Karnataka",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "36": "Telangana",
    "37": "Andhra Pradesh",
  };
  return states[gstin.trim().slice(0, 2)] || "";
}

function stateCodeFromGstin(gstin: string): string {
  return gstin.trim().slice(0, 2);
}

function extractPincode(address: string): string {
  return address.match(/\b\d{6}\b/)?.[0] || "";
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
  return value.match(/\d+/)?.[0] || "";
}

function normalizeKycCustomer(row: KycPartyApiRow): CustomerMaster | null {
  const legalName = readKycText(row, ["legal_name", "customer_name", "party_name", "name", "ledger_name"]);
  const tradeName = readKycText(row, ["trade_name", "display_name", "mailing_name"]);
  const name = legalName || tradeName;
  if (!name) return null;
  const gstin = readKycText(row, ["gstin", "customer_gstin", "party_gstin"]).toUpperCase();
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
  const defaultAddress = addressOptionFromKyc(row, "KYC Address", readKycText(row, ["address", "customer_address", "party_address"]));
  const state = readKycText(row, ["state", "state_name", "party_state", "place_of_supply"]) || stateFromGstin(gstin);
  const stateCode = readKycText(row, ["state_code", "place_of_supply_code"]) || stateCodeFromGstin(gstin);
  return {
    id: String(row.id),
    name,
    legalName,
    tradeName,
    gstin,
    state,
    stateCode,
    contactNumber: readKycText(row, ["mobile", "contact", "contact_number", "phone", "party_contact", "ledger_mobile"]),
    email: readKycText(row, ["email", "customer_email", "party_email", "ledger_email"]),
    aliases: uniqueNonEmptyStrings([name, legalName, tradeName, gstin, row.id]),
    creditPeriod: creditPeriodFromKyc(row),
    billingAddresses: dedupeAddressOptions([billingAddress, defaultAddress]),
    shippingAddresses: dedupeAddressOptions([shippingAddress, billingAddress, defaultAddress]),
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
  const duplicate = (counts.get(normalizeLookup(customer.name)) || 0) > 1;
  return duplicate ? `${customer.name} - ${customer.gstin || customer.contactNumber || customer.email || `KYC #${customer.id}`}` : customer.name;
}

function customerOptionLabels(customers: CustomerMaster[]): string[] {
  const counts = customerNameCounts(customers);
  return customers.map((customer) => customerOptionLabel(customer, counts));
}

function customerInputAliases(customer: CustomerMaster, counts: Map<string, number>): string[] {
  return uniqueNonEmptyStrings([
    ...customer.aliases,
    customerOptionLabel(customer, counts),
    customer.gstin ? `${customer.name} - ${customer.gstin}` : "",
    customer.gstin ? `${customer.name} (${customer.gstin})` : "",
    customer.legalName && customer.gstin ? `${customer.legalName} - ${customer.gstin}` : "",
    `KYC #${customer.id}`,
  ]);
}

function findCustomerByInput(customers: CustomerMaster[], value: string): CustomerMaster | null {
  const key = normalizeLookup(value);
  if (!key) return null;
  const counts = customerNameCounts(customers);
  return customers.find((customer) => customerInputAliases(customer, counts).some((alias) => normalizeLookup(alias) === key)) || null;
}

function addressLabel(address: CustomerAddressOption): string {
  return `${address.type} - ${address.addressLine}${address.state ? `, ${address.state}` : ""}${address.pincode ? ` ${address.pincode}` : ""}`;
}

function addressToText(address: CustomerAddressOption | null | undefined): string {
  if (!address) return "";
  return [address.type, address.addressLine, address.city, address.state, address.pincode].filter(Boolean).join(", ");
}

function readDispatchFromOptions(): DispatchFromOption[] {
  const rows: DispatchFromOption[] = [];
  for (const key of getScopedKeys(DISPATCH_STORAGE_PREFIX)) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        if (row.isActive === false) continue;
        const label = cleanText(row.addressLabel || row.label || row.name);
        const name = cleanText(row.legalName || row.name || label);
        const address = [row.addressLine1, row.addressLine2, row.city, row.state, row.pincode, row.country]
          .map((value) => cleanText(value))
          .filter(Boolean)
          .join(", ");
        if (!label && !name && !address) continue;
        rows.push({
          id: cleanText(row.id) || `${key}-${rows.length}`,
          label: label || name || `Our Address ${rows.length + 1}`,
          name: name || label || `Our Address ${rows.length + 1}`,
          address,
          gstin: cleanText(row.gstin).toUpperCase(),
          state: cleanText(row.state),
          stateCode: cleanText(row.stateCode || row.state_code),
          contact: [row.contactName, row.phone, row.email].map((value) => cleanText(value)).filter(Boolean).join(" / "),
        });
      }
    } catch {
      // Invalid local master data should not block order entry.
    }
  }

  const seen = new Set<string>();
  return [...rows, ...fallbackDispatchFromOptions].filter((row) => {
    const key = normalizeLookup(`${row.name}|${row.address}|${row.gstin}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readSalesPersonOptions(): SalesPersonOption[] {
  const rows: SalesPersonOption[] = [];
  for (const key of getScopedKeys(SALES_PERSON_STORAGE_PREFIX)) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        if (row.isActive === false) continue;
        const name = cleanText(row.personName || row.name);
        if (!name) continue;
        rows.push({
          id: cleanText(row.id) || `${key}-${rows.length}`,
          name,
          employeeCode: cleanText(row.employeeCode || row.employee_code),
          department: cleanText(row.department),
        });
      }
    } catch {
      // Invalid local master data should not block order entry.
    }
  }

  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = normalizeLookup(`${row.name}|${row.employeeCode}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readSeriesFromKeys(prefixes: string[]): SeriesOption[] {
  const rows: SeriesOption[] = [];
  for (const prefix of prefixes) {
    for (const key of getScopedKeys(prefix)) {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || "[]");
        if (!Array.isArray(parsed)) continue;
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const row = item as Record<string, unknown>;
          if (row.isActive === false) continue;
          const seriesName = cleanText(row.seriesName || row.name || row.label);
          if (!seriesName) continue;
          const seriesPrefix = cleanText(row.prefix).toUpperCase();
          const suffix = cleanText(row.suffix).toUpperCase();
          const runningNumber = Math.max(1, Math.trunc(toNumber(row.nextNumber || row.runningNumber || 1)) || 1);
          const paddingDigits = Math.max(1, Math.trunc(toNumber(row.paddingDigits || 3)) || 3);
          const preview = `${seriesPrefix}${String(runningNumber).padStart(paddingDigits, "0")}${suffix}`;
          rows.push({
            id: cleanText(row.id) || `${key}-${rows.length}`,
            label: `${seriesName} - ${preview}`,
            prefix: seriesPrefix,
            suffix,
            runningNumber,
            paddingDigits,
            editable: row.editableNumber === true || row.editable === true,
          });
        }
      } catch {
        // Keep manual fallback available.
      }
    }
  }
  return rows;
}

function readOrderSeriesOptions(): SeriesOption[] {
  const rows = readSeriesFromKeys([INVOICE_SERIES_STORAGE_PREFIX]);
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = normalizeLookup(`${row.label}|${row.prefix}|${row.suffix}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readTermOptions(prefixes: string[], fallback: string[]): string[] {
  const values: string[] = [];
  for (const prefix of prefixes) {
    for (const key of getScopedKeys(prefix)) {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || "[]");
        const array = Array.isArray(parsed) ? parsed : [];
        for (const item of array) {
          if (typeof item === "string") {
            values.push(item);
          } else if (item && typeof item === "object") {
            const row = item as Record<string, unknown>;
            if (row.isActive === false) continue;
            values.push(cleanText(row.name || row.label || row.termName || row.term_name || row.value));
          }
        }
      } catch {
        // Ignore invalid local master data.
      }
    }
  }
  return uniqueNonEmptyStrings([...values, ...fallback]);
}

function readItemServiceOptions(): ItemServiceOption[] {
  const rows: ItemServiceOption[] = [];
  for (const prefix of ["books_item_service_master", "books_items_services", "books_items", "stock_items"]) {
    for (const key of getScopedKeys(prefix)) {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || "[]");
        if (!Array.isArray(parsed)) continue;
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const row = item as Record<string, unknown>;
          if (row.isActive === false) continue;
          const name = readStringField(row, ["itemName", "item_name", "serviceName", "service_name", "name", "stock_item_name"]);
          if (!name) continue;
          rows.push({
            id: readStringField(row, ["id"]) || `${key}-${rows.length}`,
            name,
            description: readStringField(row, ["description", "itemDescription", "item_description", "serviceDescription", "service_description"]),
            hsnSac: readStringField(row, ["hsnSac", "hsn_sac", "hsn", "sac"]),
            unit: readStringField(row, ["unit", "uom", "base_unit"]) || "Nos",
            rate: readNumberField(row, ["rate", "salesRate", "sales_rate", "defaultRate", "default_rate", "unitRate", "unit_rate"]),
            gstRate: String(readRecordField(row, ["gstRate", "gst_rate", "taxRate", "tax_rate"]) ?? "18"),
          });
        }
      } catch {
        // Fallback items keep the form usable until a master API exists.
      }
    }
  }

  const seen = new Set<string>();
  return [...rows, ...fallbackItemServiceOptions].filter((row) => {
    const key = normalizeLookup(`${row.name}|${row.hsnSac}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readUnitOptions(itemOptions: ItemServiceOption[]): string[] {
  const values = [...itemOptions.map((item) => item.unit), ...fallbackUnits];
  for (const key of getScopedKeys("books_units")) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (typeof item === "string") values.push(item);
        if (item && typeof item === "object") values.push(readStringField(item as Record<string, unknown>, ["name", "label", "unit", "uom"]));
      }
    } catch {
      // Ignore invalid local master data.
    }
  }
  return uniqueNonEmptyStrings(values);
}

function orderSeriesNextNumber(series: SeriesOption, rows: SalesOrder[]): string {
  if (series.id === "manual") return "";
  const matching = rows
    .map((row) => row.salesOrderNumber)
    .filter((value) => value.startsWith(series.prefix) && (!series.suffix || value.endsWith(series.suffix)))
    .map((value) => {
      const withoutPrefix = value.slice(series.prefix.length);
      const runningPart = series.suffix ? withoutPrefix.slice(0, -series.suffix.length) : withoutPrefix;
      return Number(runningPart);
    })
    .filter((value) => Number.isFinite(value));
  const next = Math.max(series.runningNumber - 1, ...matching) + 1;
  return `${series.prefix}${String(next).padStart(series.paddingDigits, "0")}${series.suffix}`;
}

function isInterStateOrder(form: Pick<SalesOrderFormState, "customerGstin" | "customerState" | "customerStateCode" | "dispatchFromGstin" | "dispatchFromState" | "dispatchFromStateCode">): boolean {
  const customerCode = cleanText(form.customerStateCode) || stateCodeFromGstin(form.customerGstin);
  const dispatchCode = cleanText(form.dispatchFromStateCode) || stateCodeFromGstin(form.dispatchFromGstin);
  if (customerCode && dispatchCode) return customerCode !== dispatchCode;
  const customerState = normalizeLookup(form.customerState);
  const dispatchState = normalizeLookup(form.dispatchFromState);
  return Boolean(customerState && dispatchState && customerState !== dispatchState);
}

function lineTaxParts(line: SalesOrderLineForm, interState: boolean) {
  const quantity = Math.max(0, toNumber(line.quantity));
  const rate = Math.max(0, toNumber(line.rate));
  const gross = quantity * rate;
  const discount = Math.min(gross, Math.max(0, toNumber(line.discount)));
  const taxableValue = Math.max(0, gross - discount);
  const gstRate = Math.max(0, toNumber(line.gstRate));
  const gstAmount = taxableValue * gstRate / 100;
  return {
    gross,
    discount,
    taxableValue,
    cgst: interState ? 0 : gstAmount / 2,
    sgst: interState ? 0 : gstAmount / 2,
    igst: interState ? gstAmount : 0,
    totalLineValue: taxableValue + gstAmount,
  };
}

function calculateOrder(form: SalesOrderFormState): SalesOrderCalculation {
  const interState = isInterStateOrder(form);
  const meaningfulLines = form.lines.filter((line) => line.itemName.trim() || line.description.trim() || toNumber(line.rate) > 0);
  const totals = meaningfulLines.reduce(
    (acc, line) => {
      const tax = lineTaxParts(line, interState);
      acc.subtotal += tax.gross;
      acc.totalDiscount += tax.discount;
      acc.taxableValue += tax.taxableValue;
      acc.cgst += tax.cgst;
      acc.sgst += tax.sgst;
      acc.igst += tax.igst;
      return acc;
    },
    { subtotal: 0, totalDiscount: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0 }
  );
  const shippingCharges = Math.max(0, toNumber(form.shippingCharges));
  const roundOff = toNumber(form.roundOff);
  const totalGst = totals.cgst + totals.sgst + totals.igst;
  const totalOrderValue = Math.max(0, totals.taxableValue + totalGst + shippingCharges + roundOff);
  const advanceReceived = Math.max(0, toNumber(form.advanceReceived));
  return {
    ...totals,
    totalGst,
    shippingCharges,
    roundOff,
    totalOrderValue,
    advanceReceived,
    balanceAmount: Math.max(0, totalOrderValue - advanceReceived),
    interState,
  };
}

function lineFromForm(line: SalesOrderLineForm, interState: boolean): SalesOrderLine {
  const tax = lineTaxParts(line, interState);
  return {
    id: line.id,
    itemName: line.itemName.trim(),
    description: line.description.trim(),
    hsnSac: line.hsnSac.trim(),
    quantity: Math.max(0, toNumber(line.quantity)),
    unit: line.unit.trim() || "Nos",
    rate: Math.max(0, toNumber(line.rate)),
    discount: tax.discount,
    gstRate: line.gstRate.trim() || "0",
    taxableValue: tax.taxableValue,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
    totalLineValue: tax.totalLineValue,
  };
}

function formLineFromOrder(line: SalesOrderLine): SalesOrderLineForm {
  return {
    id: line.id || createClientId("so-line"),
    itemName: line.itemName,
    description: line.description,
    hsnSac: line.hsnSac,
    quantity: String(line.quantity || 1),
    unit: line.unit || "Nos",
    rate: String(line.rate || ""),
    discount: String(line.discount || ""),
    gstRate: String(line.gstRate || "0"),
  };
}

function normalizeStoredOrder(value: unknown): SalesOrder | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const salesOrderNumber = readStringField(row, ["salesOrderNumber", "sales_order_number", "orderNumber", "order_number"]);
  if (!salesOrderNumber) return null;
  const rawLines = Array.isArray(row.lines) ? row.lines : [];
  const lines = rawLines
    .map((line, index) => {
      const item = line && typeof line === "object" ? (line as Record<string, unknown>) : {};
      const id = readStringField(item, ["id"]) || createClientId(`so-line-${index}`);
      const taxableValue = readNumberField(item, ["taxableValue", "taxable_value"]);
      const cgst = readNumberField(item, ["cgst"]);
      const sgst = readNumberField(item, ["sgst"]);
      const igst = readNumberField(item, ["igst"]);
      return {
        id,
        itemName: readStringField(item, ["itemName", "item_name", "name"]),
        description: readStringField(item, ["description"]),
        hsnSac: readStringField(item, ["hsnSac", "hsn_sac", "hsn", "sac"]),
        quantity: readNumberField(item, ["quantity", "qty"], 1),
        unit: readStringField(item, ["unit", "uom"]) || "Nos",
        rate: readNumberField(item, ["rate", "unitRate", "unit_rate"]),
        discount: readNumberField(item, ["discount"]),
        gstRate: readStringField(item, ["gstRate", "gst_rate", "taxRate", "tax_rate"]) || "0",
        taxableValue,
        cgst,
        sgst,
        igst,
        totalLineValue: readNumberField(item, ["totalLineValue", "total_line_value"], taxableValue + cgst + sgst + igst),
      } satisfies SalesOrderLine;
    })
    .filter((line) => line.itemName || line.description || line.rate > 0);

  const taxableValue = readNumberField(row, ["taxableValue", "taxable_value"], lines.reduce((sum, line) => sum + line.taxableValue, 0));
  const cgst = readNumberField(row, ["cgst"], lines.reduce((sum, line) => sum + line.cgst, 0));
  const sgst = readNumberField(row, ["sgst"], lines.reduce((sum, line) => sum + line.sgst, 0));
  const igst = readNumberField(row, ["igst"], lines.reduce((sum, line) => sum + line.igst, 0));
  const totalGst = readNumberField(row, ["totalGst", "total_gst"], cgst + sgst + igst);
  const totalOrderValue = readNumberField(row, ["totalOrderValue", "total_order_value"], taxableValue + totalGst);
  const advanceReceived = readNumberField(row, ["advanceReceived", "advance_received"]);
  const invoiceNumbers = Array.isArray(row.invoiceNumbers)
    ? row.invoiceNumbers.map((item) => cleanText(item)).filter(Boolean)
    : uniqueNonEmptyStrings([row.invoiceNumber, row.invoice_number]);

  return {
    id: readStringField(row, ["id"]) || createClientId("so"),
    companyId: parseStoredPositiveInt(cleanText(row.companyId || row.company_id)) || null,
    entityBookId: parseStoredPositiveInt(cleanText(row.entityBookId || row.entity_book_id)) || null,
    salesOrderNumber,
    orderDate: readStringField(row, ["orderDate", "order_date"]),
    expectedDeliveryDate: readStringField(row, ["expectedDeliveryDate", "expected_delivery_date"]),
    customerPoNumber: readStringField(row, ["customerPoNumber", "customer_po_number", "poNumber", "po_number"]),
    customerMasterId: readStringField(row, ["customerMasterId", "customer_master_id"]),
    customerName: readStringField(row, ["customerName", "customer_name"]),
    customerGstin: readStringField(row, ["customerGstin", "customer_gstin"]).toUpperCase(),
    billingAddressId: readStringField(row, ["billingAddressId", "billing_address_id"]),
    billingAddress: readStringField(row, ["billingAddress", "billing_address", "customerAddress", "customer_address"]),
    shippingAddressId: readStringField(row, ["shippingAddressId", "shipping_address_id"]),
    shippingAddress: readStringField(row, ["shippingAddress", "shipping_address"]),
    customerState: readStringField(row, ["customerState", "customer_state"]),
    customerStateCode: readStringField(row, ["customerStateCode", "customer_state_code", "stateCode", "state_code"]),
    contactNumber: readStringField(row, ["contactNumber", "contact_number"]),
    email: readStringField(row, ["email", "customerEmail", "customer_email"]),
    salesPersonId: readStringField(row, ["salesPersonId", "sales_person_id"]),
    salesPersonName: readStringField(row, ["salesPersonName", "sales_person_name", "salesPerson", "sales_person"]),
    salesDoneBy: readStringField(row, ["salesDoneBy", "sales_done_by"]),
    dispatchFromId: readStringField(row, ["dispatchFromId", "dispatch_from_id"]),
    dispatchFromName: readStringField(row, ["dispatchFromName", "dispatch_from_name"]),
    dispatchFromAddress: readStringField(row, ["dispatchFromAddress", "dispatch_from_address"]),
    dispatchFromGstin: readStringField(row, ["dispatchFromGstin", "dispatch_from_gstin"]).toUpperCase(),
    dispatchFromState: readStringField(row, ["dispatchFromState", "dispatch_from_state"]),
    dispatchFromStateCode: readStringField(row, ["dispatchFromStateCode", "dispatch_from_state_code"]),
    dispatchFromContact: readStringField(row, ["dispatchFromContact", "dispatch_from_contact"]),
    deliveryTerms: readStringField(row, ["deliveryTerms", "delivery_terms"]),
    paymentTerms: readStringField(row, ["paymentTerms", "payment_terms"]),
    creditPeriod: readNumberField(row, ["creditPeriod", "credit_period"]),
    advanceReceived,
    shippingCharges: readNumberField(row, ["shippingCharges", "shipping_charges"]),
    roundOff: readNumberField(row, ["roundOff", "round_off"]),
    remarks: readStringField(row, ["remarks", "notes"]),
    status: statusOptions.includes(cleanText(row.status) as SalesOrderStatus) ? (cleanText(row.status) as SalesOrderStatus) : "Draft",
    lines,
    subtotal: readNumberField(row, ["subtotal"], lines.reduce((sum, line) => sum + line.quantity * line.rate, 0)),
    totalDiscount: readNumberField(row, ["totalDiscount", "total_discount"], lines.reduce((sum, line) => sum + line.discount, 0)),
    taxableValue,
    cgst,
    sgst,
    igst,
    totalGst,
    totalOrderValue,
    balanceAmount: readNumberField(row, ["balanceAmount", "balance_amount"], Math.max(0, totalOrderValue - advanceReceived)),
    dispatchedValue: readNumberField(row, ["dispatchedValue", "dispatched_value"]),
    invoicedValue: readNumberField(row, ["invoicedValue", "invoiced_value"]),
    invoiceNumbers,
    createdAt: readStringField(row, ["createdAt", "created_at"]) || new Date().toISOString(),
    updatedAt: readStringField(row, ["updatedAt", "updated_at"]) || new Date().toISOString(),
  };
}

function readSalesOrders(): SalesOrder[] {
  const scope = getBooksScope();
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(SALES_ORDER_STORAGE_PREFIX, scope.companyId, scope.entityBookId)) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeStoredOrder).filter((row): row is SalesOrder => Boolean(row));
  } catch {
    return [];
  }
}

function writeSalesOrders(rows: SalesOrder[]) {
  const scope = getBooksScope();
  localStorage.setItem(storageKey(SALES_ORDER_STORAGE_PREFIX, scope.companyId, scope.entityBookId), JSON.stringify(rows));
}

function pendingInvoiceValue(order: SalesOrder): number {
  return Math.max(0, order.totalOrderValue - order.invoicedValue);
}

function totalQuantity(order: SalesOrder): number {
  return order.lines.reduce((sum, line) => sum + line.quantity, 0);
}

function statusBadgeClass(status: SalesOrderStatus): string {
  if (status === "Confirmed") return "bg-indigo-50 text-indigo-700";
  if (status === "Partly Dispatched" || status === "Partly Invoiced") return "bg-blue-50 text-blue-700";
  if (status === "Fully Dispatched") return "bg-cyan-50 text-cyan-700";
  if (status === "Invoiced" || status === "Closed") return "bg-emerald-50 text-emerald-700";
  if (status === "Cancelled") return "bg-rose-50 text-rose-700";
  return "bg-slate-100 text-slate-700";
}

function apiErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const response = (error as { response?: { data?: { detail?: unknown } } }).response;
    const detail = response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) => {
          if (!item || typeof item !== "object") return "";
          const row = item as { loc?: unknown[]; msg?: unknown };
          const field = Array.isArray(row.loc) ? row.loc.filter((part) => part !== "body").join(".") : "";
          const message = cleanText(row.msg);
          return [field, message].filter(Boolean).join(": ");
        })
        .filter(Boolean);
      if (messages.length) return messages.join("; ");
    }
  }
  return fallback;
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

function openPrintable(title: string, description: string, headers: string[], rows: string[][]): boolean {
  const popup = window.open("", "_blank", "width=1120,height=760");
  if (!popup) return false;
  const headerCells = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const bodyRows = rows.length
    ? rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${headers.length || 1}">No data available.</td></tr>`;
  popup.document.write(`
    <!doctype html>
    <html>
      <head>
        <title>${escapeHtml(title)}</title>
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
        <h1>${escapeHtml(title)}</h1>
        <p>${escapeHtml(description)}</p>
        <table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>
        <script>window.onload = () => window.print();</script>
      </body>
    </html>
  `);
  popup.document.close();
  return true;
}

function orderExportRows(rows: SalesOrder[]): string[][] {
  return rows.map((row) => [
    row.salesOrderNumber,
    row.orderDate,
    row.customerName,
    row.customerGstin,
    String(totalQuantity(row)),
    String(row.taxableValue),
    String(row.totalGst),
    String(row.totalOrderValue),
    String(row.advanceReceived),
    String(row.balanceAmount),
    row.expectedDeliveryDate,
    row.salesPersonName,
    row.status,
  ]);
}

function buildReportPreview(config: Omit<ReportPreview, "headers" | "rows" | "emptyMessage">, sourceRows: SalesOrder[]): ReportPreview {
  if (config.key === "customer-wise-order-report") {
    const map = new Map<string, { count: number; value: number; pending: number }>();
    for (const row of sourceRows) {
      const current = map.get(row.customerName) || { count: 0, value: 0, pending: 0 };
      current.count += 1;
      current.value += row.totalOrderValue;
      current.pending += pendingInvoiceValue(row);
      map.set(row.customerName, current);
    }
    return {
      ...config,
      headers: ["Customer Name", "Order Count", "Total Order Value", "Pending Invoice Value"],
      rows: Array.from(map.entries()).map(([customer, value]) => [customer, String(value.count), formatCurrency(value.value), formatCurrency(value.pending)]),
      emptyMessage: "No customer-wise orders are available.",
    };
  }

  if (config.key === "status-wise-order-report") {
    const map = new Map<SalesOrderStatus, { count: number; value: number }>();
    for (const row of sourceRows) {
      const current = map.get(row.status) || { count: 0, value: 0 };
      current.count += 1;
      current.value += row.totalOrderValue;
      map.set(row.status, current);
    }
    return {
      ...config,
      headers: ["Status", "Order Count", "Total Order Value"],
      rows: Array.from(map.entries()).map(([status, value]) => [status, String(value.count), formatCurrency(value.value)]),
      emptyMessage: "No status-wise orders are available.",
    };
  }

  if (config.key === "sales-person-wise-order-report") {
    const map = new Map<string, { count: number; value: number; pending: number }>();
    for (const row of sourceRows) {
      const person = row.salesPersonName || "Unassigned";
      const current = map.get(person) || { count: 0, value: 0, pending: 0 };
      current.count += 1;
      current.value += row.totalOrderValue;
      current.pending += pendingInvoiceValue(row);
      map.set(person, current);
    }
    return {
      ...config,
      headers: ["Sales Person", "Order Count", "Total Order Value", "Pending Invoice Value"],
      rows: Array.from(map.entries()).map(([person, value]) => [person, String(value.count), formatCurrency(value.value), formatCurrency(value.pending)]),
      emptyMessage: "No sales person-wise orders are available.",
    };
  }

  const filteredRows =
    config.key === "pending-order-report"
      ? sourceRows.filter((row) => row.status === "Cancelled" || pendingInvoiceValue(row) > 0 || row.dispatchedValue < row.totalOrderValue)
      : config.key === "pending-invoice-report"
        ? sourceRows.filter((row) => pendingInvoiceValue(row) > 0 && row.status !== "Cancelled")
        : config.key === "cancelled-order-report"
          ? sourceRows.filter((row) => row.status === "Cancelled")
          : sourceRows;

  const headers =
    config.key === "pending-order-report"
      ? ["Sales Order Number", "Order Date", "Customer Name", "Total Order Value", "Dispatched Value", "Invoiced Value", "Pending Invoice Value", "Expected Delivery Date", "Status"]
      : ["Sales Order Number", "Order Date", "Customer Name", "Customer GSTIN", "Total Quantity", "Taxable Value", "GST Amount", "Total Order Value", "Advance Received", "Balance Amount", "Expected Delivery Date", "Sales Person", "Status"];

  const rows =
    config.key === "pending-order-report"
      ? filteredRows.map((row) => [
          row.salesOrderNumber,
          row.orderDate,
          row.customerName,
          formatCurrency(row.totalOrderValue),
          formatCurrency(row.dispatchedValue),
          formatCurrency(row.invoicedValue),
          formatCurrency(pendingInvoiceValue(row)),
          row.expectedDeliveryDate,
          row.status,
        ])
      : filteredRows.map((row) => [
          row.salesOrderNumber,
          row.orderDate,
          row.customerName,
          row.customerGstin,
          formatNumber(totalQuantity(row)),
          formatCurrency(row.taxableValue),
          formatCurrency(row.totalGst),
          formatCurrency(row.totalOrderValue),
          formatCurrency(row.advanceReceived),
          formatCurrency(row.balanceAmount),
          row.expectedDeliveryDate,
          row.salesPersonName,
          row.status,
        ]);

  return {
    ...config,
    headers,
    rows,
    emptyMessage: "No sales order rows match this report.",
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
  variant?: "primary" | "secondary" | "danger";
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
        variant === "primary" && "bg-slate-900 text-white hover:bg-slate-800",
        variant === "danger" && "border border-rose-200 bg-white text-rose-700 hover:bg-rose-50",
        variant === "secondary" && "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  danger = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition",
        danger ? "hover:bg-rose-50 hover:text-rose-700" : "hover:bg-slate-50 hover:text-slate-900",
        disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer"
      )}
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

function EmptyState({ title = "No sales orders", message }: { title?: string; message: string }) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center p-6 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        <ClipboardList className="h-5 w-5" />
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
  value: string;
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
  disabled = false,
  includePlaceholder = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean;
  disabled?: boolean;
  includePlaceholder?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">
        {label}
        {required ? " *" : ""}
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        disabled={disabled}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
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

function ToggleField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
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
  children: ReactNode;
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
        <div className="max-h-[76vh] overflow-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function FormSection({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
          <Icon className="h-4 w-4" />
        </div>
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      </div>
      <div className="p-4">{children}</div>
    </section>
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

function StatusPill({ status }: { status: SalesOrderStatus }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold", statusBadgeClass(status))}>{status}</span>;
}

function orderInitials(value: string): string {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "E";
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase()).join("");
}

function orderPlaceOfSupply(order: SalesOrder): string {
  const state = order.customerState || stateFromGstin(order.customerGstin) || "-";
  const code = order.customerStateCode || stateCodeFromGstin(order.customerGstin);
  return code ? `${state} (${code})` : state;
}

function orderTerms(order: SalesOrder): string {
  if (order.paymentTerms) return order.paymentTerms;
  if (order.creditPeriod > 0) return `Net ${order.creditPeriod}`;
  return "Due on Receipt";
}

function orderDueDate(order: SalesOrder): string {
  if (order.creditPeriod > 0) return addDaysToDate(order.orderDate, order.creditPeriod) || order.orderDate;
  return order.expectedDeliveryDate || order.orderDate;
}

function OrderInfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[120px_14px_1fr] border-b border-slate-300 px-2 py-1 last:border-b-0">
      <span className="text-slate-700">{label}</span>
      <span className="text-slate-700">:</span>
      <span className="font-semibold text-slate-950">{value || "-"}</span>
    </div>
  );
}

function OrderAddressBlock({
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

function SalesOrderPreview({ order }: { order: SalesOrder }) {
  const companyName = order.dispatchFromName || "Company Name";
  const companyAddress = order.dispatchFromAddress || "";
  const companyGstin = order.dispatchFromGstin || "";
  const companyState = order.dispatchFromState || "";
  const companyContact = order.dispatchFromContact || "";
  const totalQty = totalQuantity(order);
  const documentLabel = order.status === "Draft" ? "Draft" : order.status;
  const gstRate = order.lines[0]?.gstRate || "";

  return (
    <div className="overflow-auto rounded-lg bg-slate-100 p-3">
      <div className="relative mx-auto min-w-[920px] max-w-[980px] border border-slate-400 bg-white font-serif text-[12px] leading-4 text-slate-950 shadow-sm">
        <div className="absolute -left-8 top-3 rotate-[-45deg] bg-sky-500 px-8 py-1 text-xs font-bold uppercase text-white">
          {documentLabel}
        </div>

        <div className="grid grid-cols-[180px_1fr_260px] border-b border-slate-400">
          <div className="flex min-h-[170px] items-center justify-center border-r border-slate-400 p-4">
            <div className="text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-xl border-2 border-slate-900 text-2xl font-black text-slate-900">
                {orderInitials(companyName)}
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
            <h1 className="text-4xl font-normal uppercase tracking-wide">Sales Order</h1>
          </div>
        </div>

        <div className="grid grid-cols-2 border-b border-slate-400">
          <div className="border-r border-slate-400">
            <OrderInfoRow label="Order No" value={order.salesOrderNumber} />
            <OrderInfoRow label="Order Date" value={formatDateForTable(order.orderDate)} />
            <OrderInfoRow label="Terms" value={orderTerms(order)} />
            <OrderInfoRow label="Due Date" value={formatDateForTable(orderDueDate(order))} />
            <OrderInfoRow label="P.O.#" value={order.customerPoNumber || "-"} />
            <OrderInfoRow label="Order Status" value={order.status} />
          </div>
          <div>
            <OrderInfoRow label="Place Of Supply" value={orderPlaceOfSupply(order)} />
            <OrderInfoRow label="Sales person" value={order.salesPersonName || "-"} />
            <OrderInfoRow label="Done by" value={order.salesDoneBy || "-"} />
            <OrderInfoRow label="Customer GSTIN" value={order.customerGstin || "-"} />
          </div>
        </div>

        <div className="grid grid-cols-2 border-b border-slate-400">
          <OrderAddressBlock
            title="Bill To"
            name={order.customerName}
            address={order.billingAddress}
            gstin={order.customerGstin}
            phone={order.contactNumber}
            email={order.email}
          />
          <OrderAddressBlock
            title="Ship To"
            name={order.customerName}
            address={order.shippingAddress || order.billingAddress}
            gstin={order.customerGstin}
            phone={order.contactNumber}
            email={order.email}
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
            {order.lines.map((line, index) => (
              <tr key={line.id || `${line.itemName}-${index}`}>
                <td className="border-r border-slate-400 px-2 py-3 text-center align-top">{index + 1}</td>
                <td className="border-r border-slate-400 px-2 py-3 align-top">
                  <p className="font-semibold uppercase">{line.itemName || line.description || "Sales Item"}</p>
                  {line.description && line.description !== line.itemName ? <p className="mt-1">{line.description}</p> : null}
                  {line.gstRate ? <p className="mt-2 text-[11px] text-slate-600">GST Rate: {line.gstRate}%</p> : null}
                </td>
                <td className="border-r border-slate-400 px-2 py-3 text-center align-top">{line.hsnSac || "-"}</td>
                <td className="border-r border-slate-400 px-2 py-3 text-right align-top">
                  {line.quantity.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  <br />
                  {line.unit || "Nos"}
                </td>
                <td className="border-r border-slate-400 px-2 py-3 text-right align-top">{formatCurrency(line.rate)}</td>
                <td className="px-2 py-3 text-right align-top">{formatCurrency(line.taxableValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-[1fr_380px] border-t border-slate-400">
          <div className="min-h-[240px] border-r border-slate-400 p-3">
            <p>Items in Total {totalQty.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
            <p className="mt-5 font-semibold">Accounting Note</p>
            <p className="mt-1">Sales Order does not create accounting impact. Accounting entry will be passed only after creating Sales Invoice.</p>
            <p className="mt-8">Notes</p>
            <p>{order.remarks || "Thanks for your business."}</p>
          </div>
          <div>
            <div className="space-y-1 p-3">
              <div className="flex justify-between"><span>Sub Total</span><span>{formatCurrency(order.subtotal)}</span></div>
              <div className="flex justify-between"><span>Total Taxable Amount</span><span>{formatCurrency(order.taxableValue)}</span></div>
              {order.totalDiscount ? <div className="flex justify-between"><span>Discount</span><span>{formatCurrency(order.totalDiscount)}</span></div> : null}
              {order.cgst ? <div className="flex justify-between"><span>CGST{gstRate ? ` (${toNumber(gstRate) / 2}%)` : ""}</span><span>{formatCurrency(order.cgst)}</span></div> : null}
              {order.sgst ? <div className="flex justify-between"><span>SGST{gstRate ? ` (${toNumber(gstRate) / 2}%)` : ""}</span><span>{formatCurrency(order.sgst)}</span></div> : null}
              {order.igst ? <div className="flex justify-between"><span>IGST{gstRate ? ` (${gstRate}%)` : ""}</span><span>{formatCurrency(order.igst)}</span></div> : null}
              {order.shippingCharges ? <div className="flex justify-between"><span>Shipping Charges</span><span>{formatCurrency(order.shippingCharges)}</span></div> : null}
              {order.roundOff ? <div className="flex justify-between"><span>Round Off</span><span>{formatCurrency(order.roundOff)}</span></div> : null}
              <div className="flex justify-between border-t border-slate-300 pt-2 font-bold"><span>Total</span><span>{formatCurrency(order.totalOrderValue)}</span></div>
              <div className="flex justify-between text-slate-700"><span>Advance Received</span><span>{formatCurrency(order.advanceReceived)}</span></div>
              <div className="flex justify-between text-base font-black"><span>Balance Amount</span><span>{formatCurrency(order.balanceAmount)}</span></div>
              <div className="flex justify-between text-slate-700"><span>Pending Invoice Value</span><span>{formatCurrency(pendingInvoiceValue(order))}</span></div>
            </div>
            <div className="mt-8 flex h-32 items-end justify-center border-t border-slate-400 p-3 text-center">
              <p>Authorized Signature</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function OrderSummaryPanel({ calculation }: { calculation: SalesOrderCalculation }) {
  const rows = [
    ["Subtotal", formatCurrency(calculation.subtotal)],
    ["Total Discount", formatCurrency(calculation.totalDiscount)],
    ["Taxable Value", formatCurrency(calculation.taxableValue)],
    ["CGST", formatCurrency(calculation.cgst)],
    ["SGST", formatCurrency(calculation.sgst)],
    ["IGST", formatCurrency(calculation.igst)],
    ["Total GST", formatCurrency(calculation.totalGst)],
    ["Shipping Charges", formatCurrency(calculation.shippingCharges)],
    ["Round Off", formatCurrency(calculation.roundOff)],
    ["Total Order Value", formatCurrency(calculation.totalOrderValue)],
    ["Advance Received", formatCurrency(calculation.advanceReceived)],
    ["Balance Amount", formatCurrency(calculation.balanceAmount)],
  ];
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-900">Order Value Summary</p>
        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
          {calculation.interState ? "Inter-state" : "Intra-state"}
        </span>
      </div>
      <div className="space-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 text-xs">
            <span className="text-slate-500">{label}</span>
            <span className={cn("font-semibold text-slate-800", label === "Total Order Value" && "text-slate-950")}>{value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OrderLinesTable({
  lines,
  unitOptions,
  calculation,
  onChange,
  onAdd,
  onRemove,
}: {
  lines: SalesOrderLineForm[];
  unitOptions: string[];
  calculation: SalesOrderCalculation;
  onChange: (id: string, key: keyof SalesOrderLineForm, value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-[1160px] w-full text-xs">
          <thead>
            <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
              <th className="px-2 py-2">Item / Service Name *</th>
              <th className="px-2 py-2">Description</th>
              <th className="px-2 py-2">HSN / SAC</th>
              <th className="px-2 py-2">Qty *</th>
              <th className="px-2 py-2">Unit</th>
              <th className="px-2 py-2">Rate *</th>
              <th className="px-2 py-2">Discount</th>
              <th className="px-2 py-2">Taxable</th>
              <th className="px-2 py-2">GST %</th>
              <th className="px-2 py-2">CGST</th>
              <th className="px-2 py-2">SGST</th>
              <th className="px-2 py-2">IGST</th>
              <th className="px-2 py-2">Total</th>
              <th className="px-2 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const tax = lineTaxParts(line, calculation.interState);
              return (
                <tr key={line.id} className="border-t border-slate-100">
                  <td className="px-2 py-2 align-top">
                    <input
                      value={line.itemName}
                      onChange={(event) => onChange(line.id, "itemName", event.target.value)}
                      className="h-8 w-44 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200"
                    />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <input value={line.description} onChange={(event) => onChange(line.id, "description", event.target.value)} className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200" />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <input value={line.hsnSac} onChange={(event) => onChange(line.id, "hsnSac", event.target.value)} className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200" />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <input type="number" min="0" value={line.quantity} onChange={(event) => onChange(line.id, "quantity", event.target.value)} className="h-8 w-20 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200" />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <select value={line.unit} onChange={(event) => onChange(line.id, "unit", event.target.value)} className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200">
                      {unitOptions.map((unit) => (
                        <option key={unit} value={unit}>
                          {unit}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2 align-top">
                    <input type="number" min="0" value={line.rate} onChange={(event) => onChange(line.id, "rate", event.target.value)} className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200" />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <input type="number" min="0" value={line.discount} onChange={(event) => onChange(line.id, "discount", event.target.value)} className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200" />
                  </td>
                  <td className="px-2 py-2 align-top font-semibold text-slate-700">{formatCurrency(tax.taxableValue)}</td>
                  <td className="px-2 py-2 align-top">
                    <select
                      value={line.gstRate}
                      onChange={(event) => onChange(line.id, "gstRate", event.target.value)}
                      className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-2 focus:ring-slate-200"
                    >
                      {gstRateOptions.includes(line.gstRate) ? null : (
                        <option value={line.gstRate}>{line.gstRate}%</option>
                      )}
                      {gstRateOptions.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}%
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2 align-top">{formatCurrency(tax.cgst)}</td>
                  <td className="px-2 py-2 align-top">{formatCurrency(tax.sgst)}</td>
                  <td className="px-2 py-2 align-top">{formatCurrency(tax.igst)}</td>
                  <td className="px-2 py-2 align-top font-semibold text-slate-900">{formatCurrency(tax.totalLineValue)}</td>
                  <td className="px-2 py-2 align-top text-right">
                    <IconButton icon={Trash2} label="Remove line" onClick={() => onRemove(line.id)} disabled={lines.length === 1} danger />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ActionButton icon={Plus} label="Add Item Row" onClick={onAdd} />
    </div>
  );
}

export default function BooksSalesOrderPage() {
  const toast = useToast();
  const { user } = useAuth();
  const currentUserName = user?.full_name || user?.username || "";
  const [orderRows, setOrderRows] = useState<SalesOrder[]>(() => readSalesOrders());
  const [customerMasters, setCustomerMasters] = useState<CustomerMaster[]>([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [activeDialog, setActiveDialog] = useState<"order" | "view" | "convert" | "report" | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [form, setForm] = useState<SalesOrderFormState>(() => createFreshForm());
  const [convertForm, setConvertForm] = useState<ConvertFormState>({ invoiceNumber: "", invoiceDate: todayInputValue(), invoiceValue: "", remarks: "" });
  const [savingOrder, setSavingOrder] = useState(false);
  const [convertingOrder, setConvertingOrder] = useState(false);
  const [query, setQuery] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [salesPersonFilter, setSalesPersonFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("sales-order-register");

  const dispatchFromOptions = useMemo(() => readDispatchFromOptions(), [activeDialog, orderRows.length]);
  const salesPersonOptions = useMemo(() => readSalesPersonOptions(), [activeDialog, orderRows.length]);
  const orderSeriesOptions = useMemo(() => readOrderSeriesOptions(), [activeDialog, orderRows.length]);
  const itemOptions = useMemo(() => readItemServiceOptions(), [activeDialog, orderRows.length]);
  const unitOptions = useMemo(() => readUnitOptions(itemOptions), [itemOptions]);
  const paymentTermOptions = useMemo(() => readTermOptions(["books_payment_terms", "payment_terms"], fallbackPaymentTerms), [activeDialog]);
  const deliveryTermOptions = useMemo(() => readTermOptions(["books_delivery_terms", "delivery_terms"], fallbackDeliveryTerms), [activeDialog]);
  const selectedCustomer = useMemo(
    () => customerMasters.find((customer) => customer.id === form.customerMasterId) || findCustomerByInput(customerMasters, form.customerName),
    [customerMasters, form.customerMasterId, form.customerName]
  );
  const billingAddressOptions = selectedCustomer?.billingAddresses || [];
  const shippingAddressOptions = selectedCustomer?.shippingAddresses || billingAddressOptions;
  const customerSelectOptions = useMemo(() => customerOptionLabels(customerMasters), [customerMasters]);
  const orderCalculation = useMemo(() => calculateOrder(form), [form]);
  const selectedOrder = useMemo(() => orderRows.find((row) => row.id === selectedOrderId) || null, [orderRows, selectedOrderId]);

  const filteredRows = useMemo(() => {
    const normalized = normalizeLookup(query);
    return orderRows.filter((row) => {
      if (normalized && !normalizeLookup(Object.values(row).join(" ")).includes(normalized)) return false;
      if (customerFilter && row.customerName !== customerFilter) return false;
      if (statusFilter && row.status !== statusFilter) return false;
      if (salesPersonFilter && row.salesPersonName !== salesPersonFilter) return false;
      if (dateFrom && row.orderDate < dateFrom) return false;
      if (dateTo && row.orderDate > dateTo) return false;
      return true;
    });
  }, [customerFilter, dateFrom, dateTo, orderRows, query, salesPersonFilter, statusFilter]);

  const pageSize = 8;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pagedRows = filteredRows.slice((Math.min(page, totalPages) - 1) * pageSize, Math.min(page, totalPages) * pageSize);

  const summary = useMemo(() => {
    const byStatus = (status: SalesOrderStatus) => orderRows.filter((row) => row.status === status).length;
    return {
      total: orderRows.length,
      draft: byStatus("Draft"),
      confirmed: byStatus("Confirmed"),
      partlyDispatched: byStatus("Partly Dispatched"),
      fullyDispatched: byStatus("Fully Dispatched"),
      invoiced: byStatus("Invoiced"),
      cancelled: byStatus("Cancelled"),
      pending: orderRows.filter((row) => pendingInvoiceValue(row) > 0 && row.status !== "Cancelled" && row.status !== "Closed").length,
      totalValue: orderRows.reduce((sum, row) => sum + row.totalOrderValue, 0),
      pendingInvoiceValue: orderRows.reduce((sum, row) => sum + pendingInvoiceValue(row), 0),
    };
  }, [orderRows]);

  const customerFilterOptions = useMemo(() => uniqueNonEmptyStrings(orderRows.map((row) => row.customerName)), [orderRows]);
  const salesPersonFilterOptions = useMemo(() => uniqueNonEmptyStrings(orderRows.map((row) => row.salesPersonName)), [orderRows]);
  const pendingRows = useMemo(
    () => orderRows.filter((row) => row.status === "Cancelled" || pendingInvoiceValue(row) > 0 || row.dispatchedValue < row.totalOrderValue),
    [orderRows]
  );
  const reportPreview = useMemo(
    () => buildReportPreview(reportConfigs.find((report) => report.key === selectedReportKey) || reportConfigs[0], filteredRows),
    [filteredRows, selectedReportKey]
  );

  function createFreshForm(): SalesOrderFormState {
    const rows = readSalesOrders();
    const dispatchOptions = readDispatchFromOptions();
    const seriesOptions = readOrderSeriesOptions();
    const freshDeliveryTerms = readTermOptions(["books_delivery_terms", "delivery_terms"], fallbackDeliveryTerms);
    const freshPaymentTerms = readTermOptions(["books_payment_terms", "payment_terms"], fallbackPaymentTerms);
    const defaultSeries = seriesOptions[0] || null;
    const generatedNumber = defaultSeries ? orderSeriesNextNumber(defaultSeries, rows) : "";
    const dispatch = dispatchOptions[0];
    const runningPart = defaultSeries && generatedNumber && defaultSeries.prefix ? generatedNumber.replace(defaultSeries.prefix, "").replace(defaultSeries.suffix, "") : "";
    return {
      salesOrderNumber: generatedNumber,
      orderDate: todayInputValue(),
      expectedDeliveryDate: "",
      customerPoNumber: "",
      customerKycId: "",
      customerMasterId: "",
      customerName: "",
      customerGstin: "",
      billingAddressId: "",
      billingAddress: "",
      shippingAddressId: "",
      shippingAddress: "",
      sameAsBilling: false,
      customerState: "",
      customerStateCode: "",
      contactNumber: "",
      email: "",
      orderSeriesId: defaultSeries?.id || "",
      orderPrefix: defaultSeries?.prefix || "",
      orderRunningNumber: runningPart || (defaultSeries ? String(defaultSeries.runningNumber) : ""),
      salesPersonId: "",
      salesPersonName: "",
      salesDoneBy: currentUserName,
      dispatchFromId: dispatch?.id || "",
      dispatchFromName: dispatch?.name || "",
      dispatchFromAddress: dispatch?.address || "",
      dispatchFromGstin: dispatch?.gstin || "",
      dispatchFromState: dispatch?.state || "",
      dispatchFromStateCode: dispatch?.stateCode || "",
      dispatchFromContact: dispatch?.contact || "",
      deliveryTerms: freshDeliveryTerms[0] || "",
      paymentTerms: freshPaymentTerms[0] || "",
      creditPeriod: "",
      advanceReceived: "",
      shippingCharges: "",
      roundOff: "",
      remarks: "",
      lines: [initialLine()],
    };
  }

  useEffect(() => {
    let active = true;

    async function loadKycCustomers() {
      const scope = getBooksScope();
      if (!scope.companyId) {
        setCustomerMasters([]);
        setCustomerError(null);
        setCustomerLoading(false);
        return;
      }
      setCustomerLoading(true);
      setCustomerError(null);
      try {
        const response = await api.get<KycPartyApiRow[]>("/kyc/parties", {
          params: { entity_id: scope.companyId, party_type: "customer" },
        });
        if (!active) return;
        setCustomerMasters(normalizeKycCustomers(response.data));
      } catch (error) {
        if (!active) return;
        setCustomerMasters([]);
        setCustomerError(apiErrorMessage(error, "Unable to load KYC customers."));
      } finally {
        if (active) setCustomerLoading(false);
      }
    }

    void loadKycCustomers();
    const reload = () => {
      setOrderRows(readSalesOrders());
      void loadKycCustomers();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("storage", reload);
    window.addEventListener("focus", reload);
    return () => {
      active = false;
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("storage", reload);
      window.removeEventListener("focus", reload);
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [customerFilter, dateFrom, dateTo, query, salesPersonFilter, statusFilter]);

  function persistOrders(rows: SalesOrder[]) {
    setOrderRows(rows);
    writeSalesOrders(rows);
  }

  function updateForm<K extends keyof SalesOrderFormState>(key: K, value: SalesOrderFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function applyCustomerSelection(value: string) {
    const customer = findCustomerByInput(customerMasters, value);
    if (!customer) {
      setForm((current) => ({
        ...current,
        customerName: value,
        customerKycId: "",
        customerMasterId: "",
        customerGstin: "",
        billingAddressId: "",
        shippingAddressId: "",
        billingAddress: "",
        shippingAddress: "",
        customerState: "",
        customerStateCode: "",
        contactNumber: "",
        email: "",
      }));
      return;
    }
    applyCustomer(customer);
  }

  function applyCustomer(customer: CustomerMaster) {
    const billingAddress = customer.billingAddresses[0] || null;
    const shippingAddress = customer.shippingAddresses[0] || billingAddress;
    const billingText = addressToText(billingAddress);
    const shippingText = addressToText(shippingAddress);
    const creditPeriod = customer.creditPeriod;
    setForm((current) => ({
      ...current,
      customerKycId: customer.id,
      customerMasterId: customer.id,
      customerName: customer.name,
      customerGstin: customer.gstin,
      billingAddressId: billingAddress?.id || "",
      billingAddress: billingText,
      shippingAddressId: shippingAddress?.id || "",
      shippingAddress: shippingText || billingText,
      sameAsBilling: normalizeLookup(shippingText || billingText) === normalizeLookup(billingText),
      customerState: customer.state || billingAddress?.state || stateFromGstin(customer.gstin),
      customerStateCode: customer.stateCode || billingAddress?.stateCode || stateCodeFromGstin(customer.gstin),
      contactNumber: customer.contactNumber,
      email: customer.email,
      creditPeriod: creditPeriod || current.creditPeriod,
      paymentTerms: creditPeriod ? `Net ${creditPeriod}` : current.paymentTerms,
      expectedDeliveryDate: current.expectedDeliveryDate,
    }));
  }

  function applyCustomerKyc(customerId: string) {
    const customer = customerMasters.find((item) => item.id === customerId);
    if (customer) {
      applyCustomer(customer);
    } else {
      updateForm("customerKycId", "");
    }
  }

  function applyBillingAddress(addressId: string) {
    const address = billingAddressOptions.find((item) => item.id === addressId) || null;
    const text = addressToText(address);
    setForm((current) => ({
      ...current,
      billingAddressId: address?.id || "",
      billingAddress: text || current.billingAddress,
      customerState: address?.state || current.customerState,
      customerStateCode: address?.stateCode || current.customerStateCode,
      shippingAddress: current.sameAsBilling ? text || current.shippingAddress : current.shippingAddress,
      shippingAddressId: current.sameAsBilling ? address?.id || current.shippingAddressId : current.shippingAddressId,
    }));
  }

  function applyShippingAddress(addressId: string) {
    const address = shippingAddressOptions.find((item) => item.id === addressId) || null;
    setForm((current) => ({
      ...current,
      shippingAddressId: address?.id || "",
      shippingAddress: addressToText(address) || current.shippingAddress,
    }));
  }

  function applySameAsBilling(value: boolean) {
    setForm((current) => ({
      ...current,
      sameAsBilling: value,
      shippingAddressId: value ? current.billingAddressId : current.shippingAddressId,
      shippingAddress: value ? current.billingAddress : current.shippingAddress,
    }));
  }

  function applyOrderSeries(seriesId: string) {
    const series = orderSeriesOptions.find((item) => item.id === seriesId);
    if (!series) {
      updateForm("orderSeriesId", "");
      return;
    }
    const generatedNumber = orderSeriesNextNumber(series, orderRows);
    setForm((current) => ({
      ...current,
      orderSeriesId: series.id,
      orderPrefix: series.prefix,
      orderRunningNumber: generatedNumber && series.prefix ? generatedNumber.replace(series.prefix, "").replace(series.suffix, "") : String(series.runningNumber),
      salesOrderNumber: generatedNumber || current.salesOrderNumber,
    }));
  }

  function applySalesPerson(personId: string) {
    const person = salesPersonOptions.find((item) => item.id === personId);
    setForm((current) => ({
      ...current,
      salesPersonId: person?.id || "",
      salesPersonName: person?.name || "",
      salesDoneBy: current.salesDoneBy || person?.name || currentUserName,
    }));
  }

  function applyDispatchFrom(dispatchId: string) {
    const dispatch = dispatchFromOptions.find((item) => item.id === dispatchId);
    setForm((current) => ({
      ...current,
      dispatchFromId: dispatch?.id || "",
      dispatchFromName: dispatch?.name || "",
      dispatchFromAddress: dispatch?.address || "",
      dispatchFromGstin: dispatch?.gstin || "",
      dispatchFromState: dispatch?.state || "",
      dispatchFromStateCode: dispatch?.stateCode || "",
      dispatchFromContact: dispatch?.contact || "",
    }));
  }

  function applyPaymentTerms(value: string) {
    const creditPeriod = value.match(/\d+/)?.[0] || form.creditPeriod;
    setForm((current) => ({ ...current, paymentTerms: value, creditPeriod }));
  }

  function updateLine(id: string, key: keyof SalesOrderLineForm, value: string) {
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line) => {
        if (line.id !== id) return line;
        if (key !== "itemName") return { ...line, [key]: value };
        const item = itemOptions.find((option) => normalizeLookup(option.name) === normalizeLookup(value));
        if (!item) return { ...line, itemName: value };
        return {
          ...line,
          itemName: item.name,
          description: item.description || line.description,
          hsnSac: item.hsnSac || line.hsnSac,
          unit: item.unit || line.unit,
          rate: item.rate ? String(item.rate) : line.rate,
          gstRate: item.gstRate || line.gstRate,
        };
      }),
    }));
  }

  function addLine() {
    setForm((current) => ({ ...current, lines: [...current.lines, initialLine()] }));
  }

  function removeLine(id: string) {
    setForm((current) => ({ ...current, lines: current.lines.length === 1 ? current.lines : current.lines.filter((line) => line.id !== id) }));
  }

  function validateOrder(nextStatus: SalesOrderStatus): boolean {
    const meaningfulLines = form.lines.filter((line) => line.itemName.trim() || line.description.trim() || toNumber(line.rate) > 0);
    if (!form.customerName.trim()) {
      toast.error("Customer Name is mandatory.");
      return false;
    }
    if (!form.salesOrderNumber.trim()) {
      toast.error("Sales Order Number is mandatory.");
      return false;
    }
    if (!form.orderDate) {
      toast.error("Order Date is mandatory.");
      return false;
    }
    if (form.expectedDeliveryDate && form.expectedDeliveryDate < form.orderDate) {
      toast.error("Expected Delivery Date cannot be before Order Date.");
      return false;
    }
    if (!meaningfulLines.length) {
      toast.error("At least one item/service row is mandatory.");
      return false;
    }
    for (const line of meaningfulLines) {
      const gross = toNumber(line.quantity) * toNumber(line.rate);
      if (!line.itemName.trim()) {
        toast.error("Item / Service Name is mandatory.");
        return false;
      }
      if (toNumber(line.quantity) <= 0) {
        toast.error("Quantity must be greater than 0.");
        return false;
      }
      if (toNumber(line.rate) < 0) {
        toast.error("Rate cannot be negative.");
        return false;
      }
      if (toNumber(line.discount) > gross) {
        toast.error("Discount cannot exceed item value.");
        return false;
      }
      if (toNumber(line.gstRate) < 0) {
        toast.error("GST Rate cannot be negative.");
        return false;
      }
    }
    if (orderCalculation.advanceReceived > orderCalculation.totalOrderValue) {
      toast.error("Advance Received cannot exceed Total Order Value.");
      return false;
    }
    if (
      orderRows.some(
        (row) =>
          row.id !== editingOrderId &&
          row.salesOrderNumber.trim().toLowerCase() === form.salesOrderNumber.trim().toLowerCase()
      )
    ) {
      toast.error("Sales Order Number already exists.");
      return false;
    }
    if (nextStatus === "Confirmed" && orderCalculation.totalOrderValue <= 0) {
      toast.error("Total Order Value must be greater than zero to confirm.");
      return false;
    }
    return true;
  }

  function saveOrder(nextStatus: SalesOrderStatus = "Draft") {
    if (!validateOrder(nextStatus)) return;
    setSavingOrder(true);
    const now = new Date().toISOString();
    const scope = getBooksScope();
    const editingOrder = editingOrderId ? orderRows.find((row) => row.id === editingOrderId) || null : null;
    const lines = form.lines
      .filter((line) => line.itemName.trim() || line.description.trim() || toNumber(line.rate) > 0)
      .map((line) => lineFromForm(line, orderCalculation.interState));
    const nextOrder: SalesOrder = {
      id: editingOrder?.id || createClientId("so"),
      companyId: editingOrder?.companyId ?? scope.companyId,
      entityBookId: editingOrder?.entityBookId ?? scope.entityBookId,
      salesOrderNumber: form.salesOrderNumber.trim(),
      orderDate: form.orderDate,
      expectedDeliveryDate: form.expectedDeliveryDate,
      customerPoNumber: form.customerPoNumber.trim(),
      customerMasterId: form.customerMasterId,
      customerName: form.customerName.trim(),
      customerGstin: form.customerGstin.trim().toUpperCase(),
      billingAddressId: form.billingAddressId,
      billingAddress: form.billingAddress.trim(),
      shippingAddressId: form.shippingAddressId,
      shippingAddress: form.sameAsBilling ? form.billingAddress.trim() : form.shippingAddress.trim(),
      customerState: form.customerState.trim(),
      customerStateCode: form.customerStateCode.trim(),
      contactNumber: form.contactNumber.trim(),
      email: form.email.trim(),
      salesPersonId: form.salesPersonId,
      salesPersonName: form.salesPersonName.trim(),
      salesDoneBy: form.salesDoneBy.trim(),
      dispatchFromId: form.dispatchFromId,
      dispatchFromName: form.dispatchFromName.trim(),
      dispatchFromAddress: form.dispatchFromAddress.trim(),
      dispatchFromGstin: form.dispatchFromGstin.trim().toUpperCase(),
      dispatchFromState: form.dispatchFromState.trim(),
      dispatchFromStateCode: form.dispatchFromStateCode.trim(),
      dispatchFromContact: form.dispatchFromContact.trim(),
      deliveryTerms: form.deliveryTerms.trim(),
      paymentTerms: form.paymentTerms.trim(),
      creditPeriod: toNumber(form.creditPeriod),
      advanceReceived: orderCalculation.advanceReceived,
      shippingCharges: orderCalculation.shippingCharges,
      roundOff: orderCalculation.roundOff,
      remarks: form.remarks.trim(),
      status: editingOrder?.status === "Invoiced" || editingOrder?.status === "Cancelled" ? editingOrder.status : nextStatus,
      lines,
      subtotal: orderCalculation.subtotal,
      totalDiscount: orderCalculation.totalDiscount,
      taxableValue: orderCalculation.taxableValue,
      cgst: orderCalculation.cgst,
      sgst: orderCalculation.sgst,
      igst: orderCalculation.igst,
      totalGst: orderCalculation.totalGst,
      totalOrderValue: orderCalculation.totalOrderValue,
      balanceAmount: orderCalculation.balanceAmount,
      dispatchedValue: editingOrder?.dispatchedValue || 0,
      invoicedValue: editingOrder?.invoicedValue || 0,
      invoiceNumbers: editingOrder?.invoiceNumbers || [],
      createdAt: editingOrder?.createdAt || now,
      updatedAt: now,
    };

    const nextRows = editingOrderId
      ? orderRows.map((row) => (row.id === editingOrderId ? nextOrder : row))
      : [nextOrder, ...orderRows];
    persistOrders(nextRows);
    setSelectedOrderId(nextOrder.id);
    setEditingOrderId(null);
    setForm(createFreshForm());
    setActiveDialog(null);
    setSavingOrder(false);
    toast.success(nextStatus === "Confirmed" ? "Sales order confirmed." : editingOrderId ? "Sales order updated." : "Sales order saved.");
  }

  function openNewOrder() {
    setEditingOrderId(null);
    setSelectedOrderId(null);
    setForm(createFreshForm());
    setActiveDialog("order");
  }

  function openEditOrder(order: SalesOrder) {
    if (order.status === "Invoiced" || order.status === "Closed") {
      toast.info("Invoiced or closed sales orders can be viewed but not edited.");
      return;
    }
    setEditingOrderId(order.id);
    setSelectedOrderId(order.id);
    setForm({
      salesOrderNumber: order.salesOrderNumber,
      orderDate: order.orderDate,
      expectedDeliveryDate: order.expectedDeliveryDate,
      customerPoNumber: order.customerPoNumber,
      customerKycId: order.customerMasterId,
      customerMasterId: order.customerMasterId,
      customerName: order.customerName,
      customerGstin: order.customerGstin,
      billingAddressId: order.billingAddressId,
      billingAddress: order.billingAddress,
      shippingAddressId: order.shippingAddressId,
      shippingAddress: order.shippingAddress,
      sameAsBilling: normalizeLookup(order.billingAddress) === normalizeLookup(order.shippingAddress),
      customerState: order.customerState,
      customerStateCode: order.customerStateCode,
      contactNumber: order.contactNumber,
      email: order.email,
      orderSeriesId: "",
      orderPrefix: "",
      orderRunningNumber: "",
      salesPersonId: order.salesPersonId,
      salesPersonName: order.salesPersonName,
      salesDoneBy: order.salesDoneBy,
      dispatchFromId: order.dispatchFromId,
      dispatchFromName: order.dispatchFromName,
      dispatchFromAddress: order.dispatchFromAddress,
      dispatchFromGstin: order.dispatchFromGstin,
      dispatchFromState: order.dispatchFromState,
      dispatchFromStateCode: order.dispatchFromStateCode,
      dispatchFromContact: order.dispatchFromContact,
      deliveryTerms: order.deliveryTerms,
      paymentTerms: order.paymentTerms,
      creditPeriod: String(order.creditPeriod || ""),
      advanceReceived: String(order.advanceReceived || ""),
      shippingCharges: String(order.shippingCharges || ""),
      roundOff: String(order.roundOff || ""),
      remarks: order.remarks,
      lines: order.lines.length ? order.lines.map(formLineFromOrder) : [initialLine()],
    });
    setActiveDialog("order");
  }

  function openViewOrder(order: SalesOrder) {
    setSelectedOrderId(order.id);
    setActiveDialog("view");
  }

  function confirmOrder(order: SalesOrder) {
    if (order.status !== "Draft") {
      toast.info("Only draft sales orders can be confirmed.");
      return;
    }
    const nextRows = orderRows.map((row) => (row.id === order.id ? { ...row, status: "Confirmed" as SalesOrderStatus, updatedAt: new Date().toISOString() } : row));
    persistOrders(nextRows);
    toast.success(`${order.salesOrderNumber} confirmed.`);
  }

  function cancelOrder(order: SalesOrder) {
    if (order.status === "Invoiced" || order.status === "Closed") {
      toast.error("Cannot cancel an invoiced or closed sales order.");
      return;
    }
    const nextRows = orderRows.map((row) => (row.id === order.id ? { ...row, status: "Cancelled" as SalesOrderStatus, updatedAt: new Date().toISOString() } : row));
    persistOrders(nextRows);
    toast.success(`${order.salesOrderNumber} cancelled.`);
  }

  function deleteOrder(order: SalesOrder) {
    if (order.invoicedValue > 0 || order.invoiceNumbers.length) {
      toast.error("Cannot delete a Sales Order if an invoice already exists against it.");
      return;
    }
    persistOrders(orderRows.filter((row) => row.id !== order.id));
    toast.success(`${order.salesOrderNumber} deleted.`);
  }

  function openConvertOrder(order: SalesOrder) {
    if (order.status === "Cancelled") {
      toast.error("Cannot convert a Cancelled Sales Order into a Sales Invoice.");
      return;
    }
    if (pendingInvoiceValue(order) <= 0) {
      toast.info("This Sales Order is already fully invoiced.");
      return;
    }
    setSelectedOrderId(order.id);
    setConvertForm({
      invoiceNumber: `${order.salesOrderNumber}-INV${order.invoiceNumbers.length + 1}`,
      invoiceDate: todayInputValue(),
      invoiceValue: pendingInvoiceValue(order).toFixed(2),
      remarks: `Converted from Sales Order ${order.salesOrderNumber}`,
    });
    setActiveDialog("convert");
  }

  async function convertToInvoice() {
    if (!selectedOrder) return;
    if (selectedOrder.status === "Cancelled") {
      toast.error("Cannot convert a Cancelled Sales Order into a Sales Invoice.");
      return;
    }
    const invoiceValue = toNumber(convertForm.invoiceValue);
    const pendingValue = pendingInvoiceValue(selectedOrder);
    if (!convertForm.invoiceNumber.trim() || !convertForm.invoiceDate) {
      toast.error("Invoice number and invoice date are required.");
      return;
    }
    if (invoiceValue <= 0 || invoiceValue > pendingValue) {
      toast.error("Invoice value must be greater than zero and cannot exceed pending invoice value.");
      return;
    }

    const ratio = selectedOrder.totalOrderValue > 0 ? invoiceValue / selectedOrder.totalOrderValue : 1;
    const payload = {
      company_id: selectedOrder.companyId,
      entity_book_id: selectedOrder.entityBookId,
      invoice_number: convertForm.invoiceNumber.trim(),
      invoice_date: convertForm.invoiceDate,
      customer_name: selectedOrder.customerName,
      customer_gstin: selectedOrder.customerGstin || null,
      customer_address: selectedOrder.billingAddress || selectedOrder.shippingAddress || null,
      description: selectedOrder.lines.map((line) => line.description || line.itemName).filter(Boolean).join("; ") || `Sales Order ${selectedOrder.salesOrderNumber}`,
      taxable_value: selectedOrder.taxableValue * ratio,
      gst_rate: selectedOrder.lines[0]?.gstRate || null,
      cgst: selectedOrder.cgst * ratio,
      sgst: selectedOrder.sgst * ratio,
      igst: selectedOrder.igst * ratio,
      total_invoice_value: invoiceValue,
      payment_status: "Unpaid",
      remarks: convertForm.remarks.trim() || `Converted from Sales Order ${selectedOrder.salesOrderNumber}`,
      order_number: selectedOrder.salesOrderNumber,
    };

    setConvertingOrder(true);
    try {
      await api.post("/books/sales-invoices", payload);
      const nextRows = orderRows.map((row) => {
        if (row.id !== selectedOrder.id) return row;
        const nextInvoicedValue = Math.min(row.totalOrderValue, row.invoicedValue + invoiceValue);
        const nextPending = Math.max(0, row.totalOrderValue - nextInvoicedValue);
        return {
          ...row,
          invoicedValue: nextInvoicedValue,
          status: nextPending <= 0.01 ? "Invoiced" as SalesOrderStatus : "Partly Invoiced" as SalesOrderStatus,
          invoiceNumbers: uniqueNonEmptyStrings([...row.invoiceNumbers, convertForm.invoiceNumber.trim()]),
          updatedAt: new Date().toISOString(),
        };
      });
      persistOrders(nextRows);
      setActiveDialog(null);
      toast.success("Sales invoice created and linked to the Sales Order.");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Unable to create Sales Invoice from Sales Order."));
    } finally {
      setConvertingOrder(false);
    }
  }

  function exportRegister(rows = filteredRows) {
    downloadCsv(
      "sales-order-register.csv",
      ["Sales Order Number", "Order Date", "Customer Name", "Customer GSTIN", "Total Quantity", "Taxable Value", "GST Amount", "Total Order Value", "Advance Received", "Balance Amount", "Expected Delivery Date", "Sales Person", "Status"],
      orderExportRows(rows)
    );
    toast.success(rows.length ? "Sales Order Register exported." : "Sales Order Register template downloaded.");
  }

  function exportReport(report: ReportPreview, type: "excel" | "pdf") {
    if (type === "excel") {
      downloadCsv(`${report.key}.csv`, report.headers, report.rows);
      toast.success(`${report.title} exported.`);
      return;
    }
    if (!openPrintable(report.title, report.description, report.headers, report.rows)) {
      toast.error("Unable to open print preview. Please allow pop-ups and try again.");
    }
  }

  function printOrder(order: SalesOrder) {
    const rows = [
      ["Sales Order Number", order.salesOrderNumber],
      ["Order Date", formatDateForTable(order.orderDate)],
      ["Customer", order.customerName],
      ["Customer GSTIN", order.customerGstin || "-"],
      ["Billing Address", order.billingAddress || "-"],
      ["Shipping Address", order.shippingAddress || "-"],
      ["Expected Delivery Date", formatDateForTable(order.expectedDeliveryDate)],
      ["Payment Terms", order.paymentTerms || "-"],
      ["Total Order Value", formatCurrency(order.totalOrderValue)],
      ["Status", order.status],
    ];
    if (!openPrintable(`Sales Order ${order.salesOrderNumber}`, "Sales Order preview", ["Field", "Value"], rows)) {
      toast.error("Unable to open print preview. Please allow pop-ups and try again.");
    }
  }

  return (
    <div className="min-h-full bg-slate-50">
      <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Books / Sales</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-950">Sales Order</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">
              Confirm customer orders before delivery and invoicing, with no accounting impact at order stage.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ActionButton icon={Download} label="Export Excel" onClick={() => exportRegister()} />
            <ActionButton icon={Printer} label="Export PDF" onClick={() => exportReport(buildReportPreview(reportConfigs[0], filteredRows), "pdf")} />
            <ActionButton icon={Plus} label="Create Sales Order" variant="primary" onClick={openNewOrder} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <SummaryCard label="Total Sales Orders" value={String(summary.total)} icon={ClipboardList} />
          <SummaryCard label="Draft Orders" value={String(summary.draft)} icon={FileText} />
          <SummaryCard label="Confirmed Orders" value={String(summary.confirmed)} icon={CheckCircle2} />
          <SummaryCard label="Partly Dispatched Orders" value={String(summary.partlyDispatched)} icon={Truck} />
          <SummaryCard label="Fully Dispatched Orders" value={String(summary.fullyDispatched)} icon={PackageCheck} />
          <SummaryCard label="Invoiced Orders" value={String(summary.invoiced)} icon={FileSpreadsheet} />
          <SummaryCard label="Cancelled Orders" value={String(summary.cancelled)} icon={Ban} />
          <SummaryCard label="Pending Orders" value={String(summary.pending)} icon={CalendarClock} />
          <SummaryCard label="Total Order Value" value={formatCurrency(summary.totalValue)} icon={BarChart3} />
          <SummaryCard label="Pending Invoice Value" value={formatCurrency(summary.pendingInvoiceValue)} icon={WalletCards} />
        </div>

        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-800">
          <div className="flex gap-2">
            <Info className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <p>
              Sales Order does not create accounting impact. Accounting entry will be passed only after creating Sales Invoice.
            </p>
          </div>
        </div>

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <SectionHeader
            title="Sales Order Register"
            subtitle="Search, filter, confirm, cancel, convert, print, and export sales orders."
            icon={Table2}
            actions={
              <>
                <ActionButton icon={RefreshCcw} label="Refresh" onClick={() => setOrderRows(readSalesOrders())} />
                <ActionButton icon={Download} label="Export Excel" onClick={() => exportRegister()} />
                <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportReport(buildReportPreview(reportConfigs[0], filteredRows), "pdf")} />
              </>
            }
          />
          <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-3 xl:grid-cols-6">
            <label className="relative md:col-span-2 xl:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search orders, customer, GSTIN, status"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
              />
            </label>
            <GenericSelectField label="Customer" value={customerFilter} onChange={setCustomerFilter} options={customerFilterOptions.map((value) => ({ value, label: value }))} />
            <GenericSelectField label="Status" value={statusFilter} onChange={setStatusFilter} options={statusOptions.map((value) => ({ value, label: value }))} />
            <GenericSelectField label="Sales Person" value={salesPersonFilter} onChange={setSalesPersonFilter} options={salesPersonFilterOptions.map((value) => ({ value, label: value }))} />
            <div className="grid grid-cols-2 gap-2">
              <FormField label="From" type="date" value={dateFrom} onChange={setDateFrom} />
              <FormField label="To" type="date" value={dateTo} onChange={setDateTo} />
            </div>
          </div>
          {pagedRows.length === 0 ? (
            <EmptyState message={orderRows.length ? "No Sales Orders match the current filters." : "Create a Sales Order to begin tracking confirmed customer orders before invoicing."} />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-[1280px] w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                    <th className="px-3 py-2.5">Sales Order Number</th>
                    <th className="px-3 py-2.5">Order Date</th>
                    <th className="px-3 py-2.5">Customer Name</th>
                    <th className="px-3 py-2.5">Customer GSTIN</th>
                    <th className="px-3 py-2.5 text-right">Total Qty</th>
                    <th className="px-3 py-2.5 text-right">Taxable Value</th>
                    <th className="px-3 py-2.5 text-right">GST Amount</th>
                    <th className="px-3 py-2.5 text-right">Total Order Value</th>
                    <th className="px-3 py-2.5 text-right">Advance</th>
                    <th className="px-3 py-2.5 text-right">Balance</th>
                    <th className="px-3 py-2.5">Expected Delivery</th>
                    <th className="px-3 py-2.5">Sales Person</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                      <td className="px-3 py-3 align-top font-semibold text-slate-900">{row.salesOrderNumber}</td>
                      <td className="px-3 py-3 align-top">{formatDateForTable(row.orderDate)}</td>
                      <td className="px-3 py-3 align-top">{row.customerName}</td>
                      <td className="px-3 py-3 align-top font-mono text-[11px]">{row.customerGstin || "-"}</td>
                      <td className="px-3 py-3 align-top text-right">{formatNumber(totalQuantity(row))}</td>
                      <td className="px-3 py-3 align-top text-right">{formatCurrency(row.taxableValue)}</td>
                      <td className="px-3 py-3 align-top text-right">{formatCurrency(row.totalGst)}</td>
                      <td className="px-3 py-3 align-top text-right font-semibold text-slate-900">{formatCurrency(row.totalOrderValue)}</td>
                      <td className="px-3 py-3 align-top text-right">{formatCurrency(row.advanceReceived)}</td>
                      <td className="px-3 py-3 align-top text-right">{formatCurrency(row.balanceAmount)}</td>
                      <td className="px-3 py-3 align-top">{formatDateForTable(row.expectedDeliveryDate)}</td>
                      <td className="px-3 py-3 align-top">{row.salesPersonName || "-"}</td>
                      <td className="px-3 py-3 align-top"><StatusPill status={row.status} /></td>
                      <td className="px-3 py-3 align-top">
                        <div className="flex justify-end gap-1.5">
                          <IconButton icon={Eye} label="View" onClick={() => openViewOrder(row)} />
                          <IconButton icon={Edit3} label="Edit" onClick={() => openEditOrder(row)} disabled={row.status === "Invoiced" || row.status === "Closed"} />
                          <IconButton icon={Download} label="Download" onClick={() => exportRegister([row])} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">
              Showing {pagedRows.length ? (Math.min(page, totalPages) - 1) * pageSize + 1 : 0} to {Math.min(Math.min(page, totalPages) * pageSize, filteredRows.length)} of {filteredRows.length} orders
            </p>
            <div className="flex items-center gap-2">
              <ActionButton icon={ChevronLeft} label="Previous" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1} />
              <span className="text-xs font-semibold text-slate-600">Page {Math.min(page, totalPages)} / {totalPages}</span>
              <ActionButton icon={ChevronRight} label="Next" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages} />
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <SectionHeader title="Pending Orders" subtitle="Orders received but not yet fully dispatched or invoiced, including cancelled order visibility." icon={CalendarClock} />
          {pendingRows.length === 0 ? (
            <EmptyState title="No pending orders" message="Pending dispatch, partial supply, cancelled, and pending invoice rows will appear here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-[1080px] w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                    <th className="px-3 py-2.5">Sales Order Number</th>
                    <th className="px-3 py-2.5">Order Date</th>
                    <th className="px-3 py-2.5">Customer Name</th>
                    <th className="px-3 py-2.5 text-right">Total Order Value</th>
                    <th className="px-3 py-2.5 text-right">Dispatched Value</th>
                    <th className="px-3 py-2.5 text-right">Invoiced Value</th>
                    <th className="px-3 py-2.5 text-right">Pending Invoice Value</th>
                    <th className="px-3 py-2.5">Expected Delivery Date</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingRows.slice(0, 8).map((row) => (
                    <tr key={`pending-${row.id}`} className="border-t border-slate-100 text-slate-700">
                      <td className="px-3 py-3 font-semibold text-slate-900">{row.salesOrderNumber}</td>
                      <td className="px-3 py-3">{formatDateForTable(row.orderDate)}</td>
                      <td className="px-3 py-3">{row.customerName}</td>
                      <td className="px-3 py-3 text-right">{formatCurrency(row.totalOrderValue)}</td>
                      <td className="px-3 py-3 text-right">{formatCurrency(row.dispatchedValue)}</td>
                      <td className="px-3 py-3 text-right">{formatCurrency(row.invoicedValue)}</td>
                      <td className="px-3 py-3 text-right font-semibold text-slate-900">{formatCurrency(pendingInvoiceValue(row))}</td>
                      <td className="px-3 py-3">{formatDateForTable(row.expectedDeliveryDate)}</td>
                      <td className="px-3 py-3"><StatusPill status={row.status} /></td>
                      <td className="px-3 py-3">
                        <div className="flex justify-end gap-1.5">
                          <IconButton icon={Eye} label="View" onClick={() => openViewOrder(row)} />
                          <IconButton icon={Send} label="Convert to Sales Invoice" onClick={() => openConvertOrder(row)} disabled={row.status === "Cancelled" || pendingInvoiceValue(row) <= 0} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <SectionHeader title="Sales Order Reports" subtitle="Filtered reports with Excel export, PDF print, and customer/status/sales person/date filters." icon={FileSpreadsheet} />
          <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
            {reportConfigs.map((report) => (
              <button
                key={report.key}
                type="button"
                onClick={() => {
                  setSelectedReportKey(report.key);
                  setActiveDialog("report");
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-slate-300 hover:bg-white"
              >
                <p className="text-sm font-bold text-slate-900">{report.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">{report.description}</p>
              </button>
            ))}
          </div>
        </section>
      </div>

      {activeDialog === "order" ? (
        <ActionDialog
          title={editingOrderId ? "Edit Sales Order" : "Create Sales Order"}
          subtitle="Record customer, order, item, dispatch, payment, tax, and status details without accounting impact."
          onClose={() => setActiveDialog(null)}
        >
          <div className="space-y-4">
            <FormSection title="Customer Details" icon={WalletCards}>
              <div className="grid gap-3 md:grid-cols-2">
                <SearchableSelectField label="Customer Name" value={form.customerName} onChange={applyCustomerSelection} options={customerSelectOptions} required />
                <GenericSelectField label="Customer KYC" value={form.customerKycId} onChange={applyCustomerKyc} options={customerMasters.map((customer) => ({ value: customer.id, label: customerOptionLabel(customer, customerNameCounts(customerMasters)) }))} />
                <p className="self-end text-[11px] text-slate-500">
                  {customerLoading ? "Loading customers from KYC..." : customerError || `${customerMasters.length} KYC customer${customerMasters.length === 1 ? "" : "s"} available`}
                </p>
                <FormField label="Customer GSTIN" value={form.customerGstin} onChange={(value) => updateForm("customerGstin", value)} />
                <GenericSelectField label="Billing Address" value={form.billingAddressId} onChange={applyBillingAddress} options={billingAddressOptions.map((address) => ({ value: address.id, label: addressLabel(address) }))} />
                <GenericSelectField label="Shipping Address" value={form.shippingAddressId} onChange={applyShippingAddress} options={shippingAddressOptions.map((address) => ({ value: address.id, label: addressLabel(address) }))} disabled={form.sameAsBilling} />
                <TextAreaField label="Billing Address" value={form.billingAddress} onChange={(value) => updateForm("billingAddress", value)} />
                <TextAreaField label="Shipping Address" value={form.shippingAddress} onChange={(value) => updateForm("shippingAddress", value)} />
                <ToggleField label="Same as billing address" checked={form.sameAsBilling} onChange={applySameAsBilling} />
                <FormField label="Customer State" value={form.customerState} onChange={(value) => updateForm("customerState", value)} />
                <FormField label="State Code" value={form.customerStateCode} onChange={(value) => updateForm("customerStateCode", value)} />
                <FormField label="Contact Number" value={form.contactNumber} onChange={(value) => updateForm("contactNumber", value)} />
                <FormField label="Email" type="email" value={form.email} onChange={(value) => updateForm("email", value)} />
              </div>
            </FormSection>

            <FormSection title="Order Details" icon={FileText}>
              <div className="grid gap-3 md:grid-cols-4">
                <GenericSelectField label="Invoice Series" value={form.orderSeriesId} onChange={applyOrderSeries} options={orderSeriesOptions.map((series) => ({ value: series.id, label: series.label }))} />
                <FormField label="Sales Order Number" value={form.salesOrderNumber} onChange={(value) => updateForm("salesOrderNumber", value)} required />
                <FormField label="Order Date" type="date" value={form.orderDate} onChange={(value) => updateForm("orderDate", value)} required />
                <FormField label="Expected Delivery Date" type="date" value={form.expectedDeliveryDate} onChange={(value) => updateForm("expectedDeliveryDate", value)} />
                <FormField label="Order Number / Customer PO Number" value={form.customerPoNumber} onChange={(value) => updateForm("customerPoNumber", value)} />
                <GenericSelectField label="Sales Person" value={form.salesPersonId} onChange={applySalesPerson} options={salesPersonOptions.map((person) => ({ value: person.id, label: `${person.name}${person.employeeCode ? ` (${person.employeeCode})` : ""}` }))} />
                <GenericSelectField label="Sales Done By" value={form.salesDoneBy} onChange={(value) => updateForm("salesDoneBy", value)} options={uniqueNonEmptyStrings([currentUserName, ...salesPersonOptions.map((person) => person.name)]).map((value) => ({ value, label: value }))} />
                <GenericSelectField label="Dispatch From" value={form.dispatchFromId} onChange={applyDispatchFrom} options={dispatchFromOptions.map((dispatch) => ({ value: dispatch.id, label: `${dispatch.label} - ${dispatch.gstin || dispatch.state}` }))} />
                <GenericSelectField label="Delivery Terms" value={form.deliveryTerms} onChange={(value) => updateForm("deliveryTerms", value)} options={deliveryTermOptions.map((value) => ({ value, label: value }))} />
                <GenericSelectField label="Payment Terms" value={form.paymentTerms} onChange={applyPaymentTerms} options={paymentTermOptions.map((value) => ({ value, label: value }))} />
                <FormField label="Credit Period" type="number" value={form.creditPeriod} onChange={(value) => updateForm("creditPeriod", value)} />
                <FormField label="Advance Received" type="number" value={form.advanceReceived} onChange={(value) => updateForm("advanceReceived", value)} />
                <TextAreaField label="Dispatch From Address" value={form.dispatchFromAddress} onChange={(value) => updateForm("dispatchFromAddress", value)} />
                <TextAreaField label="Remarks" value={form.remarks} onChange={(value) => updateForm("remarks", value)} />
              </div>
            </FormSection>

            <FormSection title="Item / Service Details" icon={Table2}>
              <OrderLinesTable
                lines={form.lines}
                unitOptions={unitOptions}
                calculation={orderCalculation}
                onChange={updateLine}
                onAdd={addLine}
                onRemove={removeLine}
              />
            </FormSection>

            <FormSection title="Order Value Summary" icon={BarChart3}>
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="grid gap-3 md:grid-cols-2">
                  <FormField label="Subtotal" value={orderCalculation.subtotal.toFixed(2)} readOnly />
                  <FormField label="Total Discount" value={orderCalculation.totalDiscount.toFixed(2)} readOnly />
                  <FormField label="Taxable Value" value={orderCalculation.taxableValue.toFixed(2)} readOnly />
                  <FormField label="Shipping Charges" type="number" value={form.shippingCharges} onChange={(value) => updateForm("shippingCharges", value)} />
                  <FormField label="Round Off" type="number" value={form.roundOff} onChange={(value) => updateForm("roundOff", value)} />
                  <FormField label="Balance Amount" value={orderCalculation.balanceAmount.toFixed(2)} readOnly />
                </div>
                <OrderSummaryPanel calculation={orderCalculation} />
              </div>
            </FormSection>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={() => setActiveDialog(null)} />
              <ActionButton icon={Save} label={savingOrder ? "Saving" : "Save Draft"} onClick={() => saveOrder("Draft")} disabled={savingOrder} />
              <ActionButton icon={CheckCircle2} label={savingOrder ? "Saving" : "Confirm Order"} variant="primary" onClick={() => saveOrder("Confirmed")} disabled={savingOrder} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "view" && selectedOrder ? (
        <ActionDialog title="View Sales Order" subtitle={`Sales Order ${selectedOrder.salesOrderNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <SalesOrderPreview order={selectedOrder} />
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={Printer} label="Print" onClick={() => printOrder(selectedOrder)} />
              <ActionButton icon={Send} label="Convert to Sales Invoice" variant="primary" onClick={() => openConvertOrder(selectedOrder)} disabled={selectedOrder.status === "Cancelled" || pendingInvoiceValue(selectedOrder) <= 0} />
              <ActionButton icon={X} label="Close" onClick={() => setActiveDialog(null)} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "convert" && selectedOrder ? (
        <ActionDialog title="Convert to Sales Invoice" subtitle={`Create Sales Invoice against ${selectedOrder.salesOrderNumber}`} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-800">
              Customer A/c Dr {formatCurrency(toNumber(convertForm.invoiceValue))} To Sales A/c and Output GST A/c will be posted only after this invoice is created.
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <DetailRow label="Customer" value={selectedOrder.customerName} />
              <DetailRow label="Order Value" value={formatCurrency(selectedOrder.totalOrderValue)} />
              <DetailRow label="Pending Invoice Value" value={formatCurrency(pendingInvoiceValue(selectedOrder))} />
              <FormField label="Invoice Number" value={convertForm.invoiceNumber} onChange={(value) => setConvertForm((current) => ({ ...current, invoiceNumber: value }))} required />
              <FormField label="Invoice Date" type="date" value={convertForm.invoiceDate} onChange={(value) => setConvertForm((current) => ({ ...current, invoiceDate: value }))} required />
              <FormField label="Invoice Value" type="number" value={convertForm.invoiceValue} onChange={(value) => setConvertForm((current) => ({ ...current, invoiceValue: value }))} required />
              <div className="md:col-span-3">
                <TextAreaField label="Remarks" value={convertForm.remarks} onChange={(value) => setConvertForm((current) => ({ ...current, remarks: value }))} />
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <ActionButton icon={X} label="Cancel" onClick={() => setActiveDialog(null)} />
              <ActionButton icon={Send} label={convertingOrder ? "Converting" : "Create Sales Invoice"} variant="primary" onClick={() => void convertToInvoice()} disabled={convertingOrder} />
            </div>
          </div>
        </ActionDialog>
      ) : null}

      {activeDialog === "report" ? (
        <ActionDialog title={reportPreview.title} subtitle={reportPreview.description} onClose={() => setActiveDialog(null)}>
          <div className="space-y-4">
            <div className="flex flex-wrap justify-end gap-2">
              <ActionButton icon={Download} label="Export Excel" onClick={() => exportReport(reportPreview, "excel")} />
              <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportReport(reportPreview, "pdf")} />
              <ActionButton icon={Printer} label="Print" onClick={() => exportReport(reportPreview, "pdf")} />
            </div>
            {reportPreview.rows.length === 0 ? (
              <EmptyState message={reportPreview.emptyMessage} />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-[760px] w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                      {reportPreview.headers.map((header) => (
                        <th key={header} className="px-3 py-2.5">{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {reportPreview.rows.map((row, rowIndex) => (
                      <tr key={`${reportPreview.key}-${rowIndex}`} className="border-t border-slate-100 text-slate-700">
                        {row.map((cell, cellIndex) => (
                          <td key={`${reportPreview.key}-${rowIndex}-${cellIndex}`} className="px-3 py-3 align-top">{cell || "-"}</td>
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
    </div>
  );
}
