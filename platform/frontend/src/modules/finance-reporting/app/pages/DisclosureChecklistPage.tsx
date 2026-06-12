// @ts-nocheck
import { useState, useEffect, useCallback } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { Plus, CheckCircle, Circle, ChevronDown, ChevronRight, Shield } from 'lucide-react';
import { useFinancialBasisContext } from '../lib/financialBasis';

export default function DisclosureChecklistPage() {
  const { selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const [checklists, setChecklists] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedChecklist, setSelectedChecklist] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [showCreate, setShowCreate] = useState(false);

  const fetchChecklists = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const { data } = await api.get('/disclosures/checklists', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      setChecklists(data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId, financialBasis]);

  const fetchSummary = useCallback(async () => {
    if (!selectedCompanyId) return;
    try {
      const { data } = await api.get('/disclosures/summary', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      setSummary(data);
    } catch (e) { console.error(e); }
  }, [selectedCompanyId, financialBasis]);

  useEffect(() => { fetchChecklists(); fetchSummary(); }, [fetchChecklists, fetchSummary]);

  const loadChecklist = async (id: number) => {
    try {
      const { data } = await api.get(`/disclosures/checklists/${id}`);
      setSelectedChecklist(data);
    } catch (e) { console.error(e); }
  };

  const updateItem = async (itemId: number, status: string) => {
    try {
      await api.put(`/disclosures/items/${itemId}`, { status });
      if (selectedChecklist) loadChecklist(selectedChecklist.id);
      fetchSummary();
    } catch (e) { console.error(e); }
  };

  const createChecklist = async (name: string, type: string) => {
    try {
      await api.post('/disclosures/checklists', {
        company_id: selectedCompanyId,
        financial_basis: financialBasis,
        name,
        checklist_type: type,
      });
      fetchChecklists();
      fetchSummary();
      setShowCreate(false);
    } catch (e) { console.error(e); }
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Disclosure Checklist</h1>
          <p className="text-xs text-slate-500">Ind AS / AS / Companies Act compliance tracking</p>
        </div>
        <button onClick={() => setShowCreate(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700">
          <Plus className="w-3.5 h-3.5" /> New Checklist
        </button>
      </div>

      {/* Summary */}
      {summary && (
        <div className="grid grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">Total Items</p>
            <p className="text-xl font-bold text-slate-800">{summary.total_items}</p>
          </div>
          <div className="bg-green-50 rounded-xl border border-green-200 p-3">
            <p className="text-xs text-green-600">Completed</p>
            <p className="text-xl font-bold text-green-700">{summary.completed_items}</p>
          </div>
          <div className="bg-amber-50 rounded-xl border border-amber-200 p-3">
            <p className="text-xs text-amber-600">Pending</p>
            <p className="text-xl font-bold text-amber-700">{summary.pending_items}</p>
          </div>
          <div className="bg-blue-50 rounded-xl border border-blue-200 p-3">
            <p className="text-xs text-blue-600">Progress</p>
            <p className="text-xl font-bold text-blue-700">{summary.overall_progress}%</p>
          </div>
        </div>
      )}

      {/* Checklists */}
      {selectedChecklist ? (
        <ChecklistDetail checklist={selectedChecklist} onBack={() => { setSelectedChecklist(null); fetchChecklists(); }} onUpdateItem={updateItem} />
      ) : (
        <div className="grid gap-3">
          {loading ? (
            <div className="text-center py-8 text-slate-400 text-sm">Loading...</div>
          ) : checklists.length === 0 ? (
            <div className="text-center py-8 text-slate-400 text-sm">No checklists yet. Create one to get started.</div>
          ) : checklists.map(c => (
            <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-300 transition cursor-pointer" onClick={() => loadChecklist(c.id)}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Shield className={`w-5 h-5 ${c.progress_pct >= 80 ? 'text-green-500' : c.progress_pct >= 50 ? 'text-amber-500' : 'text-slate-400'}`} />
                  <div>
                    <h3 className="text-sm font-medium text-slate-800">{c.name}</h3>
                    <p className="text-xs text-slate-500">
                      {c.checklist_type === 'ind_as' ? 'Ind AS' : c.checklist_type === 'as' ? 'AS' : 'Companies Act'}
                      {' \u2022 '}{c.completed_items}/{c.total_items} completed
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-20 h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${c.progress_pct >= 80 ? 'bg-green-500' : c.progress_pct >= 50 ? 'bg-amber-500' : 'bg-red-400'}`} style={{ width: `${c.progress_pct}%` }} />
                  </div>
                  <span className="text-xs font-medium text-slate-500 w-12 text-right">{c.progress_pct}%</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Modal */}
      {showCreate && <CreateChecklistModal onClose={() => setShowCreate(false)} onCreate={createChecklist} />}
    </div>
  );
}

function ChecklistDetail({ checklist, onBack, onUpdateItem }: { checklist: any; onBack: () => void; onUpdateItem: (id: number, status: string) => void; }) {
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set(Object.keys(checklist.sections || {})));

  const toggleSection = (sec: string) => {
    setExpandedSections(prev => { const next = new Set(prev); next.has(sec) ? next.delete(sec) : next.add(sec); return next; });
  };

  const statusIcon = (status: string) => {
    switch (status) {
      case 'completed': return <CheckCircle className="w-4 h-4 text-green-500" />;
      case 'reviewed': return <CheckCircle className="w-4 h-4 text-blue-500" />;
      case 'not_applicable': return <Circle className="w-4 h-4 text-slate-300" />;
      default: return <Circle className="w-4 h-4 text-amber-400" />;
    }
  };

  const nextStatus = (current: string): string => {
    const cycle = ['pending', 'completed', 'reviewed', 'not_applicable'];
    const idx = cycle.indexOf(current);
    return cycle[(idx + 1) % cycle.length];
  };

  return (
    <div className="space-y-3">
      <button onClick={onBack} className="text-xs text-teal-600 hover:text-teal-700 flex items-center gap-1">{'\u2190'} Back to checklists</button>
      <div className="bg-white rounded-xl border border-slate-200">
        <div className="p-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-800">{checklist.name}</h2>
          <p className="text-xs text-slate-500">{checklist.completed_items}/{checklist.total_items} items completed</p>
        </div>
        <div className="divide-y divide-slate-100">
          {Object.entries(checklist.sections || {}).map(([section, items]: [string, any]) => (
            <div key={section}>
              <button onClick={() => toggleSection(section)} className="flex items-center justify-between w-full px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                <span>{section} ({(items as any[]).length})</span>
                {expandedSections.has(section) ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
              {expandedSections.has(section) && (
                <div className="divide-y divide-slate-50">
                  {(items as any[]).map((item: any) => (
                    <div key={item.id} className="flex items-start gap-3 px-4 py-2.5 pl-8 hover:bg-slate-50/50">
                      <button onClick={() => onUpdateItem(item.id, nextStatus(item.status))} className="mt-0.5 flex-shrink-0">
                        {statusIcon(item.status)}
                      </button>
                      <div className="flex-1 min-w-0">
                        <p className={`text-xs ${item.status === 'completed' || item.status === 'reviewed' ? 'text-slate-400 line-through' : 'text-slate-700'}`}>
                          {item.requirement}
                        </p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {item.reference}
                          {item.is_mandatory && <span className="ml-1 text-red-400">{'\u2022'} Mandatory</span>}
                        </p>
                      </div>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded flex-shrink-0 ${
                        item.status === 'completed' ? 'bg-green-50 text-green-600' :
                        item.status === 'reviewed' ? 'bg-blue-50 text-blue-600' :
                        item.status === 'not_applicable' ? 'bg-slate-100 text-slate-500' :
                        'bg-amber-50 text-amber-600'
                      }`}>
                        {item.status.replace('_', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function CreateChecklistModal({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, type: string) => void; }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('ind_as');

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md mx-4" onClick={e => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-800">Create Disclosure Checklist</h2>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Name</label>
            <input type="text" value={name} onChange={e => setName(e.target.value)} className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5" placeholder="e.g. FY 2024-25 Ind AS Checklist" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Standard</label>
            <select value={type} onChange={e => setType(e.target.value)} className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5">
              <option value="ind_as">Ind AS</option>
              <option value="as">AS (Accounting Standards)</option>
              <option value="companies_act">Companies Act 2013</option>
            </select>
          </div>
        </div>
        <div className="px-6 py-3 border-t border-slate-200 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Cancel</button>
          <button onClick={() => name && onCreate(name, type)} className="px-4 py-1.5 text-xs font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700">Create</button>
        </div>
      </div>
    </div>
  );
}

