// @ts-nocheck
import { useEffect, useMemo, useState } from 'react';
import { Check, Pencil, Plus, RefreshCw, StickyNote, Trash2, X } from 'lucide-react';
import PeriodSelector from '../components/PeriodSelector';
import { useNotes, type FinancialNote, type FinancialStandard } from '../hooks/useFinancials';
import { useFinancialBasisContext } from '../lib/financialBasis';

const POLICY_KEYWORDS = ['policy', 'policies', 'accounting policy', 'significant accounting'];

function isPolicyNote(note: FinancialNote): boolean {
  const hay = `${note.title} ${note.text_content ?? ''}`.toLowerCase();
  return POLICY_KEYWORDS.some((k) => hay.includes(k));
}

function getNextPolicyNumber(notes: FinancialNote[]): string {
  const nums = notes
    .map((n) => n.note_number)
    .map((value) => {
      const match = /pol[-\s]?(\d+)/i.exec(value);
      return match ? Number(match[1]) : 0;
    });
  const max = nums.length > 0 ? Math.max(...nums) : 0;
  return `POL-${max + 1}`;
}

interface SignificantAccountingPoliciesPageProps {
  standard?: FinancialStandard;
  externalPeriodId?: number | null;
  onExternalPeriodChange?: (id: number | null) => void;
  showPeriodSelector?: boolean;
  refreshSignal?: number;
}

export default function SignificantAccountingPoliciesPage({
  standard = 'schedule_iii',
  externalPeriodId,
  onExternalPeriodChange,
  showPeriodSelector = true,
  refreshSignal,
}: SignificantAccountingPoliciesPageProps) {
  const { financialBasis } = useFinancialBasisContext();
  const [localPeriodId, setLocalPeriodId] = useState<number | null>(null);
  const isExternallyControlled = externalPeriodId !== undefined;
  const periodId = isExternallyControlled ? (externalPeriodId ?? null) : localPeriodId;
  const setPeriodId = isExternallyControlled
    ? (onExternalPeriodChange ?? (() => {}))
    : setLocalPeriodId;
  const { notes, loading, updateNote, addNote, deleteNote, refetch } = useNotes(periodId, standard);

  const policies = useMemo(() => notes.filter(isPolicyNote), [notes]);

  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newText, setNewText] = useState('');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editText, setEditText] = useState('');

  useEffect(() => {
    if (refreshSignal == null || !periodId) return;
    refetch();
  }, [refreshSignal, periodId, refetch]);

  const startEdit = (note: FinancialNote) => {
    setEditingId(note.id);
    setEditTitle(note.title);
    setEditText(note.text_content || '');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditTitle('');
    setEditText('');
  };

  const saveEdit = async () => {
    if (editingId == null) return;
    await updateNote(editingId, { title: editTitle.trim(), text_content: editText, content_type: 'text' });
    cancelEdit();
  };

  const handleAdd = async () => {
    if (!periodId || !newTitle.trim()) return;
    await addNote({
      period_id: periodId,
      note_number: getNextPolicyNumber(notes),
      title: newTitle.trim(),
      content_type: 'text',
      text_content: newText.trim() || undefined,
      display_order: notes.length * 10 + 10,
    });
    setNewTitle('');
    setNewText('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div>
        <h1 className="text-lg font-bold text-slate-800">Significant Accounting Policies</h1>
        <p className="text-xs text-slate-500">Draft and maintain policy notes used in financial statement preparation</p>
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
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-teal-500 to-cyan-500 flex items-center justify-center">
                <StickyNote className="w-4 h-4 text-white" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-800">Policy Notes</h2>
                <p className="text-[11px] text-slate-400">{policies.length} policy notes</p>
              </div>
            </div>
            <button
              onClick={() => setShowAdd(!showAdd)}
              className="h-7 px-3 flex items-center gap-1.5 rounded-lg text-[11px] font-medium bg-teal-50 text-teal-700 hover:bg-teal-100 transition"
            >
              <Plus className="w-3 h-3" /> Add Policy
            </button>
          </div>

          {showAdd && (
            <div className="px-6 py-3 border-b border-slate-100 bg-teal-50/30 space-y-2">
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Policy Title</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] bg-white w-full"
                  placeholder="e.g. Significant Accounting Policy - Revenue Recognition"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Policy Text</label>
                <textarea
                  rows={4}
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-md border border-slate-200 text-[11px] bg-white resize-y"
                  placeholder="Enter policy narrative..."
                />
              </div>
              <div className="flex items-center gap-2">
                <button onClick={handleAdd} className="h-7 px-3 rounded-md text-[11px] font-semibold bg-teal-600 text-white hover:bg-teal-700">
                  Save
                </button>
                <button onClick={() => setShowAdd(false)} className="h-7 px-3 rounded-md text-[11px] text-slate-500 hover:bg-slate-100">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-16 gap-2 text-sm text-slate-400">
              <RefreshCw className="w-4 h-4 animate-spin" /> Loading policies...
            </div>
          ) : policies.length === 0 ? (
            <div className="text-center py-16">
              <p className="text-sm text-slate-400">No policy notes found.</p>
              <p className="text-xs text-slate-300 mt-1">Add policy notes here or tag existing notes with policy wording.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {policies.map((policy) => {
                const isEditing = editingId === policy.id;
                return (
                  <div key={policy.id} className="px-6 py-3">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 text-[10px] font-bold">
                        {policy.note_number}
                      </span>
                      <div className="flex-1 min-w-0">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="h-7 px-2 rounded border border-teal-300 text-xs bg-white w-full"
                            />
                            <textarea
                              rows={4}
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              className="w-full px-2 py-1.5 rounded border border-teal-300 text-xs bg-white resize-y"
                            />
                          </div>
                        ) : (
                          <>
                            <p className="text-sm font-semibold text-slate-700">{policy.title}</p>
                            <p className="text-xs text-slate-600 whitespace-pre-wrap mt-1">
                              {policy.text_content || <span className="text-slate-300 italic">No policy text</span>}
                            </p>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isEditing ? (
                          <>
                            <button onClick={saveEdit} className="p-1 rounded-md bg-teal-100 text-teal-700 hover:bg-teal-200">
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={cancelEdit} className="p-1 rounded-md bg-slate-100 text-slate-500 hover:bg-slate-200">
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button onClick={() => startEdit(policy)} className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-teal-600">
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => { if (confirm('Delete this policy note?')) deleteNote(policy.id); }}
                              className="p-1 rounded-md hover:bg-red-50 text-slate-400 hover:text-red-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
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

