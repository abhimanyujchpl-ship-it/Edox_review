import { FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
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
  status?: string;
};

type Customer = {
  id: number;
  customer_name: string;
  customer_code?: string | null;
  legal_name?: string | null;
  gstin?: string | null;
  pan?: string | null;
  location?: string | null;
  customer_type?: string | null;
  custom_tag_1?: string | null;
  custom_tag_2?: string | null;
  tags?: string[] | null;
  primary_contact_name?: string | null;
  primary_mobile?: string | null;
  primary_email?: string | null;
  alternate_phone?: string | null;
  assigned_sales_rep_id?: number | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  credit_limit?: number | null;
  payment_terms?: string | null;
  opening_outstanding?: number | null;
  notes?: string | null;
  status: string;
};

type CustomerForm = {
  id: number | null;
  customer_name: string;
  customer_code: string;
  legal_name: string;
  gstin: string;
  pan: string;
  location: string;
  customer_type: string;
  custom_tag_1: string;
  custom_tag_2: string;
  tags: string;
  primary_contact_name: string;
  primary_mobile: string;
  primary_email: string;
  alternate_phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  assigned_sales_rep_id: string;
  credit_limit: string;
  payment_terms: string;
  opening_outstanding: string;
  notes: string;
  status: "active" | "inactive";
};

type FieldErrors = Partial<Record<keyof CustomerForm, string>>;

const emptyForm = (): CustomerForm => ({
  id: null,
  customer_name: "",
  customer_code: "",
  legal_name: "",
  gstin: "",
  pan: "",
  location: "",
  customer_type: "",
  custom_tag_1: "",
  custom_tag_2: "",
  tags: "",
  primary_contact_name: "",
  primary_mobile: "",
  primary_email: "",
  alternate_phone: "",
  address: "",
  city: "",
  state: "",
  pincode: "",
  assigned_sales_rep_id: "",
  credit_limit: "",
  payment_terms: "",
  opening_outstanding: "",
  notes: "",
  status: "active",
});

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9\s().-]{6,24}$/;
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i;
const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/i;
const PINCODE_PATTERN = /^[0-9]{6}$/;

function getErrorMessage(err: any, fallback: string) {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail.map((item) => item?.msg || item?.message || String(item)).join(" ");
  }
  return fallback;
}

function moneyOrNull(value: string) {
  const clean = value.trim();
  return clean ? clean.replace(/,/g, "") : null;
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
  if (!hasEntityAccess(user, "debtors_followup", "debtors_master")) return false;
  const explicit = (user.permissions || []).map((item) => item.trim().toLowerCase()).includes(`debtors_followup.${action}`);
  return explicit || roleAllowsAction(user, action);
}

