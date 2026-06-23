import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  BookOpen,
  Building2,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Hash,
  MapPin,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShoppingCart,
  Star,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react";

import { cn } from "../../../lib/utils";

type DispatchAddress = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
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
  isDefault: boolean;
  isActive: boolean;
  updatedAt: string;
};

type DispatchAddressForm = Omit<DispatchAddress, "id" | "companyId" | "entityBookId" | "updatedAt">;

type SalesPersonMaster = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  personName: string;
  employeeCode: string;
  department: string;
  phone: string;
  email: string;
  isActive: boolean;
  updatedAt: string;
};

type SalesPersonForm = Omit<SalesPersonMaster, "id" | "companyId" | "entityBookId" | "updatedAt">;

type InvoiceSeriesMaster = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  seriesName: string;
  prefix: string;
  suffix: string;
  nextNumber: number;
  paddingDigits: number;
  editableNumber: boolean;
  isActive: boolean;
  updatedAt: string;
};

type InvoiceSeriesForm = {
  seriesName: string;
  prefix: string;
  suffix: string;
  nextNumber: string;
  paddingDigits: string;
  editableNumber: boolean;
  isActive: boolean;
};

type SupplierMaster = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  supplierName: string;
  supplierInvoiceNumber: string;
  supplierGstin: string;
  supplierState: string;
  stateCode: string;
  gstRegistrationType: string;
  contactNumber: string;
  email: string;
  supplierAddress: string;
  isActive: boolean;
  updatedAt: string;
};

type SupplierForm = Omit<SupplierMaster, "id" | "companyId" | "entityBookId" | "updatedAt">;

type LedgerMaster = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  ledgerName: string;
  ledgerGroup: string;
  ledgerCategory: string;
  openingBalance: number;
  isActive: boolean;
  updatedAt: string;
};

type LedgerForm = {
  ledgerName: string;
  ledgerGroup: string;
  ledgerCategory: string;
  openingBalance: string;
  isActive: boolean;
};

type VoucherSeriesMaster = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  voucherType: string;
  seriesName: string;
  prefix: string;
  suffix: string;
  nextNumber: number;
  paddingDigits: number;
  editableNumber: boolean;
  isDefault: boolean;
  isActive: boolean;
  updatedAt: string;
};

type VoucherSeriesForm = {
  voucherType: string;
  seriesName: string;
  prefix: string;
  suffix: string;
  nextNumber: string;
  paddingDigits: string;
  editableNumber: boolean;
  isDefault: boolean;
  isActive: boolean;
};

type JournalMaster = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  journalType: string;
  voucherSeries: string;
  approvalLevel: string;
  approvalUser: string;
  isDefault: boolean;
  isActive: boolean;
  updatedAt: string;
};

type JournalForm = Omit<JournalMaster, "id" | "companyId" | "entityBookId" | "updatedAt">;

type MasterTab = "dispatch" | "sales-person" | "invoice-series" | "suppliers" | "voucher-series" | "ledger" | "journal";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const STORAGE_PREFIX = "books_dispatch_from_addresses";
const SALES_PERSON_STORAGE_PREFIX = "books_sales_persons";
const INVOICE_SERIES_STORAGE_PREFIX = "books_invoice_series";
const SUPPLIER_STORAGE_PREFIX = "books_suppliers";
const VOUCHER_SERIES_STORAGE_PREFIX = "books_voucher_series";
const LEDGER_STORAGE_PREFIX = "books_ledgers";
const JOURNAL_STORAGE_PREFIX = "books_journal_masters";

const emptyForm: DispatchAddressForm = {
  addressCode: "",
  addressLabel: "",
  legalName: "",
  gstin: "",
  contactName: "",
  phone: "",
  email: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  pincode: "",
  country: "India",
  isDefault: false,
  isActive: true,
};

const emptySalesPersonForm: SalesPersonForm = {
  personName: "",
  employeeCode: "",
  department: "",
  phone: "",
  email: "",
  isActive: true,
};

const emptyInvoiceSeriesForm: InvoiceSeriesForm = {
  seriesName: "",
  prefix: "",
  suffix: "",
  nextNumber: "1",
  paddingDigits: "3",
  editableNumber: false,
  isActive: true,
};

const emptyVoucherSeriesForm: VoucherSeriesForm = {
  voucherType: "",
  seriesName: "",
  prefix: "",
  suffix: "",
  nextNumber: "1",
  paddingDigits: "4",
  editableNumber: false,
  isDefault: false,
  isActive: true,
};

const emptySupplierForm: SupplierForm = {
  supplierName: "",
  supplierInvoiceNumber: "",
  supplierGstin: "",
  supplierState: "",
  stateCode: "",
  gstRegistrationType: "",
  contactNumber: "",
  email: "",
  supplierAddress: "",
  isActive: true,
};

const emptyLedgerForm: LedgerForm = {
  ledgerName: "",
  ledgerGroup: "",
  ledgerCategory: "",
  openingBalance: "0",
  isActive: true,
};

const emptyJournalForm: JournalForm = {
  journalType: "",
  voucherSeries: "",
  approvalLevel: "",
  approvalUser: "",
  isDefault: false,
  isActive: true,
};

const stateOptions = [
  "Andhra Pradesh",
  "Delhi",
  "Gujarat",
  "Haryana",
  "Karnataka",
  "Kerala",
  "Maharashtra",
  "Tamil Nadu",
  "Telangana",
  "Uttar Pradesh",
  "West Bengal",
];

const gstRegistrationTypeOptions = [
  "Regular",
  "Composition",
  "Unregistered",
  "Consumer",
  "SEZ",
  "Overseas",
  "Casual Taxable Person",
];

const voucherTypeOptions = [
  "Sales Voucher",
  "Purchase Voucher",
  "Expense Voucher",
  "Payment Voucher",
  "Receipt Voucher",
  "Journal Voucher",
  "Debit Note",
  "Credit Note",
  "Opening Balance Voucher",
  "Closing Voucher",
];

const ledgerGroupOptions = [
  "Sales",
  "Purchases",
  "Expenses",
  "Bank",
  "Fixed assets",
  "Loans",
  "Share capital",
  "Loans (liability)",
  "Loans & advance (asset)",
  "Duties & taxes payables",
  "Other current assets",
  "Other current Liabilities",
  "Customers (Trade receivables)",
  "vendors (Trade payables)",
];

const ledgerCategoryOptions = ["Asset", "Liability", "Capital", "Income", "Expense", "Tax", "Other"];

const journalTypeOptions = [
  "Adjustment Entry",
  "Depreciation Entry",
  "Provision Entry",
  "Prepaid Expense Entry",
  "Accrued Income Entry",
  "Accrued Expense Entry",
  "Correction Entry",
  "Transfer Entry",
  "GST Adjustment",
  "TDS Adjustment",
  "Opening Balance Entry",
  "Closing Entry",
];

