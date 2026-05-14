import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Building2, Search, UserRound } from "lucide-react";
import * as XLSX from "xlsx";

import { tdsApi } from "../../../../../../modules/Compliance_TDS/frontend/lib/api";

const SELECTED_COMPANY_EVENT = "selected-company-id-change";

type MasterRecord = {
  id: number;
  code: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  pan: string;
  gstin: string;
  isActive: boolean;
};

type MasterForm = Omit<MasterRecord, "id">;

type CustomerSource = "manual" | "uploaded";
type CustomerRowStatus = "New" | "Modified" | "Duplicate" | "Deleted" | "Invalid" | "Saved";
type CustomerDraft = {
  name: string;
  pan: string;
  gstin: string;
  tan: string;
  email: string;
  phoneNumber: string;
  address: string;
};
type CustomerWorkingRow = CustomerDraft & {
  local_id: string;
  id?: number;
  record_key: string;
  source: CustomerSource;
  marked_deleted?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: string;
  updated_by?: string;
};
type CustomerUploadPreviewRow = {
  record_key?: string;
  status?: string;
  payload?: Record<string, unknown>;
};
type CustomerUploadPreviewResponse = {
  file_name?: string;
  total_rows?: number;
  valid_rows?: number;
  invalid_rows?: number;
  preview_rows?: CustomerUploadPreviewRow[];
  errors?: Array<{ row_number?: number; message?: string }>;
};
type CustomerUploadGridRow = {
  rowKey: string;
  rowNumber: number;
  status: "valid" | "invalid";
  name: string;
  pan: string;
  gstin: string;
  tan: string;
  email: string;
  phoneNumber: string;
  address: string;
  errorText: string;
};
type CustomerSummaryCategory = "new" | "modified" | "deleted" | "duplicate" | "invalid";
type CustomerSummarySortBy = "category" | "name" | "pan" | "status";
type CustomerSummarySortDir = "asc" | "desc";
type CustomerSummaryItem = {
  local_id: string;
  row: CustomerWorkingRow;
  category: CustomerSummaryCategory;
  rowStatus: CustomerRowStatus;
  validationErrors: string[];
  duplicateReason: string;
  modifiedFields: Array<{ field: string; oldValue: string; newValue: string }>;
  saveable: boolean;
};

const Customer_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const Customer_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const Customer_TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const Customer_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const Customer_SUMMARY_CATEGORY_META: Record<CustomerSummaryCategory, { label: string; card: string; chip: string; row: string }> = {
  new: {
    label: "Newly Added",
    card: "border-emerald-200 bg-emerald-50 text-emerald-900",
    chip: "border-emerald-300 bg-emerald-100 text-emerald-800",
    row: "bg-emerald-50/40",
  },
  modified: {
    label: "Modified",
    card: "border-amber-200 bg-amber-50 text-amber-900",
    chip: "border-amber-300 bg-amber-100 text-amber-800",
    row: "bg-amber-50/40",
  },
  deleted: {
    label: "Deleted",
    card: "border-rose-200 bg-rose-50 text-rose-900",
    chip: "border-rose-300 bg-rose-100 text-rose-800",
    row: "bg-rose-50/40",
  },
  duplicate: {
    label: "Duplicates",
    card: "border-violet-200 bg-violet-50 text-violet-900",
    chip: "border-violet-300 bg-violet-100 text-violet-800",
    row: "bg-violet-50/40",
  },
  invalid: {
    label: "Invalid",
    card: "border-orange-200 bg-orange-50 text-orange-900",
    chip: "border-orange-300 bg-orange-100 text-orange-800",
    row: "bg-orange-50/40",
  },
};
const Customer_COMPARABLE_FIELDS: Array<{ key: keyof CustomerDraft; label: string }> = [
  { key: "name", label: "Name" },
  { key: "pan", label: "PAN" },
  { key: "gstin", label: "GSTIN" },
  { key: "tan", label: "TAN" },
  { key: "email", label: "Email" },
  { key: "phoneNumber", label: "Phone Number" },
  { key: "address", label: "Address" },
];

const CUSTOMER_SEED: MasterRecord[] = [
  {
    id: 1,
    code: "CUS-001",
    name: "Nexus Retail Private Limited",
    contactPerson: "Neha Sharma",
    phone: "9898989898",
    email: "accounts@nexusretail.example.com",
    pan: "AAFCN1122D",
    gstin: "07AAFCN1122D1ZP",
    isActive: true,
  },
  {
    id: 2,
    code: "CUS-002",
    name: "Terra Logistics LLP",
    contactPerson: "Rahul Singh",
    phone: "9797979797",
    email: "finance@terralogistics.example.com",
    pan: "AAKFT3344R",
    gstin: "24AAKFT3344R1Z5",
    isActive: false,
  },
];

function emptyForm(prefix: string): MasterForm {
  return {
    code: `${prefix}-`,
    name: "",
    contactPerson: "",
    phone: "",
    email: "",
    pan: "",
    gstin: "",
    isActive: true,
  };
}

function emptyCustomerDraft(): CustomerDraft {
  return {
    name: "",
    pan: "",
    gstin: "",
    tan: "",
    email: "",
    phoneNumber: "",
    address: "",
  };
}

function normalizeCustomerDraftInput(input: CustomerDraft): CustomerDraft {
  return {
    name: String(input.name || "").trim(),
    pan: normalizePan(input.pan),
    gstin: normalizeGstin(input.gstin),
    tan: normalizeTan(input.tan),
    email: String(input.email || "").trim(),
    phoneNumber: String(input.phoneNumber || "").trim(),
    address: String(input.address || "").trim(),
  };
}

function getSelectedEntityContext() {
  const id = Number(localStorage.getItem("selected_company_id") || "0");
  const name = localStorage.getItem("selected_company_name") || "Selected Entity";
  return { entityId: Number.isFinite(id) && id > 0 ? id : 0, entityName: name };
}

function normalizePan(value: unknown): string {
  return String(value || "").trim().toUpperCase();
}

function normalizeGstin(value: unknown): string {
  return String(value || "").trim().toUpperCase();
}

function normalizeTan(value: unknown): string {
  return String(value || "").trim().toUpperCase();
}

function normalizeUploadRow(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  Object.entries(row || {}).forEach(([rawKey, rawValue]) => {
    const key = String(rawKey || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!key) return;
    normalized[key] = typeof rawValue === "string" ? rawValue.trim() : rawValue;
  });
  return normalized;
}

function mapServerCustomerToWorking(row: any): CustomerWorkingRow {
  const payload = (row?.payload || {}) as Record<string, unknown>;
  return {
    local_id: `db-${row.id}`,
    id: row.id,
    record_key: String(row.record_key || ""),
    name: String(payload.customer_name || payload.name || ""),
    pan: normalizePan(payload.pan),
    gstin: normalizeGstin(payload.gstin),
    tan: normalizeTan(payload.tan),
    email: String(payload.email || "").trim(),
    phoneNumber: String(payload.phone_number || payload.phone || "").trim(),
    address: String(payload.address || "").trim(),
    source: "manual",
    marked_deleted: false,
    created_at: row.updated_at || null,
    updated_at: row.updated_at || null,
    created_by: String(payload.created_by || "system"),
    updated_by: String(payload.updated_by || "system"),
  };
}

function toCustomerPayload(row: CustomerWorkingRow): Record<string, unknown> {
  const name = String(row.name || "").trim();
  const pan = normalizePan(row.pan);
  const gstin = normalizeGstin(row.gstin);
  const tan = normalizeTan(row.tan);
  const email = String(row.email || "").trim().toLowerCase();
  const phoneNumber = String(row.phoneNumber || "").trim();
  const address = String(row.address || "").trim();
  return {
    name,
    customer_name: name,
    pan,
    gstin,
    tan,
    email,
    phone_number: phoneNumber,
    address,
  };
}

