// @ts-nocheck
import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { Plus, Trash2, CheckCircle, RotateCcw, FileText, Upload } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useFinancialBasisContext } from '../lib/financialBasis';

function ModalPortal({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

export default function AdjustmentsPage() {
  const { selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedAdj, setSelectedAdj] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [importSummary, setImportSummary] = useState('');

  const fetchAdjustments = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const { data } = await api.get('/adjustments/list', {
        params: {
          company_id: selectedCompanyId,
          financial_basis: financialBasis,
          status: statusFilter || undefined,
        },
      });
      setAdjustments(data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId, statusFilter, financialBasis]);

  useEffect(() => { fetchAdjustments(); }, [fetchAdjustments]);

  const postAdj = async (id: number) => {
    try { await api.put(`/adjustments/${id}/post`); fetchAdjustments(); } catch (e) { console.error(e); }
  };
  const reverseAdj = async (id: number) => {
    try { await api.put(`/adjustments/${id}/reverse`); fetchAdjustments(); } catch (e) { console.error(e); }
  };
  const deleteAdj = async (id: number) => {
    if (!confirm('Delete this draft adjustment?')) return;
    try { await api.delete(`/adjustments/${id}`); fetchAdjustments(); } catch (e) { console.error(e); }
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Adjustment Entries</h1>
          <p className="text-xs text-slate-500">Non-destructive journal adjustments for financial reporting</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => selectedCompanyId && setShowImport(true)}
            disabled={!selectedCompanyId}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>
          <button
            onClick={() => selectedCompanyId && setShowCreate(true)}
            disabled={!selectedCompanyId}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" /> New Adjustment
          </button>
        </div>
      </div>

      {/* Status Filter */}
      <div className="flex items-center gap-2">
        {['', 'draft', 'posted', 'reversed'].map(s => (
          <button key={s} onClick={() => setStatusFilter(s)} className={`px-3 py-1 text-xs rounded-lg border ${statusFilter === s ? 'bg-teal-50 border-teal-300 text-teal-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {s || 'All'}
          </button>
        ))}
      </div>

      {importSummary && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
          <p className="text-xs text-emerald-700">{importSummary}</p>
          <button onClick={() => setImportSummary('')} className="text-[11px] font-medium text-emerald-700 hover:text-emerald-800">
            Dismiss
          </button>
        </div>
      )}

      {/* Adjustments List */}
      <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
        {loading ? (
          <div className="text-center py-8 text-slate-400 text-sm">Loading...</div>
        ) : adjustments.length === 0 ? (
          <div className="text-center py-8 text-slate-400 text-sm">No adjustments found</div>
        ) : adjustments.map((adj: any) => (
          <AdjustmentRow key={adj.id} adj={adj} onPost={postAdj} onReverse={reverseAdj} onDelete={deleteAdj} onSelect={setSelectedAdj} />
        ))}
      </div>

      {/* Import Modal */}
      {showImport && (
        <ImportAdjustmentsModal
          companyId={selectedCompanyId!}
          financialBasis={financialBasis}
          onClose={() => setShowImport(false)}
          onImported={(summary) => {
            setShowImport(false);
            setImportSummary(summary);
            fetchAdjustments();
          }}
        />
      )}

      {/* Create Modal */}
      {showCreate && (
        <CreateAdjustmentModal
          companyId={selectedCompanyId!}
          financialBasis={financialBasis}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); fetchAdjustments(); }}
        />
      )}

      {/* Detail Modal */}
      {selectedAdj && (
        <AdjustmentDetailModal adjId={selectedAdj.id} onClose={() => setSelectedAdj(null)} />
      )}
    </div>
  );
}

function AdjustmentRow({ adj, onPost, onReverse, onDelete, onSelect }: {
  adj: any; onPost: (id: number) => void; onReverse: (id: number) => void;
  onDelete: (id: number) => void; onSelect: (adj: any) => void;
}) {
  const statusColors: Record<string, string> = {
    draft: 'bg-amber-50 text-amber-700',
    posted: 'bg-green-50 text-green-700',
    reversed: 'bg-red-50 text-red-700',
  };

  return (
    <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
      <div className="flex items-center gap-3 cursor-pointer" onClick={() => onSelect(adj)}>
        <FileText className="w-4 h-4 text-slate-400" />
        <div>
          <div className="text-sm font-medium text-slate-700">{adj.entry_number}</div>
          <div className="text-xs text-slate-500">{adj.narration || 'No narration'} | {adj.entry_date}</div>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-sm font-medium text-slate-700">Rs. {Number(adj.total_amount || 0).toLocaleString('en-IN')}</span>
        <span className={`px-2 py-0.5 rounded text-[10px] font-medium ${statusColors[adj.status] || 'bg-slate-100 text-slate-600'}`}>
          {adj.status}
        </span>
        <div className="flex items-center gap-1">
          {adj.status === 'draft' && (
            <>
              <button onClick={() => onPost(adj.id)} title="Post" className="p-1 rounded hover:bg-green-50 text-green-600"><CheckCircle className="w-3.5 h-3.5" /></button>
              <button onClick={() => onDelete(adj.id)} title="Delete" className="p-1 rounded hover:bg-red-50 text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
            </>
          )}
          {adj.status === 'posted' && (
            <button onClick={() => onReverse(adj.id)} title="Reverse" className="p-1 rounded hover:bg-amber-50 text-amber-600"><RotateCcw className="w-3.5 h-3.5" /></button>
          )}
        </div>
      </div>
    </div>
  );
}

function ImportAdjustmentsModal({ companyId, financialBasis, onClose, onImported }: { companyId: number; financialBasis: string; onClose: () => void; onImported: (summary: string) => void; }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const downloadSample = () => {
    const sample = [
      'entry_ref,entry_date,narration,ledger_name,type,amount,line_narration,cost_centre',
      'YEAR_END_001,2026-03-31,Year-end provision,Provision for Expenses,Dr,50000,Provision booking,',
      'YEAR_END_001,2026-03-31,Year-end provision,Audit Fees Payable,Cr,50000,,',
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'adjustments_import_sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const submit = async () => {
    setError('');
    if (!selectedFile) {
      setError('Please select a .xlsx or .csv file to import.');
      return;
    }
    const formData = new FormData();
    formData.append('file', selectedFile);

    setSubmitting(true);
    try {
      const { data } = await api.post('/adjustments/import', formData, {
        params: { company_id: companyId, financial_basis: financialBasis },
      });
      const created = Number(data?.created || 0);
      const groups = Number(data?.groups_processed || 0);
      const rows = Number(data?.rows_processed || 0);
      const summary = `Imported ${created} adjustment ${created === 1 ? 'entry' : 'entries'} from ${groups} group${groups === 1 ? '' : 's'} (${rows} row${rows === 1 ? '' : 's'}).`;
      onImported(summary);
    } catch (e: any) {
      setError(e.response?.data?.detail || 'Failed to import adjustments.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[2000] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={onClose}>
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-auto" onClick={e => e.stopPropagation()}>
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-800">Import Adjustment Entries</h2>
            <p className="text-xs text-slate-500 mt-1">Upload a `.xlsx` or `.csv` file with journal lines grouped by `entry_ref`.</p>
          </div>
          <div className="p-6 space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-medium text-slate-700 mb-1">Required columns</p>
              <p className="text-[11px] text-slate-600">`entry_date`, `ledger_name`, and either `type + amount` or `dr_amount / cr_amount`.</p>
              <p className="text-[11px] text-slate-500 mt-1">Recommended: include `entry_ref` and `narration` so multiple entries import correctly.</p>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                Choose File
              </button>
              <button
                onClick={downloadSample}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                Download Sample CSV
              </button>
              <span className="text-xs text-slate-500 truncate">
                {selectedFile ? selectedFile.name : 'No file selected'}
              </span>
            </div>

            {error && <p className="text-xs text-red-600">{error}</p>}
          </div>
          <div className="px-6 py-3 border-t border-slate-200 flex justify-end gap-2">
            <button onClick={onClose} className="px-4 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Cancel</button>
            <button onClick={submit} disabled={submitting} className="px-4 py-1.5 text-xs font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-50">
              {submitting ? 'Importing...' : 'Import'}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}



function CreateAdjustmentModal({ companyId, financialBasis, onClose, onCreated }: { companyId: number; financialBasis: string; onClose: () => void; onCreated: () => void; }) {
  const [entryDate, setEntryDate] = useState(new Date().toISOString().split('T')[0]);
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState([
    { ledger_name: '', amount: 0, is_debit: true, narration: '' },
    { ledger_name: '', amount: 0, is_debit: false, narration: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [ledgers, setLedgers] = useState<Array<{ id: number; name: string; primary_group?: string | null }>>([]);
  const [loadingLedgers, setLoadingLedgers] = useState(false);

  useEffect(() => {
    let active = true;
    const loadLedgers = async () => {
      if (!companyId) return;
      setLoadingLedgers(true);
      try {
        const { data } = await api.get('/reports/ledgers', {
          params: { company_id: companyId, page: 1, page_size: 10000 },
        });
        const items = (data?.items || data || []) as Array<{ id: number; name: string; primary_group?: string | null }>;
        if (active) setLedgers(items);
      } catch {
        if (active) setLedgers([]);
      } finally {
        if (active) setLoadingLedgers(false);
      }
    };
    loadLedgers();
    return () => { active = false; };
  }, [companyId]);

  const addLine = () => setLines([...lines, { ledger_name: '', amount: 0, is_debit: true, narration: '' }]);

  const updateLine = (idx: number, field: string, value: any) => {
    const updated = [...lines];
    (updated[idx] as any)[field] = value;
    setLines(updated);
  };

  const removeLine = (idx: number) => {
    if (lines.length > 2) setLines(lines.filter((_, i) => i !== idx));
  };

  const submit = async () => {
    setError('');
    const ledgerByName = new Map(ledgers.map(l => [l.name.trim().toLowerCase(), l]));
    const sanitizedLines = lines.map((l) => {
      const ledgerName = String(l.ledger_name || '').trim();
      const matched = ledgerByName.get(ledgerName.toLowerCase());
      return {
        ledger_name: ledgerName,
        ledger_id: matched?.id,
        amount: Number(l.amount || 0),
        is_debit: Boolean(l.is_debit),
        narration: l.narration || '',
      };
    });

    if (sanitizedLines.length < 2) {
      setError('At least 2 journal lines are required.');
      return;
    }

    const invalidAmountLine = sanitizedLines.findIndex((l) => !Number.isFinite(l.amount) || l.amount <= 0);
    if (invalidAmountLine >= 0) {
      setError(`Line ${invalidAmountLine + 1}: amount must be greater than 0.`);
      return;
    }

    const missingLedgerLine = sanitizedLines.findIndex((l) => !l.ledger_name);
    if (missingLedgerLine >= 0) {
      setError(`Line ${missingLedgerLine + 1}: ledger is required.`);
      return;
    }

    const unknownLedgerLine = sanitizedLines.findIndex((l) => !l.ledger_id);
    if (unknownLedgerLine >= 0) {
      setError(`Line ${unknownLedgerLine + 1}: select a valid ledger from dropdown suggestions.`);
      return;
    }

    const totalDr = sanitizedLines.filter(l => l.is_debit).reduce((s, l) => s + Number(l.amount), 0);
    const totalCr = sanitizedLines.filter(l => !l.is_debit).reduce((s, l) => s + Number(l.amount), 0);
    if (Math.abs(totalDr - totalCr) > 0.01) {
      setError(`Debits (Rs. ${totalDr.toFixed(2)}) must equal credits (Rs. ${totalCr.toFixed(2)})`);
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/adjustments/create', {
        company_id: companyId,
        financial_basis: financialBasis,
        entry_date: entryDate,
        narration,
        lines: sanitizedLines,
      });
      onCreated();
    } catch (e: any) {
      setError(e.response?.data?.detail || 'Failed to create');
    }
    setSubmitting(false);
  };

  const totalDr = lines.filter(l => l.is_debit).reduce((s, l) => s + Number(l.amount), 0);
  const totalCr = lines.filter(l => !l.is_debit).reduce((s, l) => s + Number(l.amount), 0);

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[2000] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={onClose}>
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-auto" onClick={e => e.stopPropagation()}>
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-800">New Adjustment Entry</h2>
          </div>
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Date</label>
                <input type="date" value={entryDate} onChange={e => setEntryDate(e.target.value)} className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Narration</label>
                <input type="text" value={narration} onChange={e => setNarration(e.target.value)} className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5" placeholder="Description..." />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-600">Journal Lines</label>
                <div className="flex items-center gap-3">
                  {loadingLedgers ? (
                    <span className="text-[11px] text-slate-400">Loading ledgers...</span>
                  ) : (
                    <span className="text-[11px] text-slate-400">{ledgers.length} ledgers</span>
                  )}
                  <button onClick={addLine} className="text-xs text-teal-600 hover:text-teal-700 font-medium">+ Add Line</button>
                </div>
              </div>

              <div className="grid grid-cols-[1fr_120px_70px_28px] gap-2 px-1 text-[10px] uppercase tracking-wide text-slate-400 font-semibold">
                <span>Ledger</span>
                <span className="text-right">Amount</span>
                <span>Type</span>
                <span></span>
              </div>

              <datalist id="adjustment-ledger-options">
                {ledgers.map((l) => (
                  <option key={l.id} value={l.name}>{l.primary_group || ''}</option>
                ))}
              </datalist>

              {lines.map((line, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    list="adjustment-ledger-options"
                    value={line.ledger_name}
                    onChange={e => updateLine(idx, 'ledger_name', e.target.value)}
                    placeholder="Select ledger"
                    className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.amount || ''}
                    onChange={e => updateLine(idx, 'amount', e.target.value)}
                    placeholder="0.00"
                    className="w-28 text-xs border border-slate-200 rounded-lg px-2 py-1.5 text-right"
                  />
                  <select value={line.is_debit ? 'dr' : 'cr'} onChange={e => updateLine(idx, 'is_debit', e.target.value === 'dr')} className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 w-16">
                    <option value="dr">Dr</option>
                    <option value="cr">Cr</option>
                  </select>
                  {lines.length > 2 && (
                    <button onClick={() => removeLine(idx)} className="text-red-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                  )}
                </div>
              ))}

              <div className="flex justify-end gap-4 text-xs font-medium pt-2 border-t border-slate-100">
                <span className="text-blue-600">Dr: Rs. {totalDr.toLocaleString('en-IN')}</span>
                <span className="text-green-600">Cr: Rs. {totalCr.toLocaleString('en-IN')}</span>
                <span className={Math.abs(totalDr - totalCr) < 0.01 ? 'text-emerald-600' : 'text-red-600'}>
                  Diff: Rs. {Math.abs(totalDr - totalCr).toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            {error && <p className="text-xs text-red-600">{error}</p>}
          </div>
          <div className="px-6 py-3 border-t border-slate-200 flex justify-end gap-2">
            <button onClick={onClose} className="px-4 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Cancel</button>
            <button onClick={submit} disabled={submitting} className="px-4 py-1.5 text-xs font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-50">
              {submitting ? 'Creating...' : 'Create'}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

function AdjustmentDetailModal({ adjId, onClose }: { adjId: number; onClose: () => void; }) {
  const [detail, setDetail] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);

  useEffect(() => {
    api.get(`/adjustments/${adjId}`).then(r => setDetail(r.data)).catch(console.error);
    api.get(`/adjustments/${adjId}/logs`).then(r => setLogs(r.data)).catch(console.error);
  }, [adjId]);

  if (!detail) return null;

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[2000] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={onClose}>
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[80vh] overflow-auto" onClick={e => e.stopPropagation()}>
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-800">{detail.entry_number}</h2>
            <span className={`px-2 py-0.5 rounded text-xs font-medium ${detail.status === 'posted' ? 'bg-green-50 text-green-700' : detail.status === 'reversed' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
              {detail.status}
            </span>
          </div>
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div><span className="text-slate-500">Date:</span> <span className="font-medium">{detail.entry_date}</span></div>
              <div><span className="text-slate-500">Version:</span> <span className="font-medium">v{detail.version}</span></div>
              <div className="col-span-2"><span className="text-slate-500">Narration:</span> <span className="font-medium">{detail.narration || '\u2014'}</span></div>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="text-left py-1 font-medium text-slate-500">Ledger</th>
                  <th className="text-right py-1 font-medium text-slate-500">Debit</th>
                  <th className="text-right py-1 font-medium text-slate-500">Credit</th>
                </tr>
              </thead>
              <tbody>
                {(detail.lines || []).map((l: any, i: number) => (
                  <tr key={i} className="border-b border-slate-50">
                    <td className="py-1 text-slate-700">{l.ledger_name}</td>
                    <td className="text-right py-1 text-blue-600">{l.is_debit ? `Rs. ${Number(l.amount).toLocaleString('en-IN')}` : ''}</td>
                    <td className="text-right py-1 text-green-600">{!l.is_debit ? `Rs. ${Number(l.amount).toLocaleString('en-IN')}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {logs.length > 0 && (
              <div>
                <h3 className="text-xs font-medium text-slate-600 mb-2">Audit Trail</h3>
                <div className="space-y-1">
                  {logs.map((log: any) => (
                    <div key={log.id} className="flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-medium text-slate-600">{log.action}</span>
                      <span>by {log.performed_by || 'system'}</span>
                      <span>{log.created_at}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="px-6 py-3 border-t border-slate-200 flex justify-end">
            <button onClick={onClose} className="px-4 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Close</button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

