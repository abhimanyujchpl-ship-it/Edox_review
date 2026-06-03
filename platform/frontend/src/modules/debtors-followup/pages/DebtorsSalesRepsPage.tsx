import { FormEvent, type ReactNode, useEffect, useState } from "react";
import { Plus, RefreshCw, Trash2, X } from "lucide-react";

import { debtorsFollowupApi } from "../api";

type SalesRep = {
  id: number;
  name: string;
  email?: string | null;
  mobile?: string | null;
  location?: string | null;
  status: string;
};

type SalesRepForm = {
  id: number | null;
  name: string;
  email: string;
  mobile: string;
  location: string;
  status: "active" | "inactive";
};

const emptyForm = (): SalesRepForm => ({
  id: null,
  name: "",
  email: "",
  mobile: "",
  location: "",
  status: "active",
});

export default function DebtorsSalesRepsPage() {
  const [rows, setRows] = useState<SalesRep[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<SalesRepForm>(emptyForm());

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.listSalesReps();
      setRows((response.data || []) as SalesRep[]);
    } catch (err: any) {
      setRows([]);
      setError(err?.response?.data?.detail || "Failed to load sales representatives.");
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

  const openEdit = (row: SalesRep) => {
    setForm({
      id: row.id,
      name: row.name || "",
      email: row.email || "",
      mobile: row.mobile || "",
      location: row.location || "",
      status: row.status === "inactive" ? "inactive" : "active",
    });
    setShowModal(true);
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!form.name.trim()) {
      setError("Name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: form.name.trim(),
        email: form.email.trim() || null,
        mobile: form.mobile.trim() || null,
        location: form.location.trim() || null,
        status: form.status,
      };
      if (form.id) {
        await debtorsFollowupApi.updateSalesRep(form.id, payload);
      } else {
        await debtorsFollowupApi.createSalesRep(payload);
      }
      setShowModal(false);
      setForm(emptyForm());
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to save sales representative.");
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (row: SalesRep) => {
    const ok = window.confirm(`Delete sales representative "${row.name}"?`);
    if (!ok) return;
    try {
      await debtorsFollowupApi.deleteSalesRep(row.id);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to delete sales representative.");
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
          <button onClick={openCreate} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center gap-1.5">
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
                  <th className="text-left px-3 py-2 font-semibold">Email</th>
                  <th className="text-left px-3 py-2 font-semibold">Mobile</th>
                  <th className="text-left px-3 py-2 font-semibold">Location</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-left px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-800 font-medium">{row.name}</td>
                    <td className="px-3 py-2 text-slate-600">{row.email || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.mobile || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.location || "-"}</td>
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
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-900">{form.id ? "Edit Sales Representative" : "Add Sales Representative"}</p>
              <button onClick={() => setShowModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={onSave} className="p-4 space-y-3 overflow-y-auto">
              <Field label="Name" required>
                <input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} className={inputClass} />
              </Field>
              <Field label="Email">
                <input type="email" value={form.email} onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))} className={inputClass} />
              </Field>
              <Field label="Mobile">
                <input value={form.mobile} onChange={(event) => setForm((prev) => ({ ...prev, mobile: event.target.value }))} className={inputClass} />
              </Field>
              <Field label="Location">
                <input value={form.location} onChange={(event) => setForm((prev) => ({ ...prev, location: event.target.value }))} className={inputClass} />
              </Field>
              <Field label="Status">
                <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value as "active" | "inactive" }))} className={inputClass}>
                  <option value="active">active</option>
                  <option value="inactive">inactive</option>
                </select>
              </Field>
              <div className="pt-2 flex items-center justify-end gap-2">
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
