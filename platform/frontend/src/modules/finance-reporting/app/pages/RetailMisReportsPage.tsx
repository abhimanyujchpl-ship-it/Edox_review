// @ts-nocheck
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, RefreshCw } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  getRetailMisDependencyCheck,
  getRetailMisImportAudit,
  runRetailMisReport,
} from "../lib/retailMisApi";

function formatDateTime(value?: string | null) {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "-";
  return dt.toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatValue(value: any, key?: string) {
  if (value == null || value === "") return "-";
  if (typeof value === "number") {
    const digits = String(key || "").includes("amount") ? 2 : 0;
    return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(value);
  }
  return String(value);
}

const REPORT_CARDS = [
  { key: "store", title: "Store Level Reports", description: "Retail store performance and exception views." },
  { key: "consolidated", title: "Consolidated Reports", description: "Combined MIS across stores and channels." },
  { key: "branch", title: "Branch Level (GSTN)", description: "Branch and GSTN-aligned reporting outputs." },
  { key: "category", title: "Category Reports", description: "Retail, channel, and category-level breakdowns." },
  { key: "stock-ageing", title: "Stock Ageing", description: "Ageing and related stock movement insights." },
];

const REPORT_TITLE_BY_KEY: Record<string, string> = {
  store: "Store Level",
  consolidated: "Consolidated",
  branch: "Branch Level (GSTN)",
  category: "Category",
  "stock-ageing": "Stock Ageing",
};

export default function RetailMisReportsPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [dependency, setDependency] = useState<any>(null);
  const [auditRows, setAuditRows] = useState<any[]>([]);

  const [includeAllocable, setIncludeAllocable] = useState(true);
  const [runningReportKey, setRunningReportKey] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportResult, setReportResult] = useState<any>(null);

  const loadData = useCallback(async () => {
    if (!selectedCompanyId) {
      setDependency(null);
      setAuditRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [dependencyData, auditData] = await Promise.all([
        getRetailMisDependencyCheck(selectedCompanyId),
        getRetailMisImportAudit(selectedCompanyId, 1, 10),
      ]);
      setDependency(dependencyData || null);
      setAuditRows(Array.isArray(auditData?.items) ? auditData.items : []);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load Retail MIS report readiness."));
      setDependency(null);
      setAuditRows([]);
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function runReport(reportType: string) {
    if (!selectedCompanyId) return;
    setRunningReportKey(reportType);
    setReportError("");
    try {
      const data = await runRetailMisReport(selectedCompanyId, reportType as any, includeAllocable);
      setReportResult(data || null);
      await loadData();
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      const nextMessage =
        (typeof detail === "string" ? detail : detail?.message) ||
        err?.message ||
        "Failed to run Retail MIS report.";
      setReportError(String(nextMessage));
      if (detail?.dependency) {
        setDependency(detail.dependency);
      }
      setReportResult(null);
    } finally {
      setRunningReportKey("");
    }
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <BarChart3 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Retail MIS Reports</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to validate dependencies and run reports.</p>
        </div>
      </div>
    );
  }

  const hasDependencyData = Boolean(dependency && typeof dependency === "object");
  const hasBlockers = hasDependencyData ? Boolean(dependency?.has_blockers) : true;
  const canRunReports = hasDependencyData && !hasBlockers && !loading;

  return (
    <div className="space-y-5 max-w-[1300px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Retail MIS - Reports</h1>
          <p className="text-xs text-slate-500 mt-1">
            Reports run from copied Retail MIS data after mapping dependency checks.
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Checks
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
      {reportError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{reportError}</div>}

      <div className={`rounded-xl border px-3 py-2 text-xs ${hasBlockers ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
        <div className="flex items-center gap-2">
          {hasBlockers ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          <p className="font-semibold">
            {loading
              ? "Checking dependencies"
              : hasDependencyData
                ? (hasBlockers ? "Dependencies pending" : "Report dependencies passed")
                : "Dependencies unavailable"}
          </p>
        </div>
        {hasDependencyData && Array.isArray(dependency?.warnings) && dependency.warnings.length > 0 ? (
          <div className="mt-1.5 space-y-0.5">
            {dependency.warnings.map((warning: string) => (
              <p key={warning}>- {warning}</p>
            ))}
          </div>
        ) : (
          <p className="mt-1.5">
            {hasDependencyData
              ? "All cost centres are ready for reporting."
              : "Dependency results are not loaded yet."}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Total Cost Centres</p>
          <p className="text-lg font-bold text-slate-800">{dependency?.total_cost_centres ?? 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Mapped</p>
          <p className="text-lg font-bold text-emerald-700">{dependency?.mapped_count ?? 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Allocable</p>
          <p className="text-lg font-bold text-amber-700">{dependency?.allocable_count ?? 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Unmapped</p>
          <p className="text-lg font-bold text-rose-700">{dependency?.unmapped_count ?? 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Invalid Mapping</p>
          <p className="text-lg font-bold text-rose-700">{dependency?.invalid_mapping_count ?? 0}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <label className="inline-flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={includeAllocable} onChange={(event) => setIncludeAllocable(event.target.checked)} />
          Include allocable cost centres in report output
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {REPORT_CARDS.map((card) => {
          const running = runningReportKey === card.key;
          return (
            <div key={card.key} className="bg-white rounded-xl border border-slate-200 p-4">
              <h2 className="text-sm font-semibold text-slate-800">{card.title}</h2>
              <p className="text-xs text-slate-500 mt-1">{card.description}</p>
              <button
                type="button"
                disabled={!canRunReports || running}
                onClick={() => void runReport(card.key)}
                className={`mt-3 text-xs px-3 py-1.5 rounded-lg ${(!canRunReports || running) ? "bg-slate-100 text-slate-400 cursor-not-allowed" : "bg-teal-600 text-white hover:bg-teal-700"}`}
              >
                {running ? "Running..." : (!canRunReports ? "Resolve Mapping First" : "Run Report")}
              </button>
            </div>
          );
        })}
      </div>

      {reportResult && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-800">
              Report Output - {REPORT_TITLE_BY_KEY[reportResult.report_type] || reportResult.report_type}
            </h2>
            <p className="text-[11px] text-slate-500 mt-1">Generated: {formatDateTime(reportResult.generated_at)}</p>
            {reportResult.truncated && (
              <p className="text-[11px] text-amber-700 mt-1">Showing first {reportResult.max_rows} rows (truncated).</p>
            )}
            {Array.isArray(reportResult.notes) && reportResult.notes.length > 0 && (
              <div className="mt-2 space-y-0.5">
                {reportResult.notes.map((note: string) => (
                  <p key={note} className="text-[11px] text-slate-600">- {note}</p>
                ))}
              </div>
            )}
          </div>

          <div className="px-4 py-3 border-b border-slate-100 grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
            <div><span className="text-slate-500">Cost Centres:</span> <span className="font-semibold">{formatValue(reportResult?.totals?.cost_centre_count)}</span></div>
            <div><span className="text-slate-500">Dr:</span> <span className="font-semibold">{formatValue(reportResult?.totals?.dr_amount, "dr_amount")}</span></div>
            <div><span className="text-slate-500">Cr:</span> <span className="font-semibold">{formatValue(reportResult?.totals?.cr_amount, "cr_amount")}</span></div>
            <div><span className="text-slate-500">Net:</span> <span className="font-semibold">{formatValue(reportResult?.totals?.net_amount, "net_amount")}</span></div>
            <div><span className="text-slate-500">Lines:</span> <span className="font-semibold">{formatValue(reportResult?.totals?.line_count)}</span></div>
            <div><span className="text-slate-500">Vouchers:</span> <span className="font-semibold">{formatValue(reportResult?.totals?.voucher_count)}</span></div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  {(reportResult.columns || []).map((col: any) => (
                    <th key={col.key} className={`px-3 py-2 font-semibold ${String(col.key || "").includes("amount") || String(col.key || "").includes("count") ? "text-right" : "text-left"}`}>
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(reportResult.rows || []).length === 0 && (
                  <tr>
                    <td colSpan={(reportResult.columns || []).length || 1} className="px-3 py-8 text-center text-slate-400">No rows generated for this report.</td>
                  </tr>
                )}
                {(reportResult.rows || []).map((row: any, idx: number) => (
                  <tr key={`${reportResult.report_type}-${idx}`} className="border-b border-slate-100">
                    {(reportResult.columns || []).map((col: any) => {
                      const right = String(col.key || "").includes("amount") || String(col.key || "").includes("count");
                      return (
                        <td key={col.key} className={`px-3 py-2.5 ${right ? "text-right text-slate-700" : "text-left text-slate-700"}`}>
                          {formatValue(row?.[col.key], col.key)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-800">Import Audit Trail</h2>
          <p className="text-[11px] text-slate-500">Latest 10 fetch/import runs</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-3 py-2 font-semibold">Run Time</th>
                <th className="text-left px-3 py-2 font-semibold">Triggered By</th>
                <th className="text-right px-3 py-2 font-semibold">Added</th>
                <th className="text-right px-3 py-2 font-semibold">Updated</th>
                <th className="text-right px-3 py-2 font-semibold">Removed</th>
                <th className="text-right px-3 py-2 font-semibold">Matched Kept</th>
                <th className="text-right px-3 py-2 font-semibold">Selected Rows</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                </tr>
              )}
              {!loading && auditRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-400">No import audit rows found.</td>
                </tr>
              )}
              {!loading && auditRows.map((row) => (
                <tr key={row.id} className="border-b border-slate-100">
                  <td className="px-3 py-2.5 text-slate-700">{formatDateTime(row.created_at)}</td>
                  <td className="px-3 py-2.5 text-slate-600">{row.triggered_by_username || "-"}</td>
                  <td className="px-3 py-2.5 text-right text-emerald-700">{row.imported_count || 0}</td>
                  <td className="px-3 py-2.5 text-right text-amber-700">{row.updated_count || 0}</td>
                  <td className="px-3 py-2.5 text-right text-rose-700">{row.removed_count || 0}</td>
                  <td className="px-3 py-2.5 text-right text-slate-700">{row.matched_kept_count || 0}</td>
                  <td className="px-3 py-2.5 text-right text-slate-700">{row.selected_rows_count || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
