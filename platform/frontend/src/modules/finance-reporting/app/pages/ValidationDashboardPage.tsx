// @ts-nocheck
import { useState, useEffect, useCallback } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { AlertTriangle, Info, RefreshCw, Download, Shield, Activity } from 'lucide-react';

export default function ValidationDashboardPage() {
  const { selectedCompanyId } = useCompany();
  const [dashboard, setDashboard] = useState<any>(null);
  const [fullReport, setFullReport] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const runValidation = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const [dashRes, fullRes] = await Promise.all([
        api.get('/validation/dashboard', { params: { company_id: selectedCompanyId } }),
        api.get('/validation/run', { params: { company_id: selectedCompanyId } }),
      ]);
      setDashboard(dashRes.data);
      setFullReport(fullRes.data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId]);

  useEffect(() => { runValidation(); }, [runValidation]);

  const exportExcel = () => {
    if (!selectedCompanyId) return;
    window.open(`/api/export/validation/excel?company_id=${selectedCompanyId}`, '_blank');
  };

  const severityConfig: Record<string, { icon: any; color: string; bg: string }> = {
    critical: { icon: AlertTriangle, color: 'text-red-600', bg: 'bg-red-50 border-red-200' },
    warning: { icon: Info, color: 'text-amber-600', bg: 'bg-amber-50 border-amber-200' },
    info: { icon: Info, color: 'text-blue-600', bg: 'bg-blue-50 border-blue-200' },
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Validation & Exceptions</h1>
          <p className="text-xs text-slate-500">Auto-detect data quality issues and discrepancies</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={runValidation} disabled={loading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Run Checks
          </button>
          <button onClick={exportExcel} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
            <Download className="w-3.5 h-3.5" /> Export
          </button>
        </div>
      </div>

      {/* Health Score */}
      {dashboard && (
        <div className="grid grid-cols-5 gap-3">
          <div className={`rounded-xl border p-4 col-span-1 flex flex-col items-center justify-center ${
            dashboard.health_score >= 80 ? 'bg-green-50 border-green-200' :
            dashboard.health_score >= 50 ? 'bg-amber-50 border-amber-200' :
            'bg-red-50 border-red-200'
          }`}>
            <Activity className={`w-6 h-6 mb-1 ${
              dashboard.health_score >= 80 ? 'text-green-600' :
              dashboard.health_score >= 50 ? 'text-amber-600' :
              'text-red-600'
            }`} />
            <span className="text-2xl font-bold">{dashboard.health_score}</span>
            <span className="text-xs text-slate-500">Health Score</span>
          </div>
          {[
            { label: 'Total Exceptions', value: dashboard.total_exceptions, color: 'text-slate-800', bg: 'bg-white border-slate-200' },
            { label: 'Critical', value: dashboard.critical, color: 'text-red-600', bg: 'bg-red-50 border-red-200' },
            { label: 'Warnings', value: dashboard.warnings, color: 'text-amber-600', bg: 'bg-amber-50 border-amber-200' },
            { label: 'Info', value: dashboard.info, color: 'text-blue-600', bg: 'bg-blue-50 border-blue-200' },
          ].map((c, i) => (
            <div key={i} className={`rounded-xl border p-3 ${c.bg}`}>
              <p className="text-xs text-slate-500">{c.label}</p>
              <p className={`text-xl font-bold mt-1 ${c.color}`}>{c.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Category Summary */}
      {dashboard?.categories && Object.keys(dashboard.categories).length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-700">Exception Categories</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {Object.entries(dashboard.categories).map(([cat, info]: [string, any]) => {
              const cfg = severityConfig[info.severity] || severityConfig.info;
              const Icon = cfg.icon;
              return (
                <div key={cat} className="flex items-center justify-between px-4 py-2.5 hover:bg-slate-50 cursor-pointer" onClick={() => setShowDetails(!showDetails)}>
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${cfg.color}`} />
                    <span className="text-sm text-slate-700 capitalize">{cat.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${cfg.bg}`}>{info.count}</span>
                    <span className={`text-[10px] ${cfg.color}`}>{info.severity}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Detailed Exceptions */}
      {fullReport?.exceptions && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-700">Exception Details</h2>
          {Object.entries(fullReport.exceptions).map(([cat, items]: [string, any]) => (
            <div key={cat} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-700 capitalize">{cat.replace(/_/g, ' ')} ({items.length})</h3>
              </div>
              <div className="divide-y divide-slate-50">
                {items.slice(0, 20).map((exc: any, i: number) => {
                  const cfg = severityConfig[exc.severity] || severityConfig.info;
                  const Icon = cfg.icon;
                  return (
                    <div key={i} className="flex items-start gap-2 px-4 py-2">
                      <Icon className={`w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${cfg.color}`} />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs text-slate-700">{exc.description || exc.message || 'Validation exception'}</p>
                        {exc.details && typeof exc.details === 'object' && (
                          <p className="text-[10px] text-slate-400 mt-0.5 truncate">{JSON.stringify(exc.details)}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
                {items.length > 20 && (
                  <div className="px-4 py-2 text-xs text-slate-400 text-center">... and {items.length - 20} more</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && !dashboard && (
        <div className="text-center py-12 text-slate-400">
          <Shield className="w-8 h-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm">Select a company and run validation checks</p>
        </div>
      )}
    </div>
  );
}

