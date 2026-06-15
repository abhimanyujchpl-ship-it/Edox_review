import { FormEvent, type ReactNode, useEffect, useState } from "react";
import { Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";

import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import EdoxConfirmDialog from "../../../components/EdoxConfirmDialog";
import { hasEntityAccess, isLicenseReadOnly } from "../../../lib/permissions";
import { debtorsFollowupApi } from "../api";

type SalesRep = {
  id: number;
  name: string;
  email?: string | null;
  mobile?: string | null;
  employee_code?: string | null;
  location?: string | null;
  designation?: string | null;
  notes?: string | null;
  status: string;
};

type SalesRepForm = {
  id: number | null;
  name: string;
  email: string;
  mobile: string;
  employee_code: string;
  location: string;
  designation: string;
  notes: string;
  status: "active" | "inactive";
};

type FieldErrors = Partial<Record<keyof SalesRepForm, string>>;

const emptyForm = (): SalesRepForm => ({
  id: null,
  name: "",
  email: "",
  mobile: "",
  employee_code: "",
  location: "",
  designation: "",
  notes: "",
  status: "active",
});

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9\s().-]{6,24}$/;

function getErrorMessage(err: any, fallback: string) {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail.map((item) => item?.msg || item?.message || String(item)).join(" ");
  }
  return fallback;
}

function roleAllowsAction(user: ReturnType<typeof useAuth>["user"], action: "create" | "edit" | "delete") {
  if (!user) return false;
  if ((user.role || "").toUpperCase() === "MASTER_ADMIN") return true;
  const role = String(user.workspace_role || "viewer").trim().toLowerCase();
  if (role === "owner" || role === "business_owner" || role === "admin") return true;
  if (role === "editor") return action === "create" || action === "edit";
  return false;
}

function hasDebtorsAction(user: ReturnType<typeof useAuth>["user"], action: "create" | "edit" | "delete") {
  if (!user || isLicenseReadOnly(user)) return false;
  if (!hasEntityAccess(user, "debtors_followup", "sales_rep_mapping")) return false;
  const explicit = (user.permissions || []).map((item) => item.trim().toLowerCase()).includes(`debtors_followup.${action}`);
  return explicit || roleAllowsAction(user, action);
}

