// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { AlertTriangle, AlertCircle, Info, ChevronDown, ChevronRight, Shield } from 'lucide-react';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type Flag = {
  category: string;
  severity: string;
  title: string;
  description: string;
  ledger?: string;
  value?: number;
  details?: any[];
};

const severityConfig: Record<string, { icon: any; bg: string; text: string; border: string; badge: string }> = {
  high: { icon: AlertTriangle, bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', badge: 'bg-red-100 text-red-700' },
  medium: { icon: AlertCircle, bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', badge: 'bg-amber-100 text-amber-700' },
  low: { icon: Info, bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200', badge: 'bg-blue-100 text-blue-700' },
};

export default function ExceptionsSection() {
  const [data, setData] = useState<{ total_flags: number; high: number; medium: number; low: number; flags: Flag[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  useEffect(() => {
    api.get('/books-review/exceptions')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  const toggleExpand = (i: number) => setExpanded(p => ({ ...p, [i]: !p[i] }));

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing data for exceptions...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const exportColumns: ExportColumn<Flag>[] = [
    { header: 'Severity', value: r => r.severity },
    { header: 'Category', value: r => r.category },
    { header: 'Title', value: r => r.title },
    { header: 'Description', value: r => r.description },
    { header: 'Ledger', value: r => r.ledger || '' },
    { header: 'Value', value: r => r.value ?? '' },
  ];

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Flags', value: data.total_flags, cls: 'text-slate-700 bg-slate-50' },
          { label: 'High Severity', value: data.high, cls: 'text-red-700 bg-red-50' },
          { label: 'Medium Severity', value: data.medium, cls: 'text-amber-700 bg-amber-50' },
          { label: 'Low Severity', value: data.low, cls: 'text-blue-700 bg-blue-50' },
        ].map(k => (
          <div key={k.label} className={`rounded-xl border border-slate-200 p-4 ${k.cls}`}>
            <p className="text-2xl font-bold">{k.value}</p>
            <p className="text-[10px] font-medium mt-0.5">{k.label}</p>
          </div>
        ))}
      </div>

      {data.total_flags === 0 && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 text-center">
          <Shield className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
          <p className="text-sm font-semibold text-emerald-700">No exceptions detected</p>
          <p className="text-xs text-emerald-600 mt-1">Your data looks clean across all checked patterns.</p>
        </div>
      )}

      {/* Flags list */}
      <div className="space-y-2">
        {data.flags.map((flag, i) => {
          const cfg = severityConfig[flag.severity] || severityConfig.low;
          const Icon = cfg.icon;
          const isOpen = !!expanded[i];
          return (
            <div key={i} className={`rounded-xl border p-4 ${cfg.bg} ${cfg.border}`}>
              <button className="w-full text-left flex items-start gap-3" onClick={() => toggleExpand(i)}>
                <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${cfg.text}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${cfg.badge}`}>{flag.severity}</span>
                    <span className="text-xs font-semibold text-slate-800">{flag.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">{flag.description}</p>
                </div>
                {flag.details && (isOpen ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />)}
              </button>
              {isOpen && flag.details && (
                <div className="mt-3 ml-7 bg-white rounded-lg border border-slate-200 overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Date</th>
                        <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Party</th>
                        <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Amount</th>
                        <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Type</th>
                        <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Count</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {flag.details.map((d, j) => (
                        <tr key={j}>
                          <td className="px-3 py-2">{d.date || '-'}</td>
                          <td className="px-3 py-2 truncate max-w-[160px]">{d.party || '-'}</td>
                          <td className="px-3 py-2 text-right font-medium">{formatCurrency(d.amount)}</td>
                          <td className="px-3 py-2">{d.type || '-'}</td>
                          <td className="px-3 py-2 text-right">{d.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {data.flags.length > 0 && (
        <ExportButtons
          onExportCsv={() => exportCsv('exceptions_report', exportColumns, data.flags)}
          onExportExcel={() => exportExcel('exceptions_report', exportColumns, data.flags)}
        />
      )}
    </div>
  );
}

