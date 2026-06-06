import { useAsyncData } from "../lib/useAsyncData";
import { tdsApi } from "../lib/api";
import { PageCard, StatusPill } from "../components/Ui";
import { formatInr } from "../lib/currency";
import { Link } from "react-router-dom";

export default function TdsLandingPage() {
  const { loading, error, data } = useAsyncData(() => tdsApi.landing(), []);

  const cards = [
    ["Masters", "masters"], ["Portal Session Manager", "portal-session-manager"], ["Ingestion", "ingestion"], ["Transaction Compute", "computation"], ["Section Mapping", "section-mapping"],
    ["Reconciliation", "reconciliation"], ["Variance", "variance"], ["Challan", "challan"], ["Ledger", "ledger"],
    ["Approval", "approval"], ["Reports", "reports"], ["Adjustments", "adjustments"], ["3CD Reporting", "3cd-reporting"],
  ] as const;

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard title="TDS Compliance Hub" subtitle="End-to-end flow from ingestion to final approval" actions={<StatusPill label={loading ? "Refreshing" : "Live"} tone={loading ? "amber" : "emerald"} />}>
        {error ? <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Books TDS" value={data?.kpis.books_total ?? 0} />
          <Metric label="Calculated" value={data?.kpis.calculated_total ?? 0} />
          <Metric label="Approved" value={data?.kpis.approved_total ?? 0} />
          <Metric label="Unutilized Challan" value={data?.kpis.challan_remaining ?? 0} />
        </div>
      </PageCard>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map(([label, to], i) => (
          <Link key={to} to={`../${to}`} className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-cyan-50 p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" style={{ animationDelay: `${i * 30}ms` }}>
            <p className="text-sm font-semibold text-slate-900">{label}</p>
            <p className="mt-1 text-xs text-slate-500">Open dedicated {label.toLowerCase()} workspace</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-bold text-slate-900">{formatInr(value)}</p>
    </div>
  );
}

