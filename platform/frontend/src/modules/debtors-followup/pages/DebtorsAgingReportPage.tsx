import { useEffect, useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";

import { debtorsFollowupApi } from "../api";

type AgingRow = {
  customer_id: number;
  customer_name: string;
  location?: string | null;
  sales_rep?: string | null;
  highest_aging_bucket?: string | null;
  max_aging_days?: number;
  bill_count?: number;
  total_outstanding?: number;
  is_excluded?: boolean;
};

type SummaryRow = {
  sales_rep?: string | null;
  location?: string | null;
  category?: string | null;
  aging_bucket?: string | null;
  customer_count?: number;
  bill_count?: number;
  total_outstanding?: number;
  overdue_followups?: number;
  promises_to_pay?: number;
  disputes?: number;
};

type SalesRep = { id: number; name: string };

type Filters = {
  include_excluded: boolean;
  location: string;
  customer_type: string;
  sales_rep_id: string;
  custom_tag_1: string;
  custom_tag_2: string;
};

const initialFilters: Filters = {
  include_excluded: false,
  location: "",
  customer_type: "",
  sales_rep_id: "",
  custom_tag_1: "",
  custom_tag_2: "",
};

function asNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function DebtorsAgingReportPage() {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [rows, setRows] = useState<AgingRow[]>([]);
  const [summaryRows, setSummaryRows] = useState<SummaryRow[]>([]);
  const [salesReps, setSalesReps] = useState<SalesRep[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [totalOutstanding, setTotalOutstanding] = useState(0);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const params = {
        include_excluded: filters.include_excluded,
        location: filters.location.trim() || undefined,
        customer_type: filters.customer_type.trim() || undefined,
        sales_rep_id: filters.sales_rep_id ? Number(filters.sales_rep_id) : undefined,
        custom_tag_1: filters.custom_tag_1.trim() || undefined,
        custom_tag_2: filters.custom_tag_2.trim() || undefined,
      };
      const [agingRes, repsRes, summaryRes] = await Promise.all([
        debtorsFollowupApi.getAgingReport(params),
        debtorsFollowupApi.listSalesReps(),
        debtorsFollowupApi.getFollowupSummary(),
      ]);
      setRows((agingRes.data?.rows || []) as AgingRow[]);
      setTotalOutstanding(asNumber(agingRes.data?.total_outstanding));
      setSalesReps((repsRes.data || []) as SalesRep[]);
      setSummaryRows((summaryRes.data?.rows || []) as SummaryRow[]);
    } catch (err: any) {
      setRows([]);
      setSummaryRows([]);
      setTotalOutstanding(0);
      setError(err?.response?.data?.detail || "Unable to load aging report.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const rowCount = rows.length;
  const excludedCount = useMemo(() => rows.filter((row) => Boolean(row.is_excluded)).length, [rows]);

  const onExport = async () => {
    setExporting(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.exportAging({
        include_excluded: filters.include_excluded,
        location: filters.location.trim() || undefined,
        customer_type: filters.customer_type.trim() || undefined,
        sales_rep_id: filters.sales_rep_id ? Number(filters.sales_rep_id) : undefined,
        custom_tag_1: filters.custom_tag_1.trim() || undefined,
        custom_tag_2: filters.custom_tag_2.trim() || undefined,
      });
      downloadBlob(response.data as Blob, "debtors_aging_report.csv");
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to export aging report.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Aging Report</h1>
          <p className="text-xs text-slate-500">Customer-wise outstanding split by dynamic aging buckets.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            onClick={onExport}
            disabled={exporting}
            className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? "Exporting..." : "Export CSV"}
          </button>
        </div>
      </div>

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div> : null}

      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <p className="text-xs font-semibold text-slate-700 mb-2">Filters</p>
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-2">
          <input
            value={filters.location}
            onChange={(event) => setFilters((prev) => ({ ...prev, location: event.target.value }))}
            placeholder="Location"
            className={inputClass}
          />
          <input
            value={filters.customer_type}
            onChange={(event) => setFilters((prev) => ({ ...prev, customer_type: event.target.value }))}
            placeholder="Customer Type"
            className={inputClass}
          />
          <select
            value={filters.sales_rep_id}
            onChange={(event) => setFilters((prev) => ({ ...prev, sales_rep_id: event.target.value }))}
            className={inputClass}
          >
            <option value="">All Sales Reps</option>
            {salesReps.map((rep) => (
              <option key={rep.id} value={rep.id}>
                {rep.name}
              </option>
            ))}
          </select>
          <input
            value={filters.custom_tag_1}
            onChange={(event) => setFilters((prev) => ({ ...prev, custom_tag_1: event.target.value }))}
            placeholder="Custom Tag 1"
            className={inputClass}
          />
          <input
            value={filters.custom_tag_2}
            onChange={(event) => setFilters((prev) => ({ ...prev, custom_tag_2: event.target.value }))}
            placeholder="Custom Tag 2"
            className={inputClass}
          />
          <label className="h-10 px-3 rounded-xl border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={filters.include_excluded}
              onChange={(event) => setFilters((prev) => ({ ...prev, include_excluded: event.target.checked }))}
            />
            Include Excluded
          </label>
        </div>
        <div className="pt-3">
          <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">
            Apply Filters
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard label="Total Outstanding" value={totalOutstanding.toLocaleString()} />
        <StatCard label="Customers" value={String(rowCount)} />
        <StatCard label="Excluded in Result" value={String(excludedCount)} />
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Aging Rows</p>
          <span className="text-[11px] text-slate-500">{rowCount} rows</span>
        </div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading aging report...</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No rows found for selected filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Location</th>
                  <th className="text-left px-3 py-2 font-semibold">Sales Rep</th>
                  <th className="text-left px-3 py-2 font-semibold">Aging Bucket</th>
                  <th className="text-left px-3 py-2 font-semibold">Max Aging</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.customer_id} className={`border-b border-slate-50 ${row.is_excluded ? "bg-amber-50/40" : "hover:bg-slate-50/60"}`}>
                    <td className="px-3 py-2 text-slate-800 font-medium">
                      {row.customer_name}
                      {row.is_excluded ? (
                        <span className="ml-2 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800">Excluded</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.location || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.sales_rep || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.highest_aging_bucket || "Unbucketed"}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.max_aging_days)} days</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold">{asNumber(row.total_outstanding).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100">
          <p className="text-xs font-semibold text-slate-700">Follow-up Summary</p>
        </div>
        {summaryRows.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">No follow-up summary available.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Sales Rep</th>
                  <th className="text-left px-3 py-2 font-semibold">Location</th>
                  <th className="text-left px-3 py-2 font-semibold">Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Aging Bucket</th>
                  <th className="text-left px-3 py-2 font-semibold">Customers</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                  <th className="text-left px-3 py-2 font-semibold">Overdue</th>
                </tr>
              </thead>
              <tbody>
                {summaryRows.map((row, index) => (
                  <tr key={`${row.sales_rep || "-"}-${row.location || "-"}-${index}`} className="border-b border-slate-50">
                    <td className="px-3 py-2 text-slate-700">{row.sales_rep || "Unassigned"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.location || "Unknown"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.category || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.aging_bucket || "Unbucketed"}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.customer_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.total_outstanding).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.overdue_followups).toLocaleString()}</td>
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

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-3">
      <p className="text-[11px] text-slate-500 uppercase tracking-wide">{label}</p>
      <p className="text-xl font-bold text-slate-900 mt-1">{value}</p>
    </div>
  );
}

const inputClass =
  "w-full h-10 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
