// @ts-nocheck
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, BookOpen, CheckCircle2,
  FileText, Loader2, Pencil, Plus, Trash2, XCircle,
  BarChart2, AlignLeft, Check, X, Info, Maximize2, Minimize2, Download, FileSpreadsheet,
} from 'lucide-react';
import PeriodSelector from '../components/PeriodSelector';
import MonthlyGrid from '../components/MonthlyGrid';
import { NoteFormatRenderer, type NoteLedgerDrilldownRequest } from '../components/NoteRenderers';
import { cn } from '../lib/utils';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';
import api from '../lib/api';
import { useCompany } from '../contexts/CompanyContext';
import { useFinancialBasisContext } from '../lib/financialBasis';
import {
  FINANCIAL_SCOPE_CHANGED_EVENT, fmt, readFinancialScope, useNotes,
  type FinancialNote, type FinancialStandard, type NoteTableRow,
  type NoteValidationResult,
} from '../hooks/useFinancials';

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Types Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

interface NotesToAccountsPageProps {
  standard?: FinancialStandard;
  externalPeriodId?: number | null;
  onExternalPeriodChange?: (id: number | null) => void;
  showPeriodSelector?: boolean;
  refreshSignal?: number;
  externalViewMode?: 'annual' | 'monthly';
  onExternalViewModeChange?: (mode: 'annual' | 'monthly') => void;
  showViewModeToggle?: boolean;
}

function formatStatementName(statement?: string | null): string {
  const key = (statement || '').toLowerCase();
  if (key === 'balance_sheet') return 'Balance Sheet';
  if (key === 'profit_loss') return 'Profit & Loss';
  if (key === 'cash_flow') return 'Cash Flow';
  if (key === 'changes_in_equity') return 'Changes in Equity';
  if (key === 'both') return 'Balance Sheet / P&L';
  return 'Unlinked';
}

function getNotePlacementMeta(note: FinancialNote): {
  identifier: string;
  statementName: string;
  lineSummary: string;
} {
  const identifier = note.extra?.note_identifier || `N${note.note_number}`;
  const link = note.extra?.statement_link;
  const statementName = formatStatementName(link?.statement || note.extra?.statement || null);

  const lineLabels = [
    ...(link?.primary_line_label ? [link.primary_line_label] : []),
    ...((link?.line_labels || []).filter((v): v is string => Boolean(v && v.trim()))),
  ];
  const uniqueLabels = [...new Set(lineLabels.map(v => v.trim()).filter(Boolean))];

  return {
    identifier,
    statementName,
    lineSummary: uniqueLabels.length ? uniqueLabels.join(', ') : 'Line not mapped',
  };
}

interface PreviewMappedLedger {
  ledger: string;
  group: string;
  primary_group?: string | null;
  opening: number;
  dr: number;
  cr: number;
  net_movement: number;
  closing: number;
  note_ref: string;
  statement: string;
  sign: number;
  display_amount: number;
  note_identifier?: string | null;
  note_section?: string | null;
  note_row_key?: string | null;
  note_row_label?: string | null;
}

interface CostCentreAllocationRow {
  id: number;
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  ledger_name: string | null;
  cost_centre_name: string;
  category_name: string | null;
  amount: number;
  is_debit: boolean;
  signed_amount: number;
  source_path: string | null;
  source_line_index: number | null;
}

interface LedgerCostCentreState {
  expanded: boolean;
  fetched: boolean;
  loading: boolean;
  error: string;
  rows: CostCentreAllocationRow[];
  totals: {
    dr_amount: number;
    cr_amount: number;
    net_amount: number;
  };
  statusSummary: {
    maintained: number;
    partial_allocation: number;
    not_maintained: number;
    total_status_lines: number;
  };
}

