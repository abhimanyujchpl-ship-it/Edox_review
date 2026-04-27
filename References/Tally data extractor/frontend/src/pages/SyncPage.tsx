import { useEffect, useMemo, useState, Fragment } from 'react';
import api from '../lib/api';
import { formatDateTime } from '../lib/utils';
import { RefreshCw, Play, CheckCircle, XCircle, Clock, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { useToast } from '../contexts/ToastContext';

type RunningSync = {
  id: number;
  company_id: number;
  records_processed: number;
  status: string;
  branch_name?: string | null;
  company_display_name?: string | null;
};

type CompanyStats = {
  total_vouchers: number;
  running_sync: RunningSync | null;
  running_syncs?: RunningSync[];
  scope?: 'company' | 'entity';
  company_count?: number;
};

type BranchHealthRow = {
  company_id: number;
  branch_name?: string | null;
  branch_code?: string | null;
  company_display_name?: string | null;
  is_primary_reporting_source?: boolean;
  total_vouchers: number;
  has_running_sync: boolean;
  last_sync?: any;
  running_sync?: any;
  inter_branch_balance: number;
  inter_branch_ledgers: number;
};

type EntityHealth = {
  anchor_company_id: number;
  reporting_entity_name: string;
  company_count: number;
  branches: BranchHealthRow[];
  summary: {
    total_vouchers: number;
    running_branches: number;
    failed_last_sync_branches: number;
    inter_branch_net: number;
    inter_branch_abs_sum: number;
    inter_branch_ledgers: number;
  };
  inter_branch_check: {
    status: 'ok' | 'warning' | 'not_configured';
    tolerance: number;
    net_balance: number;
    message: string;
  };
};

export default function SyncPage() {
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);
  const [syncFromDate, setSyncFromDate] = useState('');
  const [syncToDate, setSyncToDate] = useState('');
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<'all' | number>('all');
  const [companyStats, setCompanyStats] = useState<CompanyStats | null>(null);
  const [entityHealth, setEntityHealth] = useState<EntityHealth | null>(null);

  const { companies, selectedCompanyId, selectedCompany, selectedReportingEntity, refreshCompanies } = useCompany();
  const toast = useToast();

  const isMultiBranchEntity = (selectedReportingEntity?.company_count || 0) > 1;

  const branchOptions = useMemo(() => {
    if (!selectedReportingEntity) return [];
    return selectedReportingEntity.members.map((member) => ({
      id: Number(member.id),
      label: member.branch_name || member.display_name || member.tally_company_name || `Branch ${member.id}`,
      code: member.branch_code || '',
    }));
  }, [selectedReportingEntity]);

  useEffect(() => {
    if (!isMultiBranchEntity) {
      setSelectedBranch(selectedCompanyId || 'all');
      return;
    }
    setSelectedBranch('all');
  }, [isMultiBranchEntity, selectedCompanyId, selectedReportingEntity?.id]);

  const activeCompanyId = useMemo(() => {
    if (!selectedCompanyId) return null;
    if (!isMultiBranchEntity) return selectedCompanyId;
    if (selectedBranch === 'all') return selectedCompanyId;
    return Number(selectedBranch);
  }, [isMultiBranchEntity, selectedBranch, selectedCompanyId]);

  const scope: 'company' | 'entity' = isMultiBranchEntity && selectedBranch === 'all' ? 'entity' : 'company';

  const load = (silent = false) => {
    if (!selectedCompanyId) {
      setHistory([]);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);

    const params: Record<string, any> = { limit: 30, company_id: selectedCompanyId, scope };
    if (scope === 'company' && activeCompanyId) {
      params.company_id = activeCompanyId;
    }

    api
      .get('/sync/history', { params })
      .then((h) => setHistory(h.data || []))
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  const loadStats = () => {
    if (!activeCompanyId) return;
    api
      .get(`/sync/company-stats/${activeCompanyId}`, { params: { scope } })
      .then((r) => setCompanyStats(r.data))
      .catch(() => {});
  };

  const loadEntityHealth = () => {
    if (!selectedCompanyId || !isMultiBranchEntity) {
      setEntityHealth(null);
      return;
    }
    api
      .get(`/sync/entity-health/${selectedCompanyId}`)
      .then((r) => setEntityHealth(r.data))
      .catch(() => setEntityHealth(null));
  };

  useEffect(() => {
    load();
    loadStats();
    loadEntityHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId, selectedBranch, scope]);

  useEffect(() => {
    const hasRunning = history.some((s) => s.status === 'running' || s.status === 'queued');
    if (!hasRunning) return;
    const timer = setInterval(() => {
      load(true);
      loadStats();
      loadEntityHealth();
    }, 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, selectedCompanyId, selectedBranch, scope]);

  useEffect(() => {
    const onFocus = () => {
      refreshCompanies();
      load();
      loadStats();
      loadEntityHealth();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshCompanies();
        load();
        loadStats();
        loadEntityHealth();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId, selectedBranch, scope]);

  const triggerSync = async (type: string, module?: string) => {
    if (!selectedCompanyId) return;
    setTriggering(true);
    try {
      if (scope === 'entity') {
        await api.post('/sync/trigger-entity', {
          anchor_company_id: selectedCompanyId,
          sync_type: type,
          module: module || null,
          date_from: syncFromDate || null,
          date_to: syncToDate || null,
        });
      } else {
        if (!activeCompanyId) return;
        await api.post('/sync/trigger', {
          company_id: activeCompanyId,
          sync_type: type,
          module: module || null,
          date_from: syncFromDate || null,
          date_to: syncToDate || null,
        });
      }
      setTimeout(() => {
        load();
        loadStats();
      }, 2000);
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Sync trigger failed');
    } finally {
      setTriggering(false);
    }
  };

  const testConnection = async () => {
    if (!activeCompanyId) return;
    setTestResult(null);
    try {
      const r = await api.post('/sync/test-connection', null, { params: { company_id: activeCompanyId } });
      setTestResult(r.data);
    } catch (e: any) {
      setTestResult({ connected: false, error: e.response?.data?.detail || 'Test failed' });
    }
  };

  const statusIcon: Record<string, any> = {
    success: <CheckCircle className="w-4 h-4 text-success" />,
    failed: <XCircle className="w-4 h-4 text-danger" />,
    partial: <AlertTriangle className="w-4 h-4 text-warning" />,
    running: <RefreshCw className="w-4 h-4 text-primary-500 animate-spin" />,
    queued: <Clock className="w-4 h-4 text-slate-400" />,
  };

  const selectedBranchLabel = useMemo(() => {
    if (!isMultiBranchEntity) return selectedCompany?.display_name || selectedCompany?.tally_company_name || '';
    if (selectedBranch === 'all') return 'All branches';
    const branch = branchOptions.find((b) => b.id === Number(selectedBranch));
    return branch?.label || `Branch #${selectedBranch}`;
  }, [branchOptions, isMultiBranchEntity, selectedBranch, selectedCompany]);

  const formatMoney = (value: number) => {
    const num = Number(value || 0);
    return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const interBranchBadgeClass = useMemo(() => {
    const status = entityHealth?.inter_branch_check?.status;
    if (status === 'ok') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (status === 'warning') return 'bg-red-50 text-red-700 border-red-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }, [entityHealth?.inter_branch_check?.status]);

  const syncStatusPill = (status?: string) => {
    if (!status) return <span className="text-slate-400">Never</span>;
    const palette =
      status === 'success'
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : status === 'failed'
        ? 'bg-red-50 text-red-700 border-red-200'
        : status === 'partial'
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : status === 'running'
        ? 'bg-blue-50 text-blue-700 border-blue-200'
        : 'bg-slate-100 text-slate-700 border-slate-200';
    return <span className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-semibold ${palette}`}>{status}</span>;
  };

  return (
    <div className="space-y-4 max-w-5xl">
      <h1 className="text-xl font-bold text-slate-900">Sync Management</h1>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap gap-3 items-end">
          {isMultiBranchEntity && (
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Branch</label>
              <select
                value={selectedBranch === 'all' ? 'all' : String(selectedBranch)}
                onChange={(e) => setSelectedBranch(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 min-w-[220px]"
              >
                <option value="all">All branches</option>
                {branchOptions.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.label}
                    {branch.code ? ` (${branch.code})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            onClick={testConnection}
            disabled={!activeCompanyId}
            className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
          >
            Test Connection
          </button>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={syncFromDate}
              onChange={(e) => setSyncFromDate(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={syncToDate}
              onChange={(e) => setSyncToDate(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <button
            onClick={() => triggerSync('manual', 'masters')}
            disabled={triggering || !selectedCompanyId}
            className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" /> Sync Masters
          </button>
          <button
            onClick={() => triggerSync('manual', 'vouchers')}
            disabled={triggering || !selectedCompanyId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" /> Sync Vouchers
          </button>
          <button
            onClick={() => triggerSync('manual', 'all')}
            disabled={triggering || !selectedCompanyId}
            className="h-9 px-4 rounded-lg bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" /> Full Sync
          </button>
        </div>

        {selectedCompany && (
          <div className="mt-2 flex flex-wrap items-center gap-4">
            <p className="text-[11px] text-slate-500">
              Entity: <span className="font-medium text-slate-700">{selectedReportingEntity?.name || selectedCompany.display_name || selectedCompany.tally_company_name}</span>
            </p>
            <p className="text-[11px] text-slate-500">
              Scope: <span className="font-medium text-slate-700 capitalize">{scope}</span>
              {isMultiBranchEntity ? ` (${selectedBranchLabel})` : ''}
            </p>
            {companyStats && (
              <p className="text-[11px] text-slate-500">
                Vouchers in DB: <span className="font-semibold text-slate-700">{companyStats.total_vouchers.toLocaleString()}</span>
              </p>
            )}
            {companyStats?.running_sync && (() => {
              const rs = companyStats.running_sync!;
              const voucherLabel = rs.records_processed > 0 ? `${rs.records_processed.toLocaleString()} vouchers synced` : 'fetching from Tally…';
              const label = rs.branch_name || rs.company_display_name || '';
              return (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[11px] text-blue-700 font-medium">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                  Syncing{label ? ` (${label})` : ''}: {voucherLabel}
                </span>
              );
            })()}
          </div>
        )}

        {testResult && (
          <div className={`mt-3 p-3 rounded-lg text-xs ${testResult.connected ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
            {testResult.connected ? (
              <>
                <strong>Connected!</strong> Ledgers found: {testResult.ledgers_found ?? 'N/A'}
                {testResult.company_loaded === false ? ' (check Tally company name in settings)' : ''}
              </>
            ) : (
              <>
                <strong>Connection failed:</strong> {testResult.error}
              </>
            )}
          </div>
        )}
      </div>

      {isMultiBranchEntity && entityHealth && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">Branch Health</h3>
            <button onClick={loadEntityHealth} className="text-xs text-slate-400 hover:text-primary-600 transition flex items-center gap-1">
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>

          <div className="p-4 space-y-3">
            <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium ${interBranchBadgeClass}`}>
              <span>Inter-branch Check:</span>
              <span className="font-bold uppercase">{entityHealth.inter_branch_check.status.replace('_', ' ')}</span>
              <span>| Net: {formatMoney(entityHealth.inter_branch_check.net_balance)}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              {entityHealth.inter_branch_check.message} (Tolerance: {entityHealth.inter_branch_check.tolerance})
            </p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500">Branches</p>
                <p className="text-sm font-semibold text-slate-800">{entityHealth.company_count}</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500">Total Vouchers</p>
                <p className="text-sm font-semibold text-slate-800">{entityHealth.summary.total_vouchers.toLocaleString()}</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500">Running Branches</p>
                <p className="text-sm font-semibold text-slate-800">{entityHealth.summary.running_branches}</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500">Last Sync Issues</p>
                <p className="text-sm font-semibold text-slate-800">{entityHealth.summary.failed_last_sync_branches}</p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border-t border-slate-100">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50">
                  <th className="text-left py-2 px-3 font-semibold text-slate-500">Branch</th>
                  <th className="text-left py-2 px-3 font-semibold text-slate-500">Code</th>
                  <th className="text-right py-2 px-3 font-semibold text-slate-500">Vouchers</th>
                  <th className="text-right py-2 px-3 font-semibold text-slate-500">Inter-branch Bal</th>
                  <th className="text-left py-2 px-3 font-semibold text-slate-500">Last Sync</th>
                  <th className="text-left py-2 px-3 font-semibold text-slate-500">Updated</th>
                </tr>
              </thead>
              <tbody>
                {entityHealth.branches.map((row) => (
                  <tr key={`bh-${row.company_id}`} className="border-b border-slate-50">
                    <td className="py-2 px-3 text-slate-700">
                      <span className="font-medium">{row.branch_name || row.company_display_name || `Branch #${row.company_id}`}</span>
                      {row.is_primary_reporting_source && (
                        <span className="ml-2 inline-flex px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px]">
                          Primary
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-slate-500">{row.branch_code || '—'}</td>
                    <td className="py-2 px-3 text-right text-slate-700">{row.total_vouchers.toLocaleString()}</td>
                    <td className="py-2 px-3 text-right text-slate-700">{formatMoney(row.inter_branch_balance)}</td>
                    <td className="py-2 px-3">{syncStatusPill(row.running_sync?.status || row.last_sync?.status)}</td>
                    <td className="py-2 px-3 text-slate-500">
                      {row.running_sync?.started_at
                        ? formatDateTime(row.running_sync.started_at)
                        : row.last_sync?.finished_at
                        ? formatDateTime(row.last_sync.finished_at)
                        : row.last_sync?.started_at
                        ? formatDateTime(row.last_sync.started_at)
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">Sync History</h3>
          <button onClick={() => load()} className="text-xs text-slate-400 hover:text-primary-600 transition flex items-center gap-1">
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50">
                <th className="text-left py-2 px-3 font-semibold text-slate-500">ID</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Company</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Type</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Module</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Date Range</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Status</th>
                <th className="text-right py-2 px-3 font-semibold text-slate-500">Vouchers</th>
                <th className="text-right py-2 px-3 font-semibold text-slate-500">Total</th>
                <th className="text-right py-2 px-3 font-semibold text-slate-500">Errors</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Started</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">By</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={11} className="text-center py-8 text-slate-400">
                    Loading...
                  </td>
                </tr>
              ) : history.length === 0 ? (
                <tr>
                  <td colSpan={11} className="text-center py-8 text-slate-400">
                    No sync runs yet
                  </td>
                </tr>
              ) : (
                history.map((s) => {
                  const hasError = !!s.error_summary;
                  const isExpanded = expandedRunId === s.id;
                  const isRunning = s.status === 'running' || s.status === 'queued';
                  const companyLabel =
                    s.branch_name || s.company_display_name || companies.find((c) => c.id === s.company_id)?.display_name || s.company_id;
                  return (
                    <Fragment key={s.id}>
                      <tr
                        onClick={() => hasError && setExpandedRunId(isExpanded ? null : s.id)}
                        className={`border-b border-slate-50 hover:bg-slate-50/50 ${hasError ? 'cursor-pointer' : ''}`}
                      >
                        <td className="py-2 px-3">#{s.id}</td>
                        <td className="py-2 px-3 text-slate-700">{companyLabel}</td>
                        <td className="py-2 px-3 capitalize">{s.sync_type}</td>
                        <td className="py-2 px-3">{s.module || 'all'}</td>
                        <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{s.date_from && s.date_to ? `${s.date_from} – ${s.date_to}` : '—'}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1">
                            {statusIcon[s.status] || s.status}
                            {hasError &&
                              (isExpanded ? <ChevronDown className="w-3 h-3 text-slate-400" /> : <ChevronRight className="w-3 h-3 text-slate-400" />)}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right">
                          {isRunning && s.records_processed > 0 ? (
                            <span className="text-blue-600 font-medium">{s.records_processed.toLocaleString()} ↑</span>
                          ) : (
                            s.records_processed.toLocaleString()
                          )}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-500">{s.total_records > 0 ? s.total_records : '—'}</td>
                        <td className="py-2 px-3 text-right">{s.records_failed > 0 ? <span className="text-danger">{s.records_failed}</span> : '0'}</td>
                        <td className="py-2 px-3 text-slate-500">{formatDateTime(s.started_at)}</td>
                        <td className="py-2 px-3 text-slate-500">{s.triggered_by || '-'}</td>
                      </tr>
                      {isExpanded && hasError && (
                        <tr key={`${s.id}-detail`} className="border-b border-red-100 bg-red-50">
                          <td colSpan={11} className="py-2 px-6">
                            <p className="text-[11px] font-semibold text-red-700 mb-0.5">Error Details</p>
                            <pre className="text-[11px] text-red-800 whitespace-pre-wrap font-mono">{s.error_summary}</pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
