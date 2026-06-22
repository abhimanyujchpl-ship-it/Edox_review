import { useEffect, useState } from "react";

import masterAdminApi from "../../lib/masterAdminApi";

type DashboardMetrics = {
  total_licenses: number;
  active_users: number;
  organizations: number;
  expiring_licenses: number;
  empty_state: boolean;
};

function toApiError(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return detail || fallback;
}

export default function MasterAdminDashboardPage() {
  const [data, setData] = useState<DashboardMetrics | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    masterAdminApi
      .get<DashboardMetrics>("/master-admin/dashboard")
      .then((response) => {
        setData(response.data);
        setError("");
      })
      .catch((err: unknown) => {
        setData(null);
        setError(toApiError(err, "Could not load dashboard metrics."));
      });
  }, []);

  const cards = [
    { label: "Total Licenses", value: data?.total_licenses ?? 0 },
    { label: "Active Users", value: data?.active_users ?? 0 },
    { label: "Organizations", value: data?.organizations ?? 0 },
    { label: "Expiring Licenses", value: data?.expiring_licenses ?? 0 }
  ];

  return (
    <div className="space-y-5">
      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{card.label}</p>
            <p className="mt-3 text-3xl font-bold text-slate-900">{card.value}</p>
            {data?.empty_state ? (
              <p className="mt-2 text-xs text-amber-600">Empty state: backend data not fully available yet.</p>
            ) : null}
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-base font-semibold text-slate-900">Platform Overview</h3>
        <p className="mt-2 text-sm text-slate-600">
          This dashboard is wired to Master Admin-only endpoints and can be extended with activity feeds, expiring license
          alerts, and organization health metrics as backend data becomes available.
        </p>
      </div>
    </div>
  );
}
