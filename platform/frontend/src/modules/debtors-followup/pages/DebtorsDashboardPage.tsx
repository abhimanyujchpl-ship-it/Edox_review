import { useEffect, useState } from "react";
import { CalendarDays, CircleDollarSign, Clock3, FileSpreadsheet, HandCoins, RefreshCw, ShieldAlert } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { debtorsFollowupApi } from "../api";

type DashboardPayload = {
  cards?: Record<string, number>;
  queue_preview?: Array<Record<string, any>>;
};

const CARD_META: Array<{ key: string; label: string; icon: typeof CircleDollarSign; color: string }> = [
  { key: "total_outstanding", label: "Total Outstanding", icon: CircleDollarSign, color: "from-emerald-500 to-teal-600" },
  { key: "open_customers", label: "Open Customers", icon: HandCoins, color: "from-blue-500 to-cyan-600" },
  { key: "overdue_followups", label: "Overdue Follow-ups", icon: ShieldAlert, color: "from-rose-500 to-orange-600" },
  { key: "due_today", label: "Due Today", icon: CalendarDays, color: "from-violet-500 to-indigo-600" },
  { key: "promises_to_pay", label: "Promises To Pay", icon: Clock3, color: "from-amber-500 to-orange-500" },
  { key: "disputes", label: "Disputes", icon: FileSpreadsheet, color: "from-slate-500 to-slate-700" },
  { key: "excluded_items", label: "Excluded Items", icon: ShieldAlert, color: "from-fuchsia-500 to-pink-600" },
];

function asNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function DebtorsDashboardPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<DashboardPayload>({});

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.getDashboard();
      setData(response.data || {});
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to load dashboard.");
      setData({});
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const cards = data.cards || {};
  const queueRows = data.queue_preview || [];

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Debtors Follow-up Dashboard</h1>
          <p className="text-xs text-slate-500">Receivables health, follow-up load, and collection pipeline.</p>
        </div>
        <button
          onClick={load}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {CARD_META.map((item) => (
          <div key={item.key} className="bg-white border border-slate-200 rounded-2xl p-3.5 hover:shadow-lg hover:shadow-slate-200/70 transition">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${item.color} text-white flex items-center justify-center shadow-lg`}>
                <item.icon className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xl font-extrabold text-slate-900 leading-tight">
                  {item.key === "total_outstanding" ? asNumber(cards[item.key]).toLocaleString() : asNumber(cards[item.key]).toLocaleString()}
                </p>
                <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">{item.label}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <p className="text-xs font-semibold text-slate-700 mb-2">Quick Actions</p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => navigate("/debtors-followup/upload")} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800">Upload Debtors File</button>
          <button onClick={() => navigate("/debtors-followup/followup-queue")} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">Open Follow-up Queue</button>
          <button onClick={() => navigate("/debtors-followup/aging-report")} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">View Aging Report</button>
          <button onClick={() => navigate("/debtors-followup/settings")} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">Configure Aging Buckets</button>
          <button onClick={() => navigate("/debtors-followup/settings")} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">Manage Categories</button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Queue Preview</p>
          <span className="text-[11px] text-slate-500">{queueRows.length} rows</span>
        </div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading dashboard data...</div>
        ) : queueRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No follow-up queue rows available.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Aging</th>
                  <th className="text-left px-3 py-2 font-semibold">Due Status</th>
                </tr>
              </thead>
              <tbody>
                {queueRows.map((row, index) => (
                  <tr key={`${row.customer_id || index}`} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-800 font-medium">{row.customer_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.total_outstanding).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(row.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{row.highest_bucket_name || "Unbucketed"}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {row.due_status || "UNSCHEDULED"}
                      </span>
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
