import { useEffect, useState } from "react";
import { Building2, Database, FileText, Package, RefreshCw } from "lucide-react";
import api from "../lib/api";
import { formatDateTime, formatNumber } from "../lib/utils";

type SyncRun = {
  id: number;
  sync_type: string;
  module: string | null;
  status: string;
  records_processed: number;
  records_failed: number;
  started_at: string | null;
  triggered_by: string | null;
};

type DashboardStats = {
  total_companies: number;
  active_companies: number;
  total_vouchers: number;
  total_ledgers: number;
  total_stock_items: number;
  last_sync: string | null;
  recent_syncs: SyncRun[];
  voucher_type_counts: Record<string, number>;
};

export default function DashboardPage() {
  const [data, setData] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<DashboardStats>("/reports/dashboard")
      .then((response) => setData(response.data))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="h-64 flex items-center justify-center text-slate-500">
        <RefreshCw className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (!data) {
    return <div className="text-sm text-slate-500">Failed to load dashboard.</div>;
  }

  const cards = [
    {
      title: "Total Vouchers",
      value: formatNumber(data.total_vouchers),
      icon: FileText,
      iconClass: "from-teal-500 to-emerald-600"
    },
    {
      title: "Ledgers",
      value: formatNumber(data.total_ledgers),
      icon: Database,
      iconClass: "from-violet-500 to-purple-600"
    },
    {
      title: "Stock Items",
      value: formatNumber(data.total_stock_items),
      icon: Package,
      iconClass: "from-amber-500 to-orange-600"
    },
    {
      title: "Companies",
      value: `${data.active_companies} / ${data.total_companies}`,
      icon: Building2,
      iconClass: "from-cyan-500 to-blue-600"
    }
  ];

  return (
    <div className="space-y-4 max-w-7xl">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Dashboard</h1>
        <p className="text-[11px] text-slate-500">
          Last sync: {data.last_sync ? formatDateTime(data.last_sync) : "Never"}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((card) => (
          <div
            key={card.title}
            className="bg-white rounded-xl border border-slate-200/80 p-3.5 hover:shadow-lg hover:shadow-slate-200/50 transition-all"
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl bg-gradient-to-br ${card.iconClass} flex items-center justify-center shadow-lg`}
              >
                <card.icon className="w-5 h-5 text-white" />
              </div>
              <div>
                <p className="text-xl font-extrabold text-slate-900 leading-tight">{card.value}</p>
                <p className="text-[10px] text-slate-500 font-medium">{card.title}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-700">Recent Sync Runs</h3>
          <span className="text-[10px] text-slate-500">{data.recent_syncs.length} run(s)</span>
        </div>

        {data.recent_syncs.length === 0 ? (
          <p className="text-[11px] text-slate-400 py-6 text-center">No sync runs yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-slate-50/80 text-[9px] uppercase tracking-wider text-slate-500">
                  <th className="text-left py-2 px-3 font-semibold">ID</th>
                  <th className="text-left py-2 px-3 font-semibold">Type</th>
                  <th className="text-left py-2 px-3 font-semibold">Module</th>
                  <th className="text-left py-2 px-3 font-semibold">Status</th>
                  <th className="text-right py-2 px-3 font-semibold">Records</th>
                  <th className="text-left py-2 px-3 font-semibold">Started</th>
                  <th className="text-left py-2 px-3 font-semibold">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {data.recent_syncs.map((sync) => (
                  <tr key={sync.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-2 px-3 text-slate-500 font-mono">#{sync.id}</td>
                    <td className="py-2 px-3 capitalize">{sync.sync_type}</td>
                    <td className="py-2 px-3 text-slate-500">{sync.module || "all"}</td>
                    <td className="py-2 px-3 capitalize">{sync.status}</td>
                    <td className="py-2 px-3 text-right font-medium">
                      {formatNumber(sync.records_processed)}
                      {sync.records_failed > 0 && (
                        <span className="text-red-500 ml-1">({formatNumber(sync.records_failed)})</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-slate-500">{formatDateTime(sync.started_at)}</td>
                    <td className="py-2 px-3 text-slate-500">{sync.triggered_by || "-"}</td>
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
