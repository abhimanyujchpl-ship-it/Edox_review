import { FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Trash2, X } from "lucide-react";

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
  location?: string | null;
  customer_type?: string | null;
  custom_tag_1?: string | null;
  custom_tag_2?: string | null;
  primary_contact_name?: string | null;
  primary_mobile?: string | null;
  primary_email?: string | null;
  assigned_sales_rep_id?: number | null;
  status: string;
};

type CustomerForm = {
  id: number | null;
  customer_name: string;
  customer_code: string;
  location: string;
  customer_type: string;
  custom_tag_1: string;
  custom_tag_2: string;
  primary_contact_name: string;
  primary_mobile: string;
  primary_email: string;
  assigned_sales_rep_id: string;
  status: "active" | "inactive";
};

const emptyForm = (): CustomerForm => ({
  id: null,
  customer_name: "",
  customer_code: "",
  location: "",
  customer_type: "",
  custom_tag_1: "",
  custom_tag_2: "",
  primary_contact_name: "",
  primary_mobile: "",
  primary_email: "",
  assigned_sales_rep_id: "",
  status: "active",
});

export default function DebtorsCustomersPage() {
  const [rows, setRows] = useState<Customer[]>([]);
  const [reps, setReps] = useState<SalesRep[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<CustomerForm>(emptyForm());
  const repNameById = useMemo(() => new Map(reps.map((rep) => [rep.id, rep.name])), [reps]);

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
      setError(err?.response?.data?.detail || "Failed to load debtor customers.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setForm(emptyForm());
    setShowModal(true);
  };

  const openEdit = (row: Customer) => {
    setForm({
      id: row.id,
      customer_name: row.customer_name || "",
      customer_code: row.customer_code || "",
      location: row.location || "",
      customer_type: row.customer_type || "",
      custom_tag_1: row.custom_tag_1 || "",
      custom_tag_2: row.custom_tag_2 || "",
      primary_contact_name: row.primary_contact_name || "",
      primary_mobile: row.primary_mobile || "",
      primary_email: row.primary_email || "",
      assigned_sales_rep_id: row.assigned_sales_rep_id ? String(row.assigned_sales_rep_id) : "",
      status: row.status === "inactive" ? "inactive" : "active",
    });
    setShowModal(true);
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!form.customer_name.trim()) {
      setError("Customer name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        customer_name: form.customer_name.trim(),
        customer_code: form.customer_code.trim() || null,
        location: form.location.trim() || null,
        customer_type: form.customer_type.trim() || null,
        custom_tag_1: form.custom_tag_1.trim() || null,
        custom_tag_2: form.custom_tag_2.trim() || null,
        primary_contact_name: form.primary_contact_name.trim() || null,
        primary_mobile: form.primary_mobile.trim() || null,
        primary_email: form.primary_email.trim() || null,
        assigned_sales_rep_id: form.assigned_sales_rep_id ? Number(form.assigned_sales_rep_id) : null,
        status: form.status,
      };
      if (form.id) {
        await debtorsFollowupApi.updateCustomer(form.id, payload);
      } else {
        await debtorsFollowupApi.createCustomer(payload);
      }
      setShowModal(false);
      setForm(emptyForm());
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to save customer.");
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (row: Customer) => {
    const ok = window.confirm(`Delete customer "${row.customer_name}"?`);
    if (!ok) return;
    try {
      await debtorsFollowupApi.deleteCustomer(row.id);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to delete customer.");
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
          <button onClick={openCreate} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center gap-1.5">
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
                  <th className="text-left px-3 py-2 font-semibold">Actions</th>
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
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => openEdit(row)} className="h-7 px-2 rounded-md border border-slate-200 text-[11px] hover:bg-slate-50">Edit</button>
                        <button onClick={() => onDelete(row)} className="h-7 px-2 rounded-md border border-rose-200 text-rose-700 text-[11px] hover:bg-rose-50 inline-flex items-center gap-1">
                          <Trash2 className="w-3 h-3" />
                          Delete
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
                <Field label="Customer Name" required>
                  <input value={form.customer_name} onChange={(event) => setForm((prev) => ({ ...prev, customer_name: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Customer Code">
                  <input value={form.customer_code} onChange={(event) => setForm((prev) => ({ ...prev, customer_code: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Location">
                  <input value={form.location} onChange={(event) => setForm((prev) => ({ ...prev, location: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Customer Type">
                  <input value={form.customer_type} onChange={(event) => setForm((prev) => ({ ...prev, customer_type: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Custom Tag 1">
                  <input value={form.custom_tag_1} onChange={(event) => setForm((prev) => ({ ...prev, custom_tag_1: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Custom Tag 2">
                  <input value={form.custom_tag_2} onChange={(event) => setForm((prev) => ({ ...prev, custom_tag_2: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Primary Contact">
                  <input value={form.primary_contact_name} onChange={(event) => setForm((prev) => ({ ...prev, primary_contact_name: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Primary Mobile">
                  <input value={form.primary_mobile} onChange={(event) => setForm((prev) => ({ ...prev, primary_mobile: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Primary Email">
                  <input type="email" value={form.primary_email} onChange={(event) => setForm((prev) => ({ ...prev, primary_email: event.target.value }))} className={inputClass} />
                </Field>
                <Field label="Assigned Sales Rep">
                  <select value={form.assigned_sales_rep_id} onChange={(event) => setForm((prev) => ({ ...prev, assigned_sales_rep_id: event.target.value }))} className={inputClass}>
                    <option value="">Unassigned</option>
                    {reps.map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {rep.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Status">
                  <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value as "active" | "inactive" }))} className={inputClass}>
                    <option value="active">active</option>
                    <option value="inactive">inactive</option>
                  </select>
                </Field>
              </div>
              <div className="pt-4 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setShowModal(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-50">
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
        {label}
        {required ? <span className="text-rose-600"> *</span> : null}
      </label>
      {children}
    </div>
  );
}

const inputClass = "w-full h-10 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
