import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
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

type MasterTab = "dispatch" | "sales-person" | "invoice-series" | "suppliers";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const STORAGE_PREFIX = "books_dispatch_from_addresses";
const SALES_PERSON_STORAGE_PREFIX = "books_sales_persons";
const INVOICE_SERIES_STORAGE_PREFIX = "books_invoice_series";
const SUPPLIER_STORAGE_PREFIX = "books_suppliers";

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

function tabFromRoute(value: string | undefined): MasterTab {
  if (value === "invoice-series") return "invoice-series";
  if (value === "suppliers") return "suppliers";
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
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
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
  const [form, setForm] = useState<DispatchAddressForm>(emptyForm);
  const [salesPersonForm, setSalesPersonForm] = useState<SalesPersonForm>(emptySalesPersonForm);
  const [invoiceSeriesForm, setInvoiceSeriesForm] = useState<InvoiceSeriesForm>(emptyInvoiceSeriesForm);
  const [supplierForm, setSupplierForm] = useState<SupplierForm>(emptySupplierForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSalesPersonId, setEditingSalesPersonId] = useState<string | null>(null);
  const [editingInvoiceSeriesId, setEditingInvoiceSeriesId] = useState<string | null>(null);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [salesPersonQuery, setSalesPersonQuery] = useState("");
  const [invoiceSeriesQuery, setInvoiceSeriesQuery] = useState("");
  const [supplierQuery, setSupplierQuery] = useState("");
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
      setEditingId(null);
      setEditingSalesPersonId(null);
      setEditingInvoiceSeriesId(null);
      setEditingSupplierId(null);
      setForm(emptyForm);
      setSalesPersonForm(emptySalesPersonForm);
      setInvoiceSeriesForm(emptyInvoiceSeriesForm);
      setSupplierForm(emptySupplierForm);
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

  function resetForm() {
    setEditingId(null);
    setEditingSalesPersonId(null);
    setEditingInvoiceSeriesId(null);
    setEditingSupplierId(null);
    setForm(emptyForm);
    setSalesPersonForm(emptySalesPersonForm);
    setInvoiceSeriesForm(emptyInvoiceSeriesForm);
    setSupplierForm(emptySupplierForm);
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
                  : "Add Supplier"}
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
        ) : (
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
        )}
      </div>
    </div>
  );
}
