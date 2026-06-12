// @ts-nocheck
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2, Pencil, Check, X, RefreshCw, FilePlus2, Columns3 } from 'lucide-react';
import PeriodSelector from '../components/PeriodSelector';
import { useAnnexures, useNotes, type Annexure, type FinancialStandard } from '../hooks/useFinancials';
import { useFinancialBasisContext } from '../lib/financialBasis';

interface AnnexuresPageProps {
  standard?: FinancialStandard;
  externalPeriodId?: number | null;
  onExternalPeriodChange?: (id: number | null) => void;
  showPeriodSelector?: boolean;
  refreshSignal?: number;
}

export default function AnnexuresPage({
  standard = 'schedule_iii',
  externalPeriodId,
  onExternalPeriodChange,
  showPeriodSelector = true,
  refreshSignal,
}: AnnexuresPageProps) {
  const { financialBasis } = useFinancialBasisContext();
  const [localPeriodId, setLocalPeriodId] = useState<number | null>(null);
  const isExternallyControlled = externalPeriodId !== undefined;
  const periodId = isExternallyControlled ? (externalPeriodId ?? null) : localPeriodId;
  const setPeriodId = isExternallyControlled
    ? (onExternalPeriodChange ?? (() => {}))
    : setLocalPeriodId;
  const { annexures, loading, updateAnnexure, addAnnexure, deleteAnnexure, refetch } = useAnnexures(periodId);
  const { notes } = useNotes(periodId, standard);

  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNoteId, setEditNoteId] = useState<number | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newNoteId, setNewNoteId] = useState<string>('');

  /* Column management */
  const [addingColId, setAddingColId] = useState<number | null>(null);
  const [newColKey, setNewColKey] = useState('');
  const [newColLabel, setNewColLabel] = useState('');

  /* Row management */
  const [addingRowId, setAddingRowId] = useState<number | null>(null);
  const [newRowValues, setNewRowValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (refreshSignal == null || !periodId) return;
    refetch();
  }, [refreshSignal, periodId, refetch]);

  const toggle = (id: number) =>
    setExpanded(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });

  const startEdit = (a: Annexure) => {
    setEditingId(a.id);
    setEditTitle(a.title);
    setEditNoteId(a.note_id);
  };

  const saveEdit = async () => {
    if (editingId == null) return;
    await updateAnnexure(editingId, { title: editTitle, note_id: editNoteId });
    setEditingId(null);
  };

  const handleAdd = async () => {
    if (!periodId || !newTitle.trim()) return;
    await addAnnexure({
      period_id: periodId,
      title: newTitle.trim(),
      note_id: newNoteId ? parseInt(newNoteId, 10) : undefined,
      columns: [{ key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount (\u20B9)' }],
      rows: [],
      display_order: annexures.length * 10 + 10,
    });
    setNewTitle(''); setNewNoteId(''); setShowAdd(false);
  };

  /* â”€â”€ Column helpers â”€â”€ */
  const addColumn = async (annexure: Annexure) => {
    if (!newColKey.trim() || !newColLabel.trim()) return;
    const cols = [...(annexure.columns || []), { key: newColKey.trim().toLowerCase().replace(/\s+/g, '_'), label: newColLabel.trim() }];
    await updateAnnexure(annexure.id, { columns: cols });
    setNewColKey(''); setNewColLabel(''); setAddingColId(null);
  };

  const deleteColumn = async (annexure: Annexure, colIdx: number) => {
    const cols = (annexure.columns || []).filter((_, i) => i !== colIdx);
    const key = annexure.columns?.[colIdx]?.key;
    const rows = (annexure.rows || []).map(row => {
      const r = { ...row };
      if (key) delete r[key];
      return r;
    });
    await updateAnnexure(annexure.id, { columns: cols, rows });
  };

  /* â”€â”€ Row helpers â”€â”€ */
  const addRow = async (annexure: Annexure) => {
    const row: Record<string, unknown> = {};
    (annexure.columns || []).forEach(c => { row[c.key] = newRowValues[c.key] || ''; });
    const rows = [...(annexure.rows || []), row];
    await updateAnnexure(annexure.id, { rows });
    setNewRowValues({}); setAddingRowId(null);
  };

  const deleteRow = async (annexure: Annexure, rowIdx: number) => {
    const rows = (annexure.rows || []).filter((_, i) => i !== rowIdx);
    await updateAnnexure(annexure.id, { rows });
  };

  const updateCell = async (annexure: Annexure, rowIdx: number, colKey: string, value: string) => {
    const rows = [...(annexure.rows || [])];
    rows[rowIdx] = { ...rows[rowIdx], [colKey]: value };
    await updateAnnexure(annexure.id, { rows });
  };

  const linkedNote = (noteId: number | null) => {
    if (!noteId) return null;
    return notes.find(n => n.id === noteId);
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div>
        <h1 className="text-lg font-bold text-slate-800">Annexures</h1>
        <p className="text-xs text-slate-500">Ledger annexures & supporting schedules to Notes</p>
      </div>

      {showPeriodSelector && (
        <PeriodSelector
          periodId={periodId}
          onSelect={setPeriodId}
          onComputed={refetch}
          standard={standard}
          financialBasis={financialBasis}
        />
      )}

      {periodId && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center">
                <FilePlus2 className="w-4 h-4 text-white" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-800">Annexures & Schedules</h2>
                <p className="text-[11px] text-slate-400">{annexures.length} annexures</p>
              </div>
            </div>
            <button
              onClick={() => setShowAdd(!showAdd)}
              className="h-7 px-3 flex items-center gap-1.5 rounded-lg text-[11px] font-medium bg-teal-50 text-teal-700 hover:bg-teal-100 transition"
            >
              <Plus className="w-3 h-3" /> Add Annexure
            </button>
          </div>

          {/* Add form */}
          {showAdd && (
            <div className="px-6 py-3 border-b border-slate-100 bg-teal-50/30 flex items-end gap-3 flex-wrap">
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Title</label>
                <input
                  type="text" value={newTitle} onChange={e => setNewTitle(e.target.value)}
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] bg-white w-56"
                  placeholder="e.g. Fixed Assets Schedule"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Linked Note (optional)</label>
                <select
                  value={newNoteId} onChange={e => setNewNoteId(e.target.value)}
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] bg-white w-48"
                >
                  <option value="">\u2014 None \u2014</option>
                  {notes.map(n => <option key={n.id} value={n.id}>Note {n.note_number}: {n.title}</option>)}
                </select>
              </div>
              <button onClick={handleAdd} className="h-7 px-3 rounded-md text-[11px] font-semibold bg-teal-600 text-white hover:bg-teal-700">
                Create
              </button>
              <button onClick={() => setShowAdd(false)} className="h-7 px-3 rounded-md text-[11px] text-slate-500 hover:bg-slate-100">
                Cancel
              </button>
            </div>
          )}

          {/* Annexure list */}
          {loading ? (
            <div className="flex items-center justify-center py-16 gap-2 text-sm text-slate-400">
              <RefreshCw className="w-4 h-4 animate-spin" /> Loading annexures{'\u2026'}
            </div>
          ) : annexures.length === 0 ? (
            <div className="text-center py-16">
              <p className="text-sm text-slate-400">No annexures yet.</p>
              <p className="text-xs text-slate-300 mt-1">Create an annexure to start building supporting schedules.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {annexures.map(annex => {
                const isOpen = expanded.has(annex.id);
                const isEditing = editingId === annex.id;
                const cols = annex.columns || [];
                const rows = annex.rows || [];
                const linked = linkedNote(annex.note_id);
                return (
                  <div key={annex.id}>
                    {/* Annexure header */}
                    <div
                      className="flex items-center gap-3 px-6 py-3 cursor-pointer hover:bg-slate-50/70 transition"
                      onClick={() => toggle(annex.id)}
                    >
                      {isOpen ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                      {isEditing ? (
                        <input
                          value={editTitle}
                          onChange={e => setEditTitle(e.target.value)}
                          onClick={e => e.stopPropagation()}
                          className="h-7 px-2 rounded border border-teal-300 text-xs bg-white flex-1"
                        />
                      ) : (
                        <span className="text-sm font-medium text-slate-700 flex-1">{annex.title}</span>
                      )}
                      {linked && (
                        <span className="px-2 py-0.5 rounded text-[9px] font-semibold bg-amber-50 text-amber-700">
                          Note {linked.note_number}
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400">{cols.length} cols Â· {rows.length} rows</span>
                      <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                        {isEditing ? (
                          <>
                            <button onClick={saveEdit} className="p-1 rounded-md bg-teal-100 text-teal-700 hover:bg-teal-200">
                              <Check className="w-3 h-3" />
                            </button>
                            <button onClick={() => setEditingId(null)} className="p-1 rounded-md bg-slate-100 text-slate-500 hover:bg-slate-200">
                              <X className="w-3 h-3" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button onClick={() => startEdit(annex)} className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-teal-600">
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button onClick={() => { if (confirm('Delete this annexure?')) deleteAnnexure(annex.id); }} className="p-1 rounded-md hover:bg-red-50 text-slate-400 hover:text-red-500">
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Annexure body */}
                    {isOpen && (
                      <div className="px-6 pb-4 pl-12">
                        {/* Column management toolbar */}
                        <div className="flex items-center gap-2 mb-3">
                          <Columns3 className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Columns:</span>
                          {cols.map((col, ci) => (
                            <span key={ci} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-[10px] text-slate-600">
                              {col.label}
                              <button onClick={() => deleteColumn(annex, ci)} className="text-slate-400 hover:text-red-500">
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          ))}
                          {addingColId === annex.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                value={newColLabel} onChange={e => { setNewColLabel(e.target.value); setNewColKey(e.target.value); }}
                                className="h-5 px-1.5 rounded border border-slate-200 text-[10px] bg-white w-24"
                                placeholder="Column name"
                              />
                              <button onClick={() => addColumn(annex)} className="h-5 px-1.5 rounded text-[9px] bg-teal-600 text-white">Add</button>
                              <button onClick={() => setAddingColId(null)} className="h-5 px-1.5 rounded text-[9px] text-slate-500 hover:bg-slate-100">Ã—</button>
                            </div>
                          ) : (
                            <button
                              onClick={() => { setAddingColId(annex.id); setNewColKey(''); setNewColLabel(''); }}
                              className="text-[10px] text-teal-600 hover:text-teal-800 font-medium"
                            >
                              + Column
                            </button>
                          )}
                        </div>

                        {/* Data table */}
                        {cols.length > 0 && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b-2 border-slate-200 bg-slate-50">
                                  <th className="text-left py-2 px-2 text-[10px] font-bold text-slate-500 uppercase w-8">#</th>
                                  {cols.map((col, ci) => (
                                    <th key={ci} className="text-left py-2 px-3 text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                                      {col.label}
                                    </th>
                                  ))}
                                  <th className="w-10"></th>
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((row, ri) => (
                                  <tr key={ri} className="border-b border-slate-50 hover:bg-slate-50/50">
                                    <td className="py-1.5 px-2 text-[10px] text-slate-400">{ri + 1}</td>
                                    {cols.map((col, ci) => (
                                      <td key={ci} className="py-1.5 px-3">
                                        <input
                                          defaultValue={String(row[col.key] ?? '')}
                                          onBlur={e => updateCell(annex, ri, col.key, e.target.value)}
                                          className="w-full h-6 px-1.5 rounded border border-transparent hover:border-slate-200 focus:border-teal-300 text-xs bg-transparent focus:bg-white focus:outline-none"
                                        />
                                      </td>
                                    ))}
                                    <td className="py-1.5 text-center">
                                      <button onClick={() => deleteRow(annex, ri)} className="p-0.5 rounded hover:bg-red-50 text-slate-400 hover:text-red-500">
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {/* Add row */}
                        {cols.length > 0 && (
                          addingRowId === annex.id ? (
                            <div className="flex items-end gap-2 mt-2 flex-wrap">
                              {cols.map((col, ci) => (
                                <div key={ci}>
                                  <label className="block text-[9px] font-bold text-slate-400 mb-0.5">{col.label}</label>
                                  <input
                                    value={newRowValues[col.key] || ''}
                                    onChange={e => setNewRowValues(prev => ({ ...prev, [col.key]: e.target.value }))}
                                    className="h-6 px-2 rounded border border-slate-200 text-[11px] bg-white w-28"
                                  />
                                </div>
                              ))}
                              <button onClick={() => addRow(annex)} className="h-6 px-2.5 rounded text-[10px] font-semibold bg-teal-600 text-white hover:bg-teal-700">Add</button>
                              <button onClick={() => setAddingRowId(null)} className="h-6 px-2.5 rounded text-[10px] text-slate-500 hover:bg-slate-100">Cancel</button>
                            </div>
                          ) : (
                            <button
                              onClick={() => { setAddingRowId(annex.id); setNewRowValues({}); }}
                              className="mt-2 flex items-center gap-1 text-[10px] font-medium text-teal-600 hover:text-teal-800"
                            >
                              <Plus className="w-3 h-3" /> Add Row
                            </button>
                          )
                        )}

                        {cols.length === 0 && (
                          <p className="text-xs text-slate-300 italic">Add columns above to start building the annexure table.</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