const approvalLevelOptions = ["No Approval", "Level 1", "Level 2", "Level 3"];

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `addr-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

function normalizeText(value: string, uppercase = false) {
  const cleaned = value.trim().replace(/\s+/g, " ");
  return uppercase ? cleaned.toUpperCase() : cleaned;
}

function readScope() {
  return {
    companyId: parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY)),
    entityBookId: parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY)),
    companyName: String(localStorage.getItem(SELECTED_COMPANY_NAME_KEY) || "").trim(),
  };
}

function storageKey(companyId: number | null, entityBookId: number | null) {
  return `${STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function salesPersonStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${SALES_PERSON_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function invoiceSeriesStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${INVOICE_SERIES_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function supplierStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${SUPPLIER_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function voucherSeriesStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${VOUCHER_SERIES_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function ledgerStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${LEDGER_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function journalStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${JOURNAL_STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function readRows(companyId: number | null, entityBookId: number | null): DispatchAddress[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRows(companyId: number | null, entityBookId: number | null, rows: DispatchAddress[]) {
  localStorage.setItem(storageKey(companyId, entityBookId), JSON.stringify(rows));
}

function readSalesPersonRows(companyId: number | null, entityBookId: number | null): SalesPersonMaster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(salesPersonStorageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSalesPersonRows(companyId: number | null, entityBookId: number | null, rows: SalesPersonMaster[]) {
  localStorage.setItem(salesPersonStorageKey(companyId, entityBookId), JSON.stringify(rows));
}

function readInvoiceSeriesRows(companyId: number | null, entityBookId: number | null): InvoiceSeriesMaster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(invoiceSeriesStorageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeInvoiceSeriesRows(companyId: number | null, entityBookId: number | null, rows: InvoiceSeriesMaster[]) {
  localStorage.setItem(invoiceSeriesStorageKey(companyId, entityBookId), JSON.stringify(rows));
}

function readSupplierRows(companyId: number | null, entityBookId: number | null): SupplierMaster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(supplierStorageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSupplierRows(companyId: number | null, entityBookId: number | null, rows: SupplierMaster[]) {
  localStorage.setItem(supplierStorageKey(companyId, entityBookId), JSON.stringify(rows));
}

function readVoucherSeriesRows(companyId: number | null, entityBookId: number | null): VoucherSeriesMaster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(voucherSeriesStorageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeVoucherSeriesRows(companyId: number | null, entityBookId: number | null, rows: VoucherSeriesMaster[]) {
  localStorage.setItem(voucherSeriesStorageKey(companyId, entityBookId), JSON.stringify(rows));
}

function readLedgerRows(companyId: number | null, entityBookId: number | null): LedgerMaster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ledgerStorageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLedgerRows(companyId: number | null, entityBookId: number | null, rows: LedgerMaster[]) {
  localStorage.setItem(ledgerStorageKey(companyId, entityBookId), JSON.stringify(rows));
}

function readJournalRows(companyId: number | null, entityBookId: number | null): JournalMaster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(journalStorageKey(companyId, entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJournalRows(companyId: number | null, entityBookId: number | null, rows: JournalMaster[]) {
  localStorage.setItem(journalStorageKey(companyId, entityBookId), JSON.stringify(rows));
}

function tabFromRoute(value: string | undefined): MasterTab {
  if (value === "invoice-series") return "invoice-series";
  if (value === "suppliers") return "suppliers";
  if (value === "voucher-series") return "voucher-series";
  if (value === "ledger") return "ledger";
  if (value === "journal") return "journal";
  return value === "sales-person" ? "sales-person" : "dispatch";
}

function toPositiveInt(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function previewSeriesNumber(form: InvoiceSeriesForm | InvoiceSeriesMaster): string {
  const nextNumber = "nextNumber" in form && typeof form.nextNumber === "number" ? form.nextNumber : toPositiveInt(String(form.nextNumber), 1);
  const paddingDigits = "paddingDigits" in form && typeof form.paddingDigits === "number" ? form.paddingDigits : toPositiveInt(String(form.paddingDigits), 3);
  return `${form.prefix || ""}${String(nextNumber).padStart(paddingDigits, "0")}${form.suffix || ""}`;
}

function previewVoucherSeriesNumber(form: VoucherSeriesForm | VoucherSeriesMaster): string {
  const nextNumber = "nextNumber" in form && typeof form.nextNumber === "number" ? form.nextNumber : toPositiveInt(String(form.nextNumber), 1);
  const paddingDigits = "paddingDigits" in form && typeof form.paddingDigits === "number" ? form.paddingDigits : toPositiveInt(String(form.paddingDigits), 4);
  return `${form.prefix || ""}${String(nextNumber).padStart(paddingDigits, "0")}${form.suffix || ""}`;
}

function toAmount(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number.isFinite(value) ? value : 0);
}

function Field({
  label,
  value,
  onChange,
  required = false,
  type = "text",
  placeholder = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  placeholder?: string;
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
        onChange={(event) => onChange(event.target.value)}
        required={required}
        placeholder={placeholder}
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder = "Select",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
  required?: boolean;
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
        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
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
    <label className="flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700">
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

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
        active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
      )}
    >
      {active ? "Active" : "Inactive"}
    </span>
  );
}

export default function BooksMastersPage() {
  const navigate = useNavigate();
  const { masterTab } = useParams();
  const [scope, setScope] = useState(readScope);
  const [activeTab, setActiveTab] = useState<MasterTab>(() => tabFromRoute(masterTab));
  const [rows, setRows] = useState<DispatchAddress[]>(() => readRows(scope.companyId, scope.entityBookId));
  const [salesPersonRows, setSalesPersonRows] = useState<SalesPersonMaster[]>(() => readSalesPersonRows(scope.companyId, scope.entityBookId));
  const [invoiceSeriesRows, setInvoiceSeriesRows] = useState<InvoiceSeriesMaster[]>(() => readInvoiceSeriesRows(scope.companyId, scope.entityBookId));
  const [supplierRows, setSupplierRows] = useState<SupplierMaster[]>(() => readSupplierRows(scope.companyId, scope.entityBookId));
  const [voucherSeriesRows, setVoucherSeriesRows] = useState<VoucherSeriesMaster[]>(() => readVoucherSeriesRows(scope.companyId, scope.entityBookId));
  const [ledgerRows, setLedgerRows] = useState<LedgerMaster[]>(() => readLedgerRows(scope.companyId, scope.entityBookId));
  const [journalRows, setJournalRows] = useState<JournalMaster[]>(() => readJournalRows(scope.companyId, scope.entityBookId));
  const [form, setForm] = useState<DispatchAddressForm>(emptyForm);
  const [salesPersonForm, setSalesPersonForm] = useState<SalesPersonForm>(emptySalesPersonForm);
  const [invoiceSeriesForm, setInvoiceSeriesForm] = useState<InvoiceSeriesForm>(emptyInvoiceSeriesForm);
  const [supplierForm, setSupplierForm] = useState<SupplierForm>(emptySupplierForm);
  const [voucherSeriesForm, setVoucherSeriesForm] = useState<VoucherSeriesForm>(emptyVoucherSeriesForm);
  const [ledgerForm, setLedgerForm] = useState<LedgerForm>(emptyLedgerForm);
  const [journalForm, setJournalForm] = useState<JournalForm>(emptyJournalForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSalesPersonId, setEditingSalesPersonId] = useState<string | null>(null);
  const [editingInvoiceSeriesId, setEditingInvoiceSeriesId] = useState<string | null>(null);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [editingVoucherSeriesId, setEditingVoucherSeriesId] = useState<string | null>(null);
  const [editingLedgerId, setEditingLedgerId] = useState<string | null>(null);
  const [editingJournalId, setEditingJournalId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [salesPersonQuery, setSalesPersonQuery] = useState("");
  const [invoiceSeriesQuery, setInvoiceSeriesQuery] = useState("");
  const [supplierQuery, setSupplierQuery] = useState("");
  const [voucherSeriesQuery, setVoucherSeriesQuery] = useState("");
  const [ledgerQuery, setLedgerQuery] = useState("");
  const [journalQuery, setJournalQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const filteredRows = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return rows;
    return rows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [query, rows]);

  const defaultAddress = useMemo(() => rows.find((row) => row.isDefault) || null, [rows]);

  const filteredSalesPersonRows = useMemo(() => {
    const normalized = salesPersonQuery.trim().toLowerCase();
    if (!normalized) return salesPersonRows;
    return salesPersonRows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [salesPersonQuery, salesPersonRows]);

  const filteredInvoiceSeriesRows = useMemo(() => {
    const normalized = invoiceSeriesQuery.trim().toLowerCase();
    if (!normalized) return invoiceSeriesRows;
    return invoiceSeriesRows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [invoiceSeriesQuery, invoiceSeriesRows]);

  const filteredSupplierRows = useMemo(() => {
    const normalized = supplierQuery.trim().toLowerCase();
    if (!normalized) return supplierRows;
    return supplierRows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [supplierQuery, supplierRows]);

  const filteredVoucherSeriesRows = useMemo(() => {
    const normalized = voucherSeriesQuery.trim().toLowerCase();
    if (!normalized) return voucherSeriesRows;
    return voucherSeriesRows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [voucherSeriesQuery, voucherSeriesRows]);

  const filteredLedgerRows = useMemo(() => {
    const normalized = ledgerQuery.trim().toLowerCase();
    if (!normalized) return ledgerRows;
    return ledgerRows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [ledgerQuery, ledgerRows]);

  const filteredJournalRows = useMemo(() => {
    const normalized = journalQuery.trim().toLowerCase();
    if (!normalized) return journalRows;
    return journalRows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(normalized));
  }, [journalQuery, journalRows]);

  useEffect(() => {
    setActiveTab(tabFromRoute(masterTab));
  }, [masterTab]);

  useEffect(() => {
    function syncScope() {
      const nextScope = readScope();
      setScope(nextScope);
      setRows(readRows(nextScope.companyId, nextScope.entityBookId));
      setSalesPersonRows(readSalesPersonRows(nextScope.companyId, nextScope.entityBookId));
      setInvoiceSeriesRows(readInvoiceSeriesRows(nextScope.companyId, nextScope.entityBookId));
      setSupplierRows(readSupplierRows(nextScope.companyId, nextScope.entityBookId));
      setVoucherSeriesRows(readVoucherSeriesRows(nextScope.companyId, nextScope.entityBookId));
      setLedgerRows(readLedgerRows(nextScope.companyId, nextScope.entityBookId));
      setJournalRows(readJournalRows(nextScope.companyId, nextScope.entityBookId));
      setEditingId(null);
      setEditingSalesPersonId(null);
      setEditingInvoiceSeriesId(null);
      setEditingSupplierId(null);
      setEditingVoucherSeriesId(null);
      setEditingLedgerId(null);
      setEditingJournalId(null);
      setForm(emptyForm);
      setSalesPersonForm(emptySalesPersonForm);
      setInvoiceSeriesForm(emptyInvoiceSeriesForm);
      setSupplierForm(emptySupplierForm);
      setVoucherSeriesForm(emptyVoucherSeriesForm);
      setLedgerForm(emptyLedgerForm);
      setJournalForm(emptyJournalForm);
      setMessage(null);
    }
    window.addEventListener(SELECTED_COMPANY_EVENT, syncScope);
    window.addEventListener(SELECTED_BOOK_EVENT, syncScope);
    window.addEventListener("focus", syncScope);
    window.addEventListener("storage", syncScope);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, syncScope);
      window.removeEventListener(SELECTED_BOOK_EVENT, syncScope);
      window.removeEventListener("focus", syncScope);
      window.removeEventListener("storage", syncScope);
    };
  }, []);

  function updateForm<K extends keyof DispatchAddressForm>(key: K, value: DispatchAddressForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updateSalesPersonForm<K extends keyof SalesPersonForm>(key: K, value: SalesPersonForm[K]) {
    setSalesPersonForm((current) => ({ ...current, [key]: value }));
  }

  function updateInvoiceSeriesForm<K extends keyof InvoiceSeriesForm>(key: K, value: InvoiceSeriesForm[K]) {
    setInvoiceSeriesForm((current) => ({ ...current, [key]: value }));
  }

  function updateSupplierForm<K extends keyof SupplierForm>(key: K, value: SupplierForm[K]) {
    setSupplierForm((current) => ({ ...current, [key]: value }));
  }

  function updateVoucherSeriesForm<K extends keyof VoucherSeriesForm>(key: K, value: VoucherSeriesForm[K]) {
    setVoucherSeriesForm((current) => ({ ...current, [key]: value }));
  }

  function updateLedgerForm<K extends keyof LedgerForm>(key: K, value: LedgerForm[K]) {
    setLedgerForm((current) => ({ ...current, [key]: value }));
  }

  function updateJournalForm<K extends keyof JournalForm>(key: K, value: JournalForm[K]) {
    setJournalForm((current) => ({ ...current, [key]: value }));
  }

  function resetForm() {
    setEditingId(null);
    setEditingSalesPersonId(null);
    setEditingInvoiceSeriesId(null);
    setEditingSupplierId(null);
    setEditingVoucherSeriesId(null);
    setEditingLedgerId(null);
    setEditingJournalId(null);
    setForm(emptyForm);
    setSalesPersonForm(emptySalesPersonForm);
    setInvoiceSeriesForm(emptyInvoiceSeriesForm);
    setSupplierForm(emptySupplierForm);
    setVoucherSeriesForm(emptyVoucherSeriesForm);
    setLedgerForm(emptyLedgerForm);
    setJournalForm(emptyJournalForm);
    setMessage(null);
  }

  function persist(nextRows: DispatchAddress[], nextMessage: string) {
    setRows(nextRows);
    writeRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function persistSalesPeople(nextRows: SalesPersonMaster[], nextMessage: string) {
    setSalesPersonRows(nextRows);
    writeSalesPersonRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function persistInvoiceSeries(nextRows: InvoiceSeriesMaster[], nextMessage: string) {
    setInvoiceSeriesRows(nextRows);
    writeInvoiceSeriesRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function persistSuppliers(nextRows: SupplierMaster[], nextMessage: string) {
    setSupplierRows(nextRows);
    writeSupplierRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function persistVoucherSeries(nextRows: VoucherSeriesMaster[], nextMessage: string) {
    setVoucherSeriesRows(nextRows);
    writeVoucherSeriesRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function persistLedgers(nextRows: LedgerMaster[], nextMessage: string) {
    setLedgerRows(nextRows);
    writeLedgerRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function persistJournals(nextRows: JournalMaster[], nextMessage: string) {
    setJournalRows(nextRows);
    writeJournalRows(scope.companyId, scope.entityBookId, nextRows);
    setMessage(nextMessage);
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned: DispatchAddressForm = {
      addressCode: normalizeText(form.addressCode, true),
      addressLabel: normalizeText(form.addressLabel),
      legalName: normalizeText(form.legalName),
      gstin: normalizeText(form.gstin, true),
      contactName: normalizeText(form.contactName),
      phone: normalizeText(form.phone),
      email: normalizeText(form.email).toLowerCase(),
      addressLine1: normalizeText(form.addressLine1),
      addressLine2: normalizeText(form.addressLine2),
      city: normalizeText(form.city),
      state: normalizeText(form.state),
      pincode: normalizeText(form.pincode),
      country: normalizeText(form.country) || "India",
      isDefault: form.isDefault,
      isActive: form.isActive,
    };

    if (!cleaned.addressLabel || !cleaned.legalName || !cleaned.addressLine1 || !cleaned.city || !cleaned.state || !cleaned.pincode) {
      setMessage("Fill all required address fields.");
      return;
    }

    const updatedAt = new Date().toISOString();
    const nextRows = rows.map((row) => (cleaned.isDefault ? { ...row, isDefault: false } : row));

    if (editingId) {
      persist(
        nextRows.map((row) =>
          row.id === editingId
            ? {
                ...row,
                ...cleaned,
                updatedAt,
              }
            : row
        ),
        "Dispatch address updated."
      );
    } else {
      persist(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ...cleaned,
            updatedAt,
          },
          ...nextRows,
        ],
        "Dispatch address saved."
      );
    }
    setEditingId(null);
    setForm(emptyForm);
  }

  function editRow(row: DispatchAddress) {
    setEditingId(row.id);
    setForm({
      addressCode: row.addressCode,
      addressLabel: row.addressLabel,
      legalName: row.legalName,
      gstin: row.gstin,
      contactName: row.contactName,
      phone: row.phone,
      email: row.email,
      addressLine1: row.addressLine1,
      addressLine2: row.addressLine2,
      city: row.city,
      state: row.state,
      pincode: row.pincode,
      country: row.country,
      isDefault: row.isDefault,
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeRow(rowId: string) {
    persist(rows.filter((row) => row.id !== rowId), "Dispatch address removed.");
    if (editingId === rowId) {
      resetForm();
    }
  }

  function submitSalesPersonForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned: SalesPersonForm = {
      personName: normalizeText(salesPersonForm.personName),
      employeeCode: normalizeText(salesPersonForm.employeeCode, true),
      department: normalizeText(salesPersonForm.department),
      phone: normalizeText(salesPersonForm.phone),
      email: normalizeText(salesPersonForm.email).toLowerCase(),
      isActive: salesPersonForm.isActive,
    };

    if (!cleaned.personName) {
      setMessage("Sales person name is required.");
      return;
    }

    const duplicate = salesPersonRows.some(
      (row) =>
        row.id !== editingSalesPersonId &&
        row.personName.trim().toLowerCase() === cleaned.personName.toLowerCase() &&
        String(row.employeeCode || "").trim().toLowerCase() === cleaned.employeeCode.toLowerCase()
    );
    if (duplicate) {
      setMessage("Sales person already exists.");
      return;
    }

    const updatedAt = new Date().toISOString();
    if (editingSalesPersonId) {
      persistSalesPeople(
        salesPersonRows.map((row) =>
          row.id === editingSalesPersonId
            ? {
                ...row,
                ...cleaned,
                updatedAt,
              }
            : row
        ),
        "Sales person updated."
      );
    } else {
      persistSalesPeople(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ...cleaned,
            updatedAt,
          },
          ...salesPersonRows,
        ],
        "Sales person saved."
      );
    }
    setEditingSalesPersonId(null);
    setSalesPersonForm(emptySalesPersonForm);
  }

  function editSalesPerson(row: SalesPersonMaster) {
    setEditingSalesPersonId(row.id);
    setSalesPersonForm({
      personName: row.personName,
      employeeCode: row.employeeCode,
      department: row.department,
      phone: row.phone,
      email: row.email,
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeSalesPerson(rowId: string) {
    persistSalesPeople(salesPersonRows.filter((row) => row.id !== rowId), "Sales person removed.");
    if (editingSalesPersonId === rowId) {
      resetForm();
    }
  }

  function submitInvoiceSeriesForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned = {
      seriesName: normalizeText(invoiceSeriesForm.seriesName),
      prefix: normalizeText(invoiceSeriesForm.prefix, true),
      suffix: normalizeText(invoiceSeriesForm.suffix, true),
      nextNumber: toPositiveInt(invoiceSeriesForm.nextNumber, 1),
      paddingDigits: toPositiveInt(invoiceSeriesForm.paddingDigits, 3),
      editableNumber: invoiceSeriesForm.editableNumber,
      isActive: invoiceSeriesForm.isActive,
    };

    if (!cleaned.seriesName) {
      setMessage("Series name is required.");
      return;
    }

    const duplicate = invoiceSeriesRows.some(
      (row) =>
        row.id !== editingInvoiceSeriesId &&
        row.seriesName.trim().toLowerCase() === cleaned.seriesName.toLowerCase() &&
        row.prefix.trim().toLowerCase() === cleaned.prefix.toLowerCase()
    );
    if (duplicate) {
      setMessage("Invoice series already exists.");
      return;
    }

    const updatedAt = new Date().toISOString();
    if (editingInvoiceSeriesId) {
      persistInvoiceSeries(
        invoiceSeriesRows.map((row) =>
          row.id === editingInvoiceSeriesId
            ? {
                ...row,
                ...cleaned,
                updatedAt,
              }
            : row
        ),
        "Invoice series updated."
      );
    } else {
      persistInvoiceSeries(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ...cleaned,
            updatedAt,
          },
          ...invoiceSeriesRows,
        ],
        "Invoice series saved."
      );
    }
    setEditingInvoiceSeriesId(null);
    setInvoiceSeriesForm(emptyInvoiceSeriesForm);
  }

  function editInvoiceSeries(row: InvoiceSeriesMaster) {
    setEditingInvoiceSeriesId(row.id);
    setInvoiceSeriesForm({
      seriesName: row.seriesName,
      prefix: row.prefix,
      suffix: row.suffix,
      nextNumber: String(row.nextNumber),
      paddingDigits: String(row.paddingDigits),
      editableNumber: row.editableNumber,
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeInvoiceSeries(rowId: string) {
    persistInvoiceSeries(invoiceSeriesRows.filter((row) => row.id !== rowId), "Invoice series removed.");
    if (editingInvoiceSeriesId === rowId) {
      resetForm();
    }
  }

  function submitSupplierForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned: SupplierForm = {
      supplierName: normalizeText(supplierForm.supplierName),
      supplierInvoiceNumber: normalizeText(supplierForm.supplierInvoiceNumber, true),
      supplierGstin: normalizeText(supplierForm.supplierGstin, true),
      supplierState: normalizeText(supplierForm.supplierState),
      stateCode: normalizeText(supplierForm.stateCode),
      gstRegistrationType: normalizeText(supplierForm.gstRegistrationType),
      contactNumber: normalizeText(supplierForm.contactNumber),
      email: normalizeText(supplierForm.email).toLowerCase(),
      supplierAddress: normalizeText(supplierForm.supplierAddress),
      isActive: supplierForm.isActive,
    };

    if (!cleaned.supplierName) {
      setMessage("Supplier name is required.");
      return;
    }

    const duplicate = supplierRows.some((row) => {
      if (row.id === editingSupplierId) return false;
      const sameName = row.supplierName.trim().toLowerCase() === cleaned.supplierName.toLowerCase();
      const sameGstin = cleaned.supplierGstin && row.supplierGstin.trim().toLowerCase() === cleaned.supplierGstin.toLowerCase();
      return sameName || Boolean(sameGstin);
    });
    if (duplicate) {
      setMessage("Supplier already exists.");
      return;
    }

    const updatedAt = new Date().toISOString();
    if (editingSupplierId) {
      persistSuppliers(
        supplierRows.map((row) =>
          row.id === editingSupplierId
            ? {
                ...row,
                ...cleaned,
                updatedAt,
              }
            : row
        ),
        "Supplier updated."
      );
    } else {
      persistSuppliers(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ...cleaned,
            updatedAt,
          },
          ...supplierRows,
        ],
        "Supplier saved."
      );
    }

    setEditingSupplierId(null);
    setSupplierForm(emptySupplierForm);
  }

  function editSupplier(row: SupplierMaster) {
    setEditingSupplierId(row.id);
    setSupplierForm({
      supplierName: row.supplierName,
      supplierInvoiceNumber: row.supplierInvoiceNumber,
      supplierGstin: row.supplierGstin,
      supplierState: row.supplierState,
      stateCode: row.stateCode,
      gstRegistrationType: row.gstRegistrationType,
      contactNumber: row.contactNumber,
      email: row.email,
      supplierAddress: row.supplierAddress,
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeSupplier(rowId: string) {
    persistSuppliers(supplierRows.filter((row) => row.id !== rowId), "Supplier removed.");
    if (editingSupplierId === rowId) {
      resetForm();
    }
  }

  function submitVoucherSeriesForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned = {
      voucherType: normalizeText(voucherSeriesForm.voucherType),
      seriesName: normalizeText(voucherSeriesForm.seriesName),
      prefix: normalizeText(voucherSeriesForm.prefix, true),
      suffix: normalizeText(voucherSeriesForm.suffix, true),
      nextNumber: toPositiveInt(voucherSeriesForm.nextNumber, 1),
      paddingDigits: toPositiveInt(voucherSeriesForm.paddingDigits, 4),
      editableNumber: voucherSeriesForm.editableNumber,
      isDefault: voucherSeriesForm.isDefault,
      isActive: voucherSeriesForm.isActive,
    };

    if (!cleaned.voucherType || !cleaned.seriesName || !cleaned.prefix) {
      setMessage("Voucher type, series name, and prefix are required.");
      return;
    }

    const duplicate = voucherSeriesRows.some(
      (row) =>
        row.id !== editingVoucherSeriesId &&
        row.voucherType.trim().toLowerCase() === cleaned.voucherType.toLowerCase() &&
        row.seriesName.trim().toLowerCase() === cleaned.seriesName.toLowerCase()
    );
    if (duplicate) {
      setMessage("Voucher series already exists.");
      return;
    }

    const updatedAt = new Date().toISOString();
    const nextRows = voucherSeriesRows.map((row) => (cleaned.isDefault && row.voucherType === cleaned.voucherType ? { ...row, isDefault: false } : row));

    if (editingVoucherSeriesId) {
      persistVoucherSeries(
        nextRows.map((row) =>
          row.id === editingVoucherSeriesId
            ? {
                ...row,
                ...cleaned,
                updatedAt,
              }
            : row
        ),
        "Voucher series updated."
      );
    } else {
      persistVoucherSeries(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ...cleaned,
            updatedAt,
          },
          ...nextRows,
        ],
        "Voucher series saved."
      );
    }

    setEditingVoucherSeriesId(null);
    setVoucherSeriesForm(emptyVoucherSeriesForm);
  }

  function editVoucherSeries(row: VoucherSeriesMaster) {
    setEditingVoucherSeriesId(row.id);
    setVoucherSeriesForm({
      voucherType: row.voucherType,
      seriesName: row.seriesName,
      prefix: row.prefix,
      suffix: row.suffix,
      nextNumber: String(row.nextNumber),
      paddingDigits: String(row.paddingDigits),
      editableNumber: row.editableNumber,
      isDefault: row.isDefault,
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeVoucherSeries(rowId: string) {
    persistVoucherSeries(voucherSeriesRows.filter((row) => row.id !== rowId), "Voucher series removed.");
    if (editingVoucherSeriesId === rowId) {
      resetForm();
    }
  }

  function submitLedgerForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned: LedgerForm = {
      ledgerName: normalizeText(ledgerForm.ledgerName),
      ledgerGroup: normalizeText(ledgerForm.ledgerGroup),
      ledgerCategory: normalizeText(ledgerForm.ledgerCategory),
      openingBalance: String(toAmount(ledgerForm.openingBalance)),
      isActive: ledgerForm.isActive,
    };

    if (!cleaned.ledgerName || !cleaned.ledgerGroup || !cleaned.ledgerCategory || !ledgerForm.openingBalance.trim()) {
      setMessage("Ledger name, group, category, and opening balance are required.");
      return;
    }

    const duplicate = ledgerRows.some((row) => row.id !== editingLedgerId && row.ledgerName.trim().toLowerCase() === cleaned.ledgerName.toLowerCase());
    if (duplicate) {
      setMessage("Ledger already exists.");
      return;
    }

    const updatedAt = new Date().toISOString();
    if (editingLedgerId) {
      persistLedgers(
        ledgerRows.map((row) =>
          row.id === editingLedgerId
            ? {
                ...row,
                ledgerName: cleaned.ledgerName,
                ledgerGroup: cleaned.ledgerGroup,
                ledgerCategory: cleaned.ledgerCategory,
                openingBalance: toAmount(cleaned.openingBalance),
                isActive: cleaned.isActive,
                updatedAt,
              }
            : row
        ),
        "Ledger updated."
      );
    } else {
      persistLedgers(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ledgerName: cleaned.ledgerName,
            ledgerGroup: cleaned.ledgerGroup,
            ledgerCategory: cleaned.ledgerCategory,
            openingBalance: toAmount(cleaned.openingBalance),
            isActive: cleaned.isActive,
            updatedAt,
          },
          ...ledgerRows,
        ],
        "Ledger saved."
      );
    }

    setEditingLedgerId(null);
    setLedgerForm(emptyLedgerForm);
  }

  function editLedger(row: LedgerMaster) {
    setEditingLedgerId(row.id);
    setLedgerForm({
      ledgerName: row.ledgerName,
      ledgerGroup: row.ledgerGroup,
      ledgerCategory: row.ledgerCategory,
      openingBalance: String(row.openingBalance),
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeLedger(rowId: string) {
    persistLedgers(ledgerRows.filter((row) => row.id !== rowId), "Ledger removed.");
    if (editingLedgerId === rowId) {
      resetForm();
    }
  }

  function submitJournalForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleaned: JournalForm = {
      journalType: normalizeText(journalForm.journalType),
      voucherSeries: normalizeText(journalForm.voucherSeries, true),
      approvalLevel: normalizeText(journalForm.approvalLevel),
      approvalUser: normalizeText(journalForm.approvalUser),
      isDefault: journalForm.isDefault,
      isActive: journalForm.isActive,
    };

    if (!cleaned.journalType || !cleaned.voucherSeries) {
      setMessage("Journal type and voucher series are required.");
      return;
    }

    const duplicate = journalRows.some((row) => row.id !== editingJournalId && row.journalType.trim().toLowerCase() === cleaned.journalType.toLowerCase());
    if (duplicate) {
      setMessage("Journal configuration already exists.");
      return;
    }

    const updatedAt = new Date().toISOString();
    const nextRows = journalRows.map((row) => (cleaned.isDefault ? { ...row, isDefault: false } : row));

    if (editingJournalId) {
      persistJournals(
        nextRows.map((row) =>
          row.id === editingJournalId
            ? {
                ...row,
                ...cleaned,
                updatedAt,
              }
            : row
        ),
        "Journal master updated."
      );
    } else {
      persistJournals(
        [
          {
            id: createId(),
            companyId: scope.companyId,
            entityBookId: scope.entityBookId,
            ...cleaned,
            updatedAt,
          },
          ...nextRows,
        ],
        "Journal master saved."
      );
    }

    setEditingJournalId(null);
    setJournalForm(emptyJournalForm);
  }

  function editJournal(row: JournalMaster) {
    setEditingJournalId(row.id);
    setJournalForm({
      journalType: row.journalType,
      voucherSeries: row.voucherSeries,
      approvalLevel: row.approvalLevel,
      approvalUser: row.approvalUser,
      isDefault: row.isDefault,
      isActive: row.isActive,
    });
    setMessage(null);
  }

  function removeJournal(rowId: string) {
    persistJournals(journalRows.filter((row) => row.id !== rowId), "Journal master removed.");
    if (editingJournalId === rowId) {
      resetForm();
    }
  }

  return (
    <div className="h-full overflow-auto bg-slate-100 p-4">
      <div className="mx-auto flex max-w-7xl flex-col gap-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Books / Masters</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">Masters</h1>
          </div>
          <button
            type="button"
            onClick={resetForm}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            {activeTab === "dispatch"
              ? "Add Address"
              : activeTab === "sales-person"
                ? "Add Sales Person"
                : activeTab === "invoice-series"
                  ? "Add Invoice Series"
                  : activeTab === "suppliers"
                    ? "Add Supplier"
                    : activeTab === "voucher-series"
                      ? "Add Voucher Series"
                      : activeTab === "ledger"
                        ? "Add Ledger"
                        : "Add Journal"}
          </button>
        </div>

        <div className="flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-white p-2">
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/dispatch-from");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "dispatch" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <MapPin className="h-3.5 w-3.5" />
            Dispatch From
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/sales-person");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "sales-person" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <UserRound className="h-3.5 w-3.5" />
            Sales Person
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/invoice-series");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "invoice-series" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <Hash className="h-3.5 w-3.5" />
            Invoice Series
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/suppliers");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "suppliers" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <ShoppingCart className="h-3.5 w-3.5" />
            Suppliers
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/voucher-series");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "voucher-series" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <Hash className="h-3.5 w-3.5" />
            Voucher Series
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/ledger");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "ledger" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Ledger
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              navigate("/module/books/masters/journal");
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
              activeTab === "journal" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
            )}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Journal
          </button>
        </div>

        {activeTab === "dispatch" ? (
        <div className="grid gap-4 xl:grid-cols-[440px_minmax(0,1fr)]">
          <form onSubmit={submitForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                <MapPin className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900">Dispatch From / Our Addresses</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                </p>
              </div>
            </div>

            <div className="grid gap-3 p-4 sm:grid-cols-2">
              <Field label="Address Code" value={form.addressCode} onChange={(value) => updateForm("addressCode", value)} placeholder="HYD-01" />
              <Field label="Address Name" value={form.addressLabel} onChange={(value) => updateForm("addressLabel", value)} required placeholder="Head Office" />
              <div className="sm:col-span-2">
                <Field label="Legal / Branch Name" value={form.legalName} onChange={(value) => updateForm("legalName", value)} required />
              </div>
              <Field label="GSTIN" value={form.gstin} onChange={(value) => updateForm("gstin", value)} placeholder="36ABCDE1234F1Z5" />
              <Field label="Contact Person" value={form.contactName} onChange={(value) => updateForm("contactName", value)} />
              <Field label="Phone" value={form.phone} onChange={(value) => updateForm("phone", value)} type="tel" />
              <Field label="Email" value={form.email} onChange={(value) => updateForm("email", value)} type="email" />
              <div className="sm:col-span-2">
                <Field label="Address Line 1" value={form.addressLine1} onChange={(value) => updateForm("addressLine1", value)} required />
              </div>
              <div className="sm:col-span-2">
                <Field label="Address Line 2" value={form.addressLine2} onChange={(value) => updateForm("addressLine2", value)} />
              </div>
              <Field label="City" value={form.city} onChange={(value) => updateForm("city", value)} required />
              <SelectField label="State" value={form.state} onChange={(value) => updateForm("state", value)} options={stateOptions} />
              <Field label="PIN Code" value={form.pincode} onChange={(value) => updateForm("pincode", value)} required />
              <Field label="Country" value={form.country} onChange={(value) => updateForm("country", value)} />
              <ToggleField label="Default dispatch address" checked={form.isDefault} onChange={(value) => updateForm("isDefault", value)} />
              <ToggleField label="Active" checked={form.isActive} onChange={(value) => updateForm("isActive", value)} />
            </div>

            <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
              {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
              <div className="flex gap-2 sm:ml-auto">
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
                <button
                  type="submit"
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                >
                  <Save className="h-3.5 w-3.5" />
                  {editingId ? "Update Address" : "Save Address"}
                </button>
              </div>
            </div>
          </form>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <Building2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Our Addresses</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {defaultAddress ? `Default: ${defaultAddress.addressLabel}` : `${rows.length} saved address${rows.length === 1 ? "" : "es"}`}
                  </p>
                </div>
              </div>
              <div className="relative md:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search addresses"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                />
              </div>
            </div>

            {filteredRows.length === 0 ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                  <MapPin className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-700">No dispatch addresses</p>
                <p className="mt-1 max-w-sm text-xs text-slate-500">Saved addresses for this entity will appear here.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[920px] w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                      <th className="px-3 py-2.5">Address</th>
                      <th className="px-3 py-2.5">GSTIN</th>
                      <th className="px-3 py-2.5">Location</th>
                      <th className="px-3 py-2.5">Contact</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                        <td className="px-3 py-3 align-top">
                          <div className="flex items-start gap-2">
                            {row.isDefault ? <Star className="mt-0.5 h-3.5 w-3.5 fill-amber-400 text-amber-400" /> : null}
                            <div>
                              <p className="font-semibold text-slate-900">{row.addressLabel}</p>
                              <p className="mt-0.5 text-slate-500">{row.legalName}</p>
                              <p className="mt-1 max-w-xs text-[11px] text-slate-500">
                                {[row.addressLine1, row.addressLine2].filter(Boolean).join(", ")}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top font-mono text-[11px] text-slate-700">{row.gstin || "-"}</td>
                        <td className="px-3 py-3 align-top">
                          <p className="font-medium text-slate-900">{[row.city, row.state].filter(Boolean).join(", ")}</p>
                          <p className="mt-0.5 text-slate-500">{[row.pincode, row.country].filter(Boolean).join(" - ")}</p>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <p className="font-medium text-slate-900">{row.contactName || "-"}</p>
                          <p className="mt-0.5 text-slate-500">{row.phone || row.email || "-"}</p>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <div className="flex flex-wrap gap-1.5">
                            <StatusBadge active={row.isActive} />
                            {row.isDefault ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Default
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => editRow(row)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                              aria-label={`Edit ${row.addressLabel}`}
                              title="Edit"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeRow(row.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                              aria-label={`Delete ${row.addressLabel}`}
                              title="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        ) : activeTab === "sales-person" ? (
          <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
            <form onSubmit={submitSalesPersonForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <UserRound className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Sales Person</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field label="Sales Person Name" value={salesPersonForm.personName} onChange={(value) => updateSalesPersonForm("personName", value)} required placeholder="Enter sales person name" />
                </div>
                <Field label="Employee Code" value={salesPersonForm.employeeCode} onChange={(value) => updateSalesPersonForm("employeeCode", value)} placeholder="EMP-101" />
                <Field label="Department" value={salesPersonForm.department} onChange={(value) => updateSalesPersonForm("department", value)} placeholder="Sales" />
                <Field label="Phone" value={salesPersonForm.phone} onChange={(value) => updateSalesPersonForm("phone", value)} type="tel" />
                <Field label="Email" value={salesPersonForm.email} onChange={(value) => updateSalesPersonForm("email", value)} type="email" />
                <div className="sm:col-span-2">
                  <ToggleField label="Active" checked={salesPersonForm.isActive} onChange={(value) => updateSalesPersonForm("isActive", value)} />
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
                {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
                <div className="flex gap-2 sm:ml-auto">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {editingSalesPersonId ? "Update Sales Person" : "Save Sales Person"}
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <UsersRound className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">Sales Persons</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {salesPersonRows.length} saved sales person{salesPersonRows.length === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <div className="relative md:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={salesPersonQuery}
                    onChange={(event) => setSalesPersonQuery(event.target.value)}
                    placeholder="Search sales persons"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>

              {filteredSalesPersonRows.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <UserRound className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">No sales persons</p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">Saved sales persons for this entity will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-[760px] w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <th className="px-3 py-2.5">Sales Person</th>
                        <th className="px-3 py-2.5">Department</th>
                        <th className="px-3 py-2.5">Contact</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSalesPersonRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                          <td className="px-3 py-3 align-top">
                            <p className="font-semibold text-slate-900">{row.personName}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">{row.employeeCode || "-"}</p>
                          </td>
                          <td className="px-3 py-3 align-top">{row.department || "-"}</td>
                          <td className="px-3 py-3 align-top">
                            <p className="font-medium text-slate-900">{row.phone || "-"}</p>
                            <p className="mt-0.5 text-slate-500">{row.email || "-"}</p>
                          </td>
                          <td className="px-3 py-3 align-top">
                            <StatusBadge active={row.isActive} />
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => editSalesPerson(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                aria-label={`Edit ${row.personName}`}
                                title="Edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeSalesPerson(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Delete ${row.personName}`}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "invoice-series" ? (
          <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
            <form onSubmit={submitInvoiceSeriesForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <Hash className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Invoice Series</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field
                    label="Series Name"
                    value={invoiceSeriesForm.seriesName}
                    onChange={(value) => updateInvoiceSeriesForm("seriesName", value)}
                    required
                    placeholder="Sales Invoice"
                  />
                </div>
                <Field label="Prefix" value={invoiceSeriesForm.prefix} onChange={(value) => updateInvoiceSeriesForm("prefix", value)} placeholder="SI-" />
                <Field label="Suffix" value={invoiceSeriesForm.suffix} onChange={(value) => updateInvoiceSeriesForm("suffix", value)} placeholder="/26" />
                <Field label="Next Number" type="number" value={invoiceSeriesForm.nextNumber} onChange={(value) => updateInvoiceSeriesForm("nextNumber", value)} required />
                <Field label="Padding Digits" type="number" value={invoiceSeriesForm.paddingDigits} onChange={(value) => updateInvoiceSeriesForm("paddingDigits", value)} required />
                <ToggleField label="Editable invoice number" checked={invoiceSeriesForm.editableNumber} onChange={(value) => updateInvoiceSeriesForm("editableNumber", value)} />
                <ToggleField label="Active" checked={invoiceSeriesForm.isActive} onChange={(value) => updateInvoiceSeriesForm("isActive", value)} />
                <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Preview:</span> {previewSeriesNumber(invoiceSeriesForm)}
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
                {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
                <div className="flex gap-2 sm:ml-auto">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {editingInvoiceSeriesId ? "Update Invoice Series" : "Save Invoice Series"}
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <Hash className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">Series Numbers</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {invoiceSeriesRows.length} saved invoice series
                    </p>
                  </div>
                </div>
                <div className="relative md:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={invoiceSeriesQuery}
                    onChange={(event) => setInvoiceSeriesQuery(event.target.value)}
                    placeholder="Search invoice series"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>

              {filteredInvoiceSeriesRows.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <Hash className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">No invoice series</p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">Saved invoice number series for this entity will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-[760px] w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <th className="px-3 py-2.5">Series Name</th>
                        <th className="px-3 py-2.5">Preview Number</th>
                        <th className="px-3 py-2.5">Next Number</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInvoiceSeriesRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                          <td className="px-3 py-3 align-top">
                            <p className="font-semibold text-slate-900">{row.seriesName}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {row.prefix || "-"} {row.suffix ? `...${row.suffix}` : ""}
                            </p>
                          </td>
                          <td className="px-3 py-3 align-top font-mono text-[11px] text-slate-900">{previewSeriesNumber(row)}</td>
                          <td className="px-3 py-3 align-top">{row.nextNumber}</td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex flex-wrap gap-1.5">
                              <StatusBadge active={row.isActive} />
                              {row.editableNumber ? (
                                <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                  Editable
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => editInvoiceSeries(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                aria-label={`Edit ${row.seriesName}`}
                                title="Edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeInvoiceSeries(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Delete ${row.seriesName}`}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "suppliers" ? (
          <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
            <form onSubmit={submitSupplierForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <ShoppingCart className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Suppliers</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field
                    label="Supplier Name"
                    value={supplierForm.supplierName}
                    onChange={(value) => updateSupplierForm("supplierName", value)}
                    required
                    placeholder="Enter supplier name"
                  />
                </div>
                <Field label="Supplier GSTIN" value={supplierForm.supplierGstin} onChange={(value) => updateSupplierForm("supplierGstin", value)} />
                <Field label="Supplier Invoice Number" value={supplierForm.supplierInvoiceNumber} onChange={(value) => updateSupplierForm("supplierInvoiceNumber", value)} />
                <SelectField label="Supplier State" value={supplierForm.supplierState} onChange={(value) => updateSupplierForm("supplierState", value)} options={stateOptions} />
                <Field label="State Code" value={supplierForm.stateCode} onChange={(value) => updateSupplierForm("stateCode", value)} />
                <SelectField
                  label="GST Registration Type"
                  value={supplierForm.gstRegistrationType}
                  onChange={(value) => updateSupplierForm("gstRegistrationType", value)}
                  options={gstRegistrationTypeOptions}
                />
                <Field label="Contact Number" value={supplierForm.contactNumber} onChange={(value) => updateSupplierForm("contactNumber", value)} type="tel" />
                <Field label="Email" value={supplierForm.email} onChange={(value) => updateSupplierForm("email", value)} type="email" />
                <div className="sm:col-span-2">
                  <Field label="Supplier Address" value={supplierForm.supplierAddress} onChange={(value) => updateSupplierForm("supplierAddress", value)} />
                </div>
                <div className="sm:col-span-2">
                  <ToggleField label="Active" checked={supplierForm.isActive} onChange={(value) => updateSupplierForm("isActive", value)} />
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
                {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
                <div className="flex gap-2 sm:ml-auto">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {editingSupplierId ? "Update Supplier" : "Save Supplier"}
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <ShoppingCart className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">Supplier List</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {supplierRows.length} saved supplier{supplierRows.length === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <div className="relative md:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={supplierQuery}
                    onChange={(event) => setSupplierQuery(event.target.value)}
                    placeholder="Search suppliers"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>

              {filteredSupplierRows.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <ShoppingCart className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">No suppliers</p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">Saved suppliers for purchase invoices will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-[980px] w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <th className="px-3 py-2.5">Supplier</th>
                        <th className="px-3 py-2.5">Invoice Number</th>
                        <th className="px-3 py-2.5">GSTIN</th>
                        <th className="px-3 py-2.5">State</th>
                        <th className="px-3 py-2.5">GST Registration</th>
                        <th className="px-3 py-2.5">Contact</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSupplierRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                          <td className="px-3 py-3 align-top">
                            <p className="font-semibold text-slate-900">{row.supplierName}</p>
                            <p className="mt-1 max-w-xs text-[11px] text-slate-500">{row.supplierAddress || "-"}</p>
                          </td>
                          <td className="px-3 py-3 align-top font-mono text-[11px] text-slate-700">{row.supplierInvoiceNumber || "-"}</td>
                          <td className="px-3 py-3 align-top font-mono text-[11px] text-slate-700">{row.supplierGstin || "-"}</td>
                          <td className="px-3 py-3 align-top">
                            <p className="font-medium text-slate-900">{row.supplierState || "-"}</p>
                            <p className="mt-0.5 text-slate-500">{row.stateCode || "-"}</p>
                          </td>
                          <td className="px-3 py-3 align-top">{row.gstRegistrationType || "-"}</td>
                          <td className="px-3 py-3 align-top">
                            <p className="font-medium text-slate-900">{row.contactNumber || "-"}</p>
                            <p className="mt-0.5 text-slate-500">{row.email || "-"}</p>
                          </td>
                          <td className="px-3 py-3 align-top">
                            <StatusBadge active={row.isActive} />
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => editSupplier(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                aria-label={`Edit ${row.supplierName}`}
                                title="Edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeSupplier(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Delete ${row.supplierName}`}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "voucher-series" ? (
          <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
            <form onSubmit={submitVoucherSeriesForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <Hash className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Voucher Series</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <SelectField label="Voucher Type" value={voucherSeriesForm.voucherType} onChange={(value) => updateVoucherSeriesForm("voucherType", value)} options={voucherTypeOptions} required />
                <Field
                  label="Series Name"
                  value={voucherSeriesForm.seriesName}
                  onChange={(value) => updateVoucherSeriesForm("seriesName", value)}
                  required
                  placeholder="Journal Voucher"
                />
                <Field label="Prefix" value={voucherSeriesForm.prefix} onChange={(value) => updateVoucherSeriesForm("prefix", value)} required placeholder="JV-" />
                <Field label="Suffix" value={voucherSeriesForm.suffix} onChange={(value) => updateVoucherSeriesForm("suffix", value)} placeholder="/26" />
                <Field label="Next Number" type="number" value={voucherSeriesForm.nextNumber} onChange={(value) => updateVoucherSeriesForm("nextNumber", value)} required />
                <Field label="Padding Digits" type="number" value={voucherSeriesForm.paddingDigits} onChange={(value) => updateVoucherSeriesForm("paddingDigits", value)} required />
                <ToggleField label="Editable voucher number" checked={voucherSeriesForm.editableNumber} onChange={(value) => updateVoucherSeriesForm("editableNumber", value)} />
                <ToggleField label="Default for voucher type" checked={voucherSeriesForm.isDefault} onChange={(value) => updateVoucherSeriesForm("isDefault", value)} />
                <ToggleField label="Active" checked={voucherSeriesForm.isActive} onChange={(value) => updateVoucherSeriesForm("isActive", value)} />
                <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Preview:</span> {previewVoucherSeriesNumber(voucherSeriesForm)}
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
                {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
                <div className="flex gap-2 sm:ml-auto">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {editingVoucherSeriesId ? "Update Voucher Series" : "Save Voucher Series"}
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <Hash className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">Voucher Series List</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {voucherSeriesRows.length} saved voucher series
                    </p>
                  </div>
                </div>
                <div className="relative md:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={voucherSeriesQuery}
                    onChange={(event) => setVoucherSeriesQuery(event.target.value)}
                    placeholder="Search voucher series"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>

              {filteredVoucherSeriesRows.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <Hash className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">No voucher series</p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">Saved voucher number series for books vouchers will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-[940px] w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <th className="px-3 py-2.5">Voucher Type</th>
                        <th className="px-3 py-2.5">Series Name</th>
                        <th className="px-3 py-2.5">Preview Number</th>
                        <th className="px-3 py-2.5">Next Number</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredVoucherSeriesRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                          <td className="px-3 py-3 align-top font-semibold text-slate-900">{row.voucherType}</td>
                          <td className="px-3 py-3 align-top">
                            <p className="font-semibold text-slate-900">{row.seriesName}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {row.prefix || "-"} {row.suffix ? `...${row.suffix}` : ""}
                            </p>
                          </td>
                          <td className="px-3 py-3 align-top font-mono text-[11px] text-slate-900">{previewVoucherSeriesNumber(row)}</td>
                          <td className="px-3 py-3 align-top">{row.nextNumber}</td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex flex-wrap gap-1.5">
                              <StatusBadge active={row.isActive} />
                              {row.isDefault ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Default
                                </span>
                              ) : null}
                              {row.editableNumber ? (
                                <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                  Editable
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => editVoucherSeries(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                aria-label={`Edit ${row.seriesName}`}
                                title="Edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeVoucherSeries(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Delete ${row.seriesName}`}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "ledger" ? (
          <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
            <form onSubmit={submitLedgerForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Ledger</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field
                    label="Ledger Name"
                    value={ledgerForm.ledgerName}
                    onChange={(value) => updateLedgerForm("ledgerName", value)}
                    required
                    placeholder="Salary Expense A/c"
                  />
                </div>
                <SelectField label="Ledger Group" value={ledgerForm.ledgerGroup} onChange={(value) => updateLedgerForm("ledgerGroup", value)} options={ledgerGroupOptions} required />
                <SelectField label="Ledger Category" value={ledgerForm.ledgerCategory} onChange={(value) => updateLedgerForm("ledgerCategory", value)} options={ledgerCategoryOptions} required />
                <Field label="Opening Balance" value={ledgerForm.openingBalance} onChange={(value) => updateLedgerForm("openingBalance", value)} type="number" required />
                <ToggleField label="Active" checked={ledgerForm.isActive} onChange={(value) => updateLedgerForm("isActive", value)} />
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
                {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
                <div className="flex gap-2 sm:ml-auto">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {editingLedgerId ? "Update Ledger" : "Save Ledger"}
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <BookOpen className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">Ledger List</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {ledgerRows.length} saved ledger{ledgerRows.length === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <div className="relative md:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={ledgerQuery}
                    onChange={(event) => setLedgerQuery(event.target.value)}
                    placeholder="Search ledgers"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>

              {filteredLedgerRows.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">No ledgers</p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">Saved ledger masters for journal entries will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-[840px] w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <th className="px-3 py-2.5">Ledger</th>
                        <th className="px-3 py-2.5">Group</th>
                        <th className="px-3 py-2.5">Category</th>
                        <th className="px-3 py-2.5 text-right">Opening Balance</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredLedgerRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                          <td className="px-3 py-3 align-top font-semibold text-slate-900">{row.ledgerName}</td>
                          <td className="px-3 py-3 align-top">{row.ledgerGroup || "-"}</td>
                          <td className="px-3 py-3 align-top">{row.ledgerCategory || "-"}</td>
                          <td className="px-3 py-3 align-top text-right font-mono text-[11px] text-slate-700">{formatAmount(row.openingBalance)}</td>
                          <td className="px-3 py-3 align-top">
                            <StatusBadge active={row.isActive} />
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => editLedger(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                aria-label={`Edit ${row.ledgerName}`}
                                title="Edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeLedger(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Delete ${row.ledgerName}`}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
            <form onSubmit={submitJournalForm} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <ClipboardList className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">Journal</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {scope.companyName || (scope.companyId ? `Entity ${scope.companyId}` : "No entity selected")}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <SelectField label="Journal Type" value={journalForm.journalType} onChange={(value) => updateJournalForm("journalType", value)} options={journalTypeOptions} />
                <Field label="Voucher Series" value={journalForm.voucherSeries} onChange={(value) => updateJournalForm("voucherSeries", value)} required placeholder="JV-2026" />
                <SelectField label="Approval Level" value={journalForm.approvalLevel} onChange={(value) => updateJournalForm("approvalLevel", value)} options={approvalLevelOptions} />
                <Field label="Approval User" value={journalForm.approvalUser} onChange={(value) => updateJournalForm("approvalUser", value)} placeholder="Approver name" />
                <ToggleField label="Default journal setup" checked={journalForm.isDefault} onChange={(value) => updateJournalForm("isDefault", value)} />
                <ToggleField label="Active" checked={journalForm.isActive} onChange={(value) => updateJournalForm("isActive", value)} />
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center">
                {message ? <p className="text-xs font-medium text-slate-600">{message}</p> : <span className="hidden sm:block" />}
                <div className="flex gap-2 sm:ml-auto">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {editingJournalId ? "Update Journal" : "Save Journal"}
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <ClipboardList className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">Journal List</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {journalRows.length} saved journal setup{journalRows.length === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <div className="relative md:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={journalQuery}
                    onChange={(event) => setJournalQuery(event.target.value)}
                    placeholder="Search journals"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:bg-white focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>

              {filteredJournalRows.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <ClipboardList className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">No journal masters</p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">Saved journal entry type and voucher series setup will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-[900px] w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <th className="px-3 py-2.5">Journal Type</th>
                        <th className="px-3 py-2.5">Voucher Series</th>
                        <th className="px-3 py-2.5">Approval Level</th>
                        <th className="px-3 py-2.5">Approval User</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredJournalRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 text-slate-700 transition hover:bg-slate-50">
                          <td className="px-3 py-3 align-top font-semibold text-slate-900">{row.journalType}</td>
                          <td className="px-3 py-3 align-top font-mono text-[11px] text-slate-700">{row.voucherSeries}</td>
                          <td className="px-3 py-3 align-top">{row.approvalLevel || "-"}</td>
                          <td className="px-3 py-3 align-top">{row.approvalUser || "-"}</td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex flex-wrap gap-1.5">
                              <StatusBadge active={row.isActive} />
                              {row.isDefault ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Default
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => editJournal(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                aria-label={`Edit ${row.journalType}`}
                                title="Edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeJournal(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Delete ${row.journalType}`}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