export default function DebtorsCustomersPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<Customer[]>([]);
  const [reps, setReps] = useState<SalesRep[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showModal, setShowModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerForm>(emptyForm());
  const repNameById = useMemo(() => new Map(reps.map((rep) => [rep.id, rep.name])), [reps]);
  const canCreateCustomers = hasDebtorsAction(user, "create");
  const canEditCustomers = hasDebtorsAction(user, "edit");
  const canDeleteCustomers = hasDebtorsAction(user, "delete");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [customersRes, repsRes] = await Promise.all([
        debtorsFollowupApi.listCustomers(),
        debtorsFollowupApi.listSalesReps(),
      ]);
      setRows((customersRes.data || []) as Customer[]);
      setReps(((repsRes.data || []) as SalesRep[]).filter((item) => item.status !== "inactive"));
    } catch (err: any) {
      setRows([]);
      setReps([]);
      const message = getErrorMessage(err, "Failed to load debtor customers.");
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
    if (!canCreateCustomers) {
      setError("You do not have permission to add debtor customers.");
      return;
    }
    setForm(emptyForm());
    setFieldErrors({});
    setError("");
    setShowModal(true);
  };

  const openEdit = (row: Customer) => {
    if (!canEditCustomers) {
      setError("You do not have permission to edit debtor customers.");
      return;
    }
    setForm({
      id: row.id,
      customer_name: row.customer_name || "",
      customer_code: row.customer_code || "",
      legal_name: row.legal_name || "",
      gstin: row.gstin || "",
      pan: row.pan || "",
      location: row.location || "",
      customer_type: row.customer_type || "",
      custom_tag_1: row.custom_tag_1 || "",
      custom_tag_2: row.custom_tag_2 || "",
      tags: (row.tags || []).join(", "),
      primary_contact_name: row.primary_contact_name || "",
      primary_mobile: row.primary_mobile || "",
      primary_email: row.primary_email || "",
      alternate_phone: row.alternate_phone || "",
      address: row.address || "",
      city: row.city || "",
      state: row.state || "",
      pincode: row.pincode || "",
      assigned_sales_rep_id: row.assigned_sales_rep_id ? String(row.assigned_sales_rep_id) : "",
      credit_limit: row.credit_limit ? String(row.credit_limit) : "",
      payment_terms: row.payment_terms || "",
      opening_outstanding: row.opening_outstanding ? String(row.opening_outstanding) : "",
      notes: row.notes || "",
      status: row.status === "inactive" ? "inactive" : "active",
    });
    setFieldErrors({});
    setError("");
    setShowModal(true);
  };

  const validateForm = () => {
    const nextErrors: FieldErrors = {};
    if (!form.customer_name.trim()) nextErrors.customer_name = "Customer/Debtor Name is required.";
    if (form.primary_email.trim() && !EMAIL_PATTERN.test(form.primary_email.trim())) nextErrors.primary_email = "Enter a valid email address.";
    if (form.primary_mobile.trim() && !PHONE_PATTERN.test(form.primary_mobile.trim())) nextErrors.primary_mobile = "Enter a valid phone number.";
    if (form.alternate_phone.trim() && !PHONE_PATTERN.test(form.alternate_phone.trim())) nextErrors.alternate_phone = "Enter a valid phone number.";
    if (form.gstin.trim() && !GSTIN_PATTERN.test(form.gstin.trim())) nextErrors.gstin = "Enter a valid GSTIN.";
    if (form.pan.trim() && !PAN_PATTERN.test(form.pan.trim())) nextErrors.pan = "Enter a valid PAN.";
    if (form.pincode.trim() && !PINCODE_PATTERN.test(form.pincode.trim())) nextErrors.pincode = "Enter a valid 6-digit pincode.";
    if (form.credit_limit.trim() && Number.isNaN(Number(moneyOrNull(form.credit_limit)))) nextErrors.credit_limit = "Credit limit must be numeric.";
    if (form.opening_outstanding.trim() && Number.isNaN(Number(moneyOrNull(form.opening_outstanding)))) nextErrors.opening_outstanding = "Opening outstanding must be numeric.";
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const allowed = form.id ? canEditCustomers : canCreateCustomers;
    if (!allowed) {
      setError(form.id ? "You do not have permission to edit debtor customers." : "You do not have permission to add debtor customers.");
      return;
    }
    if (!validateForm()) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        customer_name: form.customer_name.trim(),
        debtor_name: form.customer_name.trim(),
        customer_code: form.customer_code.trim() || null,
        legal_name: form.legal_name.trim() || null,
        gstin: form.gstin.trim() || null,
        pan: form.pan.trim() || null,
        location: form.location.trim() || null,
        branch: form.location.trim() || null,
        customer_type: form.customer_type.trim() || null,
        custom_tag_1: form.custom_tag_1.trim() || null,
        custom_tag_2: form.custom_tag_2.trim() || null,
        tags: form.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
        primary_contact_name: form.primary_contact_name.trim() || null,
        contact_person: form.primary_contact_name.trim() || null,
        primary_mobile: form.primary_mobile.trim() || null,
        phone: form.primary_mobile.trim() || null,
        primary_email: form.primary_email.trim() || null,
        email: form.primary_email.trim() || null,
        alternate_phone: form.alternate_phone.trim() || null,
        address: form.address.trim() || null,
        city: form.city.trim() || null,
        state: form.state.trim() || null,
        pincode: form.pincode.trim() || null,
        assigned_sales_rep_id: form.assigned_sales_rep_id ? Number(form.assigned_sales_rep_id) : null,
        credit_limit: moneyOrNull(form.credit_limit),
        payment_terms: form.payment_terms.trim() || null,
        opening_outstanding: moneyOrNull(form.opening_outstanding),
        notes: form.notes.trim() || null,
        status: form.status,
      };
      if (form.id) {
        await debtorsFollowupApi.updateCustomer(form.id, payload);
        toast.success("Debtor customer updated.");
      } else {
        await debtorsFollowupApi.createCustomer(payload);
        toast.success("Debtor customer added.");
      }
      setShowModal(false);
      setForm(emptyForm());
      setFieldErrors({});
      await load();
    } catch (err: any) {
      const message = getErrorMessage(err, "Unable to save customer.");
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (row: Customer) => {
    if (!canDeleteCustomers) {
      setError("You do not have permission to delete debtor customers.");
      return;
    }
    setDeleteTarget(row);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await debtorsFollowupApi.deleteCustomer(deleteTarget.id);
      toast.success("Debtor customer removed.");
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      const message = getErrorMessage(err, "Unable to delete customer.");
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Debtor Master</h1>
          <p className="text-xs text-slate-500">Maintain debtor/customer details and sales-rep mapping.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button onClick={openCreate} disabled={!canCreateCustomers} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed">
            <Plus className="w-3.5 h-3.5" />
            Add Debtor
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      ) : null}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-xs text-slate-600 font-semibold">{rows.length} customers</div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading customers...</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No debtor customers available.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Code</th>
                  <th className="text-left px-3 py-2 font-semibold">Location</th>
                  <th className="text-left px-3 py-2 font-semibold">Type</th>
                  <th className="text-left px-3 py-2 font-semibold">Sales Rep</th>
                  <th className="text-left px-3 py-2 font-semibold">Contact</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-800 font-medium">{row.customer_name}</td>
                    <td className="px-3 py-2 text-slate-600">{row.customer_code || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.location || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.customer_type || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.assigned_sales_rep_id ? repNameById.get(row.assigned_sales_rep_id) || row.assigned_sales_rep_id : "-"}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {row.primary_contact_name || "-"}
                      {row.primary_mobile ? ` | ${row.primary_mobile}` : ""}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${row.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <EdoxActionMenu
                        actions={[
                          { key: "edit", label: "Edit", icon: <Pencil className="h-4 w-4" />, hidden: !canEditCustomers, onClick: () => openEdit(row) },
                          { key: "delete", label: "Delete", icon: <Trash2 className="h-4 w-4" />, variant: "danger", hidden: !canDeleteCustomers, onClick: () => void onDelete(row) },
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
          <div className="w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-900">{form.id ? "Edit Debtor Customer" : "Add Debtor Customer"}</p>
              <button onClick={() => setShowModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={onSave} className="p-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Customer Name" required error={fieldErrors.customer_name}>
                  <input value={form.customer_name} onChange={(event) => setForm((prev) => ({ ...prev, customer_name: event.target.value }))} className={inputClass(fieldErrors.customer_name)} />
                </Field>
                <Field label="Customer Code">
                  <input value={form.customer_code} onChange={(event) => setForm((prev) => ({ ...prev, customer_code: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Legal Name">
                  <input value={form.legal_name} onChange={(event) => setForm((prev) => ({ ...prev, legal_name: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="GSTIN" error={fieldErrors.gstin}>
                  <input value={form.gstin} onChange={(event) => setForm((prev) => ({ ...prev, gstin: event.target.value.toUpperCase() }))} className={inputClass(fieldErrors.gstin)} />
                </Field>
                <Field label="PAN" error={fieldErrors.pan}>
                  <input value={form.pan} onChange={(event) => setForm((prev) => ({ ...prev, pan: event.target.value.toUpperCase() }))} className={inputClass(fieldErrors.pan)} />
                </Field>
                <Field label="Location">
                  <input value={form.location} onChange={(event) => setForm((prev) => ({ ...prev, location: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Customer Type">
                  <input value={form.customer_type} onChange={(event) => setForm((prev) => ({ ...prev, customer_type: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Custom Tag 1">
                  <input value={form.custom_tag_1} onChange={(event) => setForm((prev) => ({ ...prev, custom_tag_1: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Custom Tag 2">
                  <input value={form.custom_tag_2} onChange={(event) => setForm((prev) => ({ ...prev, custom_tag_2: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Tags">
                  <input value={form.tags} onChange={(event) => setForm((prev) => ({ ...prev, tags: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Primary Contact">
                  <input value={form.primary_contact_name} onChange={(event) => setForm((prev) => ({ ...prev, primary_contact_name: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Phone" error={fieldErrors.primary_mobile}>
                  <input value={form.primary_mobile} onChange={(event) => setForm((prev) => ({ ...prev, primary_mobile: event.target.value }))} className={inputClass(fieldErrors.primary_mobile)} />
                </Field>
                <Field label="Email" error={fieldErrors.primary_email}>
                  <input type="email" value={form.primary_email} onChange={(event) => setForm((prev) => ({ ...prev, primary_email: event.target.value }))} className={inputClass(fieldErrors.primary_email)} />
                </Field>
                <Field label="Alternate Phone" error={fieldErrors.alternate_phone}>
                  <input value={form.alternate_phone} onChange={(event) => setForm((prev) => ({ ...prev, alternate_phone: event.target.value }))} className={inputClass(fieldErrors.alternate_phone)} />
                </Field>
                <Field label="Address">
                  <input value={form.address} onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="City">
                  <input value={form.city} onChange={(event) => setForm((prev) => ({ ...prev, city: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="State">
                  <input value={form.state} onChange={(event) => setForm((prev) => ({ ...prev, state: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Pincode" error={fieldErrors.pincode}>
                  <input value={form.pincode} onChange={(event) => setForm((prev) => ({ ...prev, pincode: event.target.value }))} className={inputClass(fieldErrors.pincode)} />
                </Field>
                <Field label="Assigned Sales Rep">
                  <select value={form.assigned_sales_rep_id} onChange={(event) => setForm((prev) => ({ ...prev, assigned_sales_rep_id: event.target.value }))} className={inputClass()}>
                    <option value="">Unassigned</option>
                    {reps.map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {rep.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Credit Limit" error={fieldErrors.credit_limit}>
                  <input value={form.credit_limit} onChange={(event) => setForm((prev) => ({ ...prev, credit_limit: event.target.value }))} className={inputClass(fieldErrors.credit_limit)} />
                </Field>
                <Field label="Payment Terms">
                  <input value={form.payment_terms} onChange={(event) => setForm((prev) => ({ ...prev, payment_terms: event.target.value }))} className={inputClass()} />
                </Field>
                <Field label="Opening Outstanding" error={fieldErrors.opening_outstanding}>
                  <input value={form.opening_outstanding} onChange={(event) => setForm((prev) => ({ ...prev, opening_outstanding: event.target.value }))} className={inputClass(fieldErrors.opening_outstanding)} />
                </Field>
                <Field label="Status">
                  <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value as "active" | "inactive" }))} className={inputClass()}>
                    <option value="active">active</option>
                    <option value="inactive">inactive</option>
                  </select>
                </Field>
                <Field label="Notes" wide>
                  <textarea value={form.notes} onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))} className={`${inputClass()} min-h-[84px] py-2 resize-y`} />
                </Field>
              </div>
              <div className="pt-4 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setShowModal(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving || (form.id ? !canEditCustomers : !canCreateCustomers)} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-50">
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      <EdoxConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Debtor Customer"
        message={`Delete customer "${deleteTarget?.customer_name || "this customer"}"? This action cannot be undone.`}
        confirmLabel="Delete"
        variant="danger"
        busy={saving}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function Field({ label, required, error, wide, children }: { label: string; required?: boolean; error?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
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
