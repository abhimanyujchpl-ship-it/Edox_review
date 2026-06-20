import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatNumber, formatDateTime } from '../lib/utils';
import {
  Building2, FileText, Database, Package, RefreshCw
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, CartesianGrid } from 'recharts';

interface Stats {
  total_companies: number; active_companies: number; total_vouchers: number;
  total_ledgers: number; total_stock_items: number; last_sync: string | null;
  recent_syncs: any[]; voucher_type_counts: Record<string, number>;
}

const COLORS = ['#0d9488', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899', '#3b82f6', '#10b981'];

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/reports/dashboard').then(r => setStats(r.data)).catch(() => setStats(null)).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center h-64"><RefreshCw className="w-5 h-5 animate-spin text-primary-500" /></div>;
  if (!stats) return <div className="text-center text-slate-500 py-20">Failed to load dashboard</div>;

  const kpis = [
    { label: 'Total Vouchers', value: formatNumber(stats.total_vouchers), icon: FileText, bg: 'bg-gradient-to-br from-teal-500 to-emerald-600', ring: 'ring-teal-200' },
    { label: 'Ledgers', value: formatNumber(stats.total_ledgers), icon: Database, bg: 'bg-gradient-to-br from-violet-500 to-purple-600', ring: 'ring-violet-200' },
    { label: 'Stock Items', value: formatNumber(stats.total_stock_items), icon: Package, bg: 'bg-gradient-to-br from-amber-500 to-orange-600', ring: 'ring-amber-200' },
    { label: 'Companies', value: `${stats.active_companies} / ${stats.total_companies}`, icon: Building2, bg: 'bg-gradient-to-br from-cyan-500 to-blue-600', ring: 'ring-cyan-200' },
  ];

  const chartData = Object.entries(stats.voucher_type_counts).map(([name, value]) => ({ name, value }));
  const statusBadge: Record<string, string> = {
    success: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    failed: 'bg-red-50 text-red-700 ring-1 ring-red-200',
    partial: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    running: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
    queued: 'bg-slate-100 text-slate-500',
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Dashboard</h1>
        <p className="text-[11px] text-slate-500">Last sync: {stats.last_sync ? formatDateTime(stats.last_sync) : 'Never'}</p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-slate-200/80 p-3.5 hover:shadow-lg hover:shadow-slate-200/50 transition-all group">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl ${k.bg} flex items-center justify-center shadow-lg ring-2 ${k.ring} group-hover:scale-105 transition-transform`}>
                <k.icon className="w-5 h-5 text-white" />
              </div>
              <div>
                <p className="text-xl font-extrabold text-slate-900 leading-tight">{k.value}</p>
                <p className="text-[10px] text-slate-500 font-medium">{k.label}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-5 gap-3">
        <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200/80 p-4">
          <h3 className="text-xs font-bold text-slate-700 mb-3">Vouchers by Type</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ left: -10, right: 10, top: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip contentStyle={{ fontSize: 11, borderRadius: 10, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} />
                <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                  {chartData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200/80 p-4">
          <h3 className="text-xs font-bold text-slate-700 mb-3">Distribution</h3>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={chartData} cx="50%" cy="50%" innerRadius={45} outerRadius={75} dataKey="value" paddingAngle={3} strokeWidth={2} stroke="#fff">
                  {chartData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={{ fontSize: 11, borderRadius: 10, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
            {chartData.map((d, i) => (
              <div key={d.name} className="flex items-center gap-1">
                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                <span className="text-[9px] text-slate-500">{d.name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Syncs */}
      <div className="bg-white rounded-xl border border-slate-200/80 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100">
          <h3 className="text-xs font-bold text-slate-700">Recent Sync Runs</h3>
        </div>
        {stats.recent_syncs.length === 0 ? (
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
                {stats.recent_syncs.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-2 px-3 text-slate-500 font-mono">#{s.id}</td>
                    <td className="py-2 px-3 capitalize">{s.sync_type}</td>
                    <td className="py-2 px-3 text-slate-500">{s.module || 'all'}</td>
                    <td className="py-2 px-3">
                      <span className={`inline-flex px-1.5 py-0.5 rounded-md text-[9px] font-bold capitalize ${statusBadge[s.status] || ''}`}>{s.status}</span>
                    </td>
                    <td className="py-2 px-3 text-right font-medium">{s.records_processed}{s.records_failed > 0 && <span className="text-red-500 ml-1">({s.records_failed})</span>}</td>
                    <td className="py-2 px-3 text-slate-500">{formatDateTime(s.started_at)}</td>
                    <td className="py-2 px-3 text-slate-500">{s.triggered_by || '—'}</td>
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