function normalizeToken(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function compactAlphaNum(value: unknown): string {
  return normalizeToken(value).replace(/[^a-z0-9]+/g, '');
}

function normalizeKeyToken(value: unknown): string {
  return normalizeToken(value)
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeDisplayLabel(value: unknown): string {
  return normalizeToken(value)
    .replace(/^less[:\s-]*/g, '')
    .replace(/^[-\u2013\u2014\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalNoteRef(value: unknown): string {
  const compact = compactAlphaNum(value);
  if (!compact) return '';
  if (/^\d+[a-z]?$/.test(compact)) return compact;

  const withPrefix = compact.match(/(?:indas|scheduleiii|schedule3)?(?:note)?n(\d+[a-z]?)$/);
  if (withPrefix?.[1]) return withPrefix[1];

  const trailingRef = compact.match(/(\d+[a-z]?)$/);
  return trailingRef?.[1] ?? '';
}

function buildNoteTokens(...values: unknown[]): Set<string> {
  const out = new Set<string>();
  for (const value of values) {
    const normalized = normalizeToken(value);
    if (normalized) out.add(normalized);

    const compact = compactAlphaNum(value);
    if (compact) out.add(compact);

    const canonical = canonicalNoteRef(value);
    if (canonical) {
      out.add(canonical);
      out.add(`n${canonical}`);
      out.add(`indasn${canonical}`);
    }
  }
  return out;
}

function inferLikelyStandardFromNoteIdentifier(identifier: string): FinancialStandard | null {
  const token = compactAlphaNum(identifier);
  if (!token) return null;
  if (token.includes('indas')) return 'ind_as';
  return null;
}

function computeLedgerDisplayAmount(row: PreviewMappedLedger): number {
  const explicit = Number(row.display_amount ?? 0);
  if (Number.isFinite(explicit) && explicit !== 0) return explicit;
  if (row.statement === 'balance_sheet') return Number(row.closing || 0) * Number(row.sign || 1);
  return Number(row.net_movement || 0) * Number(row.sign || 1);
}

function formatDrilldownDate(value?: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function buildLedgerDrilldownExportBaseName(request: NoteLedgerDrilldownRequest): string {
  const notePart = String(request.noteNumber || 'note')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'note';
  const rowPart = String(request.rowLabel || 'row')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50) || 'row';
  const datePart = new Date().toISOString().slice(0, 10);
  return `note_${notePart}_${rowPart}_ledgers_${datePart}`;
}

const LEDGER_DRILLDOWN_EXPORT_COLUMNS: ExportColumn<PreviewMappedLedger>[] = [
  { header: 'Ledger', value: (row) => row.ledger },
  { header: 'Group', value: (row) => row.group || '' },
  { header: 'Value', value: (row) => computeLedgerDisplayAmount(row) },
  { header: 'Opening', value: (row) => Number(row.opening || 0) },
  { header: 'Dr', value: (row) => Number(row.dr || 0) },
  { header: 'Cr', value: (row) => Number(row.cr || 0) },
  { header: 'Net Movement', value: (row) => Number(row.net_movement || 0) },
  { header: 'Closing', value: (row) => Number(row.closing || 0) },
];

function filterMappedLedgersForDrilldown(
  mapped: PreviewMappedLedger[],
  request: NoteLedgerDrilldownRequest,
): PreviewMappedLedger[] {
  const requestNoteTokens = buildNoteTokens(request.noteNumber, request.noteIdentifier);
  const reqStatement = normalizeToken(request.statement);
  const reqRowKey = normalizeKeyToken(request.rowKey);
  const reqRowLabel = normalizeDisplayLabel(request.rowLabel);
  const reqSectionKey = normalizeKeyToken(request.sectionKey);

  const exactNoteScoped = requestNoteTokens.size
    ? mapped.filter((row) => {
        const rowNoteTokens = buildNoteTokens(row.note_ref, row.note_identifier);
        for (const token of rowNoteTokens) {
          if (requestNoteTokens.has(token)) return true;
        }
        return false;
      })
    : [...mapped];

  let scoped = exactNoteScoped;

  // If exact note scoping did not match (often due mixed Schedule III/Ind AS note ids),
  // keep the full mapped list and narrow by row/section metadata next.
  if (scoped.length === 0) {
    scoped = [...mapped];
  }

  if (reqStatement) {
    const statementScoped = scoped.filter((row) => normalizeToken(row.statement) === reqStatement);
    if (statementScoped.length > 0) scoped = statementScoped;
  }

  if (reqRowKey) {
    const byRowKey = scoped.filter((row) => {
      const rowKey = normalizeKeyToken(row.note_row_key);
      if (!rowKey) return false;
      return rowKey === reqRowKey || rowKey.endsWith(`__${reqRowKey}`) || reqRowKey.endsWith(`__${rowKey}`);
    });
    if (byRowKey.length > 0) return byRowKey;

    // Movement-schedule total rollup:
    // when request key ends with "_total", include all mapped category rows
    // sharing the same base prefix (e.g. net_carrying_current_*).
    if (reqRowKey.endsWith('_total')) {
      const basePrefix = reqRowKey.slice(0, -('_total'.length));
      const byRollup = scoped.filter((row) => {
        const rowKey = normalizeKeyToken(row.note_row_key);
        if (!rowKey) return false;
        return rowKey === reqRowKey || rowKey.startsWith(`${basePrefix}_`);
      });
      if (byRollup.length > 0) return byRollup;
    }
  }

  if (reqRowLabel) {
    const byRowLabel = scoped.filter((row) => {
      const rowLabel = normalizeDisplayLabel(row.note_row_label);
      if (!rowLabel) return false;
      return rowLabel === reqRowLabel || rowLabel.includes(reqRowLabel) || reqRowLabel.includes(rowLabel);
    });
    if (byRowLabel.length > 0) return byRowLabel;
  }

  if (reqSectionKey) {
    const bySection = scoped.filter((row) => {
      const section = normalizeKeyToken(row.note_section);
      if (!section) return false;
      return section === reqSectionKey || section.includes(reqSectionKey) || reqSectionKey.includes(section);
    });
    if (bySection.length > 0) return bySection;
  }

  if (exactNoteScoped.length === 0 && (reqRowKey || reqRowLabel || reqSectionKey)) {
    return [];
  }

  return scoped;
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Balance chip Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

function BalanceChip({
  result,
  compact = false,
}: {
  result?: NoteValidationResult;
  compact?: boolean;
}) {
  if (!result) return null;

  if (!result.has_data) {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-semibold bg-slate-100 text-slate-400 ${compact ? '' : ''}`}>
        <Info className="w-2.5 h-2.5" /> No data
      </span>
    );
  }

  if (result.matches) {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-semibold bg-emerald-50 text-emerald-700 ${compact ? '' : ''}`}>
        <CheckCircle2 className="w-2.5 h-2.5" /> Balanced
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-semibold bg-red-50 text-red-600`}>
      <XCircle className="w-2.5 h-2.5" /> {'\u20B9'}{fmt(result.difference)} diff
    </span>
  );
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Note table editor Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

function NoteTableEditor({
  note,
  onUpdate,
}: {
  note: FinancialNote;
  onUpdate: (data: Partial<FinancialNote>) => Promise<void>;
}) {
  const rows = note.table_data ?? [];
  const [saving, setSaving] = useState(false);
  const [addingInSection, setAddingInSection] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState('');
  const [newCurrent, setNewCurrent] = useState('');
  const [newPrevious, setNewPrevious] = useState('');

  const save = useCallback(async (newRows: NoteTableRow[]) => {
    setSaving(true);
    try { await onUpdate({ table_data: newRows }); }
    finally { setSaving(false); }
  }, [onUpdate]);

  const updateCell = async (idx: number, field: 'label' | 'current' | 'previous', val: string) => {
    const updated = rows.map((r, i) => {
      if (i !== idx) return r;
      if (field === 'label') return { ...r, label: val };
      return { ...r, [field]: parseFloat(val) || 0 };
    });
    await save(updated);
  };

  const deleteRow = async (idx: number) => {
    const updated = rows.filter((_, i) => i !== idx);
    await save(updated);
  };

  const addRow = async (sectionLabel: string | null) => {
    if (!newLabel.trim()) return;
    const newRow: NoteTableRow = {
      type: 'row',
      label: newLabel.trim(),
      current: parseFloat(newCurrent) || 0,
      previous: parseFloat(newPrevious) || 0,
      group: sectionLabel ?? '',
    };

    // Insert before the subtotal/total of that section
    const updated = [...rows];
    if (sectionLabel) {
      // find the subtotal index for this section
      let insertAt = updated.length;
      let inSection = false;
      for (let i = 0; i < updated.length; i++) {
        const r = updated[i];
        const t = r.type ?? 'row';
        if (t === 'section_header' && r.label === sectionLabel) {
          inSection = true;
          continue;
        }
        if (inSection && (t === 'subtotal' || t === 'section_header' || t === 'total')) {
          insertAt = i;
          break;
        }
      }
      updated.splice(insertAt, 0, newRow);
    } else {
      // Insert before the grand total row if it exists
      const totalIdx = updated.findIndex(r => (r.type ?? 'row') === 'total');
      if (totalIdx >= 0) updated.splice(totalIdx, 0, newRow);
      else updated.push(newRow);
    }

    // Recompute subtotals and totals
    const recomputed = recomputeTotals(updated);
    await save(recomputed);
    setNewLabel('');
    setNewCurrent('');
    setNewPrevious('');
    setAddingInSection(null);
  };

  const grandTotal = useMemo(() =>
    rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.current ?? 0), 0),
    [rows]
  );
  const grandTotalPrev = useMemo(() =>
    rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.previous ?? 0), 0),
    [rows]
  );

  // Group rows for rendering
  const sections = useMemo(() => {
    const result: Array<{ headerLabel: string | null; rows: Array<{ row: NoteTableRow; idx: number }> }> = [];
    let current: { headerLabel: string | null; rows: Array<{ row: NoteTableRow; idx: number }> } = { headerLabel: null, rows: [] };

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const t = r.type ?? 'row';
      if (t === 'section_header') {
        if (current.rows.length > 0 || current.headerLabel !== null) result.push(current);
        current = { headerLabel: r.label, rows: [] };
      } else if (t === 'subtotal' || t === 'total') {
        // skip Ã¢â‚¬â€ we render computed totals instead
      } else {
        current.rows.push({ row: r, idx: i });
      }
    }
    if (current.rows.length > 0 || current.headerLabel !== null) result.push(current);
    return result;
  }, [rows]);

  const hasSections = sections.length > 1 || (sections.length === 1 && sections[0].headerLabel !== null);

  if (rows.length === 0) {
    return (
      <div className="text-center py-8 text-xs text-slate-400">
        <BookOpen className="w-8 h-8 mx-auto mb-2 opacity-30" />
        <p>No data yet. Run <strong>Compute from Tally</strong> to auto-populate.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {sections.map((sec, si) => (
        <div key={si}>
          {sec.headerLabel && (
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{sec.headerLabel}</span>
              <div className="flex-1 h-px bg-slate-100" />
            </div>
          )}

          <table className="w-full text-xs">
            <thead>
              {si === 0 && (
                <tr className="border-b border-slate-200">
                  <th className="text-left py-1.5 pr-4 text-[10px] font-bold text-slate-400 uppercase w-[50%]">Particulars</th>
                  <th className="text-right py-1.5 px-3 text-[10px] font-bold text-slate-400 uppercase w-[22%]">Current Year ({'\u20B9'})</th>
                  <th className="text-right py-1.5 px-3 text-[10px] font-bold text-slate-400 uppercase w-[22%]">Previous Year ({'\u20B9'})</th>
                  <th className="w-6" />
                </tr>
              )}
            </thead>
            <tbody>
              {sec.rows.map(({ row, idx }) => (
                <NoteDataRow
                  key={idx}
                  row={row}
                  onBlurLabel={v => updateCell(idx, 'label', v)}
                  onBlurCurrent={v => updateCell(idx, 'current', v)}
                  onBlurPrevious={v => updateCell(idx, 'previous', v)}
                  onDelete={() => deleteRow(idx)}
                />
              ))}
            </tbody>
          </table>

          {/* Sub-section total */}
          {hasSections && sec.rows.length > 0 && (
            <div className="flex justify-end gap-0">
              <div className="w-[50%]" />
              <div className="w-[22%] px-3 py-1 text-right text-[10px] font-semibold text-slate-600 border-t border-slate-200 tabular-nums">
                {fmt(sec.rows.reduce((s, { row }) => s + (row.current ?? 0), 0))}
              </div>
              <div className="w-[22%] px-3 py-1 text-right text-[10px] font-semibold text-slate-600 border-t border-slate-200 tabular-nums">
                {fmt(sec.rows.reduce((s, { row }) => s + (row.previous ?? 0), 0))}
              </div>
              <div className="w-6" />
            </div>
          )}

          {/* Add row inline */}
          {addingInSection === (sec.headerLabel ?? '__root__') ? (
            <div className="mt-2 flex items-end gap-2 flex-wrap bg-teal-50/40 rounded-lg p-2">
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Particulars</label>
                <input
                  autoFocus
                  value={newLabel}
                  onChange={e => setNewLabel(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addRow(sec.headerLabel)}
                  className="h-6 px-2 rounded border border-slate-200 text-[11px] bg-white w-48"
                  placeholder="Line item name"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Current ({'\u20B9'})</label>
                <input
                  type="number"
                  value={newCurrent}
                  onChange={e => setNewCurrent(e.target.value)}
                  className="h-6 px-2 rounded border border-slate-200 text-[11px] bg-white w-24 text-right"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-400 mb-0.5">Previous ({'\u20B9'})</label>
                <input
                  type="number"
                  value={newPrevious}
                  onChange={e => setNewPrevious(e.target.value)}
                  className="h-6 px-2 rounded border border-slate-200 text-[11px] bg-white w-24 text-right"
                />
              </div>
              <button
                onClick={() => addRow(sec.headerLabel)}
                className="h-6 px-2.5 rounded text-[10px] font-semibold bg-teal-600 text-white hover:bg-teal-700"
              >
                Add
              </button>
              <button
                onClick={() => { setAddingInSection(null); setNewLabel(''); setNewCurrent(''); setNewPrevious(''); }}
                className="h-6 px-2 rounded text-[10px] text-slate-500 hover:bg-slate-100"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                setAddingInSection(sec.headerLabel ?? '__root__');
                setNewLabel(''); setNewCurrent(''); setNewPrevious('');
              }}
              className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-teal-600 hover:text-teal-800"
            >
              <Plus className="w-3 h-3" /> Add row{sec.headerLabel ? ` to "${sec.headerLabel}"` : ''}
            </button>
          )}
        </div>
      ))}

      {/* Grand total */}
      <div className="flex justify-end gap-0 border-t-2 border-slate-700 mt-2">
        <div className="w-[50%] py-2 pr-4 text-xs font-bold text-slate-800">Total</div>
        <div className="w-[22%] px-3 py-2 text-right text-xs font-bold text-slate-900 tabular-nums">
          {fmt(grandTotal)}
        </div>
        <div className="w-[22%] px-3 py-2 text-right text-xs font-bold text-slate-900 tabular-nums">
          {fmt(grandTotalPrev)}
        </div>
        <div className="w-6" />
      </div>

      {saving && (
        <div className="text-[10px] text-teal-600 flex items-center gap-1">
          <Loader2 className="w-2.5 h-2.5 animate-spin" /> Saving{'\u2026'}
        </div>
      )}

    </div>
  );
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Individual data row Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

function NoteDataRow({
  row,
  onBlurLabel,
  onBlurCurrent,
  onBlurPrevious,
  onDelete,
}: {
  row: NoteTableRow;
  onBlurLabel: (v: string) => void;
  onBlurCurrent: (v: string) => void;
  onBlurPrevious: (v: string) => void;
  onDelete: () => void;
}) {
  return (
    <tr className="border-b border-slate-50 hover:bg-slate-50/50 group">
      <td className="py-1 pr-4">
        <input
          defaultValue={row.label}
          onBlur={e => onBlurLabel(e.target.value)}
          className="w-full h-6 px-1.5 rounded border border-transparent hover:border-slate-200 focus:border-teal-300 text-xs bg-transparent focus:bg-white focus:outline-none"
        />
      </td>
      <td className="py-1 px-3">
        <input
          type="number"
          defaultValue={row.current ?? 0}
          onBlur={e => onBlurCurrent(e.target.value)}
          className="w-full h-6 px-1.5 rounded border border-transparent hover:border-slate-200 focus:border-teal-300 text-xs bg-transparent focus:bg-white focus:outline-none text-right tabular-nums"
        />
      </td>
      <td className="py-1 px-3">
        <input
          type="number"
          defaultValue={row.previous ?? 0}
          onBlur={e => onBlurPrevious(e.target.value)}
          className="w-full h-6 px-1.5 rounded border border-transparent hover:border-slate-200 focus:border-teal-300 text-xs bg-transparent focus:bg-white focus:outline-none text-right tabular-nums"
        />
      </td>
      <td className="py-1 text-center">
        <button
          onClick={onDelete}
          className="p-0.5 rounded hover:bg-red-50 text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </td>
    </tr>
  );
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Helper: recompute subtotals & total row Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

function recomputeTotals(rows: NoteTableRow[]): NoteTableRow[] {
  const result: NoteTableRow[] = [];
  let sectionStart = -1;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const t = r.type ?? 'row';

    if (t === 'section_header') {
      sectionStart = result.length;
      result.push(r);
    } else if (t === 'subtotal') {
      // Recompute from preceding data rows in this section
      const sectionRows = result.slice(sectionStart + 1).filter(x => (x.type ?? 'row') === 'row');
      result.push({
        ...r,
        current: sectionRows.reduce((s, x) => s + (x.current ?? 0), 0),
        previous: sectionRows.reduce((s, x) => s + (x.previous ?? 0), 0),
      });
      sectionStart = -1;
    } else if (t === 'total') {
      const dataRows = result.filter(x => (x.type ?? 'row') === 'row');
      result.push({
        ...r,
        current: dataRows.reduce((s, x) => s + (x.current ?? 0), 0),
        previous: dataRows.reduce((s, x) => s + (x.previous ?? 0), 0),
      });
    } else {
      result.push(r);
    }
  }

  return result;
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Note text editor Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

function NoteTextEditor({
  note,
  onUpdate,
}: {
  note: FinancialNote;
  onUpdate: (data: Partial<FinancialNote>) => Promise<void>;
}) {
  const [value, setValue] = useState(note.text_content ?? '');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onUpdate({ text_content: value });
      setDirty(false);
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-2">
      <textarea
        value={value}
        onChange={e => { setValue(e.target.value); setDirty(true); }}
        rows={6}
        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 resize-y"
        placeholder={'Enter disclosure note text\u2026'}
      />
      {dirty && (
        <button
          onClick={handleSave}
          disabled={saving}
          className="h-6 px-3 rounded text-[10px] font-semibold bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-60 flex items-center gap-1"
        >
          {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
          Save
        </button>
      )}
    </div>
  );
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Balance detail bar Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

function NoteBalanceBar({ result }: { result?: NoteValidationResult }) {
  if (!result || !result.has_data) return null;

  const match = result.matches;

  return (
    <div className={`flex items-center gap-4 rounded-xl px-4 py-3 text-xs mb-4 border ${
      match
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : 'bg-red-50 border-red-200 text-red-800'
    }`}>
      {match
        ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        : <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
      }
      <div className="flex items-center gap-6">
        <div>
          <div className="text-[9px] font-bold uppercase opacity-60">Note Total</div>
          <div className="font-bold tabular-nums">{'\u20B9'} {fmt(result.note_total)}</div>
        </div>
        <div className="w-px h-8 bg-current opacity-20" />
        <div>
          <div className="text-[9px] font-bold uppercase opacity-60">Statement Balance</div>
          <div className="font-bold tabular-nums">{'\u20B9'} {fmt(result.statement_balance)}</div>
        </div>
        {!match && (
          <>
            <div className="w-px h-8 bg-current opacity-20" />
            <div>
              <div className="text-[9px] font-bold uppercase opacity-60">Difference</div>
              <div className="font-bold tabular-nums text-red-600">{'\u20B9'} {fmt(result.difference)}</div>
            </div>
          </>
        )}
        <div className="ml-auto text-[10px] font-medium">
          {match ? '\u2713 Note balances with the financial statement' : '\u26A0 Note total does not match financial statement'}
        </div>
      </div>
    </div>
  );
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Main page Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

export default function NotesToAccountsPage({
  standard: incomingStandard = 'schedule_iii',
  externalPeriodId,
  onExternalPeriodChange,
  showPeriodSelector = true,
  refreshSignal,
  externalViewMode,
  onExternalViewModeChange,
  showViewModeToggle = true,
}: NotesToAccountsPageProps) {
  const [searchParams] = useSearchParams();
  const requestedStandard = searchParams.get('standard');
  const standard: FinancialStandard = requestedStandard === 'ind_as' || requestedStandard === 'schedule_iii'
    ? requestedStandard
    : incomingStandard;
  const requestedPeriodToken = (searchParams.get('period_id') || '').trim();
  const requestedNoteToken = (searchParams.get('note') || '').trim();
  const [localPeriodId, setLocalPeriodId] = useState<number | null>(null);
  const [localViewMode, setLocalViewMode] = useState<'annual' | 'monthly'>('annual');
  const isExternallyControlled = externalPeriodId !== undefined;
  const periodId = isExternallyControlled ? (externalPeriodId ?? null) : localPeriodId;
  const setPeriodId = isExternallyControlled
    ? (onExternalPeriodChange ?? (() => {}))
    : setLocalPeriodId;
  const isViewModeExternallyControlled = externalViewMode !== undefined;
  const viewMode = isViewModeExternallyControlled ? externalViewMode : localViewMode;
  const setViewMode = isViewModeExternallyControlled
    ? (onExternalViewModeChange ?? (() => {}))
    : setLocalViewMode;
  const { selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const { notes, loading, updateNote, addNote, deleteNote, validateNotes, getNotePolicyText, refetch } = useNotes(periodId, standard);

  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null);
  const [appliedLinkPeriodToken, setAppliedLinkPeriodToken] = useState('');
  const [appliedLinkNoteToken, setAppliedLinkNoteToken] = useState('');
  const [validationResults, setValidationResults] = useState<NoteValidationResult[]>([]);
  const [validating, setValidating] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newNumber, setNewNumber] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<'text' | 'table'>('table');
  const [adding, setAdding] = useState(false);

  // Editing header state
  const [editingTitleId, setEditingTitleId] = useState<number | null>(null);
  const [editTitleValue, setEditTitleValue] = useState('');

  // Policy text shown in a popover
  const [policyText, setPolicyText] = useState<string | null>(null);
  const [loadingPolicy, setLoadingPolicy] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [ledgerDrilldownRequest, setLedgerDrilldownRequest] = useState<NoteLedgerDrilldownRequest | null>(null);
  const [ledgerDrilldownRows, setLedgerDrilldownRows] = useState<PreviewMappedLedger[]>([]);
  const [ledgerDrilldownLoading, setLedgerDrilldownLoading] = useState(false);
  const [ledgerDrilldownError, setLedgerDrilldownError] = useState('');
  const [periodDateRange, setPeriodDateRange] = useState<{ start_date: string; end_date: string } | null>(null);
  const [ledgerCostCentres, setLedgerCostCentres] = useState<Record<string, LedgerCostCentreState>>({});
  const [scopeVersion, setScopeVersion] = useState(0);
  const previewCacheRef = useRef<Record<string, PreviewMappedLedger[]>>({});

  const sortedNotes = useMemo(
    () => [...notes].sort((a, b) => a.display_order - b.display_order || a.note_number.localeCompare(b.note_number, undefined, { numeric: true })),
    [notes]
  );

  const selectedNote = useMemo(
    () => sortedNotes.find(n => n.id === selectedNoteId) ?? null,
    [sortedNotes, selectedNoteId]
  );
  const selectedPlacement = useMemo(
    () => (selectedNote ? getNotePlacementMeta(selectedNote) : null),
    [selectedNote]
  );

  const validationMap = useMemo(() => {
    const m: Record<string, NoteValidationResult> = {};
    for (const r of validationResults) m[r.note_number] = r;
    return m;
  }, [validationResults]);

  const requestedPeriodId = useMemo(() => {
    if (!requestedPeriodToken) return null;
    const parsed = Number.parseInt(requestedPeriodToken, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return parsed;
  }, [requestedPeriodToken]);
  const requestedNoteSelectionKey = useMemo(() => {
    if (!requestedNoteToken) return '';
    return `${requestedPeriodToken}|${requestedNoteToken.toLowerCase()}`;
  }, [requestedPeriodToken, requestedNoteToken]);

  // Auto-select first note when list loads
  useEffect(() => {
    if (sortedNotes.length > 0 && selectedNoteId === null) {
      setSelectedNoteId(sortedNotes[0].id);
    }
  }, [sortedNotes, selectedNoteId]);

  // Clear selection when period changes
  useEffect(() => {
    setSelectedNoteId(null);
    setValidationResults([]);
    setLedgerDrilldownRequest(null);
    setLedgerDrilldownRows([]);
    setLedgerDrilldownError('');
    setLedgerCostCentres({});
    previewCacheRef.current = {};
  }, [periodId]);

  useEffect(() => {
    if (refreshSignal == null || !periodId) return;
    void refetch();
  }, [refreshSignal, periodId, refetch]);

  useEffect(() => {
    const onScopeChanged = (event: Event) => {
      const customEvent = event as CustomEvent<{ companyId?: number }>;
      const changedCompanyId = Number(customEvent.detail?.companyId || 0);
      if (!selectedCompanyId || changedCompanyId !== selectedCompanyId) return;
      setScopeVersion((prev) => prev + 1);
      setLedgerCostCentres({});
      previewCacheRef.current = {};
    };
    window.addEventListener(FINANCIAL_SCOPE_CHANGED_EVENT, onScopeChanged as EventListener);
    return () => {
      window.removeEventListener(FINANCIAL_SCOPE_CHANGED_EVENT, onScopeChanged as EventListener);
    };
  }, [selectedCompanyId]);

  useEffect(() => {
    let alive = true;
    if (!selectedCompanyId || !periodId) {
      setPeriodDateRange(null);
      return () => { alive = false; };
    }

    (async () => {
      try {
        const r = await api.get('/financials/periods', {
          params: { company_id: selectedCompanyId, financial_basis: financialBasis },
        });
        const periods = Array.isArray(r.data) ? r.data : [];
        const current = periods.find((item: any) => Number(item?.id) === Number(periodId));
        if (!alive) return;
        if (current?.start_date && current?.end_date) {
          setPeriodDateRange({
            start_date: String(current.start_date),
            end_date: String(current.end_date),
          });
        } else {
          setPeriodDateRange(null);
        }
      } catch {
        if (!alive) return;
        setPeriodDateRange(null);
      }
    })();

    return () => { alive = false; };
  }, [selectedCompanyId, periodId, financialBasis]);

  useEffect(() => {
    if (!requestedPeriodToken || requestedPeriodToken === appliedLinkPeriodToken) return;
    setAppliedLinkPeriodToken(requestedPeriodToken);
    if (!requestedPeriodId) return;
    setPeriodId(requestedPeriodId);
    setSelectedNoteId(null);
  }, [requestedPeriodToken, requestedPeriodId, appliedLinkPeriodToken]);

  useEffect(() => {
    if (!requestedNoteToken || requestedNoteSelectionKey === appliedLinkNoteToken) return;
    if (sortedNotes.length === 0) return;
    setAppliedLinkNoteToken(requestedNoteSelectionKey);

    const normalizedTarget = requestedNoteToken.toLowerCase();
    const targetNote = sortedNotes.find(
      (note) => String(note.note_number || '').trim().toLowerCase() === normalizedTarget
    );
    if (targetNote) {
      setSelectedNoteId(targetNote.id);
      setPolicyText(null);
    }
  }, [requestedNoteToken, requestedNoteSelectionKey, appliedLinkNoteToken, sortedNotes]);

  useEffect(() => {
    if (!isFullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const handleValidateAll = async () => {
    setValidating(true);
    try { setValidationResults(await validateNotes()); }
    catch { /* ignore */ }
    finally { setValidating(false); }
  };

  const handleAfterCompute = async () => {
    await refetch();
    setValidationResults(await validateNotes().catch(() => []));
  };

  const handleUpdateNote = async (data: Partial<FinancialNote>) => {
    if (!selectedNoteId) return;
    await updateNote(selectedNoteId, data);
    // Refresh validation for this note
    if (periodId) {
      const results = await validateNotes().catch(() => validationResults);
      setValidationResults(results);
    }
  };

  const handleAddNote = async () => {
    if (!periodId || !newTitle.trim()) return;
    setAdding(true);
    try {
      const maxOrder = sortedNotes.reduce((acc, n) => Math.max(acc, n.display_order), 0);
      const autoNum = sortedNotes.length > 0
        ? String(Math.max(...sortedNotes.map(n => parseInt(n.note_number) || 0)) + 1)
        : '1';
      const created = await addNote({
        period_id: periodId,
        note_number: newNumber.trim() || autoNum,
        title: newTitle.trim(),
        content_type: newType,
        text_content: newType === 'text' ? '' : undefined,
        table_data: newType === 'table' ? [] : undefined,
        display_order: maxOrder + 10,
      });
      setSelectedNoteId(created.id);
      setShowAdd(false);
      setNewNumber('');
      setNewTitle('');
      setNewType('table');
    } finally { setAdding(false); }
  };

  const handleLoadPolicy = async () => {
    if (!selectedNote) return;
    setLoadingPolicy(true);
    try { setPolicyText(await getNotePolicyText(selectedNote.id)); }
    finally { setLoadingPolicy(false); }
  };

  const handleDeleteNote = async (id: number) => {
    if (!confirm('Delete this note?')) return;
    await deleteNote(id);
    if (selectedNoteId === id) setSelectedNoteId(sortedNotes.find(n => n.id !== id)?.id ?? null);
  };

  const startEditTitle = (note: FinancialNote) => {
    setEditingTitleId(note.id);
    setEditTitleValue(note.title);
  };
  const saveEditTitle = async () => {
    if (!editingTitleId) return;
    await updateNote(editingTitleId, { title: editTitleValue.trim() || 'Untitled' });
    setEditingTitleId(null);
  };

  const closeLedgerDrilldown = () => {
    setLedgerDrilldownRequest(null);
    setLedgerDrilldownRows([]);
    setLedgerDrilldownLoading(false);
    setLedgerDrilldownError('');
    setLedgerCostCentres({});
  };

  const handleNoteDrilldown = useCallback(async (request: NoteLedgerDrilldownRequest) => {
    if (!periodId) return;

    setLedgerDrilldownRequest(request);
    setLedgerDrilldownRows([]);
    setLedgerDrilldownError('');
    setLedgerDrilldownLoading(true);
    setLedgerCostCentres({});

    try {
      const activeScope = readFinancialScope(selectedCompanyId);
      const scopeCachePart = [
        activeScope.branch_id ?? 'all',
        activeScope.entity_gstin_id ?? 'all',
        activeScope.entity_book_id ?? 'all',
      ].join('|');

      const loadMappedRowsForStandard = async (targetStandard: FinancialStandard): Promise<PreviewMappedLedger[]> => {
        const cacheKey = `${periodId}|${targetStandard}|${scopeCachePart}`;
        let mappedRows = previewCacheRef.current[cacheKey];
        if (mappedRows) return mappedRows;

        const params: Record<string, unknown> = { standard: targetStandard };
        if (activeScope.branch_id) params.branch_id = activeScope.branch_id;
        if (activeScope.entity_gstin_id) params.entity_gstin_id = activeScope.entity_gstin_id;
        if (activeScope.entity_book_id) params.entity_book_id = activeScope.entity_book_id;

        const r = await api.get(`/financials/periods/${periodId}/preview`, { params });
        mappedRows = Array.isArray(r.data?.mapped) ? (r.data.mapped as PreviewMappedLedger[]) : [];
        previewCacheRef.current[cacheKey] = mappedRows;
        return mappedRows;
      };

      const hintedStandard = inferLikelyStandardFromNoteIdentifier(request.noteIdentifier);
      const alternateStandard: FinancialStandard = standard === 'ind_as' ? 'schedule_iii' : 'ind_as';
      const standardsToTry = [hintedStandard, standard, alternateStandard].filter(
        (candidate, idx, arr): candidate is FinancialStandard =>
          Boolean(candidate) && arr.indexOf(candidate) === idx,
      );

      let filtered: PreviewMappedLedger[] = [];
      for (const targetStandard of standardsToTry) {
        const mappedRows = await loadMappedRowsForStandard(targetStandard);
        const candidateRows = filterMappedLedgersForDrilldown(mappedRows, request);
        if (candidateRows.length > 0) {
          filtered = candidateRows;
          break;
        }
      }

      const sorted = filtered.sort((a, b) =>
        String(a.ledger || '').localeCompare(String(b.ledger || ''), undefined, { sensitivity: 'base', numeric: true })
      );
      setLedgerDrilldownRows(sorted);
    } catch (err: any) {
      setLedgerDrilldownError(String(err?.response?.data?.detail || err?.message || 'Failed to load ledger details.'));
    } finally {
      setLedgerDrilldownLoading(false);
    }
  }, [periodId, selectedCompanyId, standard]);

  const ledgerDrilldownTotals = useMemo(() => {
    return ledgerDrilldownRows.reduce(
      (acc, row) => ({
        value: acc.value + computeLedgerDisplayAmount(row),
        opening: acc.opening + Number(row.opening || 0),
        dr: acc.dr + Number(row.dr || 0),
        cr: acc.cr + Number(row.cr || 0),
        net: acc.net + Number(row.net_movement || 0),
        closing: acc.closing + Number(row.closing || 0),
      }),
      { value: 0, opening: 0, dr: 0, cr: 0, net: 0, closing: 0 },
    );
  }, [ledgerDrilldownRows]);

  const fetchLedgerCostCentres = useCallback(async (ledgerName: string) => {
    const key = String(ledgerName || '').trim();
    if (!key || !selectedCompanyId) return;
    const activeScope = readFinancialScope(selectedCompanyId);

    setLedgerCostCentres((prev) => ({
      ...prev,
      [key]: {
        expanded: true,
        fetched: prev[key]?.fetched ?? false,
        loading: true,
        error: '',
        rows: prev[key]?.rows ?? [],
        totals: prev[key]?.totals ?? { dr_amount: 0, cr_amount: 0, net_amount: 0 },
        statusSummary: prev[key]?.statusSummary ?? {
          maintained: 0,
          partial_allocation: 0,
          not_maintained: 0,
          total_status_lines: 0,
        },
      },
    }));

    try {
      const params: Record<string, unknown> = {
        company_id: selectedCompanyId,
        ledger_name: key,
        page: 1,
        page_size: 1000,
      };
      if (periodDateRange?.start_date) params.date_from = periodDateRange.start_date;
      if (periodDateRange?.end_date) params.date_to = periodDateRange.end_date;
      if (activeScope.branch_id) params.branch_id = activeScope.branch_id;
      if (activeScope.entity_gstin_id) params.entity_gstin_id = activeScope.entity_gstin_id;
      if (activeScope.entity_book_id) params.entity_book_id = activeScope.entity_book_id;

      const r = await api.get('/cost-centres/allocations', { params });
      const rows: CostCentreAllocationRow[] = Array.isArray(r.data?.items) ? (r.data.items as CostCentreAllocationRow[]) : [];
      const totals = {
        dr_amount: Number(r.data?.totals?.dr_amount || 0),
        cr_amount: Number(r.data?.totals?.cr_amount || 0),
        net_amount: Number(r.data?.totals?.net_amount || 0),
      };
      const statusSummary = {
        maintained: Number(r.data?.status_summary?.maintained || 0),
        partial_allocation: Number(r.data?.status_summary?.partial_allocation || 0),
        not_maintained: Number(r.data?.status_summary?.not_maintained || 0),
        total_status_lines: Number(r.data?.status_summary?.total_status_lines || 0),
      };
      setLedgerCostCentres((prev) => ({
        ...prev,
        [key]: {
          expanded: true,
          fetched: true,
          loading: false,
          error: '',
          rows,
          totals,
          statusSummary,
        },
      }));
    } catch (err: any) {
      setLedgerCostCentres((prev) => ({
        ...prev,
        [key]: {
          expanded: true,
          fetched: true,
          loading: false,
          error: String(err?.response?.data?.detail || err?.message || 'Failed to load cost centre allocations.'),
          rows: [],
          totals: { dr_amount: 0, cr_amount: 0, net_amount: 0 },
          statusSummary: {
            maintained: 0,
            partial_allocation: 0,
            not_maintained: 0,
            total_status_lines: 0,
          },
        },
      }));
    }
  }, [selectedCompanyId, periodDateRange?.start_date, periodDateRange?.end_date, scopeVersion]);

  const toggleLedgerCostCentre = useCallback((ledgerName: string) => {
    const key = String(ledgerName || '').trim();
    if (!key) return;
    const current = ledgerCostCentres[key];
    if (current?.expanded) {
      setLedgerCostCentres((prev) => ({
        ...prev,
        [key]: {
          ...prev[key],
          expanded: false,
        },
      }));
      return;
    }
    if (current?.fetched) {
      setLedgerCostCentres((prev) => ({
        ...prev,
        [key]: {
          ...prev[key],
          expanded: true,
        },
      }));
      return;
    }
    void fetchLedgerCostCentres(key);
  }, [ledgerCostCentres, fetchLedgerCostCentres]);

  const handleExportLedgerDrilldownCsv = useCallback(() => {
    if (!ledgerDrilldownRequest || ledgerDrilldownRows.length === 0) return;
    const totalRow: PreviewMappedLedger = {
      ledger: 'Total',
      group: '',
      primary_group: '',
      opening: ledgerDrilldownTotals.opening,
      dr: ledgerDrilldownTotals.dr,
      cr: ledgerDrilldownTotals.cr,
      net_movement: ledgerDrilldownTotals.net,
      closing: ledgerDrilldownTotals.closing,
      note_ref: '',
      statement: ledgerDrilldownRequest.statement || '',
      sign: 1,
      display_amount: ledgerDrilldownTotals.value,
      note_identifier: ledgerDrilldownRequest.noteIdentifier || '',
      note_section: ledgerDrilldownRequest.sectionKey || '',
      note_row_key: ledgerDrilldownRequest.rowKey || '',
      note_row_label: ledgerDrilldownRequest.rowLabel || '',
    };
    const exportRows = [...ledgerDrilldownRows, totalRow];
    const baseName = buildLedgerDrilldownExportBaseName(ledgerDrilldownRequest);
    exportCsv(baseName, LEDGER_DRILLDOWN_EXPORT_COLUMNS, exportRows);
  }, [ledgerDrilldownRequest, ledgerDrilldownRows, ledgerDrilldownTotals]);

  const handleExportLedgerDrilldownExcel = useCallback(() => {
    if (!ledgerDrilldownRequest || ledgerDrilldownRows.length === 0) return;
    const totalRow: PreviewMappedLedger = {
      ledger: 'Total',
      group: '',
      primary_group: '',
      opening: ledgerDrilldownTotals.opening,
      dr: ledgerDrilldownTotals.dr,
      cr: ledgerDrilldownTotals.cr,
      net_movement: ledgerDrilldownTotals.net,
      closing: ledgerDrilldownTotals.closing,
      note_ref: '',
      statement: ledgerDrilldownRequest.statement || '',
      sign: 1,
      display_amount: ledgerDrilldownTotals.value,
      note_identifier: ledgerDrilldownRequest.noteIdentifier || '',
      note_section: ledgerDrilldownRequest.sectionKey || '',
      note_row_key: ledgerDrilldownRequest.rowKey || '',
      note_row_label: ledgerDrilldownRequest.rowLabel || '',
    };
    const exportRows = [...ledgerDrilldownRows, totalRow];
    const baseName = buildLedgerDrilldownExportBaseName(ledgerDrilldownRequest);
    exportExcel(baseName, LEDGER_DRILLDOWN_EXPORT_COLUMNS, exportRows);
  }, [ledgerDrilldownRequest, ledgerDrilldownRows, ledgerDrilldownTotals]);

  // Summary stats
  const stats = useMemo(() => {
    const withData = validationResults.filter(r => r.has_data);
    return {
      total: sortedNotes.length,
      balanced: withData.filter(r => r.matches).length,
      unbalanced: withData.filter(r => !r.matches).length,
      noData: validationResults.filter(r => !r.has_data).length,
    };
  }, [sortedNotes, validationResults]);

  const frameworkLabel = standard === 'ind_as'
    ? 'Ind AS \u2014 Schedule III Division II'
    : 'Companies Act 2013 \u2014 Schedule III';

  return (
    <div
      className={cn(
        'flex flex-col h-full',
        isFullscreen
          ? 'fixed inset-2 sm:inset-4 z-[90] bg-white border border-slate-200 rounded-2xl shadow-2xl'
          : 'max-h-[calc(100vh-64px)]'
      )}
    >
      {/* Top bar */}
      <div className="shrink-0 px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-teal-600" />
            Notes to Accounts
            <button
              onClick={() => setIsFullscreen((prev) => !prev)}
              className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Open fullscreen view'}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Open fullscreen'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </h1>
          <p className="text-[10px] text-slate-400">{frameworkLabel}</p>
        </div>

        <div className="flex items-center gap-2">
          {showPeriodSelector && (
            <PeriodSelector
              periodId={periodId}
              onSelect={id => { setPeriodId(id); setSelectedNoteId(null); }}
              onComputed={handleAfterCompute}
              standard={standard}
              financialBasis={financialBasis}
            />
          )}
          {showViewModeToggle && (
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                onClick={() => setViewMode('annual')}
                title="Annual"
                className={`flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-semibold transition min-w-8 ${
                  viewMode === 'annual' ? 'bg-white text-teal-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                A
              </button>
              <button
                onClick={() => setViewMode('monthly')}
                title="Monthly"
                className={`flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-semibold transition min-w-8 ${
                  viewMode === 'monthly' ? 'bg-white text-teal-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                M
              </button>
            </div>
          )}
        </div>
      </div>

      {!periodId ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
          Select or create a financial period above.
        </div>
      ) : viewMode === 'monthly' ? (
        <div className="flex-1 overflow-auto p-4">
          <MonthlyGrid periodId={periodId} standard={standard} statement="notes" showStatementTabs={false} />
        </div>
      ) : loading ? (
        <div className="flex-1 flex items-center justify-center gap-2 text-slate-400 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading notes{'\u2026'}
        </div>
      ) : (
        <div className="flex-1 flex overflow-hidden">
          {/* Ã¢â€â‚¬Ã¢â€â‚¬ Left panel: note list Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ */}
          <div className="w-64 shrink-0 border-r border-slate-200 flex flex-col overflow-hidden bg-slate-50/60">
            {/* List toolbar */}
            <div className="px-3 py-2 border-b border-slate-200 flex items-center gap-2">
              <button
                onClick={handleValidateAll}
                disabled={validating}
                title="Validate all note balances"
                className="h-6 px-2 rounded text-[10px] font-medium bg-white border border-slate-200 text-slate-600 hover:border-teal-400 hover:text-teal-700 flex items-center gap-1 transition"
              >
                {validating ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                Validate
              </button>
              <button
                onClick={() => setShowAdd(s => !s)}
                className="h-6 px-2 rounded text-[10px] font-medium bg-teal-600 text-white hover:bg-teal-700 flex items-center gap-1 transition ml-auto"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>

            {/* Validation summary bar */}
            {validationResults.length > 0 && (
              <div className="px-3 py-2 border-b border-slate-200 grid grid-cols-3 gap-1 text-center">
                <div className="rounded-md bg-emerald-50 py-1">
                  <div className="text-sm font-bold text-emerald-700">{stats.balanced}</div>
                  <div className="text-[8px] text-emerald-600 font-medium">Balanced</div>
                </div>
                <div className="rounded-md bg-red-50 py-1">
                  <div className="text-sm font-bold text-red-600">{stats.unbalanced}</div>
                  <div className="text-[8px] text-red-500 font-medium">Mismatch</div>
                </div>
                <div className="rounded-md bg-slate-100 py-1">
                  <div className="text-sm font-bold text-slate-500">{stats.noData}</div>
                  <div className="text-[8px] text-slate-400 font-medium">No data</div>
                </div>
              </div>
            )}

            {/* Add note form */}
            {showAdd && (
              <div className="px-3 py-2 border-b border-slate-200 bg-white space-y-2">
                <div className="flex gap-1.5">
                  <input
                    value={newNumber}
                    onChange={e => setNewNumber(e.target.value)}
                    placeholder="No."
                    className="h-6 px-2 rounded border border-slate-200 text-[11px] bg-white w-12"
                  />
                  <input
                    autoFocus
                    value={newTitle}
                    onChange={e => setNewTitle(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleAddNote()}
                    placeholder="Note title"
                    className="h-6 px-2 rounded border border-slate-200 text-[11px] bg-white flex-1"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={newType}
                    onChange={e => setNewType(e.target.value as 'text' | 'table')}
                    className="h-6 px-1.5 rounded border border-slate-200 text-[11px] bg-white flex-1"
                  >
                    <option value="table">Table</option>
                    <option value="text">Text</option>
                  </select>
                  <button
                    onClick={handleAddNote}
                    disabled={adding || !newTitle.trim()}
                    className="h-6 px-2 rounded text-[10px] font-semibold bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50 flex items-center gap-1"
                  >
                    {adding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Add
                  </button>
                  <button
                    onClick={() => { setShowAdd(false); setNewNumber(''); setNewTitle(''); }}
                    className="h-6 w-6 flex items-center justify-center rounded hover:bg-slate-100 text-slate-400"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}

            {/* Note list */}
            <div className="flex-1 overflow-y-auto">
              {sortedNotes.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-400">
                  <p>No notes yet.</p>
                  <p className="mt-1 text-[10px]">Seed a template and compute from Tally first.</p>
                </div>
              ) : (
                sortedNotes.map(note => {
                  const vr = validationMap[note.note_number];
                  const isSelected = note.id === selectedNoteId;
                  const placement = getNotePlacementMeta(note);
                  return (
                    <div
                      key={note.id}
                      onClick={() => { setSelectedNoteId(note.id); setPolicyText(null); }}
                      className={`flex items-start gap-2 px-3 py-2.5 cursor-pointer border-b border-slate-100 transition
                        ${isSelected ? 'bg-teal-50 border-l-2 border-l-teal-500' : 'hover:bg-white border-l-2 border-l-transparent'}`}
                    >
                      <span className="shrink-0 w-6 h-5 flex items-center justify-center rounded bg-teal-100 text-teal-700 text-[9px] font-bold mt-0.5">
                        {note.note_number}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className={`text-[11px] font-medium truncate ${isSelected ? 'text-teal-900' : 'text-slate-700'}`}>
                          {note.title}
                        </p>
                        <p className="text-[9px] text-slate-400 truncate">
                          {placement.identifier} | {placement.statementName}
                        </p>
                        <p className="text-[9px] text-slate-400 truncate" title={placement.lineSummary}>
                          {placement.lineSummary}
                        </p>
                        <div className="flex items-center gap-1 mt-0.5">
                          <BalanceChip result={vr} compact />
                          {note.is_auto_populated && (
                            <span className="text-[8px] text-slate-400 font-medium">auto</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Ã¢â€â‚¬Ã¢â€â‚¬ Right panel: note detail Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ */}
          <div className="flex-1 overflow-y-auto">
            {!selectedNote ? (
              <div className="flex h-full items-center justify-center text-slate-400 text-sm">
                Select a note from the list to edit.
              </div>
            ) : (
              <div className="p-5 max-w-4xl">
                {/* Note header */}
                <div className="flex items-start gap-3 mb-4">
                  <span className="w-9 h-8 flex items-center justify-center rounded-lg bg-teal-600 text-white text-sm font-bold shrink-0">
                    {selectedNote.note_number}
                  </span>
                  <div className="flex-1">
                    {editingTitleId === selectedNote.id ? (
                      <div className="flex items-center gap-2">
                        <input
                          autoFocus
                          value={editTitleValue}
                          onChange={e => setEditTitleValue(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveEditTitle(); if (e.key === 'Escape') setEditingTitleId(null); }}
                          className="flex-1 h-8 px-2 rounded-lg border border-teal-300 text-sm bg-white focus:outline-none"
                        />
                        <button onClick={saveEditTitle} className="p-1.5 rounded bg-teal-100 text-teal-700 hover:bg-teal-200"><Check className="w-3.5 h-3.5" /></button>
                        <button onClick={() => setEditingTitleId(null)} className="p-1.5 rounded bg-slate-100 text-slate-500 hover:bg-slate-200"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-bold text-slate-800">{selectedNote.title}</h2>
                        <button onClick={() => startEditTitle(selectedNote)} className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-teal-600">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => handleDeleteNote(selectedNote.id)} className="p-1 rounded hover:bg-red-50 text-slate-400 hover:text-red-500 ml-auto">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-semibold uppercase ${
                        selectedNote.content_type === 'table' ? 'bg-blue-50 text-blue-600' : 'bg-amber-50 text-amber-600'
                      }`}>
                        {selectedNote.content_type === 'table' ? <BarChart2 className="w-2.5 h-2.5 inline mr-1" /> : <AlignLeft className="w-2.5 h-2.5 inline mr-1" />}
                        {selectedNote.content_type}
                      </span>
                      {selectedNote.is_auto_populated && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-teal-50 text-teal-600">
                          Auto-populated from Tally
                        </span>
                      )}
                      <button
                        onClick={() => handleUpdateNote({
                          content_type: selectedNote.content_type === 'table' ? 'text' : 'table',
                        })}
                        className="text-[9px] text-slate-400 hover:text-teal-600 underline"
                      >
                        Switch to {selectedNote.content_type === 'table' ? 'text' : 'table'}
                      </button>
                    </div>
                    {selectedPlacement && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-100 text-slate-600">
                          {selectedPlacement.identifier}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-indigo-50 text-indigo-700">
                          {selectedPlacement.statementName}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-50 text-slate-600 max-w-full truncate"
                          title={selectedPlacement.lineSummary}
                        >
                          {selectedPlacement.lineSummary}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Balance validation bar */}
                <NoteBalanceBar result={validationMap[selectedNote.note_number]} />

                {/* Note content */}
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  {selectedNote.content_type === 'table' ? (
                    selectedNote.extra?.table_format?.type
                      ? <NoteFormatRenderer key={selectedNote.id} note={selectedNote} onDrilldown={handleNoteDrilldown} onUpdateNote={handleUpdateNote} />
                      : <NoteTableEditor
                          key={selectedNote.id}
                          note={selectedNote}
                          onUpdate={handleUpdateNote}
                        />
                  ) : (
                    <NoteTextEditor
                      key={selectedNote.id}
                      note={selectedNote}
                      onUpdate={handleUpdateNote}
                    />
                  )}
                </div>

                {/* Accounting policy suggestion */}
                <div className="mt-4">
                  {!policyText ? (
                    <button
                      onClick={handleLoadPolicy}
                      disabled={loadingPolicy}
                      className="text-[10px] text-slate-400 hover:text-teal-600 flex items-center gap-1 transition"
                    >
                      {loadingPolicy ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                      Show standard accounting policy text
                    </button>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-200 p-4 bg-slate-50">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Standard Accounting Policy (Suggestion)</span>
                        <button onClick={() => setPolicyText(null)} className="text-[9px] text-slate-400 hover:text-slate-600">Hide</button>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">{policyText}</p>
                      <button
                        onClick={() => handleUpdateNote({ content_type: 'text', text_content: policyText })}
                        className="mt-2 text-[10px] text-teal-600 hover:text-teal-800 font-medium"
                      >
                        {'\u21B3'} Copy to note as text content
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {ledgerDrilldownRequest && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
          <button
            className="absolute inset-0 bg-slate-900/45"
            onClick={closeLedgerDrilldown}
            aria-label="Close ledger details popup"
          />
          <div className="relative w-[min(96vw,1200px)] max-h-[88vh] bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Ledger Details</h3>
                <p className="text-[11px] text-slate-500">
                  Note {ledgerDrilldownRequest.noteNumber} | {ledgerDrilldownRequest.noteTitle}
                </p>
                <p className="text-[11px] text-indigo-700 font-medium mt-0.5">
                  {ledgerDrilldownRequest.rowLabel}
                </p>
                {ledgerDrilldownRequest.sectionLabel && (
                  <p className="text-[10px] text-slate-500">
                    Section: {ledgerDrilldownRequest.sectionLabel}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportLedgerDrilldownCsv}
                  disabled={ledgerDrilldownLoading || ledgerDrilldownRows.length === 0}
                  className="h-8 px-2.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                  title="Export ledger details as CSV"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
                <button
                  onClick={handleExportLedgerDrilldownExcel}
                  disabled={ledgerDrilldownLoading || ledgerDrilldownRows.length === 0}
                  className="h-8 px-2.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                  title="Export ledger details as Excel"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  onClick={closeLedgerDrilldown}
                  className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {!ledgerDrilldownLoading && !ledgerDrilldownError && (
              <div className="px-4 py-3 border-b border-slate-100 grid grid-cols-2 md:grid-cols-6 gap-2 bg-slate-50/60">
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Ledgers</p>
                  <p className="text-xs font-semibold text-slate-800">{ledgerDrilldownRows.length}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Value Total</p>
                  <p className="text-xs font-semibold text-indigo-700">{fmt(ledgerDrilldownTotals.value)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Opening Total</p>
                  <p className="text-xs font-semibold text-slate-800">{fmt(ledgerDrilldownTotals.opening)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Dr Total</p>
                  <p className="text-xs font-semibold text-emerald-700">{fmt(ledgerDrilldownTotals.dr)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Cr Total</p>
                  <p className="text-xs font-semibold text-rose-700">{fmt(ledgerDrilldownTotals.cr)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Closing Total</p>
                  <p className="text-xs font-semibold text-slate-800">{fmt(ledgerDrilldownTotals.closing)}</p>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto">
              {ledgerDrilldownLoading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading ledger details...
                </div>
              ) : ledgerDrilldownError ? (
                <div className="py-16 text-center text-sm text-red-600">{ledgerDrilldownError}</div>
              ) : ledgerDrilldownRows.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  No ledgers found for this sub-sub note mapping.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold">Ledger</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Group</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Cost Centres</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Value</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Opening</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Dr</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Cr</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Closing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledgerDrilldownRows.map((row, idx) => {
                      const ledgerKey = String(row.ledger || '').trim();
                      const costState = ledgerCostCentres[ledgerKey];
                      return (
                        <Fragment key={`${row.ledger}-${idx}`}>
                          <tr key={`${row.ledger}-${idx}`} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2.5 text-slate-800 font-medium">{row.ledger}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.group || '-'}</td>
                            <td className="px-3 py-2.5 text-slate-600">
                              <button
                                onClick={() => toggleLedgerCostCentre(ledgerKey)}
                                disabled={!ledgerKey}
                                className="h-7 px-2 rounded-md border border-slate-200 text-[10px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1"
                              >
                                {costState?.loading ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                                {costState?.expanded ? 'Hide' : 'View'}
                              </button>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-indigo-700 font-medium">{fmt(computeLedgerDisplayAmount(row))}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{fmt(Number(row.opening || 0))}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{fmt(Number(row.dr || 0))}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-rose-700">{fmt(Number(row.cr || 0))}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">{fmt(Number(row.closing || 0))}</td>
                          </tr>
                          {costState?.expanded && (
                            <tr key={`${row.ledger}-${idx}-cc`} className="bg-cyan-50/25">
                              <td colSpan={8} className="px-3 py-3">
                                <div className="rounded-lg border border-cyan-100 bg-white overflow-hidden">
                                  <div className="px-3 py-2 border-b border-cyan-100 bg-cyan-50/50">
                                    <div className="flex items-center justify-between gap-2">
                                      <div>
                                        <p className="text-[11px] font-semibold text-cyan-800">Cost Centre Allocations</p>
                                        <p className="text-[10px] text-slate-500">
                                          {ledgerKey}
                                          {periodDateRange ? ` | ${periodDateRange.start_date} to ${periodDateRange.end_date}` : ''}
                                        </p>
                                      </div>
                                      {!costState.loading && !costState.error && (
                                        <div className="flex items-center gap-2 text-[10px]">
                                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                                            Dr {fmt(costState.totals.dr_amount)}
                                          </span>
                                          <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold">
                                            Cr {fmt(costState.totals.cr_amount)}
                                          </span>
                                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                                            Net {fmt(costState.totals.net_amount)}
                                          </span>
                                          <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-700 font-semibold">
                                            Maintained {costState.statusSummary.maintained}
                                          </span>
                                          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold">
                                            Partial {costState.statusSummary.partial_allocation}
                                          </span>
                                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                                            Not Maintained {costState.statusSummary.not_maintained}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {costState.loading ? (
                                    <div className="px-3 py-4 text-[11px] text-slate-500 inline-flex items-center gap-1.5">
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      Loading cost centre allocations...
                                    </div>
                                  ) : costState.error ? (
                                    <div className="px-3 py-4 text-[11px] text-red-600">{costState.error}</div>
                                  ) : costState.rows.length === 0 ? (
                                    <div className="px-3 py-4 text-[11px] text-slate-500">
                                      {costState.statusSummary.not_maintained > 0
                                        ? `Cost centre not maintained for ${costState.statusSummary.not_maintained} ledger line(s) in selected period.`
                                        : 'No cost centre allocations found for this ledger in the selected period.'}
                                    </div>
                                  ) : (
                                    <div className="overflow-x-auto">
                                      <table className="w-full text-[11px]">
                                        <thead className="bg-slate-50 text-slate-500 uppercase tracking-wide text-[9px]">
                                          <tr>
                                            <th className="px-2 py-1.5 text-left font-semibold">Date</th>
                                            <th className="px-2 py-1.5 text-left font-semibold">Voucher</th>
                                            <th className="px-2 py-1.5 text-left font-semibold">Type</th>
                                            <th className="px-2 py-1.5 text-left font-semibold">Cost Centre</th>
                                            <th className="px-2 py-1.5 text-left font-semibold">Category</th>
                                            <th className="px-2 py-1.5 text-left font-semibold">Source</th>
                                            <th className="px-2 py-1.5 text-right font-semibold">Debit</th>
                                            <th className="px-2 py-1.5 text-right font-semibold">Credit</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                          {costState.rows.map((item) => (
                                            <tr key={item.id} className="hover:bg-slate-50/60">
                                              <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">{formatDrilldownDate(item.voucher_date)}</td>
                                              <td className="px-2 py-1.5 text-indigo-700 font-medium whitespace-nowrap">
                                                {item.voucher_id ? (
                                                  <a href={`/vouchers/${item.voucher_id}`} target="_blank" rel="noreferrer" className="hover:underline">
                                                    {item.voucher_number || `#${item.voucher_id}`}
                                                  </a>
                                                ) : (item.voucher_number || '-')}
                                              </td>
                                              <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">{item.voucher_type || '-'}</td>
                                              <td className="px-2 py-1.5 text-slate-700">{item.cost_centre_name || '-'}</td>
                                              <td className="px-2 py-1.5 text-slate-500">{item.category_name || '-'}</td>
                                              <td className="px-2 py-1.5 text-slate-500">{item.source_path || '-'}</td>
                                              <td className="px-2 py-1.5 text-right tabular-nums text-emerald-700">
                                                {item.is_debit ? fmt(Number(item.amount || 0)) : '-'}
                                              </td>
                                              <td className="px-2 py-1.5 text-right tabular-nums text-rose-700">
                                                {!item.is_debit ? fmt(Number(item.amount || 0)) : '-'}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    <tr className="bg-slate-50/70 border-t border-slate-200">
                      <td colSpan={3} className="px-3 py-2.5 text-slate-800 font-bold">Total</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-indigo-800 font-bold">{fmt(ledgerDrilldownTotals.value)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 font-bold">{fmt(ledgerDrilldownTotals.opening)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-800 font-bold">{fmt(ledgerDrilldownTotals.dr)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-rose-800 font-bold">{fmt(ledgerDrilldownTotals.cr)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 font-bold">{fmt(ledgerDrilldownTotals.closing)}</td>
                    </tr>
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


