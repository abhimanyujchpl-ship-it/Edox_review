import { useEffect, useMemo, useState } from "react";
import { CalendarRange, Plus, RefreshCw, Trash2 } from "lucide-react";

import api from "../../../lib/api";
import { useToast } from "../../../contexts/ToastContext";
import { SELECTED_LICENSE_EVENT } from "../../../lib/authStorage";

type FinancialYear = {
  id: number;
  name: string;
  fy_year: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  created_at?: string | null;
};

function buildFyYear(fromDate: string, toDate: string) {
  if (!fromDate || !toDate) return "";
  const fromYear = Number(fromDate.slice(0, 4));
  const toYear = Number(toDate.slice(0, 4));
  if (!Number.isFinite(fromYear) || !Number.isFinite(toYear)) return "";
  return `FY ${fromYear}-${toYear}`;
}

export default function AdminFinancialYearsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<FinancialYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusSavingId, setStatusSavingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const fyYear = useMemo(() => buildFyYear(fromDate, toDate), [fromDate, toDate]);

  async function loadFinancialYears() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<FinancialYear[]>("/admin/financial-years");
      setRows(response.data || []);
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to load financial years.";
      setError(detail);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFinancialYears();
    function handleLicenseChange() {
      loadFinancialYears();
    }
    window.addEventListener(SELECTED_LICENSE_EVENT, handleLicenseChange);
    return () => window.removeEventListener(SELECTED_LICENSE_EVENT, handleLicenseChange);
  }, []);

  async function createFinancialYear() {
    if (!name.trim() || !fromDate || !toDate) {
      setError("Name, From, and To are required.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await api.post("/admin/financial-years", {
        name: name.trim(),
        start_date: fromDate,
        end_date: toDate,
      });
      setName("");
      setFromDate("");
      setToDate("");
      await loadFinancialYears();
      toast.success("Financial year created. Activate it when it should be available in GST pages.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to create financial year.";
      setError(detail);
      toast.error(detail);
    } finally {
      setSaving(false);
    }
  }

  async function toggleFinancialYearStatus(row: FinancialYear) {
    setStatusSavingId(row.id);
    setError("");
    try {
      await api.patch(`/admin/financial-years/${row.id}`, { is_active: !row.is_active });
      await loadFinancialYears();
      toast.success(row.is_active ? "Financial year deactivated." : "Financial year activated.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to update financial year.";
      setError(detail);
      toast.error(detail);
    } finally {
      setStatusSavingId(null);
    }
  }

  async function deleteFinancialYear(id: number) {
    const confirmed = window.confirm("Delete this financial year?");
    if (!confirmed) return;

    try {
      await api.delete(`/admin/financial-years/${id}`);
      await loadFinancialYears();
      toast.success("Financial year deleted.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to delete financial year.";
      toast.error(detail);
    }
  }

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex items-center gap-2">
        <CalendarRange className="w-5 h-5 text-slate-700" />
        <h1 className="text-xl font-bold text-slate-900">Financial Years</h1>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="grid md:grid-cols-4 gap-3">
          <Field label="Name">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={inputClass}
              placeholder="Financial Year 2025-2026"
            />
          </Field>
          <Field label="From">
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className={inputClass} />
          </Field>
          <Field label="FY Year">
            <input value={fyYear} readOnly className={`${inputClass} bg-slate-50 text-slate-500`} placeholder="FY 2025-2026" />
          </Field>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            onClick={createFinancialYear}
            disabled={saving}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {saving ? "Saving..." : "Add Financial Year"}
          </button>
          <button
            onClick={loadFinancialYears}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 transition flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">Configured Financial Years</h3>
          <span className="text-[11px] text-slate-500">{rows.length} records</span>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-400">Loading...</div>
        ) : rows.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">No financial years found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left py-2 px-3 font-semibold">Name</th>
                  <th className="text-left py-2 px-3 font-semibold">From</th>
                  <th className="text-left py-2 px-3 font-semibold">To</th>
                  <th className="text-left py-2 px-3 font-semibold">FY Year</th>
                  <th className="text-left py-2 px-3 font-semibold">Status</th>
                  <th className="text-right py-2 px-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-medium text-slate-800">{row.name}</td>
                    <td className="py-2 px-3 text-slate-600">{row.start_date}</td>
                    <td className="py-2 px-3 text-slate-600">{row.end_date}</td>
                    <td className="py-2 px-3 text-slate-600">{row.fy_year}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          row.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {row.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => toggleFinancialYearStatus(row)}
                          disabled={statusSavingId === row.id}
                          className={`h-7 rounded-lg border px-2 text-[11px] font-semibold transition disabled:opacity-60 disabled:cursor-not-allowed ${
                            row.is_active
                              ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          }`}
                        >
                          {statusSavingId === row.id ? "Saving..." : row.is_active ? "Deactivate" : "Activate"}
                        </button>
                        <button
                          onClick={() => deleteFinancialYear(row.id)}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition"
                          title="Delete financial year"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-[10px] font-medium text-slate-500 mb-1">{label}</label>
      {children}
    </div>
  );
}

const inputClass =
  "w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500";
