import { useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { exportCsv, exportExcel } from "../../../../platform/frontend/src/lib/export";

type TabKey = "vendor_wise" | "pan_wise" | "section_wise" | "challan_wise";

export default function ReportsDashboardsPage() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<TabKey>("vendor_wise");
  const [drillRows, setDrillRows] = useState<any[]>([]);
  const [selected, setSelected] = useState<{ reportType: "vendor" | "pan" | "section" | "challan"; value: string } | null>(null);
  const [filters, setFilters] = useState({ pan: "", vendor: "", section: "", quarter: "" });

  const tabMeta: Record<TabKey, { label: string; apiType: "vendor" | "pan" | "section" | "challan"; keyField: string }> = {
    vendor_wise: { label: "Vendor-wise report", apiType: "vendor", keyField: "vendor" },
    pan_wise: { label: "PAN-wise report", apiType: "pan", keyField: "pan" },
    section_wise: { label: "Section-wise report", apiType: "section", keyField: "section" },
    challan_wise: { label: "Challan-wise report", apiType: "challan", keyField: "challan" },
  };

  async function loadSnapshot(nextFilters = filters) {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.reports({
        pan: nextFilters.pan || undefined,
        vendor: nextFilters.vendor || undefined,
        section: nextFilters.section || undefined,
        quarter: nextFilters.quarter || undefined,
      });
      setData(res || {});
      return true;
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load reports and dashboards");
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSnapshot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reportRows = Array.isArray(data?.reports?.[tab]) ? data.reports[tab] : [];
  const detailRows = Array.isArray(data?.details) ? data.details : [];
  const unutilizedRows = Array.isArray(data?.dashboards?.unutilized_challan?.summary_table) ? data.dashboards.unutilized_challan.summary_table : [];
  const statusRows = Array.isArray(data?.dashboards?.reconciliation_summary?.status_buckets) ? data.dashboards.reconciliation_summary.status_buckets : [];
  const varianceTop = Array.isArray(data?.dashboards?.variance_summary?.top_variance_transactions) ? data.dashboards.variance_summary.top_variance_transactions : [];
  const options = data?.filters?.options || {};

  const bars = useMemo(() => {
    const source = reportRows.slice(0, 8);
    const max = Math.max(...source.map((row: any) => Number(row.total_approved_tds || 0)), 1);
    return source.map((row: any) => ({
      label: row[tabMeta[tab].keyField],
      width: Math.max(6, Math.round((Number(row.total_approved_tds || 0) / max) * 100)),
      amount: Number(row.total_approved_tds || 0).toFixed(2),
    }));
  }, [reportRows, tab, tabMeta]);

  async function applyFilters() {
    setBusy(true);
    setMessage("");
    const ok = await loadSnapshot(filters);
    if (ok) {
      setMessage("Reports refreshed successfully.");
      setDrillRows([]);
      setSelected(null);
    }
    setBusy(false);
  }

  function clearFilters() {
    const reset = { pan: "", vendor: "", section: "", quarter: "" };
    setFilters(reset);
    setMessage("");
    setDrillRows([]);
    setSelected(null);
    loadSnapshot(reset);
  }

  async function runDrillDown(row: any) {
    setBusy(true);
    setError("");
    setMessage("");
    const meta = tabMeta[tab];
    const selectedValue = String(row[meta.keyField] || "").trim();
    if (!selectedValue) {
      setError("Invalid drill-down value.");
      setBusy(false);
      return;
    }
    try {
      const res = await tdsApi.reportsDrilldown({
        report_type: meta.apiType,
        value: selectedValue,
        pan: filters.pan || undefined,
        vendor: filters.vendor || undefined,
        section: filters.section || undefined,
        quarter: filters.quarter || undefined,
      });
      setSelected({ reportType: meta.apiType, value: selectedValue });
      setDrillRows(Array.isArray(res?.rows) ? res.rows : []);
      setMessage(`Drill-down loaded for ${meta.label}: ${selectedValue}`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load drill-down");
    } finally {
      setBusy(false);
    }
  }

  function exportCurrentDetails() {
    const rows = selected ? drillRows : detailRows;
    const name = selected ? `tds_drilldown_${selected.reportType}_${selected.value}` : "tds_reports_dashboards_details";
    exportCsv(name, [
      { header: "Transaction", value: (x: any) => x.transaction },
      { header: "PAN", value: (x: any) => x.pan },
      { header: "Vendor", value: (x: any) => x.vendor },
      { header: "Section", value: (x: any) => x.section },
      { header: "Quarter", value: (x: any) => x.quarter },
      { header: "Challan", value: (x: any) => x.challan },
      { header: "Approved TDS", value: (x: any) => x.approved_tds },
      { header: "Books TDS", value: (x: any) => x.books_tds },
      { header: "Traces TDS", value: (x: any) => x.traces_tds },
      { header: "Variance", value: (x: any) => x.variance_amount },
      { header: "Reconciliation Status", value: (x: any) => x.reconciliation_status },
    ], rows);
    setMessage("CSV export started.");
  }

  function exportCurrentDetailsExcel() {
    const rows = selected ? drillRows : detailRows;
    const name = selected ? `tds_drilldown_${selected.reportType}_${selected.value}` : "tds_reports_dashboards_details";
    exportExcel(name, [
      { header: "Transaction", value: (x: any) => x.transaction },
      { header: "PAN", value: (x: any) => x.pan },
      { header: "Vendor", value: (x: any) => x.vendor },
      { header: "Section", value: (x: any) => x.section },
      { header: "Quarter", value: (x: any) => x.quarter },
      { header: "Challan", value: (x: any) => x.challan },
      { header: "Approved TDS", value: (x: any) => x.approved_tds },
      { header: "Books TDS", value: (x: any) => x.books_tds },
      { header: "Traces TDS", value: (x: any) => x.traces_tds },
      { header: "Variance", value: (x: any) => x.variance_amount },
      { header: "Reconciliation Status", value: (x: any) => x.reconciliation_status },
    ], rows);
    setMessage("Excel export started.");
  }

  const kpis = data?.kpis || {};

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard title="Reports & Dashboards" subtitle="TDS analytics with filters, summary charts, and transaction drill-down" actions={<StatusPill label={loading || busy ? "Loading" : "Ready"} tone={loading || busy ? "amber" : "emerald"} />}>
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}
        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <select value={filters.pan} onChange={(e) => setFilters((p) => ({ ...p, pan: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">All PAN</option>
            {(options.pan || []).map((x: string) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select value={filters.vendor} onChange={(e) => setFilters((p) => ({ ...p, vendor: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">All Vendors</option>
            {(options.vendor || []).map((x: string) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select value={filters.section} onChange={(e) => setFilters((p) => ({ ...p, section: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">All Sections</option>
            {(options.section || []).map((x: string) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select value={filters.quarter} onChange={(e) => setFilters((p) => ({ ...p, quarter: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">All Quarters</option>
            {(options.quarter || []).map((x: string) => <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          <button onClick={applyFilters} disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60">{busy ? "Please wait..." : "Apply Filters"}</button>
          <button onClick={clearFilters} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">Clear</button>
          <button onClick={exportCurrentDetails} className="rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs text-cyan-900">Export CSV</button>
          <button onClick={exportCurrentDetailsExcel} className="rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs text-cyan-900">Export Excel</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi label="Transactions" value={kpis.total_transactions || 0} tone="slate" />
          <Kpi label="Approved TDS" value={Number(kpis.total_approved_tds || 0).toFixed(2)} tone="emerald" />
          <Kpi label="Variance" value={Number(kpis.total_variance || 0).toFixed(2)} tone="amber" />
          <Kpi label="Unutilized Challan Amt" value={Number(kpis.unutilized_amount || 0).toFixed(2)} tone="rose" />
        </div>
      </PageCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <PageCard title="Reports" subtitle="Vendor-wise, PAN-wise, Section-wise, and Challan-wise reports">
          <div className="mb-3 flex flex-wrap gap-2">
            {Object.entries(tabMeta).map(([key, meta]) => (
              <button key={key} onClick={() => setTab(key as TabKey)} className={`rounded-lg px-3 py-2 text-xs transition ${tab === key ? "bg-slate-900 text-white" : "border border-slate-300 bg-white hover:bg-slate-50"}`}>
                {meta.label}
              </button>
            ))}
          </div>
          {!reportRows.length ? <EmptyState text={loading ? "Loading report..." : "No report data available for filters."} /> : (
            <div className="space-y-3">
              <div className="overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-full text-xs">
                  <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">{tabMeta[tab].keyField.toUpperCase()}</th><th className="px-2 py-2">Transactions</th><th className="px-2 py-2">Approved TDS</th><th className="px-2 py-2">Variance</th><th className="px-2 py-2">Action</th></tr></thead>
                  <tbody>
                    {reportRows.map((row: any) => (
                      <tr key={row[tabMeta[tab].keyField]} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-2 py-2 font-medium">{row[tabMeta[tab].keyField]}</td>
                        <td className="px-2 py-2">{row.transactions}</td>
                        <td className="px-2 py-2">{Number(row.total_approved_tds || 0).toFixed(2)}</td>
                        <td className="px-2 py-2">{Number(row.total_variance || 0).toFixed(2)}</td>
                        <td className="px-2 py-2"><button onClick={() => runDrillDown(row)} className="rounded-md border border-slate-300 px-2 py-1 text-[11px] hover:bg-slate-100">Drill-down</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="mb-2 text-xs font-medium text-slate-700">Quick chart</p>
                <div className="space-y-2">
                  {bars.map((bar) => (
                    <div key={bar.label} className="grid grid-cols-[minmax(100px,1fr)_5fr_auto] items-center gap-2 text-[11px]">
                      <span className="truncate text-slate-600">{bar.label}</span>
                      <div className="h-2 rounded-full bg-slate-200"><div className="h-2 rounded-full bg-cyan-500 transition-all duration-500" style={{ width: `${bar.width}%` }} /></div>
                      <span className="font-semibold text-slate-700">{bar.amount}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </PageCard>

        <PageCard title="Dashboards" subtitle="Reconciliation summary, variance summary, and unutilized challan">
          <div className="grid gap-3">
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-semibold text-slate-800">Reconciliation Summary</p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                {statusRows.map((row: any) => <div key={row.status} className="rounded-lg bg-slate-50 p-2 text-center"><p className="text-slate-500">{String(row.status).replace(/_/g, " ")}</p><p className="text-sm font-semibold text-slate-900">{row.count}</p></div>)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-semibold text-slate-800">Variance Summary</p>
              {!varianceTop.length ? <p className="mt-2 text-xs text-slate-500">No variance records.</p> : (
                <div className="mt-2 space-y-1">
                  {varianceTop.slice(0, 5).map((row: any) => <p key={row.transaction} className="text-xs text-slate-700">{row.transaction}: <b>{Number(row.variance_amount || 0).toFixed(2)}</b></p>)}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-semibold text-slate-800">Unutilized Challans</p>
              {!unutilizedRows.length ? <p className="mt-2 text-xs text-slate-500">No unutilized challan found.</p> : (
                <div className="mt-2 space-y-1">
                  {unutilizedRows.slice(0, 5).map((row: any) => <p key={row.challan} className="text-xs text-slate-700">{row.challan}: <b>{Number(row.remaining_amount || 0).toFixed(2)}</b></p>)}
                </div>
              )}
            </div>
          </div>
        </PageCard>
      </div>

      <PageCard title="Transaction Drill-Down Details" subtitle={selected ? `Filtered by ${selected.reportType}: ${selected.value}` : "Select a report row to drill down into transaction-level records"}>
        {!selected ? <EmptyState text="Pick a report row and click drill-down." /> : !drillRows.length ? <EmptyState text="No transaction details found for this selection." /> : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Transaction</th><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Section</th><th className="px-2 py-2">Quarter</th><th className="px-2 py-2">Challan</th><th className="px-2 py-2">Approved</th><th className="px-2 py-2">Books</th><th className="px-2 py-2">Traces</th><th className="px-2 py-2">Variance</th><th className="px-2 py-2">Status</th></tr></thead>
              <tbody>
                {drillRows.map((row: any) => (
                  <tr key={row.transaction} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-2 py-2 font-medium">{row.transaction}</td>
                    <td className="px-2 py-2">{row.pan}</td>
                    <td className="px-2 py-2">{row.vendor}</td>
                    <td className="px-2 py-2">{row.section}</td>
                    <td className="px-2 py-2">{row.quarter}</td>
                    <td className="px-2 py-2">{row.challan}</td>
                    <td className="px-2 py-2">{Number(row.approved_tds || 0).toFixed(2)}</td>
                    <td className="px-2 py-2">{Number(row.books_tds || 0).toFixed(2)}</td>
                    <td className="px-2 py-2">{Number(row.traces_tds || 0).toFixed(2)}</td>
                    <td className="px-2 py-2">{Number(row.variance_amount || 0).toFixed(2)}</td>
                    <td className="px-2 py-2"><StatusPill label={String(row.reconciliation_status || "").replace(/_/g, " ")} tone={row.reconciliation_status === "matched" ? "emerald" : row.reconciliation_status === "partially_matched" ? "amber" : "rose"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageCard>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string | number; tone: "slate" | "emerald" | "amber" | "rose" }) {
  const map = {
    slate: "border-slate-200 bg-slate-50 text-slate-900",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    rose: "border-rose-200 bg-rose-50 text-rose-900",
  };
  return <div className={`rounded-xl border p-3 transition hover:shadow-sm ${map[tone]}`}><p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></div>;
}


