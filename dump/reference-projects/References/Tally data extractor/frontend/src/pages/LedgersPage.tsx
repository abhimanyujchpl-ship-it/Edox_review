import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatCurrency } from '../lib/utils';
import { Search, BookOpen, GitBranch } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';
import LedgerMappingTab from '../components/LedgerMappingTab';
import { useCompany } from '../contexts/CompanyContext';

type Tab = 'ledgers' | 'mapping';

export default function LedgersPage() {
  const { selectedCompanyId } = useCompany();
  const [activeTab, setActiveTab] = useState<Tab>('ledgers');
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [companies, setCompanies] = useState<any[]>([]);
  const [companyId, setCompanyId] = useState('');

  // Sync companyId with global context when it changes
  useEffect(() => {
    if (selectedCompanyId) setCompanyId(String(selectedCompanyId));
  }, [selectedCompanyId]);

  useEffect(() => { api.get('/companies').then(r => setCompanies(r.data)); }, []);

  const load = () => {
    setLoading(true);
    const params: any = { page: 1, page_size: 10000 };
    if (companyId) params.company_id = companyId;
    api.get('/reports/ledgers', { params }).then(r => setLedgers(r.data.items || r.data)).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = [...new Set(ledgers.map(l => l.primary_group).filter(Boolean))].sort();

  const filtered = ledgers.filter(l => {
    if (search && !l.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (groupFilter && l.primary_group !== groupFilter) return false;
    return true;
  });

  const totalOpening = filtered.reduce((sum, l) => sum + Number(l.opening_balance || 0), 0);
  const totalClosing = filtered.reduce((sum, l) => sum + Number(l.closing_balance || 0), 0);

  const exportBase = `ledgers_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Name', value: (l) => l.name || '' },
    { header: 'Parent', value: (l) => l.parent || '' },
    { header: 'Primary Group', value: (l) => l.primary_group || '' },
    { header: 'GSTIN', value: (l) => l.gstin || '' },
    { header: 'Opening Balance', value: (l) => l.opening_balance ?? 0 },
    { header: 'Closing Balance', value: (l) => l.closing_balance ?? 0 },
  ];

  const exportRows = [...filtered, {
    name: 'TOTAL',
    parent: '',
    primary_group: '',
    gstin: '',
    opening_balance: totalOpening,
    closing_balance: totalClosing,
  }];

  const exportAsCsv = () => exportCsv(exportBase, exportColumns, exportRows);
  const exportAsExcel = () => exportExcel(exportBase, exportColumns, exportRows);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Ledger Masters</h1>
      </div>

      {/* Tab bar */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        {([ 
          { key: 'ledgers', label: 'Ledger Masters', icon: BookOpen },
          { key: 'mapping', label: 'Financial Mapping',  icon: GitBranch },
        ] as { key: Tab; label: string; icon: React.ElementType }[]).map(tab => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition -mb-px ${
                activeTab === tab.key
                  ? 'border-teal-600 text-teal-700'
                  : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Financial Mapping tab */}
      {activeTab === 'mapping' && (
        <LedgerMappingTab periodId={null} />
      )}

      {/* Ledger Masters tab */}
      {activeTab === 'ledgers' && (<>
      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={companyId}
              onChange={e => setCompanyId(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[160px]"
            >
              <option value="">All Companies</option>
              {companies.map(c => <option key={c.id} value={c.id}>{c.display_name || c.tally_company_name || `Company #${c.id}`}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Group</label>
            <select
              value={groupFilter}
              onChange={e => setGroupFilter(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[140px]"
            >
              <option value="">All Groups</option>
              {groups.map(g => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search ledger name..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          </div>
          <button
            onClick={load}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
          >
            Refresh
          </button>
          <ExportButtons onExportCsv={exportAsCsv} onExportExcel={exportAsExcel} disabled={loading || filtered.length === 0} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100 flex justify-between items-center">
          <span className="text-[10px] text-slate-500 font-medium">{filtered.length} ledger(s)</span>
          <div className="flex items-center gap-4 text-[11px]">
            <span className="text-slate-500">Total Opening: <span className="font-semibold text-slate-800">{formatCurrency(totalOpening)}</span></span>
            <span className="text-slate-500">Total Closing: <span className="font-semibold text-slate-800">{formatCurrency(totalClosing)}</span></span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Parent</th>
                <th className="px-3 py-2.5 text-left font-semibold">Primary Group</th>
                <th className="px-3 py-2.5 text-left font-semibold">GSTIN</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Bal</th>
                <th className="px-3 py-2.5 text-right font-semibold">Closing Bal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No ledgers found</td></tr>
              ) : filtered.map(l => (
                <tr key={l.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{l.name}</td>
                  <td className="px-3 py-2.5">{l.parent || '-'}</td>
                  <td className="px-3 py-2.5">{l.primary_group || '-'}</td>
                  <td className="px-3 py-2.5 font-mono text-[10px]">{l.gstin || '-'}</td>
                  <td className="px-3 py-2.5 text-right">{l.opening_balance != null ? formatCurrency(l.opening_balance) : '-'}</td>
                  <td className="px-3 py-2.5 text-right font-medium">{l.closing_balance != null ? formatCurrency(l.closing_balance) : '-'}</td>
                </tr>
              ))}
            </tbody>
            {!loading && filtered.length > 0 && (
              <tfoot className="bg-slate-50 border-t border-slate-200">
                <tr>
                  <td colSpan={4} className="px-3 py-2.5 font-semibold text-slate-700">Total</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-800">{formatCurrency(totalOpening)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-800">{formatCurrency(totalClosing)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </>)}
    </div>
  );
}
