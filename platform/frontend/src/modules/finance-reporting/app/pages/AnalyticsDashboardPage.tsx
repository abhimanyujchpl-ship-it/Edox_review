// @ts-nocheck
import { useState, useEffect, useCallback } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { TrendingUp, TrendingDown, BarChart3, PieChart, LineChart, DollarSign, Percent, Activity, RefreshCw, Lightbulb } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';

export default function AnalyticsDashboardPage() {
  const { selectedCompanyId } = useCompany();
  const [kpis, setKpis] = useState<any>(null);
  const [trends, setTrends] = useState<any>(null);
  const [variance, setVariance] = useState<any>(null);
  const [insights, setInsights] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [, setError] = useState('');
  const [periodStart, setPeriodStart] = useState('2025-04-01');
  const [periodEnd, setPeriodEnd] = useState('2026-03-31');
  const [compStart, setCompStart] = useState('2024-04-01');
  const [compEnd, setCompEnd] = useState('2025-03-31');

  const fetchAll = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    setError('');
    try {
      const params = { company_id: selectedCompanyId };
      const results = await Promise.allSettled([
        api.get('/analytics/kpis', { params }),
        api.get('/analytics/trends', { params }),
        api.get('/analytics/variance', { params }),
        api.get('/analytics/insights', { params }),
      ]);
      if (results[0].status === 'fulfilled') setKpis(results[0].value.data);
      else setError(results[0].reason?.response?.data?.detail || 'Failed to load KPIs');
      if (results[1].status === 'fulfilled') setTrends(results[1].value.data);
      if (results[2].status === 'fulfilled') setVariance(results[2].value.data);
      if (results[3].status === 'fulfilled') setInsights(results[3].value.data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const kpiCards = kpis ? [
    { label: 'Revenue', value: kpis.revenue, prefix: '\u20B9', format: true, icon: DollarSign, color: 'text-blue-700 bg-blue-50' },
    { label: 'Gross Margin', value: kpis.gross_margin_pct, suffix: '%', icon: Percent, color: 'text-green-700 bg-green-50' },
    { label: 'EBITDA', value: kpis.ebitda, prefix: '\u20B9', format: true, icon: TrendingUp, color: 'text-violet-700 bg-violet-50' },
    { label: 'Net Margin', value: kpis.net_margin_pct, suffix: '%', icon: Activity, color: kpis.net_margin_pct >= 0 ? 'text-emerald-700 bg-emerald-50' : 'text-red-700 bg-red-50' },
    { label: 'Current Ratio', value: kpis.current_ratio, suffix: 'x', icon: BarChart3, color: 'text-cyan-700 bg-cyan-50' },
    { label: 'Working Capital', value: kpis.working_capital, prefix: '\u20B9', format: true, icon: LineChart, color: 'text-amber-700 bg-amber-50' },
    { label: 'ROE', value: kpis.roe_pct, suffix: '%', icon: PieChart, color: 'text-pink-700 bg-pink-50' },
    { label: 'Debt/Equity', value: kpis.debt_to_equity, suffix: 'x', icon: BarChart3, color: 'text-orange-700 bg-orange-50' },
  ] : [];

  const formatVal = (val: number | null, format?: boolean, prefix?: string, suffix?: string) => {
    if (val == null) return '\u2014';
    let s = '';
    if (prefix) s += prefix;
    if (format) s += new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(val);
    else s += typeof val === 'number' ? val.toFixed(2) : val;
    if (suffix) s += suffix;
    return s;
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Analytics & Insights</h1>
          <p className="text-xs text-slate-500">KPIs, trends, variance analysis and automated insights</p>
        </div>
        <button onClick={fetchAll} disabled={loading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Period Controls */}
      <div className="flex flex-wrap items-end gap-3 bg-white rounded-xl border border-slate-200 p-4">
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Current Period Start</label>
          <input type="date" value={periodStart} onChange={e => setPeriodStart(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Current Period End</label>
          <input type="date" value={periodEnd} onChange={e => setPeriodEnd(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Compare Start</label>
          <input type="date" value={compStart} onChange={e => setCompStart(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Compare End</label>
          <input type="date" value={compEnd} onChange={e => setCompEnd(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
      </div>

      {/* KPI Cards */}
      {kpis && (
        <div className="grid grid-cols-4 gap-3">
          {kpiCards.map((card, i) => {
            const Icon = card.icon;
            return (
              <div key={i} className={`rounded-xl border border-slate-200 p-3 ${card.color}`}>
                <div className="flex items-center gap-2">
                  <Icon className="w-4 h-4" />
                  <span className="text-xs font-medium opacity-70">{card.label}</span>
                </div>
                <p className="text-lg font-bold mt-1">{formatVal(card.value, card.format, card.prefix, card.suffix)}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* Trend Chart */}
      {trends?.months?.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-700 mb-3">Revenue & Expense Trends</h2>
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={trends.months}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => `\u20B9${(v / 100000).toFixed(0)}L`} />
              <Tooltip formatter={(val) => `\u20B9${Number(val ?? 0).toLocaleString('en-IN')}`} />
              <Area type="monotone" dataKey="revenue" stroke="#0d9488" fill="#0d948820" name="Revenue" />
              <Area type="monotone" dataKey="expenses" stroke="#ef4444" fill="#ef444420" name="Expenses" />
              <Area type="monotone" dataKey="profit" stroke="#8b5cf6" fill="#8b5cf620" name="Profit" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Variance Analysis */}
      {variance?.items?.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-700">Variance Analysis (YoY)</h2>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-4 py-2 font-medium text-slate-600">Item</th>
                <th className="text-right px-4 py-2 font-medium text-slate-600">Prior Period</th>
                <th className="text-right px-4 py-2 font-medium text-slate-600">Current Period</th>
                <th className="text-right px-4 py-2 font-medium text-slate-600">Variance</th>
                <th className="text-right px-4 py-2 font-medium text-slate-600">%</th>
              </tr>
            </thead>
            <tbody>
              {variance.items.slice(0, 15).map((item: any, i: number) => (
                <tr key={i} className="border-b border-slate-50 hover:bg-slate-50/50">
                  <td className="px-4 py-2 font-medium text-slate-700">{item.name}</td>
                  <td className="text-right px-4 py-2 text-slate-500">{'\u20B9'}{Number(item.period1_amount || 0).toLocaleString('en-IN')}</td>
                  <td className="text-right px-4 py-2 text-slate-700">{'\u20B9'}{Number(item.period2_amount || 0).toLocaleString('en-IN')}</td>
                  <td className={`text-right px-4 py-2 font-medium ${item.variance > 0 ? 'text-green-600' : item.variance < 0 ? 'text-red-600' : 'text-slate-500'}`}>
                    {item.variance > 0 ? '+' : ''}{'\u20B9'}{Number(item.variance || 0).toLocaleString('en-IN')}
                  </td>
                  <td className={`text-right px-4 py-2 ${item.variance_pct > 0 ? 'text-green-600' : item.variance_pct < 0 ? 'text-red-600' : 'text-slate-500'}`}>
                    {item.variance_pct != null ? `${item.variance_pct > 0 ? '+' : ''}${item.variance_pct.toFixed(1)}%` : '\u2014'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Auto-generated Insights */}
      {insights?.insights?.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Lightbulb className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-slate-700">Automated Insights</h2>
          </div>
          <div className="space-y-2">
            {insights.insights.map((insight: any, i: number) => (
              <div key={i} className={`flex items-start gap-2 p-3 rounded-lg ${
                insight.type === 'positive' ? 'bg-green-50' :
                insight.type === 'negative' ? 'bg-red-50' :
                'bg-blue-50'
              }`}>
                {insight.type === 'positive' ? <TrendingUp className="w-4 h-4 text-green-600 mt-0.5" /> :
                 insight.type === 'negative' ? <TrendingDown className="w-4 h-4 text-red-600 mt-0.5" /> :
                 <Activity className="w-4 h-4 text-blue-600 mt-0.5" />}
                <p className="text-xs text-slate-700">{insight.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

