import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Download, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { debtorsFollowupApi } from "../api";

type CalendarRow = {
  date: string;
  followup_count: number;
  total_outstanding: number;
};

type DailyRow = {
  sales_rep?: string | null;
  customer_id: number;
  customer_name: string;
  outstanding: number;
  bill_count: number;
  highest_aging_bucket?: string | null;
  last_followup_category?: string | null;
  last_remark?: string | null;
  next_followup_date?: string | null;
};

type SalesRep = { id: number; name: string };

function toIsoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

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

export default function DebtorsCalendarPage() {
  const navigate = useNavigate();
  const today = new Date();
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);

  const [salesReps, setSalesReps] = useState<SalesRep[]>([]);
  const [rows, setRows] = useState<CalendarRow[]>([]);
  const [dailyRows, setDailyRows] = useState<DailyRow[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const [filters, setFilters] = useState({
    start_date: toIsoDate(monthStart),
    end_date: toIsoDate(monthEnd),
    sales_rep_id: "",
    location: "",
    customer_type: "",
    custom_tag_1: "",
    custom_tag_2: "",
    include_excluded: false,
  });

  const loadCalendar = async () => {
    setLoading(true);
    setError("");
    try {
      const params = {
        start_date: filters.start_date,
        end_date: filters.end_date,
        sales_rep_id: filters.sales_rep_id ? Number(filters.sales_rep_id) : undefined,
        location: filters.location.trim() || undefined,
        customer_type: filters.customer_type.trim() || undefined,
        custom_tag_1: filters.custom_tag_1.trim() || undefined,
        custom_tag_2: filters.custom_tag_2.trim() || undefined,
        include_excluded: filters.include_excluded,
      };
      const [calendarRes, repsRes] = await Promise.all([
        debtorsFollowupApi.getCalendar(params),
        debtorsFollowupApi.listSalesReps(),
      ]);
      const nextRows = (calendarRes.data?.rows || []) as CalendarRow[];
      setRows(nextRows);
      setSalesReps((repsRes.data || []) as SalesRep[]);
      if (!selectedDate && nextRows.length > 0) {
        setSelectedDate(nextRows[0].date);
      }
    } catch (err: any) {
      setRows([]);
      setError(err?.response?.data?.detail || "Unable to load calendar view.");
    } finally {
      setLoading(false);
    }
  };

  const loadDaily = async (targetDate: string) => {
    if (!targetDate) {
      setDailyRows([]);
      return;
    }
    setDailyLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.getDailyFollowups({
        report_date: targetDate,
        sales_rep_id: filters.sales_rep_id ? Number(filters.sales_rep_id) : undefined,
        location: filters.location.trim() || undefined,
        customer_type: filters.customer_type.trim() || undefined,
        custom_tag_1: filters.custom_tag_1.trim() || undefined,
        custom_tag_2: filters.custom_tag_2.trim() || undefined,
        include_excluded: filters.include_excluded,
      });
      setDailyRows((response.data?.rows || []) as DailyRow[]);
    } catch (err: any) {
      setDailyRows([]);
      setError(err?.response?.data?.detail || "Unable to load daily follow-ups.");
    } finally {
      setDailyLoading(false);
    }
  };

  useEffect(() => {
    loadCalendar();
  }, []);

  useEffect(() => {
    if (!selectedDate) return;
    loadDaily(selectedDate);
  }, [selectedDate, filters]);

  const maxFollowups = useMemo(() => Math.max(...rows.map((row) => asNumber(row.followup_count)), 1), [rows]);

  const onExportDaily = async () => {
    if (!selectedDate) return;
    setExporting(true);
    try {
      const response = await debtorsFollowupApi.exportDailyFollowups({
        report_date: selectedDate,
        sales_rep_id: filters.sales_rep_id ? Number(filters.sales_rep_id) : undefined,
        location: filters.location.trim() || undefined,
        customer_type: filters.customer_type.trim() || undefined,
        custom_tag_1: filters.custom_tag_1.trim() || undefined,
        custom_tag_2: filters.custom_tag_2.trim() || undefined,
        include_excluded: filters.include_excluded,
      });
      downloadBlob(response.data as Blob, `debtors_daily_followups_${selectedDate}.csv`);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to export daily follow-ups.");
    } finally {
      setExporting(false);
    }
  };

  const printDailyList = () => {
    window.print();
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Calendar View</h1>
          <p className="text-xs text-slate-500">Monthly follow-up scheduling view with date-wise workload intensity.</p>
        </div>
        <button
          onClick={loadCalendar}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div> : null}

      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
          <label className="text-xs text-slate-600">
            Start Date
            <input
              type="date"
              value={filters.start_date}
              onChange={(event) => setFilters((prev) => ({ ...prev, start_date: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600">
            End Date
            <input
              type="date"
              value={filters.end_date}
              onChange={(event) => setFilters((prev) => ({ ...prev, end_date: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600">
            Sales Rep
            <select
              value={filters.sales_rep_id}
              onChange={(event) => setFilters((prev) => ({ ...prev, sales_rep_id: event.target.value }))}
              className={inputClass}
            >
              <option value="">All</option>
              {salesReps.map((rep) => (
                <option key={rep.id} value={rep.id}>
                  {rep.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Location
            <input
              value={filters.location}
              onChange={(event) => setFilters((prev) => ({ ...prev, location: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600">
            Customer Type
            <input
              value={filters.customer_type}
              onChange={(event) => setFilters((prev) => ({ ...prev, customer_type: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600">
            Custom Tag 1
            <input
              value={filters.custom_tag_1}
              onChange={(event) => setFilters((prev) => ({ ...prev, custom_tag_1: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600">
            Custom Tag 2
            <input
              value={filters.custom_tag_2}
              onChange={(event) => setFilters((prev) => ({ ...prev, custom_tag_2: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600 flex items-end pb-2">
            <span className="inline-flex items-center gap-2 h-10 px-3 rounded-xl border border-slate-200">
              <input
                type="checkbox"
                checked={filters.include_excluded}
                onChange={(event) => setFilters((prev) => ({ ...prev, include_excluded: event.target.checked }))}
              />
              Include Excluded
            </span>
          </label>
        </div>
        <div className="pt-3">
          <button onClick={loadCalendar} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">
            Apply Filters
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Date Intensity</p>
          <span className="text-[11px] text-slate-500">{rows.length} dates</span>
        </div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading calendar...</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No scheduled follow-ups in the selected range.</div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 p-3">
            {rows.map((row) => {
              const ratio = Math.max(Math.min(asNumber(row.followup_count) / maxFollowups, 1), 0);
              const intensity = ratio > 0.75 ? "bg-rose-500 text-white" : ratio > 0.45 ? "bg-amber-400 text-slate-900" : "bg-emerald-200 text-slate-900";
              const isSelected = selectedDate === row.date;
              return (
                <button
                  key={row.date}
                  onClick={() => setSelectedDate(row.date)}
                  className={`rounded-xl border px-3 py-2 text-left transition ${isSelected ? "border-slate-900 shadow-md" : "border-slate-200 hover:border-slate-300"} ${intensity}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span className="text-[10px] font-semibold">{asNumber(row.followup_count)} follow-ups</span>
                  </div>
                  <p className="mt-2 text-xs font-bold">{new Date(row.date).toLocaleDateString()}</p>
                  <p className="text-[11px] mt-1">Value: {asNumber(row.total_outstanding).toLocaleString()}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Daily Follow-up List {selectedDate ? `(${new Date(selectedDate).toLocaleDateString()})` : ""}</p>
          <div className="flex items-center gap-2">
            <button
              onClick={printDailyList}
              className="h-8 px-2.5 rounded-lg border border-slate-200 text-[11px] hover:bg-slate-50"
            >
              Print
            </button>
            <button
              onClick={onExportDaily}
              disabled={!selectedDate || exporting}
              className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-[11px] hover:bg-slate-800 inline-flex items-center gap-1 disabled:opacity-60"
            >
              <Download className="w-3 h-3" />
              {exporting ? "Exporting..." : "Export"}
            </button>
          </div>
        </div>
        {dailyLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading daily follow-ups...</div>
        ) : dailyRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No customers scheduled for this date.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Sales Rep</th>
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Highest Aging</th>
                  <th className="text-left px-3 py-2 font-semibold">Last Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Last Remark</th>
                  <th className="text-left px-3 py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody>
                {dailyRows.map((row) => (
                  <tr key={row.customer_id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-700">{row.sales_rep || "Unassigned"}</td>
                    <td className="px-3 py-2 text-slate-800 font-medium">{row.customer_name}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.outstanding).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{row.highest_aging_bucket || "Unbucketed"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.last_followup_category || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.last_remark || "-"}</td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => navigate(`/debtors-followup/execution/${row.customer_id}`)}
                        className="h-7 px-2 rounded-md border border-slate-200 text-[11px] hover:bg-slate-50"
                      >
                        Mark Completed
                      </button>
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

const inputClass =
  "w-full h-10 mt-1 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
