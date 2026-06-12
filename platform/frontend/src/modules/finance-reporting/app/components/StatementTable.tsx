// @ts-nocheck
import { useState, type ReactNode } from 'react';
import { Pencil, Check, X, Plus, Trash2, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type FinancialStandard, type LineItem, fmt } from '../hooks/useFinancials';

interface Props {
  title: string;
  subtitle?: string;
  titleAction?: ReactNode;
  companyName: string;
  periodLabel: string;
  items: LineItem[];
  loading: boolean;
  onUpdate: (id: number, data: Partial<LineItem>) => Promise<unknown>;
  onAdd: (data: Omit<LineItem, 'id' | 'is_editable' | 'extra'>) => Promise<unknown>;
  onDelete: (id: number) => Promise<unknown>;
  statement: string;
  periodId: number;
  standard?: FinancialStandard;
}

export default function StatementTable({
  title, subtitle, titleAction, companyName, periodLabel, items, loading,
  onUpdate, onAdd, onDelete, statement, periodId, standard = 'schedule_iii',
}: Props) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCur, setEditCur] = useState('');
  const [editPrev, setEditPrev] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newSection, setNewSection] = useState('');
  const [newNoteRef, setNewNoteRef] = useState('');
  const standardLabel = standard === 'ind_as' ? 'Ind AS' : 'Schedule III';

  const startEdit = (item: LineItem) => {
    setEditingId(item.id);
    setEditCur(String(item.current_amount));
    setEditPrev(String(item.previous_amount));
    setEditLabel(item.label);
  };

  const saveEdit = async () => {
    if (editingId == null) return;
    await onUpdate(editingId, {
      label: editLabel,
      current_amount: parseFloat(editCur) || 0,
      previous_amount: parseFloat(editPrev) || 0,
    });
    setEditingId(null);
  };

  const cancelEdit = () => setEditingId(null);

  const handleAdd = async () => {
    if (!newLabel.trim()) return;
    const maxOrder = items.length > 0 ? Math.max(...items.map(i => i.display_order)) : 0;
    await onAdd({
      period_id: periodId,
      statement,
      section: newSection || 'custom',
      label: newLabel.trim(),
      note_ref: newNoteRef || null,
      current_amount: 0,
      previous_amount: 0,
      is_total: false,
      is_heading: false,
      display_order: maxOrder + 10,
      parent_id: null,
    });
    setNewLabel(''); setNewSection(''); setNewNoteRef('');
    setShowAddForm(false);
  };

  const buildNoteHref = (noteRef: string) => {
    const params = new URLSearchParams({
      section: 'notes_to_accounts',
      period_id: String(periodId),
      note: noteRef,
      standard,
    });
    return `/reports/financials?${params.toString()}`;
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-6 py-5 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white">
        <div className="text-center">
          <p className="text-[11px] font-semibold text-teal-600 uppercase tracking-wider mb-1">{companyName}</p>
          <div className="inline-flex items-center justify-center gap-2">
            <h2 className="text-lg font-bold text-slate-800">{title}</h2>
            {titleAction ? <span className="inline-flex items-center">{titleAction}</span> : null}
          </div>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          <p className="text-[11px] text-slate-400 mt-1">{periodLabel}</p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex items-center justify-between px-6 py-2 border-b border-slate-100 bg-slate-50/50">
        <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
          {items.length} line items
        </p>
        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="flex items-center gap-1 h-6 px-2.5 rounded-md text-[10px] font-semibold bg-teal-50 text-teal-700 hover:bg-teal-100 transition"
        >
          <Plus className="w-3 h-3" /> Add Row
        </button>
      </div>

      {/* Add form */}
      {showAddForm && (
        <div className="px-6 py-3 border-b border-slate-100 bg-teal-50/30 flex items-end gap-3 flex-wrap">
          <div>
            <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Label</label>
            <input
              type="text" value={newLabel} onChange={e => setNewLabel(e.target.value)}
              className="h-7 px-2 rounded-md border border-slate-200 text-[11px] bg-white w-52"
              placeholder="e.g. Bank Deposits"
            />
          </div>
          <div>
            <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Section</label>
            <input
              type="text" value={newSection} onChange={e => setNewSection(e.target.value)}
              className="h-7 px-2 rounded-md border border-slate-200 text-[11px] bg-white w-32"
              placeholder="e.g. current_assets"
            />
          </div>
          <div>
            <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Note #</label>
            <input
              type="text" value={newNoteRef} onChange={e => setNewNoteRef(e.target.value)}
              className="h-7 px-2 rounded-md border border-slate-200 text-[11px] bg-white w-16"
              placeholder="e.g. 5"
            />
          </div>
          <button onClick={handleAdd} className="h-7 px-3 rounded-md text-[11px] font-semibold bg-teal-600 text-white hover:bg-teal-700">
            Add
          </button>
          <button onClick={() => setShowAddForm(false)} className="h-7 px-3 rounded-md text-[11px] text-slate-500 hover:bg-slate-100">
            Cancel
          </button>
        </div>
      )}

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center py-16 gap-2 text-sm text-slate-400">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading statement{'\u2026'}
        </div>
      ) : items.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-sm text-slate-400">No line items yet.</p>
          <p className="text-xs text-slate-300 mt-1">Seed the period with {standardLabel} template from the period selector above.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b-2 border-slate-200 bg-slate-50">
                <th className="text-left py-3 px-6 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-[45%]">
                  Particulars
                </th>
                <th className="text-center py-3 px-2 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-[8%]">
                  Note
                </th>
                <th className="text-right py-3 px-6 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-[18%]">
                  Current Period ({'\u20B9'})
                </th>
                <th className="text-right py-3 px-6 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-[18%]">
                  Previous Period ({'\u20B9'})
                </th>
                <th className="text-center py-3 px-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-[11%]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => {
                const isEditing = editingId === item.id;
                return (
                  <tr
                    key={item.id}
                    className={`border-b border-slate-100 transition-colors ${
                      item.is_heading
                        ? 'bg-slate-50/70'
                        : item.is_total
                        ? 'bg-teal-50/40'
                        : 'hover:bg-slate-50/50'
                    }`}
                  >
                    {/* Label */}
                    <td className="py-2.5 px-6">
                      {isEditing ? (
                        <input
                          value={editLabel}
                          onChange={e => setEditLabel(e.target.value)}
                          className="h-7 px-2 rounded border border-teal-300 text-xs bg-white w-full focus:outline-none focus:ring-1 focus:ring-teal-500"
                        />
                      ) : (
                        <span
                          className={`${item.is_heading ? 'text-xs font-bold text-slate-700 uppercase tracking-wide' : ''} ${
                            item.is_total ? 'font-bold text-slate-800' : 'text-slate-700'
                          } ${!item.is_heading && !item.is_total && item.section !== 'equity_and_liabilities' && item.section !== 'assets' ? 'pl-4' : ''}`}
                        >
                          {item.label}
                        </span>
                      )}
                    </td>

                    {/* Note ref */}
                    <td className="text-center py-2.5 px-2 text-xs text-teal-600 font-medium">
                      {item.note_ref ? (
                        <Link
                          to={buildNoteHref(item.note_ref)}
                          className="underline decoration-dotted underline-offset-2 hover:text-teal-700"
                          title={`Open Note ${item.note_ref}`}
                        >
                          {item.note_ref}
                        </Link>
                      ) : ''}
                    </td>

                    {/* Current Amount */}
                    <td className="text-right py-2.5 px-6">
                      {isEditing ? (
                        <input
                          type="number"
                          value={editCur}
                          onChange={e => setEditCur(e.target.value)}
                          className="h-7 px-2 rounded border border-teal-300 text-xs bg-white w-28 text-right focus:outline-none focus:ring-1 focus:ring-teal-500"
                        />
                      ) : (
                        <span className={`tabular-nums ${item.is_total ? 'font-bold text-slate-800' : 'text-slate-600'} ${item.is_heading ? 'text-transparent' : ''}`}>
                          {item.is_heading ? '' : item.current_amount !== 0 ? fmt(item.current_amount) : '\u2014'}
                        </span>
                      )}
                    </td>

                    {/* Previous Amount */}
                    <td className="text-right py-2.5 px-6">
                      {isEditing ? (
                        <input
                          type="number"
                          value={editPrev}
                          onChange={e => setEditPrev(e.target.value)}
                          className="h-7 px-2 rounded border border-teal-300 text-xs bg-white w-28 text-right focus:outline-none focus:ring-1 focus:ring-teal-500"
                        />
                      ) : (
                        <span className={`tabular-nums ${item.is_total ? 'font-bold text-slate-800' : 'text-slate-600'} ${item.is_heading ? 'text-transparent' : ''}`}>
                          {item.is_heading ? '' : item.previous_amount !== 0 ? fmt(item.previous_amount) : '\u2014'}
                        </span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="text-center py-2.5 px-3">
                      {isEditing ? (
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={saveEdit} className="p-1 rounded-md bg-teal-100 text-teal-700 hover:bg-teal-200 transition">
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={cancelEdit} className="p-1 rounded-md bg-slate-100 text-slate-500 hover:bg-slate-200 transition">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : item.is_editable ? (
                        <div className="flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100" style={{ opacity: 1 }}>
                          <button onClick={() => startEdit(item)} className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-teal-600 transition">
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button onClick={() => onDelete(item.id)} className="p-1 rounded-md hover:bg-red-50 text-slate-400 hover:text-red-500 transition">
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* Bottom border line for professional look */}
          <div className="h-1 bg-gradient-to-r from-teal-500 to-teal-600" />
        </div>
      )}
    </div>
  );
}

