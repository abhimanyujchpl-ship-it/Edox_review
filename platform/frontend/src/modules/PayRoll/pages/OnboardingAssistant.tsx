import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { fetchPayrollOnboarding, parsePayrollOutputError, type PayrollOnboardingData } from "../api/payrollOutputApi";
import { usePayRollEntity } from "../context/PayRollEntityContext";

export default function OnboardingAssistant() {
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const [data, setData] = useState<PayrollOnboardingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  async function load(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      setData(await fetchPayrollOnboarding(entityId));
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to load onboarding checklist.");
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
  }, [selectedEntityId]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Onboarding Assistant</p>
            <h1 className="payroll-hero-title">Setup Checklist</h1>
            <p className="mt-1 text-sm text-slate-600">Track Payroll setup readiness before operations and payout control.</p>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
            {data?.percentage ?? 0}% Ready
          </span>
        </div>
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span className="font-medium text-slate-900">Selected Entity:</span> {selectedEntityName || "Please select an entity"}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900">Please select an entity to view onboarding progress.</section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading setup checklist...</section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{loadError}</section>
      ) : (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Payroll Setup Progress</p>
                <p className="mt-1 text-xs text-slate-500">{data?.completed || 0} of {data?.total || 0} setup milestones completed.</p>
              </div>
              <p className="text-2xl font-semibold text-slate-900">{data?.percentage || 0}%</p>
            </div>
            <div className="mt-4 h-2 rounded-full bg-slate-100">
              <div className="h-2 rounded-full bg-slate-900" style={{ width: `${data?.percentage || 0}%` }} />
            </div>
          </section>

          <section className="grid gap-3 lg:grid-cols-2">
            {(data?.items || []).map((item) => (
              <div key={item.key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{item.label}</p>
                    <p className="mt-1 text-xs text-slate-500">{item.completed ? "Completed and ready." : "Needs setup before full payroll readiness."}</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${item.completed ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                    {item.completed ? "Done" : "Pending"}
                  </span>
                </div>
                {!item.completed ? (
                  <Link to={item.path} className="mt-3 inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    Open Setup
                  </Link>
                ) : null}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