function buildCustomerRecordKey(row: Pick<CustomerWorkingRow, "pan" | "name" | "record_key">): string {
  if (String(row.record_key || "").trim()) {
    return String(row.record_key).trim();
  }
  const pan = normalizePan(row.pan);
  if (Customer_PAN_REGEX.test(pan)) {
    return `CUS-${pan}`;
  }
  const nameKey = String(row.name || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return nameKey ? `CUS-${nameKey}` : `CUS-${Date.now()}`;
}

function getCustomerComparableValues(row: CustomerWorkingRow): CustomerDraft {
  return normalizeCustomerDraftInput({
    name: String(row.name || "").trim(),
    pan: normalizePan(row.pan),
    gstin: normalizeGstin(row.gstin),
    tan: normalizeTan(row.tan),
    email: String(row.email || "").trim().toLowerCase(),
    phoneNumber: String(row.phoneNumber || "").trim(),
    address: String(row.address || "").trim(),
  });
}

function hasCustomerDraftChanges(base: CustomerDraft, next: CustomerDraft): boolean {
  const b = normalizeCustomerDraftInput(base);
  const n = normalizeCustomerDraftInput(next);
  return (
    b.name !== n.name
    || b.pan !== n.pan
    || b.gstin !== n.gstin
    || b.tan !== n.tan
    || b.email !== n.email
    || b.phoneNumber !== n.phoneNumber
    || b.address !== n.address
  );
}

function hasCustomerChanges(base: CustomerWorkingRow, next: CustomerWorkingRow): boolean {
  return hasCustomerDraftChanges(getCustomerComparableValues(base), getCustomerComparableValues(next));
}

function stringifyCellValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function getCustomerModifiedFields(row: CustomerWorkingRow, baseline?: CustomerWorkingRow): Array<{ field: string; oldValue: string; newValue: string }> {
  if (!baseline) return [];
  const changes: Array<{ field: string; oldValue: string; newValue: string }> = [];
  for (const field of Customer_COMPARABLE_FIELDS) {
    const oldRaw = baseline[field.key];
    const newRaw = row[field.key];
    const oldValue = stringifyCellValue(oldRaw);
    const newValue = stringifyCellValue(newRaw);
    if (oldValue !== newValue) {
      changes.push({ field: field.label, oldValue, newValue });
    }
  }
  return changes;
}

function validateCustomerInput(input: CustomerDraft): string[] {
  const errors: string[] = [];
  const name = String(input.name || "").trim();
  const pan = normalizePan(input.pan);
  const gstin = normalizeGstin(input.gstin);
  const tan = normalizeTan(input.tan);
  const email = String(input.email || "").trim();
  const phoneNumber = String(input.phoneNumber || "").trim();

  if (!name) errors.push("Name is required.");
  if (!pan) errors.push("PAN is required.");
  else if (!Customer_PAN_REGEX.test(pan)) errors.push("PAN format is invalid (expected 10-character PAN).");

  if (!email) errors.push("Email is required.");
  else if (!Customer_EMAIL_REGEX.test(email)) errors.push("Email format is invalid.");

  if (gstin && !Customer_GSTIN_REGEX.test(gstin)) {
    errors.push("GSTIN format is invalid.");
  }

  if (tan && !Customer_TAN_REGEX.test(tan)) {
    errors.push("TAN format is invalid.");
  }

  if (phoneNumber) {
    const digits = phoneNumber.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      errors.push("Phone number must be between 7 and 15 digits.");
    }
  }

  return errors;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString();
}

function omitLocalKey<T>(source: Record<string, T>, localId: string): Record<string, T> {
  if (!(localId in source)) return source;
  const next = { ...source };
  delete next[localId];
  return next;
}

function omitLocalKeys<T>(source: Record<string, T>, localIds: string[]): Record<string, T> {
  if (!localIds.length) return source;
  const next = { ...source };
  let changed = false;
  localIds.forEach((localId) => {
    if (localId in next) {
      delete next[localId];
      changed = true;
    }
  });
  return changed ? next : source;
}

function matchesSearch(record: MasterRecord, query: string) {
  if (!query.trim()) return true;
  const normalized = query.trim().toLowerCase();
  return [
    record.code,
    record.name,
    record.contactPerson,
    record.phone,
    record.email,
    record.pan,
    record.gstin,
  ].some((value) => value.toLowerCase().includes(normalized));
}

