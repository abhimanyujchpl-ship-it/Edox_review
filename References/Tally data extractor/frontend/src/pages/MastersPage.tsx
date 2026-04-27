import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, Layers, X } from 'lucide-react';
import api from '../lib/api';
import { useWorkspace } from '../contexts/WorkspaceContext';
import {
  buildIndAsMasterHierarchy,
  type StatementConfigResponse,
  type NoteRowCatalogEntryLike,
  type IndAsPrimaryNoteOption,
} from '../lib/indasMaster';

type StatementFilter = 'all' | 'balance_sheet' | 'profit_loss';

export default function MastersPage() {
  const { selectedWorkspace } = useWorkspace();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<IndAsPrimaryNoteOption[]>([]);
  const [search, setSearch] = useState('');
  const [statementFilter, setStatementFilter] = useState<StatementFilter>('all');
  const [selectedPrimaryKey, setSelectedPrimaryKey] = useState('');
  const [detailPrimary, setDetailPrimary] = useState<IndAsPrimaryNoteOption | null>(null);
  const [patternLoading, setPatternLoading] = useState(false);
  const [patternSaving, setPatternSaving] = useState(false);
  const [patternSource, setPatternSource] = useState<'default' | 'custom'>('default');
  const [patternText, setPatternText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catalogRes, configRes] = await Promise.all([
        api.get('/financials/note-row-catalog', { params: { standard: 'ind_as' } }),
        api.get('/financials/statement-config', { params: { standard: 'ind_as', compact: true } }),
      ]);
      const hierarchy = buildIndAsMasterHierarchy(
        (configRes?.data as StatementConfigResponse) || null,
        (Array.isArray(catalogRes?.data) ? catalogRes.data : []) as NoteRowCatalogEntryLike[],
      );
      setItems(hierarchy);
      setSelectedPrimaryKey(prev => (prev && hierarchy.some(item => item.key === prev) ? prev : (hierarchy[0]?.key || '')));
    } catch {
      setItems([]);
      setSelectedPrimaryKey('');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadPatterns = useCallback(async () => {
    setPatternLoading(true);
    try {
      const { data } = await api.get('/settings/inter-branch-patterns');
      const patterns: string[] = Array.isArray(data?.patterns) ? data.patterns : [];
      setPatternText(patterns.join('\n'));
      setPatternSource(data?.source === 'custom' ? 'custom' : 'default');
    } catch {
      setPatternText('');
      setPatternSource('default');
    } finally {
      setPatternLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPatterns();
  }, [loadPatterns]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(item => {
      if (statementFilter !== 'all' && item.statement !== statementFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.noteRef.toLowerCase().includes(q) ||
        item.noteTitle.toLowerCase().includes(q) ||
        item.identifier.toLowerCase().includes(q)
      );
    });
  }, [items, search, statementFilter]);

  useEffect(() => {
    if (filtered.length === 0) {
      setSelectedPrimaryKey('');
      return;
    }
    if (!filtered.some(item => item.key === selectedPrimaryKey)) {
      setSelectedPrimaryKey(filtered[0].key);
    }
  }, [filtered, selectedPrimaryKey]);

  const savePatterns = async () => {
    const patterns = patternText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (patterns.length === 0) {
      alert('Please enter at least one pattern.');
      return;
    }
    setPatternSaving(true);
    try {
      const { data } = await api.post('/settings/inter-branch-patterns', { patterns });
      const normalized: string[] = Array.isArray(data?.patterns) ? data.patterns : patterns;
      setPatternText(normalized.join('\n'));
      setPatternSource('custom');
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to save patterns');
    } finally {
      setPatternSaving(false);
    }
  };

  const resetPatterns = async () => {
    if (!confirm('Reset inter-branch patterns to default?')) return;
    setPatternSaving(true);
    try {
      const { data } = await api.delete('/settings/inter-branch-patterns');
      const normalized: string[] = Array.isArray(data?.patterns) ? data.patterns : [];
      setPatternText(normalized.join('\n'));
      setPatternSource('default');
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to reset patterns');
    } finally {
      setPatternSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Masters</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            IND AS hierarchy master for mapping: Primary note {'>'} Sub note {'>'} Sub-sub note.
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[9px] font-semibold text-slate-400 mb-1">Standard</label>
          <div className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 flex items-center">
            IND AS
          </div>
        </div>
        <div>
          <label className="block text-[9px] font-semibold text-slate-400 mb-1">Statement</label>
          <select
            value={statementFilter}
            onChange={(e) => setStatementFilter(e.target.value as StatementFilter)}
            className="h-9 px-2 rounded-lg border border-slate-200 text-xs bg-white min-w-[160px]"
          >
            <option value="all">Balance Sheet + P&L</option>
            <option value="balance_sheet">Balance Sheet</option>
            <option value="profit_loss">Profit &amp; Loss</option>
          </select>
        </div>
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search primary, note ref, title, identifier..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          />
        </div>
        <button
          onClick={load}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
        <span className="text-[10px] text-slate-400 self-end pb-2">
          {filtered.length} primary note(s)
        </span>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">Inter-Branch Rules</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Patterns used by Sync {'>'} Branch Health to detect inter-branch ledgers.
              {selectedWorkspace?.name ? ` Workspace: ${selectedWorkspace.name}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${patternSource === 'custom' ? 'bg-teal-50 text-teal-700' : 'bg-slate-100 text-slate-600'}`}>
              {patternSource === 'custom' ? 'Custom' : 'Default'}
            </span>
            <button
              onClick={loadPatterns}
              className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
              disabled={patternLoading || patternSaving}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${patternLoading ? 'animate-spin' : ''}`} />
              Reload
            </button>
          </div>
        </div>
        <div className="mt-3">
          <label className="block text-[10px] text-slate-500 mb-1">One pattern per line (SQL ILIKE style, `%...%` supported)</label>
          <textarea
            value={patternText}
            onChange={(e) => setPatternText(e.target.value)}
            className="w-full min-h-[120px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            placeholder="%inter branch%&#10;%due from branch%"
            disabled={patternLoading}
          />
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            onClick={savePatterns}
            disabled={patternSaving || patternLoading}
            className="h-9 px-3 rounded-lg bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 disabled:opacity-50"
          >
            {patternSaving ? 'Saving...' : 'Save Patterns'}
          </button>
          <button
            onClick={resetPatterns}
            disabled={patternSaving || patternLoading}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Reset Default
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100 text-[11px] font-semibold text-slate-600">
          Primary Notes (Click any row to open detail window)
        </div>
        <div className="max-h-[68vh] overflow-auto">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">
              <RefreshCw className="w-4 h-4 animate-spin mx-auto mb-2" />
              Loading master...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">No primary notes found.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map(item => (
                <button
                  key={item.key}
                  onClick={() => {
                    setSelectedPrimaryKey(item.key);
                    setDetailPrimary(item);
                  }}
                  className={`w-full text-left px-3 py-2.5 hover:bg-slate-50 transition ${
                    selectedPrimaryKey === item.key ? 'bg-teal-50/60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-800 truncate">{item.label}</p>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 font-bold">
                      {item.noteRef}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">{item.noteTitle}</p>
                  <p className="text-[9px] text-slate-400 mt-0.5">
                    {(item.statement === 'balance_sheet' ? 'BS' : 'P&L')} | {item.identifier}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {detailPrimary && (
        <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-slate-900/45"
            onClick={() => setDetailPrimary(null)}
            aria-label="Close details"
          />
          <div className="relative z-10 w-full max-w-5xl max-h-[88vh] bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-slate-800">
                  <Layers className="w-4 h-4 text-teal-600" />
                  <p className="text-sm font-semibold">{detailPrimary.label}</p>
                </div>
                <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600">
                  <div><span className="font-semibold text-slate-700">Primary Identifier:</span> {detailPrimary.identifier}</div>
                  <div><span className="font-semibold text-slate-700">Statement:</span> {detailPrimary.statement === 'balance_sheet' ? 'Balance Sheet' : 'Profit & Loss'}</div>
                  <div><span className="font-semibold text-slate-700">Note Ref:</span> {detailPrimary.noteRef}</div>
                  <div><span className="font-semibold text-slate-700">Note Title:</span> {detailPrimary.noteTitle}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailPrimary(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 max-h-[74vh] overflow-auto space-y-3">
              {detailPrimary.subNotes.map(sub => (
                <div key={sub.key} className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-cyan-50 border-b border-cyan-100">
                    <p className="text-xs font-semibold text-cyan-900">{sub.label}</p>
                    <p className="text-[10px] text-cyan-700 mt-0.5">
                      Sub note key: <span className="font-mono">{sub.key}</span>
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold uppercase tracking-wider text-[10px]">Sub-sub note</th>
                          <th className="px-3 py-2 text-left font-semibold uppercase tracking-wider text-[10px]">Row key</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sub.rows.length === 0 ? (
                          <tr>
                            <td colSpan={2} className="px-3 py-3 text-center text-slate-400">No sub-sub rows for this sub note.</td>
                          </tr>
                        ) : (
                          sub.rows.map(row => (
                            <tr key={row.rowKey}>
                              <td className="px-3 py-2 text-slate-700">{row.rowLabel}</td>
                              <td className="px-3 py-2 text-slate-500 font-mono text-[10px]">{row.rowKey}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
