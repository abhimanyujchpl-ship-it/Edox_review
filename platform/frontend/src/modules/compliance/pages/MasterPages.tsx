import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";

import { Building2, Search, UserRound } from "lucide-react";
import * as XLSX from "xlsx";

import { tdsApi } from "../../../../../../modules/Compliance_TDS/frontend/lib/api";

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

type VendorSource = "manual" | "uploaded";
type VendorRowStatus = "New" | "Modified" | "Duplicate" | "Deleted" | "Invalid" | "Saved";
type VendorDraft = {
  name: string;
  pan: string;
  gstin: string;
  tan: string;
  email: string;
  phoneNumber: string;
  address: string;
};
type VendorWorkingRow = VendorDraft & {
  local_id: string;
  id?: number;
  record_key: string;
  source: VendorSource;
  marked_deleted?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: string;
  updated_by?: string;
};
type VendorUploadPreviewRow = {
  record_key?: string;
  status?: string;
  payload?: Record<string, unknown>;
};
type VendorUploadPreviewResponse = {
  file_name?: string;
  total_rows?: number;
  valid_rows?: number;
  invalid_rows?: number;
  preview_rows?: VendorUploadPreviewRow[];
  errors?: Array<{ row_number?: number; message?: string }>;
};
type VendorUploadGridRow = {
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

const VENDOR_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const VENDOR_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const VENDOR_TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const VENDOR_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function emptyVendorDraft(): VendorDraft {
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

function mapServerVendorToWorking(row: any): VendorWorkingRow {
  const payload = (row?.payload || {}) as Record<string, unknown>;
  return {
    local_id: `db-${row.id}`,
    id: row.id,
    record_key: String(row.record_key || ""),
    name: String(payload.vendor_name || payload.name || ""),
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

function toVendorPayload(row: VendorWorkingRow): Record<string, unknown> {
  const name = String(row.name || "").trim();
  const pan = normalizePan(row.pan);
  const gstin = normalizeGstin(row.gstin);
  const tan = normalizeTan(row.tan);
  const email = String(row.email || "").trim().toLowerCase();
  const phoneNumber = String(row.phoneNumber || "").trim();
  const address = String(row.address || "").trim();
  return {
    name,
    vendor_name: name,
    pan,
    gstin,
    tan,
    email,
    phone_number: phoneNumber,
    address,
  };
}

function buildVendorRecordKey(row: Pick<VendorWorkingRow, "pan" | "name" | "record_key">): string {
  if (String(row.record_key || "").trim()) {
    return String(row.record_key).trim();
  }
  const pan = normalizePan(row.pan);
  if (VENDOR_PAN_REGEX.test(pan)) {
    return `VEN-${pan}`;
  }
  const nameKey = String(row.name || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return nameKey ? `VEN-${nameKey}` : `VEN-${Date.now()}`;
}

function getVendorComparableValues(row: VendorWorkingRow): VendorDraft {
  return {
    name: String(row.name || "").trim(),
    pan: normalizePan(row.pan),
    gstin: normalizeGstin(row.gstin),
    tan: normalizeTan(row.tan),
    email: String(row.email || "").trim().toLowerCase(),
    phoneNumber: String(row.phoneNumber || "").trim(),
    address: String(row.address || "").trim(),
  };
}

function hasVendorChanges(base: VendorWorkingRow, next: VendorWorkingRow): boolean {
  const b = getVendorComparableValues(base);
  const n = getVendorComparableValues(next);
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

function validateVendorInput(input: VendorDraft): string[] {
  const errors: string[] = [];
  const name = String(input.name || "").trim();
  const pan = normalizePan(input.pan);
  const gstin = normalizeGstin(input.gstin);
  const tan = normalizeTan(input.tan);
  const email = String(input.email || "").trim();
  const phoneNumber = String(input.phoneNumber || "").trim();

  if (!name) errors.push("Name is required.");
  if (!pan) errors.push("PAN is required.");
  else if (!VENDOR_PAN_REGEX.test(pan)) errors.push("PAN format is invalid (expected 10-character PAN).");

  if (!email) errors.push("Email is required.");
  else if (!VENDOR_EMAIL_REGEX.test(email)) errors.push("Email format is invalid.");

  if (gstin && !VENDOR_GSTIN_REGEX.test(gstin)) {
    errors.push("GSTIN format is invalid.");
  }

  if (tan && !VENDOR_TAN_REGEX.test(tan)) {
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

export function VendorMasterPage() {
  const [entity, setEntity] = useState(getSelectedEntityContext());
  const [snapshotRows, setSnapshotRows] = useState<VendorWorkingRow[]>([]);
  const [gridRows, setGridRows] = useState<VendorWorkingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [rowStatusFilter, setRowStatusFilter] = useState<"all" | "unsaved" | VendorRowStatus>("all");
  const [sortBy, setSortBy] = useState<keyof VendorDraft>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<VendorDraft>(emptyVendorDraft());
  const [uploadPreview, setUploadPreview] = useState<VendorUploadPreviewResponse | null>(null);
  const [uploadPreviewSearch, setUploadPreviewSearch] = useState("");
  const [uploadPreviewStatusFilter, setUploadPreviewStatusFilter] = useState<"all" | "valid" | "invalid">("all");
  const [uploadPreviewPage, setUploadPreviewPage] = useState(1);
  const [uploadPreviewPageSize, setUploadPreviewPageSize] = useState(10);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "selected_company_id" || event.key === "selected_company_name") {
        setEntity(getSelectedEntityContext());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    loadRows(entity.entityId);
  }, [entity.entityId]);

  const snapshotById = useMemo(() => {
    const map = new Map<number, VendorWorkingRow>();
    snapshotRows.forEach((row) => {
      if (row.id) map.set(row.id, row);
    });
    return map;
  }, [snapshotRows]);

  const snapshotByRecordKey = useMemo(() => {
    const map = new Map<string, VendorWorkingRow>();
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

  const rowStatusMap = useMemo<Record<string, VendorRowStatus>>(() => {
    const map: Record<string, VendorRowStatus> = {};

    gridRows.forEach((row) => {
      if (row.marked_deleted) {
        map[row.local_id] = "Deleted";
        return;
      }

      const validationErrors = validateVendorInput(getVendorComparableValues(row));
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
      map[row.local_id] = hasVendorChanges(baseline, row) ? "Modified" : "Saved";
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

  const uploadPreviewRows = useMemo<VendorUploadGridRow[]>(() => {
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
        name: String(payload.vendor_name || payload.name || ""),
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
      const res = await tdsApi.listMaster("vendor", { entity_id: entityId });
      const rows = (res.rows || [])
        .filter((item: any) => String(item?.status || "").toLowerCase() !== "deleted")
        .map(mapServerVendorToWorking);
      setSnapshotRows(rows);
      setGridRows(rows.map((row) => ({ ...row })));
      setSelected({});
      setPage(1);
      setToast(`Vendor rows loaded: ${rows.length}`);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to load vendor rows.");
    } finally {
      setLoading(false);
    }
  }

  function addVendor() {
    const normalizedDraft: VendorDraft = {
      ...draft,
      name: String(draft.name || "").trim(),
      pan: normalizePan(draft.pan),
      gstin: normalizeGstin(draft.gstin),
      tan: normalizeTan(draft.tan),
      email: String(draft.email || "").trim(),
      phoneNumber: String(draft.phoneNumber || "").trim(),
      address: String(draft.address || "").trim(),
    };

    const errors = validateVendorInput(normalizedDraft);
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
    const row: VendorWorkingRow = {
      local_id: localId,
      id: undefined,
      record_key: buildVendorRecordKey({ record_key: "", pan: normalizedDraft.pan, name: normalizedDraft.name }),
      source: "manual",
      marked_deleted: false,
      created_at: null,
      updated_at: null,
      created_by: "pending",
      updated_by: "pending",
      ...normalizedDraft,
    };

    setGridRows((current) => [row, ...current]);
    setDraft(emptyVendorDraft());
    setError("");
    setToast("Vendor staged. Click Save Records to persist.");
  }

  function updateRow(localId: string, patch: Partial<VendorDraft>) {
    setGridRows((current) =>
      current.map((row) => {
        if (row.local_id !== localId) return row;
        return {
          ...row,
          ...patch,
          pan: patch.pan !== undefined ? normalizePan(patch.pan) : row.pan,
          gstin: patch.gstin !== undefined ? normalizeGstin(patch.gstin) : row.gstin,
          tan: patch.tan !== undefined ? normalizeTan(patch.tan) : row.tan,
        };
      }),
    );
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

  function markDeleteRow(localId: string) {
    setGridRows((current) =>
      current
        .map((row) => {
          if (row.local_id !== localId) return row;
          if (!row.id) return null;
          return { ...row, marked_deleted: true };
        })
        .filter(Boolean) as VendorWorkingRow[],
    );
  }

  function undoDeleteRow(localId: string) {
    setGridRows((current) => current.map((row) => (row.local_id === localId ? { ...row, marked_deleted: false } : row)));
  }

  function deleteSelectedRows() {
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
        .filter(Boolean) as VendorWorkingRow[],
    );
    setSelected({});
    setToast(`Selected rows processed. Marked deleted: ${stagedDeleteCount}, removed new: ${removedNewCount}.`);
  }

  async function saveRecords() {
    if (!entity.entityId) {
      setError("Select an entity first.");
      return;
    }

    const pendingRows = gridRows.filter((row) => {
      const status = rowStatusMap[row.local_id] || "Saved";
      return status === "New" || status === "Modified" || status === "Deleted";
    });

    if (!pendingRows.length) {
      setToast("No staged changes to save.");
      return;
    }

    setSaving(true);
    setError("");
    const failures: string[] = [];

    try {
      for (const row of pendingRows) {
        const rowStatus = rowStatusMap[row.local_id] || "Saved";
        if (rowStatus === "Invalid" || rowStatus === "Duplicate") {
          failures.push(`${row.name || row.pan || row.local_id}: resolve validation/duplicate issues first.`);
          continue;
        }

        const recordKey = buildVendorRecordKey(row);
        const payload = toVendorPayload(row);
        const status = row.marked_deleted ? "deleted" : "active";

        try {
          await tdsApi.saveMaster("vendor", recordKey, payload, status, entity.entityId);
        } catch (err: any) {
          failures.push(`${row.name || row.pan || recordKey}: ${err?.response?.data?.detail || "Save failed"}`);
        }
      }

      await loadRows(entity.entityId);

      if (failures.length) {
        setError(failures.slice(0, 3).join(" | "));
      } else {
        setToast("Vendor records saved successfully.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function refreshRows() {
    if (unsavedCount > 0) {
      const allow = window.confirm("You have unsaved vendor changes. Discard and refresh?");
      if (!allow) return;
    }
    await loadRows(entity.entityId);
  }

  async function downloadTemplate() {
    try {
      const blob = await tdsApi.downloadVendorTemplate();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "tds_vendor_template.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to download vendor template.");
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
      const preview = await tdsApi.previewMasterUpload("vendor", normalizedRows);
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
      const incoming: VendorWorkingRow[] = [];

      uploadPreview.preview_rows?.forEach((item, idx) => {
        if (item.status === "invalid") {
          skipped += 1;
          return;
        }
        const payload = (item.payload || {}) as Record<string, unknown>;
        const candidate: VendorWorkingRow = {
          local_id: `upload-${Date.now()}-${idx}`,
          id: undefined,
          record_key: String(item.record_key || ""),
          name: String(payload.vendor_name || payload.name || "").trim(),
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
        candidate.record_key = buildVendorRecordKey(candidate);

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
              <h1 className="mt-1 text-xl font-bold text-slate-900">Vendor Master</h1>
              <p className="mt-1 text-sm text-slate-600">Deductee-style staging, validation, upload, and save controls for vendor setup.</p>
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
            onClick={addVendor}
            className="h-10 rounded-full bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Add Vendor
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
            onClick={saveRecords}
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
              setRowStatusFilter(event.target.value as "all" | "unsaved" | VendorRowStatus);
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
              onChange={(event) => setSortBy(event.target.value as keyof VendorDraft)}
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
                    {loading ? "Loading vendor rows..." : "No vendor rows found for current filters."}
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const rowStatus = rowStatusMap[row.local_id] || "Saved";
                  const isDeleted = !!row.marked_deleted;
                  const rowErrors = validateVendorInput(getVendorComparableValues(row));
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
                          value={row.name}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { name: event.target.value })}
                          className="h-8 w-[220px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.pan}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { pan: event.target.value })}
                          className="h-8 w-[150px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.gstin}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { gstin: event.target.value })}
                          className="h-8 w-[190px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.tan}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { tan: event.target.value })}
                          className="h-8 w-[150px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.email}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { email: event.target.value })}
                          className="h-8 w-[240px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.phoneNumber}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { phoneNumber: event.target.value })}
                          className="h-8 w-[140px] rounded border border-slate-300 px-2 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.address}
                          disabled={isDeleted}
                          onChange={(event) => updateRow(row.local_id, { address: event.target.value })}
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
                        {isDeleted ? (
                          <button
                            onClick={() => undoDeleteRow(row.local_id)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                          >
                            Undo Delete
                          </button>
                        ) : (
                          <button
                            onClick={() => markDeleteRow(row.local_id)}
                            className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-xs text-rose-700"
                          >
                            Mark Delete
                          </button>
                        )}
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

export function CustomerMasterPage() {
  return (
    <MasterRegistryPage
      title="Customer Master"
      subtitle="Maintain customer metadata for compliance workflows."
      codePrefix="CUS"
      initialData={CUSTOMER_SEED}
      icon={UserRound}
    />
  );
}
