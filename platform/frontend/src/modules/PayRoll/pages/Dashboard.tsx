import { useEffect, useState } from "react";

import { fetchPayrollDashboard, parsePayrollOutputError, type PayrollDashboardData } from "../api/payrollOutputApi";
import { usePayRollEntity } from "../context/PayRollEntityContext";

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatLabel(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function displayValue(value: number | string): string {
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(2);
  return formatLabel(value);
}

export default function Dashboard() {
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<PayrollDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  async function load(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      setData(await fetchPayrollDashboard(entityId, month));
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to load payroll dashboard.");
      setLoadError(parsed.message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setData(null);
      setLoadError("");
      return;
    }
    void load(selectedEntityId);
  }, [selectedEntityId, month]);

  const cards = data?.cards || {};

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Dashboard</p>
            <h1 className="payroll-hero-title">Payroll Dashboard</h1>
            <p className="mt-1 text-sm text-slate-600">Payroll status summary, approvals, payout controls, and workload signals.</p>
          </div>
          <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
        </div>
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span className="font-medium text-slate-900">Selected Entity:</span> {selectedEntityName || "Please select an entity"}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900">Please select an entity to view Payroll Dashboard.</section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading dashboard...</section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{loadError}</section>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              "total_employees",
              "active_employees",
              "attendance_pending",
              "leave_approvals_pending",
              "reimbursement_approvals_pending",
              "salary_advice_status",
              "payout_approved",
              "payout_paid",
              "payout_held",
              "net_payable_amount",
              "pending_tickets",
            ].map((key) => (
              <div key={key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">{formatLabel(key)}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{displayValue(cards[key] ?? 0)}</p>
              </div>
            ))}
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            {Object.entries(data?.charts || {}).map(([key, rows]) => (
              <div key={key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-sm font-semibold text-slate-900">{formatLabel(key)}</p>
                <div className="mt-3 space-y-2">
                  {rows.length ? rows.map((row) => (
                    <div key={`${row.label}-${row.value}`} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                      <span className="font-medium text-slate-700">{formatLabel(row.label || "Unmapped")}</span>
                      <span className="font-semibold text-slate-900">{row.value}</span>
                    </div>
                  )) : <p className="text-xs text-slate-500">No data available yet.</p>}
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
