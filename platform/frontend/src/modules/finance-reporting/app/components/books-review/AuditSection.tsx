// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { CheckCircle2, XCircle, AlertCircle, ChevronDown, ChevronRight } from 'lucide-react';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type AuditCheck = {
  category: string;
  title: string;
  status: string;
  observation: string;
  items?: any[];
};

const statusConfig: Record<string, { icon: any; cls: string; badge: string }> = {
  pass: { icon: CheckCircle2, cls: 'text-emerald-600', badge: 'bg-emerald-100 text-emerald-700' },
  fail: { icon: XCircle, cls: 'text-red-600', badge: 'bg-red-100 text-red-700' },
  warning: { icon: AlertCircle, cls: 'text-amber-600', badge: 'bg-amber-100 text-amber-700' },
};

export default function AuditSection() {
  const [data, setData] = useState<{ total_checks: number; passed: number; failed: number; warnings: number; checks: AuditCheck[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  useEffect(() => {
    api.get('/books-review/audit')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Running audit checks...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const toggleExpand = (i: number) => setExpanded(p => ({ ...p, [i]: !p[i] }));

  const exportColumns: ExportColumn<AuditCheck>[] = [
    { header: 'Status', value: r => r.status },
    { header: 'Category', value: r => r.category },
    { header: 'Title', value: r => r.title },
    { header: 'Observation', value: r => r.observation },
  ];

  const passRate = data.total_checks > 0 ? Math.round((data.passed / data.total_checks) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Checks', value: data.total_checks, cls: 'bg-slate-50 text-slate-700' },
          { label: 'Passed', value: data.passed, cls: 'bg-emerald-50 text-emerald-700' },
          { label: 'Failed', value: data.failed, cls: 'bg-red-50 text-red-700' },
          { label: 'Pass Rate', value: `${passRate}%`, cls: passRate >= 80 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700' },
        ].map(k => (
          <div key={k.label} className={`rounded-xl border border-slate-200 p-4 ${k.cls}`}>
            <p className="text-2xl font-bold">{k.value}</p>
            <p className="text-[10px] font-medium mt-0.5">{k.label}</p>
          </div>
        ))}
      </div>

      {/* Checks list */}
      <div className="space-y-2">
        {data.checks.map((check, i) => {
          const cfg = statusConfig[check.status] || statusConfig.warning;
          const Icon = cfg.icon;
          const isOpen = !!expanded[i];
          return (
            <div key={i} className="rounded-xl border border-slate-200 bg-white p-4">
              <button className="w-full text-left flex items-start gap-3" onClick={() => toggleExpand(i)}>
                <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${cfg.cls}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${cfg.badge}`}>{check.status}</span>
                    <span className="text-xs font-semibold text-slate-800">{check.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">{check.observation}</p>
                </div>
                {check.items && check.items.length > 0 && (isOpen ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />)}
              </button>
              {isOpen && check.items && check.items.length > 0 && (
                <div className="mt-3 ml-7 bg-slate-50 rounded-lg border border-slate-200 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100">
                      <tr>
                        <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Name</th>
                        <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                        <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Balance</th>
                        <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Txns</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {check.items.map((item, j) => (
                        <tr key={j} className="bg-white">
                          <td className="px-3 py-2 truncate max-w-[200px]">{item.name || item.ledger || '-'}</td>
                          <td className="px-3 py-2">{item.group || item.primary_group || '-'}</td>
                          <td className="px-3 py-2 text-right font-medium">{formatCurrency(item.closing_balance ?? item.balance ?? item.amount)}</td>
                          <td className="px-3 py-2 text-right">{item.txn_count ?? item.count ?? '-'}</td>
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

      {data.checks.length > 0 && (
        <ExportButtons
          onExportCsv={() => exportCsv('audit_readiness_report', exportColumns, data.checks)}
          onExportExcel={() => exportExcel('audit_readiness_report', exportColumns, data.checks)}
        />
      )}
    </div>
  );
}