function MasterRegistryPage({
  title,
  subtitle,
  codePrefix,
  initialData,
  icon: Icon,
}: {
  title: string;
  subtitle: string;
  codePrefix: string;
  initialData: MasterRecord[];
  icon: typeof Building2;
}) {
  const [records, setRecords] = useState<MasterRecord[]>(initialData);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<MasterForm>(emptyForm(codePrefix));
  const [message, setMessage] = useState("");

  const visibleRows = useMemo(() => {
    return records.filter((row) => {
      if (!matchesSearch(row, search)) return false;
      if (statusFilter === "active") return row.isActive;
      if (statusFilter === "inactive") return !row.isActive;
      return true;
    });
  }, [records, search, statusFilter]);

  const activeCount = records.filter((item) => item.isActive).length;
  const inactiveCount = records.length - activeCount;

  function resetForm() {
    setEditingId(null);
    setForm(emptyForm(codePrefix));
  }

  function beginEdit(record: MasterRecord) {
    setEditingId(record.id);
    setForm({
      code: record.code,
      name: record.name,
      contactPerson: record.contactPerson,
      phone: record.phone,
      email: record.email,
      pan: record.pan,
      gstin: record.gstin,
      isActive: record.isActive,
    });
  }

  function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextCode = form.code.trim().toUpperCase();
    const nextName = form.name.trim();
    if (!nextCode || !nextName) {
      setMessage("Code and name are required.");
      return;
    }

    if (editingId) {
      setRecords((current) =>
        current.map((row) =>
          row.id === editingId
            ? {
                ...row,
                ...form,
                code: nextCode,
                name: nextName,
              }
            : row
        )
      );
      setMessage(`${title} entry updated.`);
    } else {
      const nextId = records.reduce((maxId, row) => Math.max(maxId, row.id), 0) + 1;
      setRecords((current) => [
        ...current,
        {
          id: nextId,
          ...form,
          code: nextCode,
          name: nextName,
        },
      ]);
      setMessage(`${title} entry created.`);
    }

    resetForm();
  }

  function removeRecord(id: number) {
    if (!window.confirm("Delete this record?")) return;
    setRecords((current) => current.filter((row) => row.id !== id));
    if (editingId === id) resetForm();
    setMessage(`${title} entry deleted.`);
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 p-2 text-slate-600">
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Compliance Master</p>
              <h1 className="mt-1 text-xl font-bold text-slate-900">{title}</h1>
              <p className="mt-1 text-sm text-slate-600">{subtitle}</p>
              <p className="mt-2 text-xs text-amber-700">
                This module is separate from the TDS submodule Master.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <div className="font-semibold text-slate-900">Total: {records.length}</div>
            <div>Active: {activeCount}</div>
            <div>Inactive: {inactiveCount}</div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="relative min-w-[260px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${title.toLowerCase()} records`}
              className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40"
            />
          </label>
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as "all" | "active" | "inactive")}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40"
          >
            <option value="all">All status</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Code</th>
                <th className="px-3 py-2 text-left font-semibold">Name</th>
                <th className="px-3 py-2 text-left font-semibold">Contact</th>
                <th className="px-3 py-2 text-left font-semibold">Phone</th>
                <th className="px-3 py-2 text-left font-semibold">Email</th>
                <th className="px-3 py-2 text-left font-semibold">PAN</th>
                <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                <th className="px-3 py-2 text-left font-semibold">Status</th>
                <th className="px-3 py-2 text-left font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-slate-500">
                    No records found.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.code}</td>
                    <td className="px-3 py-2 text-slate-700">{row.name}</td>
                    <td className="px-3 py-2 text-slate-700">{row.contactPerson || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.phone || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.email || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.pan || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.gstin || "-"}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 ${
                          row.isActive
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-slate-200 bg-slate-100 text-slate-600"
                        }`}
                      >
                        {row.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => beginEdit(row)}
                          className="h-7 rounded border border-slate-200 px-2 text-slate-700 hover:bg-slate-50"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => removeRecord(row.id)}
                          className="h-7 rounded border border-red-200 px-2 text-red-700 hover:bg-red-50"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {editingId ? `Edit ${title} Entry` : `Create ${title} Entry`}
          </h2>
          {editingId ? (
            <button
              onClick={resetForm}
              className="h-8 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50"
            >
              Cancel Edit
            </button>
          ) : null}
        </div>

        {message ? (
          <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-700">{message}</div>
        ) : null}

        <form onSubmit={saveRecord} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Code" value={form.code} onChange={(value) => setForm((prev) => ({ ...prev, code: value }))} required />
          <Field label="Name" value={form.name} onChange={(value) => setForm((prev) => ({ ...prev, name: value }))} required />
          <Field
            label="Contact Person"
            value={form.contactPerson}
            onChange={(value) => setForm((prev) => ({ ...prev, contactPerson: value }))}
          />
          <Field label="Phone" value={form.phone} onChange={(value) => setForm((prev) => ({ ...prev, phone: value }))} />
          <Field label="Email" value={form.email} onChange={(value) => setForm((prev) => ({ ...prev, email: value }))} />
          <Field label="PAN" value={form.pan} onChange={(value) => setForm((prev) => ({ ...prev, pan: value.toUpperCase() }))} />
          <Field
            label="GSTIN"
            value={form.gstin}
            onChange={(value) => setForm((prev) => ({ ...prev, gstin: value.toUpperCase() }))}
          />
          <label className="flex flex-col gap-1 text-xs text-slate-600">
            <span>Status</span>
            <select
              value={form.isActive ? "active" : "inactive"}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, isActive: event.target.value === "active" }))
              }
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <div className="md:col-span-2 xl:col-span-4 flex justify-end">
            <button
              type="submit"
              className="h-9 rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700"
            >
              {editingId ? "Update Record" : "Create Record"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function Field({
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
    <label className="flex flex-col gap-1 text-xs text-slate-600">
      <span>{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        className="h-9 rounded-lg border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40"
      />
    </label>
  );
}

export function CustomerMasterPage() {
  const [entity, setEntity] = useState(getSelectedEntityContext());
  const [snapshotRows, setSnapshotRows] = useState<CustomerWorkingRow[]>([]);
  const [gridRows, setGridRows] = useState<CustomerWorkingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [rowStatusFilter, setRowStatusFilter] = useState<"all" | "unsaved" | CustomerRowStatus>("all");
  const [sortBy, setSortBy] = useState<keyof CustomerDraft>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [rowEditing, setRowEditing] = useState<Record<string, boolean>>({});
  const [rowEditDrafts, setRowEditDrafts] = useState<Record<string, CustomerDraft>>({});
  const [rowEditBaselines, setRowEditBaselines] = useState<Record<string, CustomerDraft>>({});
  const [rowUndoSnapshots, setRowUndoSnapshots] = useState<Record<string, CustomerDraft>>({});
  const [draft, setDraft] = useState<CustomerDraft>(emptyCustomerDraft());
  const [uploadPreview, setUploadPreview] = useState<CustomerUploadPreviewResponse | null>(null);
  const [uploadPreviewSearch, setUploadPreviewSearch] = useState("");
  const [uploadPreviewStatusFilter, setUploadPreviewStatusFilter] = useState<"all" | "valid" | "invalid">("all");
  const [uploadPreviewPage, setUploadPreviewPage] = useState(1);
  const [uploadPreviewPageSize, setUploadPreviewPageSize] = useState(10);
  const [showSummary, setShowSummary] = useState(false);
  const [summarySearch, setSummarySearch] = useState("");
  const [summaryCategoryFilter, setSummaryCategoryFilter] = useState<"all" | CustomerSummaryCategory>("all");
  const [summarySortBy, setSummarySortBy] = useState<CustomerSummarySortBy>("category");
  const [summarySortDir, setSummarySortDir] = useState<CustomerSummarySortDir>("asc");
  const [summaryPage, setSummaryPage] = useState(1);
  const [summaryPageSize, setSummaryPageSize] = useState(10);
  const [summarySelection, setSummarySelection] = useState<Record<string, boolean>>({});
  const [summarySubmitting, setSummarySubmitting] = useState(false);
  const [summaryFailures, setSummaryFailures] = useState<Record<string, string>>({});
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  function syncEntityContext() {
    const latest = getSelectedEntityContext();
    setEntity((current) => {
      if (current.entityId === latest.entityId && current.entityName === latest.entityName) {
        return current;
      }
      return latest;
    });
    return latest;
  }

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "selected_company_id" || event.key === "selected_company_name") {
        syncEntityContext();
      }
    };
    const onCompanyChange = () => {
      syncEntityContext();
    };
    const onVisibility = () => {
      if (!document.hidden) syncEntityContext();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SELECTED_COMPANY_EVENT, onCompanyChange as EventListener);
    window.addEventListener("focus", onCompanyChange);
    document.addEventListener("visibilitychange", onVisibility);
    syncEntityContext();
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SELECTED_COMPANY_EVENT, onCompanyChange as EventListener);
      window.removeEventListener("focus", onCompanyChange);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    loadRows(entity.entityId);
  }, [entity.entityId]);

  const snapshotById = useMemo(() => {
    const map = new Map<number, CustomerWorkingRow>();
    snapshotRows.forEach((row) => {
      if (row.id) map.set(row.id, row);
    });
    return map;
  }, [snapshotRows]);

  const snapshotByRecordKey = useMemo(() => {
    const map = new Map<string, CustomerWorkingRow>();
    snapshotRows.forEach((row) => {
      map.set(row.record_key, row);
    });
    return map;
  }, [snapshotRows]);

  const duplicatePanMap = useMemo(() => {
    const counts: Record<string, number> = {};
    gridRows.forEach((row) => {
      if (row.marked_deleted) return;
      const pan = normalizePan(row.pan);
      if (!pan) return;
      counts[pan] = (counts[pan] || 0) + 1;
    });
    return counts;
  }, [gridRows]);

  const rowStatusMap = useMemo<Record<string, CustomerRowStatus>>(() => {
    const map: Record<string, CustomerRowStatus> = {};

    gridRows.forEach((row) => {
      if (row.marked_deleted) {
        map[row.local_id] = "Deleted";
        return;
      }

      const validationErrors = validateCustomerInput(getCustomerComparableValues(row));
      if (validationErrors.length > 0) {
        map[row.local_id] = "Invalid";
        return;
      }

      const pan = normalizePan(row.pan);
      if (pan && (duplicatePanMap[pan] || 0) > 1) {
        map[row.local_id] = "Duplicate";
        return;
      }

      if (!row.id) {
        map[row.local_id] = "New";
        return;
      }

      const baseline = row.id ? snapshotById.get(row.id) : snapshotByRecordKey.get(row.record_key);
      if (!baseline) {
        map[row.local_id] = "Modified";
        return;
      }
      map[row.local_id] = hasCustomerChanges(baseline, row) ? "Modified" : "Saved";
    });

    return map;
  }, [duplicatePanMap, gridRows, snapshotById, snapshotByRecordKey]);

  const unsavedCount = useMemo(() => {
    return gridRows.filter((row) => {
      const status = rowStatusMap[row.local_id] || "Saved";
      return status === "New" || status === "Modified" || status === "Deleted";
    }).length;
  }, [gridRows, rowStatusMap]);

  const totalCount = gridRows.filter((row) => !row.marked_deleted).length;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = gridRows.filter((row) => {
      const status = rowStatusMap[row.local_id] || "Saved";
      if (rowStatusFilter === "unsaved" && !(status === "New" || status === "Modified" || status === "Deleted")) {
        return false;
      }
      if (rowStatusFilter !== "all" && rowStatusFilter !== "unsaved" && status !== rowStatusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        row.name,
        row.pan,
        row.gstin,
        row.tan,
        row.email,
        row.phoneNumber,
        row.address,
        status,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    rows.sort((a, b) => {
      const aValue = String(a[sortBy] || "").toLowerCase();
      const bValue = String(b[sortBy] || "").toLowerCase();
      const compared = aValue.localeCompare(bValue);
      return sortDir === "asc" ? compared : -compared;
    });

    return rows;
  }, [gridRows, rowStatusFilter, rowStatusMap, search, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const selectedCount = useMemo(() => Object.values(selected).filter(Boolean).length, [selected]);

  const summaryItems = useMemo<CustomerSummaryItem[]>(() => {
    return gridRows
      .map((row) => {
        const rowStatus = rowStatusMap[row.local_id] || "Saved";
        if (rowStatus === "Saved") return null;
        const category: CustomerSummaryCategory =
          rowStatus === "New"
            ? "new"
            : rowStatus === "Modified"
              ? "modified"
              : rowStatus === "Deleted"
                ? "deleted"
                : rowStatus === "Duplicate"
                  ? "duplicate"
                  : "invalid";
        const baseline = row.id ? snapshotById.get(row.id) : snapshotByRecordKey.get(row.record_key);
        const validationErrors = rowStatus === "Invalid" ? validateCustomerInput(getCustomerComparableValues(row)) : [];
        return {
          local_id: row.local_id,
          row,
          category,
          rowStatus,
          validationErrors,
          duplicateReason: rowStatus === "Duplicate" ? "PAN duplicated in working grid." : "",
          modifiedFields: rowStatus === "Modified" ? getCustomerModifiedFields(row, baseline) : [],
          saveable: rowStatus === "New" || rowStatus === "Modified" || rowStatus === "Deleted",
        } as CustomerSummaryItem;
      })
      .filter(Boolean) as CustomerSummaryItem[];
  }, [gridRows, rowStatusMap, snapshotById, snapshotByRecordKey]);

  const summaryCounts = useMemo<Record<CustomerSummaryCategory, number>>(() => {
    return summaryItems.reduce(
      (acc, item) => {
        acc[item.category] += 1;
        return acc;
      },
      { new: 0, modified: 0, deleted: 0, duplicate: 0, invalid: 0 },
    );
  }, [summaryItems]);

  const summaryFilteredItems = useMemo(() => {
    const q = summarySearch.trim().toLowerCase();
    const rows = summaryItems.filter((item) => {
      if (summaryCategoryFilter !== "all" && item.category !== summaryCategoryFilter) return false;
      if (!q) return true;
      const haystack = [
        item.row.name,
        item.row.pan,
        item.row.gstin,
        item.row.tan,
        item.row.email,
        item.row.phoneNumber,
        item.row.address,
        item.rowStatus,
        item.duplicateReason,
        item.validationErrors.join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    rows.sort((a, b) => {
      const fieldValue = (item: CustomerSummaryItem) => {
        if (summarySortBy === "category") return item.category;
        if (summarySortBy === "name") return item.row.name;
        if (summarySortBy === "pan") return item.row.pan;
        return item.rowStatus;
      };
      const aValue = String(fieldValue(a) || "").toLowerCase();
      const bValue = String(fieldValue(b) || "").toLowerCase();
      const compared = aValue.localeCompare(bValue);
      return summarySortDir === "asc" ? compared : -compared;
    });

    return rows;
  }, [summaryCategoryFilter, summaryItems, summarySearch, summarySortBy, summarySortDir]);

  const summaryTotalPages = Math.max(1, Math.ceil(summaryFilteredItems.length / summaryPageSize));
  const summarySafePage = Math.min(summaryPage, summaryTotalPages);
  const summaryPageRows = summaryFilteredItems.slice(
    (summarySafePage - 1) * summaryPageSize,
    summarySafePage * summaryPageSize,
  );

  const summarySelectedCount = useMemo(
    () => summaryPageRows.filter((item) => !!summarySelection[item.local_id]).length,
    [summaryPageRows, summarySelection],
  );
  const summarySelectedValidCount = useMemo(
    () => summaryItems.filter((item) => !!summarySelection[item.local_id] && item.saveable).length,
    [summaryItems, summarySelection],
  );

  const uploadPreviewRows = useMemo<CustomerUploadGridRow[]>(() => {
    if (!uploadPreview?.preview_rows?.length) return [];
    return uploadPreview.preview_rows.map((row, idx) => {
      const payload = (row.payload || {}) as Record<string, unknown>;
      const status = row.status === "invalid" ? "invalid" : "valid";
      const errorText =
        uploadPreview.errors
          ?.filter((item) => Number(item?.row_number || -1) === idx + 2)
          .map((item) => item.message || "Validation error")
          .join("; ") || "";
      return {
        rowKey: `preview-${idx}`,
        rowNumber: idx + 2,
        status,
        name: String(payload.customer_name || payload.name || ""),
        pan: normalizePan(payload.pan),
        gstin: normalizeGstin(payload.gstin),
        tan: normalizeTan(payload.tan),
        email: String(payload.email || "").trim(),
        phoneNumber: String(payload.phone_number || payload.phone || "").trim(),
        address: String(payload.address || "").trim(),
        errorText,
      };
    });
  }, [uploadPreview]);

  const uploadPreviewFilteredRows = useMemo(() => {
    const q = uploadPreviewSearch.trim().toLowerCase();
    return uploadPreviewRows.filter((row) => {
      if (uploadPreviewStatusFilter !== "all" && row.status !== uploadPreviewStatusFilter) return false;
      if (!q) return true;
      const haystack = [
        row.name,
        row.pan,
        row.gstin,
        row.tan,
        row.email,
        row.phoneNumber,
        row.address,
        row.errorText,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [uploadPreviewRows, uploadPreviewSearch, uploadPreviewStatusFilter]);

  const uploadPreviewTotalPages = Math.max(1, Math.ceil(uploadPreviewFilteredRows.length / uploadPreviewPageSize));
  const uploadPreviewSafePage = Math.min(uploadPreviewPage, uploadPreviewTotalPages);
  const uploadPreviewPageRows = uploadPreviewFilteredRows.slice(
    (uploadPreviewSafePage - 1) * uploadPreviewPageSize,
    uploadPreviewSafePage * uploadPreviewPageSize,
  );

  async function loadRows(entityId: number) {
    if (!entityId) {
      setError("Select an entity first.");
      setGridRows([]);
      setSnapshotRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.listMaster("customer", { entity_id: entityId });
      const rows = (res.rows || [])
        .filter((item: any) => String(item?.status || "").toLowerCase() !== "deleted")
        .map(mapServerCustomerToWorking);
      setSnapshotRows(rows);
      setGridRows(rows.map((row) => ({ ...row })));
      setSelected({});
      setRowEditing({});
      setRowEditDrafts({});
      setRowEditBaselines({});
      setRowUndoSnapshots({});
      setPage(1);
      setToast(`Customer rows loaded: ${rows.length}`);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to load Customer rows.");
    } finally {
      setLoading(false);
    }
  }

  function clearRowInlineState(localId: string, keepUndo = false) {
    setRowEditing((current) => omitLocalKey(current, localId));
    setRowEditDrafts((current) => omitLocalKey(current, localId));
    setRowEditBaselines((current) => omitLocalKey(current, localId));
    if (!keepUndo) setRowUndoSnapshots((current) => omitLocalKey(current, localId));
  }

  function startRowEdit(row: CustomerWorkingRow) {
    if (row.marked_deleted) return;
    const editable = getCustomerComparableValues(row);
    setRowEditing((current) => ({ ...current, [row.local_id]: true }));
    setRowEditDrafts((current) => ({ ...current, [row.local_id]: editable }));
    setRowEditBaselines((current) => ({ ...current, [row.local_id]: editable }));
  }

  function updateRowEditDraft(row: CustomerWorkingRow, patch: Partial<CustomerDraft>) {
    setRowEditDrafts((current) => {
      const base = current[row.local_id] || getCustomerComparableValues(row);
      const next = {
        ...base,
        ...patch,
        pan: patch.pan !== undefined ? normalizePan(patch.pan) : base.pan,
        gstin: patch.gstin !== undefined ? normalizeGstin(patch.gstin) : base.gstin,
        tan: patch.tan !== undefined ? normalizeTan(patch.tan) : base.tan,
      };
      return { ...current, [row.local_id]: next };
    });
  }

  function cancelRowEdit(localId: string) {
    clearRowInlineState(localId, true);
  }

  function commitRowEdit(row: CustomerWorkingRow) {
    const baseline = rowEditBaselines[row.local_id] || getCustomerComparableValues(row);
    const rawDraft = rowEditDrafts[row.local_id] || baseline;
    const draftValues = normalizeCustomerDraftInput(rawDraft);
    if (!hasCustomerDraftChanges(baseline, draftValues)) {
      clearRowInlineState(row.local_id, true);
      return;
    }
    const validationErrors = validateCustomerInput(draftValues);
    if (validationErrors.length > 0) {
      setError(validationErrors[0]);
      return;
    }
    const duplicate = gridRows.some(
      (item) =>
        item.local_id !== row.local_id
        && !item.marked_deleted
        && normalizePan(item.pan) === draftValues.pan,
    );
    if (duplicate) {
      setError("PAN already exists in the working grid.");
      return;
    }
    setGridRows((current) =>
      current.map((item) =>
        item.local_id === row.local_id
          ? {
              ...item,
              ...draftValues,
            }
          : item,
      ),
    );
    setRowUndoSnapshots((current) => ({ ...current, [row.local_id]: baseline }));
    clearRowInlineState(row.local_id, true);
    setError("");
  }

  function undoCommittedRowEdit(localId: string) {
    const snapshot = rowUndoSnapshots[localId];
    if (!snapshot) return;
    const normalizedSnapshot = normalizeCustomerDraftInput(snapshot);
    setGridRows((current) =>
      current.map((item) =>
        item.local_id === localId
          ? {
              ...item,
              ...normalizedSnapshot,
            }
          : item,
      ),
    );
    clearRowInlineState(localId);
    setError("");
  }

  function toggleRowDelete(row: CustomerWorkingRow) {
    clearRowInlineState(row.local_id);
    setGridRows((current) =>
      current
        .map((item) => {
          if (item.local_id !== row.local_id) return item;
          if (item.id) return { ...item, marked_deleted: !item.marked_deleted };
          return { ...item, marked_deleted: true };
        })
        .filter((item) => !(item.marked_deleted && !item.id)),
    );
  }

  function addCustomer() {
    const normalizedDraft = normalizeCustomerDraftInput(draft);

    const errors = validateCustomerInput(normalizedDraft);
    if (errors.length > 0) {
      setError(errors[0]);
      return;
    }

    const duplicate = gridRows.some((row) => !row.marked_deleted && normalizePan(row.pan) === normalizedDraft.pan);
    if (duplicate) {
      setError("PAN already exists in the working grid.");
      return;
    }

    const localId = `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const row: CustomerWorkingRow = {
      local_id: localId,
      id: undefined,
      record_key: buildCustomerRecordKey({ record_key: "", pan: normalizedDraft.pan, name: normalizedDraft.name }),
      source: "manual",
      marked_deleted: false,
      created_at: null,
      updated_at: null,
      created_by: "pending",
      updated_by: "pending",
      ...normalizedDraft,
    };

    setGridRows((current) => [row, ...current]);
    setDraft(emptyCustomerDraft());
    setError("");
    setToast("Customer staged. Click Save Records to persist.");
  }

  function toggleRowSelection(localId: string, checked: boolean) {
    setSelected((current) => ({ ...current, [localId]: checked }));
  }

  function toggleSelectAllPage(checked: boolean) {
    setSelected((current) => {
      const next = { ...current };
      pageRows.forEach((row) => {
        next[row.local_id] = checked;
      });
      return next;
    });
  }

  function deleteSelectedRows() {
    const selectedKeys = Object.keys(selected).filter((key) => !!selected[key]);
    let stagedDeleteCount = 0;
    let removedNewCount = 0;
    setGridRows((current) =>
      current
        .map((row) => {
          if (!selected[row.local_id]) return row;
          if (row.id) {
            stagedDeleteCount += 1;
            return { ...row, marked_deleted: true };
          }
          removedNewCount += 1;
          return null;
        })
        .filter(Boolean) as CustomerWorkingRow[],
    );
    setRowEditing((current) => omitLocalKeys(current, selectedKeys));
    setRowEditDrafts((current) => omitLocalKeys(current, selectedKeys));
    setRowEditBaselines((current) => omitLocalKeys(current, selectedKeys));
    setRowUndoSnapshots((current) => omitLocalKeys(current, selectedKeys));
    setSelected({});
    setToast(`Selected rows processed. Marked deleted: ${stagedDeleteCount}, removed new: ${removedNewCount}.`);
  }

  function applyCategorySelection(category: CustomerSummaryCategory, checked: boolean) {
    setSummarySelection((current) => {
      const next = { ...current };
      summaryItems
        .filter((item) => item.category === category)
        .forEach((item) => {
          next[item.local_id] = checked;
        });
      return next;
    });
  }

  function applyGlobalSummarySelection(checked: boolean) {
    setSummarySelection((current) => {
      const next = { ...current };
      summaryItems.forEach((item) => {
        next[item.local_id] = checked;
      });
      return next;
    });
  }

  function toggleSummaryRow(localId: string, checked: boolean) {
    setSummarySelection((current) => ({ ...current, [localId]: checked }));
  }

  function openSaveSummary() {
    const activeEntity = syncEntityContext();
    if (!activeEntity.entityId) {
      setError("Select an entity first.");
      return;
    }
    if (!summaryItems.length) {
      setToast("No staged changes to save.");
      return;
    }
    const defaultSelection: Record<string, boolean> = {};
    summaryItems.forEach((item) => {
      defaultSelection[item.local_id] = item.saveable;
    });
    setSummarySelection(defaultSelection);
    setSummaryFailures({});
    setSummarySearch("");
    setSummaryCategoryFilter("all");
    setSummarySortBy("category");
    setSummarySortDir("asc");
    setSummaryPage(1);
    setShowSummary(true);
  }

  async function confirmSaveSelected() {
    const activeEntity = syncEntityContext();
    if (!activeEntity.entityId) {
      setError("Select an entity first.");
      return;
    }
    const selectedSaveable = summaryItems.filter((item) => !!summarySelection[item.local_id] && item.saveable);
    if (!selectedSaveable.length) {
      setError("Select at least one valid row in Save Summary.");
      return;
    }

    setSaving(true);
    setSummarySubmitting(true);
    setError("");
    const failures: Record<string, string> = {};

    try {
      for (const item of selectedSaveable) {
        const row = item.row;
        const recordKey = buildCustomerRecordKey(row);
        const payload = toCustomerPayload(row);
        const status = row.marked_deleted ? "deleted" : "active";

        try {
          await tdsApi.saveMaster("customer", recordKey, payload, status, activeEntity.entityId);
        } catch (err: any) {
          failures[item.local_id] = err?.response?.data?.detail || "Save failed";
        }
      }

      setSummaryFailures(failures);
      await loadRows(activeEntity.entityId);
      if (Object.keys(failures).length) {
        setError(Object.values(failures).slice(0, 3).join(" | "));
      } else {
        setShowSummary(false);
        setToast("Customer records saved successfully.");
      }
    } finally {
      setSummarySubmitting(false);
      setSaving(false);
    }
  }

  async function refreshRows() {
    const activeEntity = syncEntityContext();
    if (unsavedCount > 0) {
      const allow = window.confirm("You have unsaved Customer changes. Discard and refresh?");
      if (!allow) return;
    }
    await loadRows(activeEntity.entityId);
  }

  async function downloadTemplate() {
    try {
      const blob = await tdsApi.downloadCustomerTemplate();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "tds_customer_template.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
      return;
    } catch {
      const workbook = XLSX.utils.book_new();
      const worksheet = XLSX.utils.aoa_to_sheet([
        ["name", "pan", "gstin", "tan", "email", "phone_number", "address"],
        ["Example Customer", "ABCDE1234F", "29ABCDE1234F1Z5", "ABCD12345E", "customer@example.com", "9876543210", "Bengaluru, Karnataka"],
      ]);
      XLSX.utils.book_append_sheet(workbook, worksheet, "CustomerMaster");
      XLSX.writeFile(workbook, "tds_customer_template.xlsx");
      setToast("Template downloaded using local fallback.");
    }
  }

  function openUploadPicker() {
    uploadInputRef.current?.click();
  }

  async function handleUploadFile(file: File) {
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const parsedRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: "", raw: false });
      if (!parsedRows.length) {
        setError("Uploaded file is empty.");
        return;
      }
      const normalizedRows = parsedRows.map(normalizeUploadRow);
      const preview = await tdsApi.previewMasterUpload("customer", normalizedRows);
      setUploadPreview({ ...preview, file_name: file.name });
      setUploadPreviewSearch("");
      setUploadPreviewStatusFilter("all");
      setUploadPreviewPage(1);
      setToast("Upload preview generated.");
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to process upload file.");
    }
  }

  function applyUploadRows() {
    if (!uploadPreview?.preview_rows?.length) return;

    let added = 0;
    let skipped = 0;

    setGridRows((current) => {
      const existingPan = new Set(current.filter((row) => !row.marked_deleted).map((row) => normalizePan(row.pan)));
      const existingKeys = new Set(current.filter((row) => !row.marked_deleted).map((row) => row.record_key));
      const incoming: CustomerWorkingRow[] = [];

      uploadPreview.preview_rows?.forEach((item, idx) => {
        if (item.status === "invalid") {
          skipped += 1;
          return;
        }
        const payload = (item.payload || {}) as Record<string, unknown>;
        const candidate: CustomerWorkingRow = {
          local_id: `upload-${Date.now()}-${idx}`,
          id: undefined,
          record_key: String(item.record_key || ""),
          name: String(payload.customer_name || payload.name || "").trim(),
          pan: normalizePan(payload.pan),
          gstin: normalizeGstin(payload.gstin),
          tan: normalizeTan(payload.tan),
          email: String(payload.email || "").trim(),
          phoneNumber: String(payload.phone_number || payload.phone || "").trim(),
          address: String(payload.address || "").trim(),
          source: "uploaded",
          marked_deleted: false,
          created_at: null,
          updated_at: null,
          created_by: "pending",
          updated_by: "pending",
        };
        candidate.record_key = buildCustomerRecordKey(candidate);

        const panKey = normalizePan(candidate.pan);
        if ((panKey && existingPan.has(panKey)) || existingKeys.has(candidate.record_key)) {
          skipped += 1;
          return;
        }

        existingPan.add(panKey);
        existingKeys.add(candidate.record_key);
        incoming.push(candidate);
        added += 1;
      });

      return [...incoming, ...current];
    });

    setUploadPreview(null);
    setToast(`Upload rows staged. Added: ${added}, skipped: ${skipped}.`);
  }

  const allPageSelected = pageRows.length > 0 && pageRows.every((row) => !!selected[row.local_id]);

  return (
    <div className="space-y-4 max-w-[1400px]">
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 p-2 text-slate-600">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Compliance Master</p>
              <h1 className="mt-1 text-xl font-bold text-slate-900">Customer Master</h1>
              <p className="mt-1 text-sm text-slate-600">Deductee-style staging, validation, upload, and save controls for Customer setup.</p>
              <p className="mt-2 text-xs text-amber-700">This module is separate from the TDS submodule Master.</p>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <div className="font-semibold text-slate-900">Total: {totalCount}</div>
            <div>Unsaved: {unsavedCount}</div>
            <div>Selected: {selectedCount}</div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-slate-700">
            Entity: {entity.entityName} (ID: {entity.entityId || "-"})
          </span>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-amber-800">
            Unsaved changes: {unsavedCount}
          </span>
          <span className="rounded-full border border-sky-300 bg-sky-50 px-3 py-1 text-sky-800">
            Rows loaded: {totalCount}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
          <input
            value={draft.name}
            onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
            placeholder="Name *"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            value={draft.pan}
            onChange={(event) => setDraft((prev) => ({ ...prev, pan: normalizePan(event.target.value) }))}
            placeholder="PAN *"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            value={draft.gstin}
            onChange={(event) => setDraft((prev) => ({ ...prev, gstin: normalizeGstin(event.target.value) }))}
            placeholder="GSTIN"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            value={draft.tan}
            onChange={(event) => setDraft((prev) => ({ ...prev, tan: normalizeTan(event.target.value) }))}
            placeholder="TAN"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            value={draft.email}
            onChange={(event) => setDraft((prev) => ({ ...prev, email: event.target.value }))}
            placeholder="Email *"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            value={draft.phoneNumber}
            onChange={(event) => setDraft((prev) => ({ ...prev, phoneNumber: event.target.value }))}
            placeholder="Phone Number"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            value={draft.address}
            onChange={(event) => setDraft((prev) => ({ ...prev, address: event.target.value }))}
            placeholder="Address"
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm md:col-span-2 xl:col-span-2"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={addCustomer}
            className="h-10 rounded-full bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Add Customer
          </button>
          <button
            onClick={openUploadPicker}
            className="h-10 rounded-full border border-sky-400 bg-sky-50 px-5 text-sm font-semibold text-sky-700 hover:bg-sky-100"
          >
            Upload Excel
          </button>
          <button
            onClick={downloadTemplate}
            className="h-10 rounded-full border border-indigo-400 bg-indigo-50 px-5 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            Download Template
          </button>
          <button
            onClick={refreshRows}
            className="h-10 rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
          <button
            onClick={openSaveSummary}
            disabled={saving || loading || unsavedCount < 1}
            className="h-10 rounded-full bg-teal-600 px-5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Records"}
          </button>
          <button
            onClick={deleteSelectedRows}
            disabled={selectedCount < 1}
            className="h-10 rounded-full border border-rose-300 bg-rose-50 px-5 text-sm font-semibold text-rose-700 disabled:opacity-50"
          >
            Delete Selected
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept=".xlsx,.xls,.xlsm,.csv"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void handleUploadFile(file);
              }
              event.target.value = "";
            }}
          />
        </div>

        {error ? (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
        ) : null}
        {toast ? (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{toast}</div>
        ) : null}
      </section>

      {uploadPreview ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Upload Preview</h2>
              <p className="text-xs text-slate-600">
                {uploadPreview.file_name ? `${uploadPreview.file_name} | ` : ""}
                Total {uploadPreview.total_rows || 0} rows
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 font-semibold text-emerald-800">Valid: {uploadPreview.valid_rows || 0}</span>
              <span className="rounded-full border border-rose-300 bg-rose-50 px-3 py-1 font-semibold text-rose-800">Invalid: {uploadPreview.invalid_rows || 0}</span>
              <button onClick={applyUploadRows} className="rounded-full bg-blue-600 px-4 py-2 font-semibold text-white">Add Valid Rows To Grid</button>
              <button onClick={() => setUploadPreview(null)} className="rounded-full border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700">Close</button>
            </div>
          </div>

          {!!uploadPreview.errors?.length ? (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
              {uploadPreview.errors.slice(0, 5).map((item, idx) => `Row ${item?.row_number || "-"}: ${item?.message || "Validation error"}`).join(" | ")}
              {uploadPreview.errors.length > 5 ? ` | +${uploadPreview.errors.length - 5} more` : ""}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              value={uploadPreviewSearch}
              onChange={(event) => {
                setUploadPreviewSearch(event.target.value);
                setUploadPreviewPage(1);
              }}
              placeholder="Search upload rows"
              className="min-w-[240px] flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs"
            />
            <select
              value={uploadPreviewStatusFilter}
              onChange={(event) => {
                setUploadPreviewStatusFilter(event.target.value as "all" | "valid" | "invalid");
                setUploadPreviewPage(1);
              }}
              className="rounded border border-slate-300 px-2 py-1.5 text-xs"
            >
              <option value="all">All Status</option>
              <option value="valid">Valid</option>
              <option value="invalid">Invalid</option>
            </select>
            <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">
              Showing {uploadPreviewPageRows.length} of {uploadPreviewFilteredRows.length}
            </span>
          </div>

          <div className="mt-3 max-h-[50vh] overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-[1400px] text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="px-2 py-2">Row</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Name</th>
                  <th className="px-2 py-2">PAN</th>
                  <th className="px-2 py-2">GSTIN</th>
                  <th className="px-2 py-2">TAN</th>
                  <th className="px-2 py-2">Email</th>
                  <th className="px-2 py-2">Phone</th>
                  <th className="px-2 py-2">Address</th>
                  <th className="px-2 py-2">Error</th>
                </tr>
              </thead>
              <tbody>
                {uploadPreviewPageRows.map((row) => (
                  <tr key={row.rowKey} className={`border-t border-slate-100 ${row.status === "invalid" ? "bg-rose-50/40" : "bg-emerald-50/30"}`}>
                    <td className="px-2 py-2 text-slate-700">{row.rowNumber}</td>
                    <td className="px-2 py-2">
                      <span className={`rounded-full border px-2 py-0.5 font-semibold ${row.status === "invalid" ? "border-rose-300 bg-rose-100 text-rose-800" : "border-emerald-300 bg-emerald-100 text-emerald-800"}`}>
                        {row.status === "invalid" ? "Invalid" : "Valid"}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-slate-800">{row.name || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.pan || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.gstin || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.tan || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.email || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.phoneNumber || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.address || "-"}</td>
                    <td className="px-2 py-2 text-rose-700">{row.errorText || "-"}</td>
                  </tr>
                ))}
                {!uploadPreviewPageRows.length ? (
                  <tr>
                    <td colSpan={10} className="px-2 py-4 text-center text-slate-500">No upload preview rows match current filters.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <div>Page {uploadPreviewSafePage}/{uploadPreviewTotalPages}</div>
            <div className="flex items-center gap-2">
              <button onClick={() => setUploadPreviewPage((value) => Math.max(1, value - 1))} className="rounded border px-2 py-1">Prev</button>
              <button onClick={() => setUploadPreviewPage((value) => Math.min(uploadPreviewTotalPages, value + 1))} className="rounded border px-2 py-1">Next</button>
              <select
                value={uploadPreviewPageSize}
                onChange={(event) => {
                  setUploadPreviewPageSize(Number(event.target.value));
                  setUploadPreviewPage(1);
                }}
                className="rounded border px-2 py-1"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>
        </section>
      ) : null}

      {showSummary && typeof document !== "undefined"
        ? createPortal(
            <div className="fixed inset-0 z-[90] bg-black/45 p-1 sm:p-2">
              <div className="mx-auto flex h-[calc(100vh-8px)] w-[calc(100vw-8px)] max-w-none flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:h-[calc(100vh-16px)] sm:w-[calc(100vw-16px)]">
                <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-4">
                  <h4 className="text-lg font-semibold text-slate-900">Save Summary</h4>
                  <p className="text-xs text-slate-600">Entity ID: {entity.entityId}</p>
                  <p className="mt-1 text-xs text-slate-500">Confirm Save will process only selected valid items (New / Modified / Deleted).</p>
                </div>

                <div className="flex-1 overflow-auto p-4 md:p-5">
                  <div className="grid gap-2 text-xs md:grid-cols-5">
                    {(["new", "modified", "deleted", "duplicate", "invalid"] as CustomerSummaryCategory[]).map((category) => (
                      <div key={category} className={`rounded-lg border p-2 ${Customer_SUMMARY_CATEGORY_META[category].card}`}>
                        <p className="font-semibold">{Customer_SUMMARY_CATEGORY_META[category].label}: {summaryCounts[category]}</p>
                        <div className="mt-2 flex gap-2">
                          <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyCategorySelection(category, true)}>Select All</button>
                          <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyCategorySelection(category, false)}>Unselect</button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button onClick={() => applyGlobalSummarySelection(true)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Select All</button>
                    <button onClick={() => applyGlobalSummarySelection(false)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Clear Selection</button>
                    <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">Selected (Page): {summarySelectedCount}</span>
                    <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs text-emerald-800">Valid Selected: {summarySelectedValidCount}</span>
                    <input value={summarySearch} onChange={(event) => { setSummarySearch(event.target.value); setSummaryPage(1); }} placeholder="Search in summary" className="ml-auto min-w-[220px] rounded border border-slate-300 px-3 py-1 text-xs" />
                    <select value={summaryCategoryFilter} onChange={(event) => { setSummaryCategoryFilter(event.target.value as "all" | CustomerSummaryCategory); setSummaryPage(1); }} className="rounded border border-slate-300 px-2 py-1 text-xs">
                      <option value="all">All Categories</option>
                      <option value="new">Newly Added</option>
                      <option value="modified">Modified</option>
                      <option value="deleted">Deleted</option>
                      <option value="duplicate">Duplicates</option>
                      <option value="invalid">Invalid</option>
                    </select>
                    <select value={summarySortBy} onChange={(event) => setSummarySortBy(event.target.value as CustomerSummarySortBy)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                      <option value="category">Sort by Category</option>
                      <option value="name">Sort by Name</option>
                      <option value="pan">Sort by PAN</option>
                      <option value="status">Sort by Status</option>
                    </select>
                    <select value={summarySortDir} onChange={(event) => setSummarySortDir(event.target.value as CustomerSummarySortDir)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                      <option value="asc">Asc</option>
                      <option value="desc">Desc</option>
                    </select>
                  </div>

                  {Object.keys(summaryFailures).length ? (
                    <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
                      {Object.values(summaryFailures).slice(0, 5).join(" | ")}
                    </div>
                  ) : null}

                  <div className="mt-3 max-h-[calc(100vh-290px)] overflow-auto rounded-xl border border-slate-200">
                    <table className="min-w-[1800px] text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-50">
                        <tr className="text-left text-slate-600">
                          <th className="px-2 py-2">Select</th>
                          <th className="px-2 py-2">Category</th>
                          <th className="px-2 py-2">Name</th>
                          <th className="px-2 py-2">PAN</th>
                          <th className="px-2 py-2">GSTIN</th>
                          <th className="px-2 py-2">TAN</th>
                          <th className="px-2 py-2">Email</th>
                          <th className="px-2 py-2">Phone</th>
                          <th className="px-2 py-2">Status</th>
                          <th className="px-2 py-2">Source</th>
                          <th className="px-2 py-2">Created By</th>
                          <th className="px-2 py-2">Created Date</th>
                          <th className="px-2 py-2">Modified By</th>
                          <th className="px-2 py-2">Modified Date</th>
                          <th className="px-2 py-2">Change / Error Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summaryPageRows.map((item) => {
                          const sourceLabel = item.row.source === "uploaded" ? "Uploaded" : "Manual";
                          return (
                            <tr key={item.local_id} className={`border-t border-slate-100 align-top ${Customer_SUMMARY_CATEGORY_META[item.category].row}`}>
                              <td className="px-2 py-2">
                                <input
                                  type="checkbox"
                                  checked={!!summarySelection[item.local_id]}
                                  onChange={(event) => toggleSummaryRow(item.local_id, event.target.checked)}
                                  aria-label={`Select summary row ${item.row.pan}`}
                                />
                              </td>
                              <td className="px-2 py-2">
                                <span className={`rounded-full border px-2 py-0.5 ${Customer_SUMMARY_CATEGORY_META[item.category].chip}`}>{Customer_SUMMARY_CATEGORY_META[item.category].label}</span>
                              </td>
                              <td className="px-2 py-2 font-medium text-slate-800">{item.row.name || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.pan || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.gstin || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.tan || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.email || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.phoneNumber || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{item.rowStatus}</td>
                              <td className="px-2 py-2 text-slate-700">{sourceLabel}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.created_by || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{formatDateTime(item.row.created_at)}</td>
                              <td className="px-2 py-2 text-slate-700">{item.row.updated_by || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{formatDateTime(item.row.updated_at)}</td>
                              <td className="px-2 py-2">
                                {item.category === "modified" && item.modifiedFields.length ? (
                                  <div className="overflow-auto rounded border border-amber-200 bg-amber-50">
                                    <table className="min-w-[420px] text-[11px]">
                                      <thead>
                                        <tr className="text-left text-amber-900">
                                          <th className="px-2 py-1">Field</th>
                                          <th className="px-2 py-1">Old Value</th>
                                          <th className="px-2 py-1">New Value</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {item.modifiedFields.map((change) => (
                                          <tr key={`${item.local_id}-${change.field}`} className="border-t border-amber-200">
                                            <td className="px-2 py-1 font-semibold text-amber-900">{change.field}</td>
                                            <td className="px-2 py-1 text-rose-700">{change.oldValue}</td>
                                            <td className="px-2 py-1 font-semibold text-emerald-800">{change.newValue}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : item.category === "duplicate" ? (
                                  <p className="text-violet-700">{item.duplicateReason || "Duplicate row detected"}</p>
                                ) : item.category === "invalid" ? (
                                  <p className="text-orange-700">{item.validationErrors.join(" ") || "Validation failed"}</p>
                                ) : (
                                  <p className="text-slate-600">Ready to save</p>
                                )}
                                {summaryFailures[item.local_id] ? (
                                  <p className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">Save failed: {summaryFailures[item.local_id]}</p>
                                ) : null}
                                {!item.saveable ? <p className="mt-1 text-[11px] text-slate-500">Not saveable</p> : null}
                              </td>
                            </tr>
                          );
                        })}
                        {!summaryPageRows.length ? (
                          <tr>
                            <td colSpan={15} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                    <div>Page {summarySafePage}/{summaryTotalPages}</div>
                    <div className="flex gap-2">
                      <button onClick={() => setSummaryPage((value) => Math.max(1, value - 1))} className="rounded border px-2 py-1">Prev</button>
                      <button onClick={() => setSummaryPage((value) => Math.min(summaryTotalPages, value + 1))} className="rounded border px-2 py-1">Next</button>
                      <select value={summaryPageSize} onChange={(event) => { setSummaryPageSize(Number(event.target.value)); setSummaryPage(1); }} className="rounded border px-2 py-1">
                        <option value={10}>10</option>
                        <option value={25}>25</option>
                        <option value={50}>50</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="shrink-0 border-t border-slate-200 bg-white p-4">
                  <div className="flex gap-2">
                    <button onClick={() => setShowSummary(false)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
                    <button
                      disabled={summarySubmitting || loading || summarySelectedValidCount < 1}
                      onClick={confirmSaveSelected}
                      className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {summarySubmitting ? "Saving..." : "Confirm Save"}
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
          <label className="relative md:col-span-2 xl:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Search name / PAN / GSTIN / TAN / email"
              className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm"
            />
          </label>

          <select
            value={rowStatusFilter}
            onChange={(event) => {
              setRowStatusFilter(event.target.value as "all" | "unsaved" | CustomerRowStatus);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="all">All Rows</option>
            <option value="unsaved">Unsaved Only</option>
            <option value="New">New</option>
            <option value="Modified">Modified</option>
            <option value="Deleted">Deleted</option>
            <option value="Duplicate">Duplicate</option>
            <option value="Invalid">Invalid</option>
            <option value="Saved">Saved</option>
          </select>

          <div className="flex gap-2">
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as keyof CustomerDraft)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="name">Sort: Name</option>
              <option value="pan">Sort: PAN</option>
              <option value="email">Sort: Email</option>
              <option value="gstin">Sort: GSTIN</option>
              <option value="tan">Sort: TAN</option>
            </select>
            <select
              value={sortDir}
              onChange={(event) => setSortDir(event.target.value as "asc" | "desc")}
              className="h-9 w-[120px] rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="asc">Asc</option>
              <option value="desc">Desc</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-[1600px] text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-2 text-left">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={(event) => toggleSelectAllPage(event.target.checked)}
                    aria-label="Select all rows"
                  />
                </th>
                <th className="px-2 py-2 text-left font-semibold">Name</th>
                <th className="px-2 py-2 text-left font-semibold">PAN</th>
                <th className="px-2 py-2 text-left font-semibold">GSTIN</th>
                <th className="px-2 py-2 text-left font-semibold">TAN</th>
                <th className="px-2 py-2 text-left font-semibold">Email</th>
                <th className="px-2 py-2 text-left font-semibold">Phone Number</th>
                <th className="px-2 py-2 text-left font-semibold">Address</th>
                <th className="px-2 py-2 text-left font-semibold">Source</th>
                <th className="px-2 py-2 text-left font-semibold">Row Status</th>
                <th className="px-2 py-2 text-left font-semibold">Created By</th>
                <th className="px-2 py-2 text-left font-semibold">Updated At</th>
                <th className="px-2 py-2 text-left font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-3 py-6 text-center text-slate-500">
                    {loading ? "Loading Customer rows..." : "No Customer rows found for current filters."}
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const rowStatus = rowStatusMap[row.local_id] || "Saved";
                  const isDeleted = !!row.marked_deleted;
                  const isEditing = Boolean(rowEditing[row.local_id]) && !isDeleted;
                  const baselineValues = rowEditBaselines[row.local_id] || getCustomerComparableValues(row);
                  const draftValues = rowEditDrafts[row.local_id] || baselineValues;
                  const isDraftChanged = hasCustomerDraftChanges(baselineValues, draftValues);
                  const showUndoCommittedEdit = !isEditing && Boolean(rowUndoSnapshots[row.local_id]);
                  const rowErrors = validateCustomerInput(getCustomerComparableValues(row));
                  const rowTone =
                    rowStatus === "New"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : rowStatus === "Modified"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : rowStatus === "Deleted"
                          ? "border-rose-200 bg-rose-50 text-rose-800"
                          : rowStatus === "Duplicate"
                            ? "border-violet-200 bg-violet-50 text-violet-800"
                            : rowStatus === "Invalid"
                              ? "border-orange-200 bg-orange-50 text-orange-800"
                              : "border-slate-200 bg-slate-100 text-slate-700";

                  return (
                    <tr key={row.local_id} className={`border-t border-slate-100 ${isDeleted ? "bg-rose-50/40" : ""}`}>
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          checked={!!selected[row.local_id]}
                          onChange={(event) => toggleRowSelection(row.local_id, event.target.checked)}
                          aria-label={`Select ${row.name || row.pan || row.local_id}`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.name : row.name}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { name: event.target.value })}
                          className="h-8 w-[220px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.pan : row.pan}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { pan: event.target.value })}
                          className="h-8 w-[150px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.gstin : row.gstin}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { gstin: event.target.value })}
                          className="h-8 w-[190px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.tan : row.tan}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { tan: event.target.value })}
                          className="h-8 w-[150px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.email : row.email}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { email: event.target.value })}
                          className="h-8 w-[240px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.phoneNumber : row.phoneNumber}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { phoneNumber: event.target.value })}
                          className="h-8 w-[140px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={isEditing ? draftValues.address : row.address}
                          disabled={!isEditing}
                          onChange={(event) => updateRowEditDraft(row, { address: event.target.value })}
                          className="h-8 w-[260px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 ${row.source === "uploaded" ? "border-cyan-300 bg-cyan-100 text-cyan-800" : "border-slate-300 bg-slate-100 text-slate-700"}`}>
                          {row.source === "uploaded" ? "Uploaded" : "Manual"}
                        </span>
                      </td>
                      <td className="px-2 py-2">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 ${rowTone}`}>{rowStatus}</span>
                        {rowStatus === "Invalid" && rowErrors.length ? (
                          <p className="mt-1 max-w-[260px] whitespace-normal text-[11px] text-orange-700">{rowErrors[0]}</p>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-slate-700">{row.created_by || "-"}</td>
                      <td className="px-2 py-2 text-slate-700">{formatDateTime(row.updated_at)}</td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          {!isDeleted ? (
                            isEditing ? (
                              <button
                                onClick={() => (isDraftChanged ? commitRowEdit(row) : cancelRowEdit(row.local_id))}
                                className={`rounded border px-2 py-1 text-xs ${
                                  isDraftChanged
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                    : "border-slate-300 bg-white text-slate-700"
                                }`}
                              >
                                {isDraftChanged ? "Done" : "Cancel"}
                              </button>
                            ) : showUndoCommittedEdit ? (
                              <button
                                onClick={() => undoCommittedRowEdit(row.local_id)}
                                className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-700"
                              >
                                Undo
                              </button>
                            ) : (
                              <button
                                onClick={() => startRowEdit(row)}
                                className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-xs text-blue-700"
                              >
                                Edit
                              </button>
                            )
                          ) : (
                            <span className="text-[11px] text-slate-400">Deleted</span>
                          )}
                          <button
                            onClick={() => toggleRowDelete(row)}
                            className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-xs text-rose-700"
                          >
                            {isDeleted ? "Undo Delete" : "Delete"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
          <div>Page {safePage}/{totalPages}</div>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded border px-2 py-1">Prev</button>
            <button onClick={() => setPage((value) => Math.min(totalPages, value + 1))} className="rounded border px-2 py-1">Next</button>
            <select
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value));
                setPage(1);
              }}
              className="rounded border px-2 py-1"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </div>
        </div>
      </section>
    </div>
  );
}


