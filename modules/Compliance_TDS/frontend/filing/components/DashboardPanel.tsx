import StatusBadge from "./StatusBadge";
import type { DashboardResponse } from "../types";

export default function DashboardPanel({
  dashboard,
}: {
  dashboard: DashboardResponse | null;
}) {
  if (!dashboard) {
    return (
      <div className="tds-panel">
        <p className="tds-panel-title">Filing Dashboard</p>
        <p className="tds-panel-sub">Select or create filing setup to view dashboard insights.</p>
      </div>
    );
  }

  const progress = dashboard.progress;
  const steps = progress.steps || [];

  return (
    <div className="tds-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="tds-panel-title">Filing Dashboard</p>
          <p className="tds-panel-sub">Live progress, status tracking, correction timeline and filing health.</p>
        </div>
        <StatusBadge label={dashboard.setup.filing_status} />
      </div>

      <div className="mt-3 tds-grid cols-3">
        <div className="tds-kpi">
          <p className="tds-kpi-label">Validation Open</p>
          <p className="tds-kpi-value">{dashboard.validation_open_errors}</p>
        </div>
        <div className="tds-kpi">
          <p className="tds-kpi-label">Latest Return</p>
          <p className="tds-kpi-value">{dashboard.latest_return ? `V${dashboard.latest_return.version_no}` : "N/A"}</p>
        </div>
        <div className="tds-kpi">
          <p className="tds-kpi-label">Latest FVU</p>
          <p className="tds-kpi-value">{dashboard.latest_fvu?.status || "N/A"}</p>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-slate-200 bg-white/85 p-3">
        <p className="text-sm font-bold text-slate-800">Filing Progress Tracker</p>
        <div className="mt-2 tds-progress">
          {steps.map((step, index) => (
            <div key={step} className={`tds-progress-item ${index + 1 <= progress.completed_steps ? "done" : ""}`}>
              <p className="text-[11px] font-bold text-slate-700">{index + 1}. {step}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 tds-grid cols-2">
        <div className="rounded-xl border border-slate-200 bg-white/85 p-3">
          <p className="text-sm font-bold text-slate-800">Entity Status Counts</p>
          <div className="mt-2 tds-table-wrap">
            <table className="tds-table">
              <thead>
                <tr>
                  <th>Entity</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(dashboard.entity_counts || {}).map(([key, value]) => (
                  <tr key={key}>
                    <td>{key}</td>
                    <td>{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white/85 p-3">
          <p className="text-sm font-bold text-slate-800">Correction Timeline</p>
          <div className="tds-table-wrap mt-2">
            <table className="tds-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Sequence</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.correction_timeline.timeline.length === 0 ? (
                  <tr>
                    <td colSpan={4}>No corrections yet.</td>
                  </tr>
                ) : (
                  dashboard.correction_timeline.timeline.slice(0, 10).map((item) => (
                    <tr key={item.id}>
                      <td>{item.correction_id}</td>
                      <td>{item.correction_type}</td>
                      <td>{item.status}</td>
                      <td>{item.correction_sequence}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