export default function DebtorsSalesRepsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<SalesRep[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showModal, setShowModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SalesRep | null>(null);
  const [form, setForm] = useState<SalesRepForm>(emptyForm());
  const canCreateSalesReps = hasDebtorsAction(user, "create");
  const canEditSalesReps = hasDebtorsAction(user, "edit");
  const canDeleteSalesReps = hasDebtorsAction(user, "delete");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.listSalesReps();
      setRows((response.data || []) as SalesRep[]);
    } catch (err: any) {
      setRows([]);
      const message = getErrorMessage(err, "Failed to load sales representatives.");
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    if (!canCreateSalesReps) {
      setError("You do not have permission to add sales representatives.");
      return;
    }
    setForm(emptyForm());
    setFieldErrors({});
    setError("");
    setShowModal(true);
  };

  const openEdit = (row: SalesRep) => {
    if (!canEditSalesReps) {
      setError("You do not have permission to edit sales representatives.");
      return;
    }
    setForm({
      id: row.id,
      name: row.name || "",
      email: row.email || "",
      mobile: row.mobile || "",
      employee_code: row.employee_code || "",
      location: row.location || "",
      designation: row.designation || "",
      notes: row.notes || "",
      status: row.status === "inactive" ? "inactive" : "active",
    });
    setFieldErrors({});
    setError("");
    setShowModal(true);
  };

  const validateForm = () => {
    const nextErrors: FieldErrors = {};
    if (!form.name.trim()) {
      nextErrors.name = "Sales Rep Name is required.";
    }
    if (form.email.trim() && !EMAIL_PATTERN.test(form.email.trim())) {
      nextErrors.email = "Enter a valid email address.";
    }
    if (form.mobile.trim() && !PHONE_PATTERN.test(form.mobile.trim())) {
      nextErrors.mobile = "Enter a valid phone number.";
    }
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const allowed = form.id ? canEditSalesReps : canCreateSalesReps;
    if (!allowed) {
      setError(form.id ? "You do not have permission to edit sales representatives." : "You do not have permission to add sales representatives.");
      return;
    }
    if (!validateForm()) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: form.name.trim(),
        rep_name: form.name.trim(),
        email: form.email.trim() || null,
        mobile: form.mobile.trim() || null,
        phone: form.mobile.trim() || null,
        employee_code: form.employee_code.trim() || null,
        location: form.location.trim() || null,
        branch: form.location.trim() || null,
        designation: form.designation.trim() || null,
        notes: form.notes.trim() || null,
        status: form.status,
      };
      if (form.id) {
        await debtorsFollowupApi.updateSalesRep(form.id, payload);
        toast.success("Sales representative updated.");
      } else {
        await debtorsFollowupApi.createSalesRep(payload);
        toast.success("Sales representative added.");
      }
      setShowModal(false);
      setForm(emptyForm());
      setFieldErrors({});
      await load();
    } catch (err: any) {
      const message = getErrorMessage(err, "Unable to save sales representative.");
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (row: SalesRep) => {
    if (!canDeleteSalesReps) {
      setError("You do not have permission to delete sales representatives.");
      return;
    }
    setDeleteTarget(row);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await debtorsFollowupApi.deleteSalesRep(deleteTarget.id);
      toast.success("Sales representative removed.");
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      const message = getErrorMessage(err, "Unable to delete sales representative.");
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Sales Representatives</h1>
          <p className="text-xs text-slate-500">Manage follow-up ownership and sales rep mapping.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button onClick={openCreate} disabled={!canCreateSalesReps} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed">
            <Plus className="w-3.5 h-3.5" />
            Add Sales Rep
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      ) : null}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-xs text-slate-600 font-semibold">{rows.length} representatives</div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading sales representatives...</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No sales representatives available.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Employee Code</th>
                  <th className="text-left px-3 py-2 font-semibold">Email</th>
                  <th className="text-left px-3 py-2 font-semibold">Mobile</th>
                  <th className="text-left px-3 py-2 font-semibold">Location</th>
                  <th className="text-left px-3 py-2 font-semibold">Designation</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-800 font-medium">{row.name}</td>
                    <td className="px-3 py-2 text-slate-600">{row.employee_code || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.email || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.mobile || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.location || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.designation || "-"}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${row.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <EdoxActionMenu
                        actions={[
                          { key: "edit", label: "Edit", icon: <Pencil className="h-4 w-4" />, hidden: !canEditSalesReps, onClick: () => openEdit(row) },
                          { key: "delete", label: "Delete", icon: <Trash2 className="h-4 w-4" />, variant: "danger", hidden: !canDeleteSalesReps, onClick: () => void onDelete(row) },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-900">{form.id ? "Edit Sales Representative" : "Add Sales Representative"}</p>
              <button onClick={() => setShowModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={onSave} className="p-4 space-y-3 overflow-y-auto">
              <Field label="Sales Rep Name" required error={fieldErrors.name}>
                <input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} className={inputClass(fieldErrors.name)} />
              </Field>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Email" error={fieldErrors.email}>
                  <input type="email" value={form.email} onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))} className={inputClass(fieldErrors.email)} />
                </Field>
                <Field label="Phone" error={fieldErrors.mobile}>
                  <input value={form.mobile} onChange={(event) => setForm((prev) => ({ ...prev, mobile: event.target.value }))} className={inputClass(fieldErrors.mobile)} />
                </Field>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Employee Code">
                  <input value={form.employee_code} onChange={(event) => setForm((prev) => ({ ...prev, employee_code: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Location / Branch">
                  <input value={form.location} onChange={(event) => setForm((prev) => ({ ...prev, location: event.target.value }))} className={inputClass()} />
                </Field>
              </div>
              <Field label="Designation">
                <input value={form.designation} onChange={(event) => setForm((prev) => ({ ...prev, designation: event.target.value }))} className={inputClass()} />
              </Field>
              <Field label="Notes">
                <textarea value={form.notes} onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))} className={`${inputClass()} min-h-[84px] py-2 resize-y`} />
              </Field>
              <Field label="Status">
                <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value as "active" | "inactive" }))} className={inputClass()}>
                  <option value="active">active</option>
                  <option value="inactive">inactive</option>
                </select>
              </Field>
              <div className="pt-2 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setShowModal(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving || (form.id ? !canEditSalesReps : !canCreateSalesReps)} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-50">
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      <EdoxConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Sales Representative"
        message={`Delete sales representative "${deleteTarget?.name || "this sales representative"}"? This action cannot be undone.`}
        confirmLabel="Delete"
        variant="danger"
        busy={saving}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function Field({ label, required, error, children }: { label: string; required?: boolean; error?: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
        {label}
        {required ? <span className="text-rose-600"> *</span> : null}
      </label>
      {children}
      {error ? <p className="mt-1 text-[11px] text-rose-600">{error}</p> : null}
    </div>
  );
}

const inputClass = (error?: string) =>
  `w-full h-10 px-3 rounded-xl border text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40 ${
    error ? "border-rose-300 bg-rose-50/40" : "border-slate-200"
  }`;
