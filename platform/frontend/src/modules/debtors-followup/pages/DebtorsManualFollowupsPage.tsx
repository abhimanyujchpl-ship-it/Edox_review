import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { debtorsFollowupApi } from "../api";

type ManualRow = {
  id: number;
  followup_date_time: string;
  customer: string;
  category?: string | null;
  remark?: string | null;
  source: string;
  created_by?: number | null;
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
};

function todayIso() {
  return new Date().toISOString().slice(0, 10);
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

export default function DebtorsManualFollowupsPage() {
  const navigate = useNavigate();
  const [manualRows, setManualRows] = useState<ManualRow[]>([]);
  const [dailyRows, setDailyRows] = useState<DailyRow[]>([]);
  const [dateFilter, setDateFilter] = useState(todayIso());
  const [loading, setLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const loadManual = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.getManualFollowups();
      setManualRows((response.data?.rows || []) as ManualRow[]);
    } catch (err: any) {
      setManualRows([]);
      setError(err?.response?.data?.detail || "Unable to load manual follow-ups.");
    } finally {
      setLoading(false);
    }
  };

  const loadDaily = async () => {
    setDailyLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.getDailyFollowups({ report_date: dateFilter });
      setDailyRows((response.data?.rows || []) as DailyRow[]);
    } catch (err: any) {
      setDailyRows([]);
      setError(err?.response?.data?.detail || "Unable to load daily follow-up list.");
    } finally {
      setDailyLoading(false);
    }
  };

  useEffect(() => {
    loadManual();
  }, []);

  useEffect(() => {
    loadDaily();
  }, [dateFilter]);

  const onExportDaily = async () => {
    setExporting(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.exportDailyFollowups({ report_date: dateFilter });
      downloadBlob(response.data as Blob, `debtors_daily_followups_${dateFilter}.csv`);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to export daily follow-ups.");
    } finally {
      setExporting(false);
    }
  };

  const onPrintDaily = () => {
    window.print();
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Manual Follow-ups</h1>
          <p className="text-xs text-slate-500">Track source=manual interactions and daily execution lists by sales rep.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadManual}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div> : null}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Daily Follow-up List</p>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateFilter}
              onChange={(event) => setDateFilter(event.target.value)}
              className="h-8 px-2 rounded-lg border border-slate-200 text-xs"
            />
            <button onClick={onPrintDaily} className="h-8 px-2.5 rounded-lg border border-slate-200 text-[11px] hover:bg-slate-50">
              Print
            </button>
            <button
              onClick={onExportDaily}
              disabled={exporting}
              className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-[11px] hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Download className="w-3 h-3" />
              {exporting ? "Exporting..." : "Export"}
            </button>
          </div>
        </div>
        {dailyLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading daily follow-up list...</div>
        ) : dailyRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No daily follow-ups for this date.</div>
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

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Manual Follow-up Log</p>
          <span className="text-[11px] text-slate-500">{manualRows.length} rows</span>
        </div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading manual follow-up log...</div>
        ) : manualRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No manual follow-up entries found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Date/Time</th>
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Remark</th>
                  <th className="text-left px-3 py-2 font-semibold">Source</th>
                </tr>
              </thead>
              <tbody>
                {manualRows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-700">{new Date(row.followup_date_time).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-800 font-medium">{row.customer || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.category || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.remark || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.source || "-"}</td>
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
