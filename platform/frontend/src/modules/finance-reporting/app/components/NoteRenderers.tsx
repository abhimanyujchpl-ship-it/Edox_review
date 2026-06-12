// @ts-nocheck
/**
 * NoteRenderers â€” Note-type-specific table renderers for Notes to Accounts.
 *
 * Renders different table formats based on note.extra.table_format.type:
 *   - simple: Particulars | Current | Previous
 *   - split_current_noncurrent: Two sections (Non-current and Current)
 *   - movement_schedule: Gross block â†’ Depreciation â†’ Net carrying (for PPE / Investment Property)
 *   - with_ageing: Main table + ECL movement + ageing schedule
 *   - share_capital: Authorized/Issued + reconciliation + holdings
 *   - other_equity: Retained earnings + Capital reserve movements
 *   - borrowings: NC/Current split + detail tables + pledged assets
 *   - deferred_tax: DTA/DTL + reconciliation + movement
 *   - tax: Current/Deferred tax + reconciliation
 *   - revenue: Income breakdown + sub-tables
 *   - ratios: Financial ratio cards
 *   - related_party: Party list + transactions + balances
 *   - financial_instruments: Carrying value / fair value matrix
 *   - risk_management: Interest rate / credit / liquidity
 *   - leases: Lease income + future rentals
 *   - commitments: Capital commitments + contingent text
 */
import React from 'react';
import { fmt, type FinancialNote, type NoteTableRow, type NoteTableFormat, type NoteFormatSection, type NoteFormatRow } from '../hooks/useFinancials';

export interface NoteLedgerDrilldownRequest {
  noteId: number;
  periodId: number;
  noteNumber: string;
  noteTitle: string;
  noteIdentifier: string;
  statement: string;
  rowLabel: string;
  rowKey: string;
  sectionLabel: string;
  sectionKey: string;
  currentValue: number;
  previousValue: number;
}

// â”€â”€â”€ Helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const cn = (...cls: (string | false | undefined | null)[]) => cls.filter(Boolean).join(' ');

/** Resolve a format row (string or object) to label + metadata */
function resolveRow(r: string | NoteFormatRow | null | undefined): NoteFormatRow {
  if (typeof r === 'string') return { label: r };
  if (!r || typeof r !== 'object') return { label: '' };
  return { ...r, label: typeof r.label === 'string' ? r.label : '' };
}

function safeLower(value: unknown): string {
  return typeof value === 'string' ? value.toLowerCase() : '';
}

function includesLower(value: unknown, token: string): boolean {
  return safeLower(value).includes(token.toLowerCase());
}

/** Find a table_data row by label (case-insensitive partial match) */
function findDataRow(
  rows: NoteTableRow[],
  label?: string | null,
  sectionLabel?: string,
): NoteTableRow | undefined {
  const idx = findDataRowIndex(rows, label, sectionLabel);
  return idx >= 0 ? rows[idx] : undefined;
}

function findDataRowIndex(
  rows: NoteTableRow[],
  label?: string | null,
  sectionLabel?: string,
): number {
  const lower = safeLower(label);
  if (!lower) return -1;
  const targetKey = toKey(lower);
  const sectionKey = toKey(sectionLabel ?? '');

  let fallbackIndex = -1;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const rowLabel = safeLower(r.label);
    const rowKey = toKey(String(r.row_key ?? ''));
    const labelMatches =
      rowLabel.includes(lower) ||
      rowKey === targetKey ||
      toKey(rowLabel) === targetKey;
    if (!labelMatches) continue;

    if (!sectionKey) return i;

    const rowSection = toKey(String(r.section_key ?? r.group ?? ''));
    if (rowSection === sectionKey) return i;
    if (!rowSection && fallbackIndex < 0) fallbackIndex = i;
  }
  return fallbackIndex;
}

interface RenderedRowTarget {
  label: string;
  sectionLabel?: string;
}

function collectRenderedRowIndexes(
  rows: NoteTableRow[],
  targets: RenderedRowTarget[],
): Set<number> {
  const indexes = new Set<number>();
  for (const target of targets) {
    const idx = findDataRowIndex(rows, target.label, target.sectionLabel);
    if (idx >= 0) indexes.add(idx);
  }
  return indexes;
}

/** Get value from table_data by label */
function getVal(
  rows: NoteTableRow[],
  label?: string | null,
  field: 'current' | 'previous' = 'current',
  sectionLabel?: string,
): number {
  const row = findDataRow(rows, label, sectionLabel);
  return row ? (row[field] ?? 0) : 0;
}

function toKey(value: unknown): string {
  return safeLower(value)
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

type NoteDrilldownHandler = (payload: NoteLedgerDrilldownRequest) => void;

interface NoteDrilldownContextValue {
  note: FinancialNote;
  rows: NoteTableRow[];
  onDrilldown?: NoteDrilldownHandler;
  onUpdateNote?: (data: Partial<FinancialNote>) => Promise<void>;
}

const NoteDrilldownContext = React.createContext<NoteDrilldownContextValue | null>(null);

function getNoteStatement(note: FinancialNote): string {
  const linked = note.extra?.statement_link?.statement;
  if (typeof linked === 'string' && linked.trim()) return linked.trim();
  const direct = note.extra?.statement;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  return '';
}

function buildDrilldownRequest(
  note: FinancialNote,
  rows: NoteTableRow[],
  rowLabel: string,
  currentValue: number,
  previousValue: number,
  sectionLabel?: string,
  options?: {
    rowKeyOverride?: string;
    sectionKeyOverride?: string;
    rowLabelOverride?: string;
  },
): NoteLedgerDrilldownRequest | null {
  const normalizedLabel = rowLabel.trim();
  if (!normalizedLabel) return null;

  const matchedRow =
    findDataRow(rows, normalizedLabel, sectionLabel) ??
    (!sectionLabel ? findDataRow(rows, normalizedLabel) : undefined);
  const overrideRowKey = String(options?.rowKeyOverride ?? '').trim();
  const overrideSectionKey = String(options?.sectionKeyOverride ?? '').trim();
  const overrideRowLabel = String(options?.rowLabelOverride ?? '').trim();
  const rowKey = overrideRowKey || String(matchedRow?.row_key ?? '').trim() || toKey(normalizedLabel);
  const derivedSectionKey =
    overrideSectionKey ||
    String(matchedRow?.section_key ?? matchedRow?.group ?? '').trim() ||
    String(sectionLabel ?? '').trim();

  return {
    noteId: note.id,
    periodId: note.period_id,
    noteNumber: note.note_number,
    noteTitle: note.title,
    noteIdentifier:
      (typeof note.extra?.note_identifier === 'string' && note.extra.note_identifier.trim()) ||
      `N${note.note_number}`,
    statement: getNoteStatement(note),
    rowLabel: overrideRowLabel || normalizedLabel,
    rowKey,
    sectionLabel: String(sectionLabel ?? '').trim(),
    sectionKey: derivedSectionKey,
    currentValue: Number.isFinite(currentValue) ? currentValue : 0,
    previousValue: Number.isFinite(previousValue) ? previousValue : 0,
  };
}

function getMovementCellValue(
  rows: NoteTableRow[],
  sectionId: string | undefined,
  rowId: string | undefined,
  category?: string,
): number | null {
  if (!sectionId || !rowId) return null;

  const secRaw = sectionId;
  const rowRaw = rowId;
  const catRaw = category ?? 'total';

  const candidates = [
    `${secRaw}_${rowRaw}_${catRaw}`,
    `${toKey(secRaw)}_${toKey(rowRaw)}_${catRaw}`,
    `${secRaw}_${rowRaw}_${toKey(catRaw)}`,
    `${toKey(secRaw)}_${toKey(rowRaw)}_${toKey(catRaw)}`,
  ];

  for (const label of candidates) {
    const found = findDataRow(rows, label, sectionId);
    if (found) return found.current ?? 0;
  }
  return null;
}

type MovementCellMap = Record<string, number>;
type MovementMapper = (rows: NoteTableRow[], categories: string[]) => MovementCellMap;

function movementCellKey(sectionId: string, rowId: string, category: string): string {
  return `${toKey(sectionId)}_${toKey(rowId)}_${toKey(category)}`;
}

function setMovementCell(
  map: MovementCellMap,
  sectionId: string,
  rowId: string,
  category: string,
  value: number,
): void {
  map[movementCellKey(sectionId, rowId, category)] = value;
}

function getMappedMovementCellValue(
  map: MovementCellMap | undefined,
  sectionId: string | undefined,
  rowId: string | undefined,
  category?: string,
): number | null {
  if (!map || !sectionId || !rowId) return null;
  const key = movementCellKey(sectionId, rowId, category ?? 'total');
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
}

function buildInvestmentPropertyMapper(rows: NoteTableRow[], categories: string[]): MovementCellMap {
  const cellMap: MovementCellMap = {};
  const grossCurrent: Record<string, number> = {};
  const grossPrevious: Record<string, number> = {};
  const depreciationCurrent: Record<string, number> = {};
  const depreciationPrevious: Record<string, number> = {};

  const findCategory = (tokens: string[]): string | undefined =>
    categories.find(cat => {
      const ck = toKey(cat);
      return tokens.some(token => ck.includes(token));
    });

  const leaseholdCategory = findCategory(['leasehold_land', 'leasehold']);
  const freeholdCategory = findCategory(['freehold_land', 'freehold']) ?? findCategory(['land']);
  const buildingCategory = findCategory(['building']);
  const furnitureCategory = findCategory(['furniture_and_fixtures', 'furniture', 'fixtures']);
  const plantCategory = findCategory(['plant_and_equipment', 'plant', 'equipment', 'machinery']);
  const defaultCategory = plantCategory ?? buildingCategory ?? furnitureCategory ?? freeholdCategory ?? leaseholdCategory ?? categories[0];

  const classifyCategory = (label: string, group: string, isDepreciation: boolean): string => {
    const text = `${group} ${label}`.toLowerCase();

    if (text.includes('leasehold')) return leaseholdCategory ?? defaultCategory;
    if (text.includes('freehold')) return freeholdCategory ?? defaultCategory;
    if (text.includes('land')) return freeholdCategory ?? leaseholdCategory ?? defaultCategory;

    if (/(building|structure|civil|finishes|external development|plumbing|painting|glazing)/.test(text)) {
      return buildingCategory ?? defaultCategory;
    }
    if (/(furniture|fixture|false ceiling|modular)/.test(text)) {
      return furnitureCategory ?? defaultCategory;
    }
    if (/(plant|machinery|equipment|electrical|aircond|ahu|chiller|dg|transformer|ups|fire|cctv|pump)/.test(text)) {
      return plantCategory ?? defaultCategory;
    }

    if (isDepreciation) {
      if (/(furniture|fixture)/.test(text)) return furnitureCategory ?? defaultCategory;
      if (/(plant|machinery|equipment)/.test(text)) return plantCategory ?? defaultCategory;
      return buildingCategory ?? defaultCategory;
    }

    return defaultCategory;
  };

  for (const row of rows) {
    if ((row.type ?? 'row') !== 'row') continue;
    if (typeof row.row_key === 'string' && row.row_key.trim()) continue;
    if (typeof row.section_key === 'string' && row.section_key.trim()) continue;
    const label = row.label ?? '';
    const group = row.group ?? '';
    const current = Number(row.current ?? 0);
    const previous = Number(row.previous ?? 0);
    const isDepreciation = /depreciation|accumulated/.test(`${group} ${label}`.toLowerCase());
    const category = classifyCategory(label, group, isDepreciation);
    if (!category) continue;

    if (isDepreciation) {
      depreciationCurrent[category] = (depreciationCurrent[category] ?? 0) + current;
      depreciationPrevious[category] = (depreciationPrevious[category] ?? 0) + previous;
    } else {
      grossCurrent[category] = (grossCurrent[category] ?? 0) + current;
      grossPrevious[category] = (grossPrevious[category] ?? 0) + previous;
    }
  }

  for (const category of categories) {
    const gc = grossCurrent[category] ?? 0;
    const gp = grossPrevious[category] ?? 0;
    const dc = depreciationCurrent[category] ?? 0;
    const dp = depreciationPrevious[category] ?? 0;

    setMovementCell(cellMap, 'gross_block', 'close', category, gc);
    if (gp !== 0) setMovementCell(cellMap, 'gross_block', 'open', category, gp);

    setMovementCell(cellMap, 'accumulated_depreciation', 'close', category, dc);
    if (dp !== 0) setMovementCell(cellMap, 'accumulated_depreciation', 'open', category, dp);

    setMovementCell(cellMap, 'net_carrying', 'current', category, gc - dc);
    if (gp !== 0 || dp !== 0) setMovementCell(cellMap, 'net_carrying', 'previous', category, gp - dp);
  }

  const sectionRows: Array<[string, string]> = [
    ['gross_block', 'open'],
    ['gross_block', 'close'],
    ['accumulated_depreciation', 'open'],
    ['accumulated_depreciation', 'close'],
    ['net_carrying', 'current'],
    ['net_carrying', 'previous'],
  ];

  for (const [sectionId, rowId] of sectionRows) {
    const rowValues = categories
      .map(category => getMappedMovementCellValue(cellMap, sectionId, rowId, category))
      .filter((v): v is number => v !== null);
    if (rowValues.length > 0) {
      setMovementCell(cellMap, sectionId, rowId, 'total', rowValues.reduce((sum, v) => sum + v, 0));
    }
  }

  return cellMap;
}

const NOTE_MOVEMENT_MAPPERS: Record<string, MovementMapper> = {
  'INDAS-N4': buildInvestmentPropertyMapper,
};

type NoteValueMapper = (
  rows: NoteTableRow[],
  label: string,
  field: 'current' | 'previous',
  sectionLabel?: string,
) => number | null;

function rowText(row: NoteTableRow): string {
  return `${safeLower(row.label)} ${safeLower(row.group)}`;
}

function sumRows(
  rows: NoteTableRow[],
  field: 'current' | 'previous',
  predicate: (row: NoteTableRow) => boolean,
): number {
  return rows.reduce((sum, row) => {
    if ((row.type ?? 'row') !== 'row') return sum;
    if (!predicate(row)) return sum;
    return sum + Number(row[field] ?? 0);
  }, 0);
}

function includesAny(text: string, patterns: string[]): boolean {
  return patterns.some(p => text.includes(p.toLowerCase()));
}

const mapIndasN5: NoteValueMapper = (rows, label, field) => {
  const key = toKey(label);
  if (key.includes('investments_carried_at_cost')) return 0;
  if (key.includes('limited_liability_partnership')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['investment', 'llp']));
  }
  return null;
};

const mapIndasN6: NoteValueMapper = (rows, label, field) => {
  const key = toKey(label);
  if (key.includes('security_deposits')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['deposit']) && !includesAny(rowText(row), ['margin']));
  }
  if (key.includes('non_current_bank_balances')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['bank']) && !includesAny(rowText(row), ['gst', 'tax']));
  }
  if (key.includes('margin_money_deposits')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['margin']));
  }
  if (key.includes('unbilled_lease_income')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['unbilled']));
  }
  if (key.includes('receivable_from_related_parties')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['related party', 'bagmane developers', 'bagmane realty']));
  }
  return null;
};

const mapIndasN7: NoteValueMapper = (rows, label, field) => {
  const key = toKey(label);
  if (key.includes('advance_income_tax')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['advance tax', 'tds', 'tcs', 'income tax refund', 'tax receivable']));
  }
  return null;
};

const mapIndasN8: NoteValueMapper = (rows, label, field, sectionLabel) => {
  const key = toKey(label);
  const sectionKey = toKey(sectionLabel ?? '');
  const isNonCurrent = sectionKey.includes('non_current');
  const isCurrent = sectionKey.includes('current') && !isNonCurrent;

  if (key.includes('capital_advances')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['capital advance', 'land advance', 'mob adv']));
  }

  if (key.includes('deposits_with_statutory')) {
    if (isNonCurrent) return 0;
    return sumRows(rows, field, row => includesAny(rowText(row), ['gst', 'tax', 'statutory', 'government', 'refund']));
  }

  if (key === 'prepaid_expenses') {
    return sumRows(rows, field, row => {
      const text = rowText(row);
      if (!includesAny(text, ['prepaid'])) return false;
      const nonCurrentTag = includesAny(text, ['non current', 'non-current']);
      if (isNonCurrent) return nonCurrentTag;
      if (isCurrent) return !nonCurrentTag;
      return true;
    });
  }

  if (key.includes('advance_to_suppliers')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['supplier', 'advance']) && !includesAny(rowText(row), ['tax', 'gst', 'prepaid']));
  }

  if (key.includes('balances_with_statutory')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['gst', 'tax', 'statutory', 'government', 'refund']));
  }

  return null;
};

const mapIndasN9: NoteValueMapper = (rows, label, field, sectionLabel) => {
  const key = toKey(label);
  const sectionKey = toKey(sectionLabel ?? '');
  const eclTotal = Math.abs(
    sumRows(rows, field, row => includesAny(rowText(row), ['provision', 'doubtful', 'ecl', 'credit loss allowance']))
  );

  if (key === 'trade_receivables') {
    return sumRows(rows, field, row => !includesAny(rowText(row), ['provision', 'doubtful', 'ecl', 'credit loss allowance']));
  }
  if (key.includes('allowances_for_credit_loss')) {
    return eclTotal;
  }
  if (sectionKey.includes('ecl_movement') || key.includes('opening_balance') || key.includes('closing_balance') || key.includes('provided_reversed')) {
    if (key.includes('closing_balance')) return eclTotal;
    return 0;
  }
  return null;
};

const mapIndasN11: NoteValueMapper = (rows, label, field) => {
  const key = toKey(label);
  if (key.includes('current_accounts')) {
    return sumRows(rows, field, row => includesAny(rowText(row), ['bank', 'current account', 'current a/c']));
  }
  return null;
};

const mapIndasN13: NoteValueMapper = (rows, label, field, sectionLabel) => {
  const key = toKey(label);
  const sectionKey = toKey(sectionLabel ?? '');

  const byRowKey = (target: string): number | null => {
    const targetKey = toKey(target);
    const found = rows.find((row) => toKey(String(row.row_key ?? '')) === targetKey);
    return found ? Number(found[field] ?? 0) : null;
  };

  if (sectionKey.includes('retained_earnings')) {
    const opening = byRowKey('retained_earnings__opening_balance') ?? 0;
    const profit =
      byRowKey('retained_earnings__profit_for_the_period_year') ??
      byRowKey('retained_earnings__profit_for_the_period') ??
      byRowKey('retained_earnings__profit_loss_for_the_year') ??
      sumRows(rows, field, (row) => includesAny(rowText(row), ['profit/(loss)', 'profit for the period', 'profit for the year']));
    const oci = byRowKey('retained_earnings__other_comprehensive_income') ?? 0;
    const closing = byRowKey('retained_earnings__closing_balance');

    if (key.includes('opening_balance')) return opening;
    if (key.includes('profit_for_the_period') || key.includes('profit_for_the_year') || key.includes('profit_loss')) return profit;
    if (key.includes('other_comprehensive_income')) return oci;
    if (key.includes('closing_balance')) return closing ?? (opening + profit + oci);
    return null;
  }

  if (sectionKey.includes('capital_reserve')) {
    const opening = byRowKey('capital_reserve__opening_balance') ?? 0;
    const additions =
      byRowKey('capital_reserve__additions_pursuant_to_scheme_of_arrangement') ??
      byRowKey('capital_reserve__additions') ??
      0;
    const closing = byRowKey('capital_reserve__closing_balance');

    if (key.includes('opening_balance')) return opening;
    if (key.includes('additions_pursuant_to_scheme_of_arrangement') || key === 'additions') return additions;
    if (key.includes('closing_balance')) return closing ?? (opening + additions);
    return null;
  }

  return null;
};

const NOTE_VALUE_MAPPERS: Record<string, NoteValueMapper> = {
  'INDAS-N5': mapIndasN5,
  'INDAS-N6': mapIndasN6,
  'INDAS-N7': mapIndasN7,
  'INDAS-N8': mapIndasN8,
  'INDAS-N9': mapIndasN9,
  'INDAS-N11': mapIndasN11,
  'INDAS-N13': mapIndasN13,
};

function getValForNote(
  note: FinancialNote,
  rows: NoteTableRow[],
  label: string,
  field: 'current' | 'previous' = 'current',
  sectionLabel?: string,
): number {
  const directRow =
    findDataRow(rows, label, sectionLabel) ??
    (!sectionLabel ? findDataRow(rows, label) : undefined);
  const hasExplicitRowMapping = Boolean(
    directRow && (
      (typeof directRow.row_key === 'string' && directRow.row_key.trim()) ||
      (typeof directRow.section_key === 'string' && directRow.section_key.trim()) ||
      (typeof directRow.source === 'string' && directRow.source.trim().toLowerCase() === 'note_row_mapping')
    )
  );
  if (hasExplicitRowMapping && directRow) {
    return Number(directRow[field] ?? 0);
  }

  const identifier =
    (typeof note.extra?.note_identifier === 'string' && note.extra.note_identifier.trim()) ||
    `INDAS-N${note.note_number}`;
  const mapper = NOTE_VALUE_MAPPERS[identifier];
  if (mapper) {
    const mapped = mapper(rows, label, field, sectionLabel);
    if (mapped !== null) return mapped;
  }
  if (directRow) return Number(directRow[field] ?? 0);
  return getVal(rows, label, field, sectionLabel);
}

// â”€â”€â”€ Shared table primitives â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function TH({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th className={cn('text-left py-2 px-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b-2 border-slate-300', className)}>
      {children}
    </th>
  );
}

function THR({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <TH className={cn('text-right', className)}>{children}</TH>;
}

function SectionHeader({ label, colSpan = 4 }: { label: string; colSpan?: number }) {
  return (
    <tr className="bg-slate-50">
      <td colSpan={colSpan} className="py-2 px-3 text-[11px] font-bold text-slate-700 border-b border-slate-200">
        {label}
      </td>
    </tr>
  );
}

function SubSectionHeader({ label, colSpan = 4 }: { label: string; colSpan?: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="py-1.5 px-3 text-[10px] font-semibold text-slate-500 italic border-b border-slate-100">
        {label}
      </td>
    </tr>
  );
}

function DataRow({ label, current, previous, indent = 0, bold = false, border = false, deduction = false, sectionLabel }: {
  label: string; current: number; previous: number;
  indent?: number; bold?: boolean; border?: boolean; deduction?: boolean; sectionLabel?: string;
}) {
  const drilldownContext = React.useContext(NoteDrilldownContext);
  const drilldownPayload = React.useMemo(() => {
    if (!drilldownContext?.onDrilldown) return null;
    return buildDrilldownRequest(
      drilldownContext.note,
      drilldownContext.rows,
      label,
      current,
      previous,
      sectionLabel,
    );
  }, [drilldownContext, label, current, previous, sectionLabel]);
  const isClickable = Boolean(drilldownPayload && drilldownContext?.onDrilldown);
  const triggerDrilldown = () => {
    if (!drilldownPayload || !drilldownContext?.onDrilldown) return;
    drilldownContext.onDrilldown(drilldownPayload);
  };

  return (
    <tr className={cn('border-b', border ? 'border-slate-300' : 'border-slate-50', 'hover:bg-slate-50/50')}>
      <td
        className={cn(
          'py-1.5 px-3 text-[11px]',
          bold ? 'font-bold text-slate-800' : 'text-slate-600',
          isClickable && 'cursor-pointer hover:text-teal-700'
        )}
        style={{ paddingLeft: `${12 + indent * 16}px` }}
        onClick={isClickable ? triggerDrilldown : undefined}
        title={isClickable ? 'View mapped ledgers' : undefined}
      >
        {deduction ? `Less: ${label}` : label}
      </td>
      <td
        className={cn(
          'py-1.5 px-3 text-right text-[11px] tabular-nums',
          bold ? 'font-bold text-slate-800' : 'text-slate-600',
          isClickable && 'cursor-pointer hover:text-teal-700'
        )}
        onClick={isClickable ? triggerDrilldown : undefined}
        title={isClickable ? 'View mapped ledgers' : undefined}
      >
        {current === 0 && !bold ? '-' : fmt(current)}
      </td>
      <td
        className={cn(
          'py-1.5 px-3 text-right text-[11px] tabular-nums',
          bold ? 'font-bold text-slate-800' : 'text-slate-600',
          isClickable && 'cursor-pointer hover:text-teal-700'
        )}
        onClick={isClickable ? triggerDrilldown : undefined}
        title={isClickable ? 'View mapped ledgers' : undefined}
      >
        {previous === 0 && !bold ? '-' : fmt(previous)}
      </td>
    </tr>
  );
}

function TotalRow({ label, current, previous, double = false }: {
  label: string; current: number; previous: number; double?: boolean;
}) {
  return (
    <tr className={cn(double ? 'border-t-2 border-b-2 border-slate-700' : 'border-t border-b border-slate-300')}>
      <td className="py-2 px-3 text-[11px] font-bold text-slate-800">{label}</td>
      <td className="py-2 px-3 text-right text-[11px] font-bold text-slate-900 tabular-nums">{fmt(current)}</td>
      <td className="py-2 px-3 text-right text-[11px] font-bold text-slate-900 tabular-nums">{fmt(previous)}</td>
    </tr>
  );
}

function EmptyNote() {
  return (
    <div className="text-center py-6 text-xs text-slate-400">
      No data. Run <strong>Compute from Tally</strong> to auto-populate.
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// SIMPLE TABLE â€” Particulars | Current | Previous
// Used by: Note 7, 11, 19, 20, 21, 24, 31
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function SimpleNoteTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [{ label: '', rows: format.rows ?? [] }];
  const renderedTargets = React.useMemo<RenderedRowTarget[]>(() => {
    const targets: RenderedRowTarget[] = [];
    for (const sec of sections) {
      const sectionLabel = sec.label ?? undefined;
      for (const fr of (sec.rows ?? []).map(resolveRow)) {
        if (fr.is_heading || fr.is_total) continue;
        if (fr.sub_rows) {
          for (const sr of fr.sub_rows) {
            targets.push({ label: sr, sectionLabel });
          }
          continue;
        }
        targets.push({ label: fr.label, sectionLabel });
      }
    }
    return targets;
  }, [sections]);
  const renderedRowIndexes = React.useMemo(
    () => collectRenderedRowIndexes(rows, renderedTargets),
    [rows, renderedTargets],
  );
  const unmappedFallbackRows = rows.filter((row, idx) => {
    if ((row.type ?? 'row') !== 'row') return false;
    return !renderedRowIndexes.has(idx);
  });
  const unmappedFallbackTotal = React.useMemo(
    () => unmappedFallbackRows.reduce(
      (acc, row) => ({
        current: acc.current + Number(row.current ?? 0),
        previous: acc.previous + Number(row.previous ?? 0),
      }),
      { current: 0, previous: 0 },
    ),
    [unmappedFallbackRows],
  );

  return (
    <div className="space-y-2">
      {unmappedFallbackRows.length > 0 && (
        <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-medium text-amber-800">
          Unmapped rows included in total: {unmappedFallbackRows.length} | Current {fmt(unmappedFallbackTotal.current)} | Previous {fmt(unmappedFallbackTotal.previous)}
        </div>
      )}
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr>
            <TH className="w-[50%]">Particulars</TH>
            <THR className="w-[25%]">As at Current Period</THR>
            <THR className="w-[25%]">As at Previous Period</THR>
          </tr>
        </thead>
        <tbody>
          {sections.map((sec, si) => {
            const sectionRows = (sec.rows ?? []).map(resolveRow);
            return (
              <React.Fragment key={si}>
                {sec.label && <SectionHeader label={sec.label} colSpan={3} />}
                {(sec as NoteFormatSection).sub_label && (
                  <SubSectionHeader label={(sec as NoteFormatSection).sub_label!} colSpan={3} />
                )}
                {sectionRows.map((fr, ri) => {
                  if (fr.is_heading) return <SectionHeader key={ri} label={fr.label} colSpan={3} />;
                  if (fr.is_total) {
                    const cur = getValForNote(note, rows, fr.label, 'current', sec.label);
                    const prev = getValForNote(note, rows, fr.label, 'previous', sec.label);
                    return <TotalRow key={ri} label={fr.label} current={cur} previous={prev} />;
                  }
                  if (fr.sub_rows) {
                    return (
                      <React.Fragment key={ri}>
                        <SectionHeader label={fr.label} colSpan={3} />
                        {fr.sub_rows.map((sr, sri) => (
                          <DataRow
                            key={sri}
                            label={sr}
                            current={getValForNote(note, rows, sr, 'current', sec.label)}
                            previous={getValForNote(note, rows, sr, 'previous', sec.label)}
                            indent={1}
                            sectionLabel={sec.label}
                          />
                        ))}
                      </React.Fragment>
                    );
                  }
                  return (
                    <DataRow
                      key={ri}
                      label={fr.label}
                      current={getValForNote(note, rows, fr.label, 'current', sec.label)}
                      previous={getValForNote(note, rows, fr.label, 'previous', sec.label)}
                      deduction={fr.is_deduction}
                      sectionLabel={sec.label}
                    />
                  );
                })}
              </React.Fragment>
            );
          })}
          {unmappedFallbackRows.length > 0 && (
            <>
              <SectionHeader label="Other mapped items" colSpan={3} />
              {unmappedFallbackRows.map((row, idx) => (
                <DataRow
                  key={`fallback-${idx}`}
                  label={String(row.label ?? 'Unnamed ledger')}
                  current={Number(row.current ?? 0)}
                  previous={Number(row.previous ?? 0)}
                  sectionLabel={String(row.group ?? '')}
                />
              ))}
            </>
          )}
          {/* Auto total */}
          <TotalRow
            label="Total"
            current={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.current ?? 0), 0)}
            previous={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.previous ?? 0), 0)}
            double
          />
        </tbody>
      </table>
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// SPLIT CURRENT / NON-CURRENT â€” Two partitions
// Used by: Note 6, 8, 15, 16
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function SplitCurrentNonCurrentTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [];
  const renderedTargets = React.useMemo<RenderedRowTarget[]>(() => {
    const targets: RenderedRowTarget[] = [];
    for (const sec of sections) {
      const sectionLabel = sec.label ?? undefined;
      for (const fr of (sec.rows ?? []).map(resolveRow)) {
        if (fr.is_heading || fr.is_total) continue;
        if (fr.sub_rows) {
          for (const sr of fr.sub_rows) {
            targets.push({ label: sr, sectionLabel });
          }
          continue;
        }
        targets.push({ label: fr.label, sectionLabel });
      }
    }
    return targets;
  }, [sections]);
  const renderedRowIndexes = React.useMemo(
    () => collectRenderedRowIndexes(rows, renderedTargets),
    [rows, renderedTargets],
  );
  const unmappedFallbackRows = rows.filter((row, idx) => {
    if ((row.type ?? 'row') !== 'row') return false;
    return !renderedRowIndexes.has(idx);
  });
  const unmappedFallbackTotal = React.useMemo(
    () => unmappedFallbackRows.reduce(
      (acc, row) => ({
        current: acc.current + Number(row.current ?? 0),
        previous: acc.previous + Number(row.previous ?? 0),
      }),
      { current: 0, previous: 0 },
    ),
    [unmappedFallbackRows],
  );

  return (
    <div className="space-y-2">
      {unmappedFallbackRows.length > 0 && (
        <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-medium text-amber-800">
          Unmapped rows included in total: {unmappedFallbackRows.length} | Current {fmt(unmappedFallbackTotal.current)} | Previous {fmt(unmappedFallbackTotal.previous)}
        </div>
      )}
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr>
            <TH className="w-[50%]">Particulars</TH>
            <THR className="w-[25%]">As at Current Period</THR>
            <THR className="w-[25%]">As at Previous Period</THR>
          </tr>
        </thead>
        <tbody>
          {sections.map((sec, si) => {
            const sectionRows = (sec.rows ?? []).map(resolveRow);
            const sectionTotal = {
              current: sectionRows.reduce((s, fr) => s + getValForNote(note, rows, fr.label, 'current', sec.label), 0),
              previous: sectionRows.reduce((s, fr) => s + getValForNote(note, rows, fr.label, 'previous', sec.label), 0),
            };
            return (
              <React.Fragment key={si}>
                <SectionHeader label={sec.label} colSpan={3} />
                {sec.sub_label && <SubSectionHeader label={sec.sub_label} colSpan={3} />}
                {sectionRows.map((fr, ri) => (
                  <DataRow
                    key={ri}
                    label={fr.label}
                    current={getValForNote(note, rows, fr.label, 'current', sec.label)}
                    previous={getValForNote(note, rows, fr.label, 'previous', sec.label)}
                    indent={1}
                    sectionLabel={sec.label}
                  />
                ))}
                <TotalRow label={`Total ${sec.label}`} current={sectionTotal.current} previous={sectionTotal.previous} />
              </React.Fragment>
            );
          })}
          {unmappedFallbackRows.length > 0 && (
            <>
              <SectionHeader label="Other mapped items" colSpan={3} />
              {unmappedFallbackRows.map((row, idx) => (
                <DataRow
                  key={`split-fallback-${idx}`}
                  label={String(row.label ?? 'Unnamed ledger')}
                  current={Number(row.current ?? 0)}
                  previous={Number(row.previous ?? 0)}
                  sectionLabel={String(row.group ?? '')}
                />
              ))}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// MOVEMENT SCHEDULE â€” Gross Block / Accumulated Depreciation / Net Carrying
// Used by: Note 4 (Investment Property), PPE, Intangible Assets
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function MovementScheduleTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const categories = format.asset_categories ?? ['Total'];
  const sections = format.sections ?? [];
  const noteIdentifier = note.extra?.note_identifier ?? '';
  const isInvestmentProperty = noteIdentifier === 'INDAS-N4' || note.note_number === '4';
  const mapper = NOTE_MOVEMENT_MAPPERS[noteIdentifier] ?? (note.note_number === '4' ? buildInvestmentPropertyMapper : undefined);
  const mappedRows = mapper ? mapper(rows, categories) : undefined;
  const drilldownContext = React.useContext(NoteDrilldownContext);
  const movementWrapRef = React.useRef<HTMLDivElement | null>(null);
  const [activeMovementEditCell, setActiveMovementEditCell] = React.useState<string | null>(null);
  const [activeSupplementaryEditCell, setActiveSupplementaryEditCell] = React.useState<string | null>(null);

  const parseNumericInput = React.useCallback((raw: string): number | null => {
    const normalized = raw.replace(/,/g, '').trim();
    if (!normalized) return null;
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }, []);

  const formatManualDisplayValue = React.useCallback((raw: string | number | null | undefined, isNumeric: boolean): string => {
    if (raw === null || raw === undefined) return '-';
    const text = String(raw).trim();
    if (!text) return '-';
    if (!isNumeric) return text;
    const parsed = Number.parseFloat(text.replace(/,/g, ''));
    return Number.isFinite(parsed) ? fmt(parsed) : text;
  }, []);
  const sectionMetaById = React.useMemo(() => {
    const map: Record<string, { label: string; rowLabels: Record<string, string> }> = {};
    for (const sec of sections) {
      const secId = String(sec.id || toKey(sec.label || '')).trim();
      if (!secId) continue;
      const rowLabels: Record<string, string> = {};
      for (const fr of (sec.rows ?? []).map(resolveRow)) {
        const rowId = String(fr.id || toKey(fr.label || '')).trim();
        if (!rowId) continue;
        rowLabels[rowId] = fr.label;
      }
      map[secId] = { label: sec.label, rowLabels };
    }
    return map;
  }, [sections]);
  const manualSupplementary = React.useMemo(() => {
    const raw = note.extra?.manual_supplementary;
    return raw && typeof raw === 'object' ? (raw as Record<string, Record<string, Record<string, string>>>) : {};
  }, [note.extra]);
  const manualMovementValues = React.useMemo(() => {
    const raw = note.extra?.manual_movement;
    return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {};
  }, [note.extra]);

  React.useEffect(() => {
    if (movementWrapRef.current) movementWrapRef.current.scrollLeft = 0;
  }, [note.id, note.note_number, categories.length]);

  React.useEffect(() => {
    setActiveMovementEditCell(null);
    setActiveSupplementaryEditCell(null);
  }, [note.id, note.note_number]);

  const touchManualTracking = React.useCallback((extraBase: Record<string, unknown>, key: string) => {
    const existingTracking = (extraBase.manual_tracking && typeof extraBase.manual_tracking === 'object')
      ? (extraBase.manual_tracking as Record<string, unknown>)
      : {};
    return {
      ...extraBase,
      manual_tracking: {
        ...existingTracking,
        [key]: new Date().toISOString(),
      },
    };
  }, []);

  const persistMovementManualValue = React.useCallback(async (
    sectionId: string,
    rowId: string,
    category: string,
    value: number | null,
  ) => {
    if (!isInvestmentProperty || !drilldownContext?.onUpdateNote) return;

    const catKey = toKey(category) || 'total';
    const rowKey = `${sectionId}_${rowId}_${catKey}`;
    const secMeta = sectionMetaById[sectionId];
    const sectionLabel = secMeta?.label || sectionId;
    const rowLabel = secMeta?.rowLabels[rowId] || rowId;
    const displayLabel = `${sectionLabel} - ${rowLabel} - ${category}`;

    const nextRows: NoteTableRow[] = [...rows];
    const idx = nextRows.findIndex((r) => String(r.row_key || '').trim() === rowKey);

    if (value === null) {
      if (idx >= 0 && String(nextRows[idx].source || '').trim() === 'manual_input') {
        nextRows.splice(idx, 1);
      }
      const extraBase = (note.extra && typeof note.extra === 'object')
        ? ({ ...note.extra } as Record<string, unknown>)
        : ({} as Record<string, unknown>);
      const manualMovement = (extraBase.manual_movement && typeof extraBase.manual_movement === 'object')
        ? ({ ...(extraBase.manual_movement as Record<string, number>) })
        : {};
      delete manualMovement[rowKey];
      extraBase.manual_movement = manualMovement;
      const nextExtra = touchManualTracking(extraBase, 'investment_property_movement_updated_at');
      await drilldownContext.onUpdateNote({ table_data: nextRows, extra: nextExtra as any });
      return;
    }

    if (idx >= 0) {
      const existing = nextRows[idx];
      nextRows[idx] = {
        ...existing,
        type: 'row',
        label: existing.label || displayLabel,
        row_key: rowKey,
        section_key: sectionId,
        group: sectionId,
        current: value,
        previous: Number(existing.previous ?? 0),
        source: 'manual_input',
      };
    } else {
      const insertAt = nextRows.findIndex((r) => (r.type ?? 'row') === 'total');
      const manualRow: NoteTableRow = {
        type: 'row',
        label: displayLabel,
        row_key: rowKey,
        section_key: sectionId,
        group: sectionId,
        current: value,
        previous: 0,
        source: 'manual_input',
      };
      if (insertAt >= 0) nextRows.splice(insertAt, 0, manualRow);
      else nextRows.push(manualRow);
    }

    const extraBase = (note.extra && typeof note.extra === 'object')
      ? ({ ...note.extra } as Record<string, unknown>)
      : ({} as Record<string, unknown>);
    const manualMovement = (extraBase.manual_movement && typeof extraBase.manual_movement === 'object')
      ? ({ ...(extraBase.manual_movement as Record<string, number>) })
      : {};
    manualMovement[rowKey] = value;
    extraBase.manual_movement = manualMovement;
    const nextExtra = touchManualTracking(extraBase, 'investment_property_movement_updated_at');

    await drilldownContext.onUpdateNote({ table_data: nextRows, extra: nextExtra as any });
  }, [isInvestmentProperty, drilldownContext, rows, sectionMetaById, note.extra, touchManualTracking]);

  const readSupplementaryCell = React.useCallback((
    tableId: string,
    rowToken: string,
    columnToken: string,
    fallbackValue: string,
  ): string => {
    const tableData = manualSupplementary[tableId];
    const rowData = tableData?.[rowToken];
    if (!rowData) return fallbackValue;
    const stored = rowData[columnToken];
    if (stored == null) return fallbackValue;
    return String(stored);
  }, [manualSupplementary]);

  const persistSupplementaryCell = React.useCallback(async (
    tableId: string,
    rowToken: string,
    columnToken: string,
    value: string,
  ) => {
    if (!isInvestmentProperty || !drilldownContext?.onUpdateNote) return;

    const extraBase = (note.extra && typeof note.extra === 'object')
      ? ({ ...note.extra } as Record<string, unknown>)
      : ({} as Record<string, unknown>);
    const manualTables = (extraBase.manual_supplementary && typeof extraBase.manual_supplementary === 'object')
      ? ({ ...(extraBase.manual_supplementary as Record<string, Record<string, Record<string, string>>>) })
      : {};
    const tableData = { ...(manualTables[tableId] || {}) };
    const rowData = { ...(tableData[rowToken] || {}) };
    rowData[columnToken] = value;
    tableData[rowToken] = rowData;
    manualTables[tableId] = tableData;
    extraBase.manual_supplementary = manualTables;

    const nextExtra = touchManualTracking(extraBase, `supplementary_${tableId}_updated_at`);
    await drilldownContext.onUpdateNote({ extra: nextExtra as any });
  }, [isInvestmentProperty, drilldownContext, note.extra, touchManualTracking]);

  const getManualMovementCellValue = React.useCallback((
    sectionId: string | undefined,
    rowId: string | undefined,
    category: string,
  ): number | null => {
    if (!isInvestmentProperty || !sectionId || !rowId) return null;
    const catKey = toKey(category) || 'total';
    const manualKey = `${sectionId}_${rowId}_${catKey}`;
    const raw = manualMovementValues[manualKey];
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }, [isInvestmentProperty, manualMovementValues]);

  const getDirectMovementCellValue = React.useCallback((
    sectionId: string | undefined,
    rowId: string | undefined,
    category: string,
  ): number | null => {
    const manualValue = getManualMovementCellValue(sectionId, rowId, category);
    if (manualValue !== null) return manualValue;
    return (
      getMovementCellValue(rows, sectionId, rowId, category) ??
      getMappedMovementCellValue(mappedRows, sectionId, rowId, category)
    );
  }, [rows, mappedRows, getManualMovementCellValue]);

  function getInvestmentComputedCellValue(
    sectionId: string | undefined,
    rowId: string | undefined,
    category: string,
  ): number | null {
    if (!isInvestmentProperty || !sectionId || !rowId) return null;

    const readBase = (sec: string, row: string) =>
      getDirectMovementCellValue(sec, row, category) ?? 0;

    if (sectionId === 'gross_block' && rowId === 'close') {
      const opening = readBase('gross_block', 'open');
      const additions = readBase('gross_block', 'additions');
      const deletions = readBase('gross_block', 'deletions');
      const transfers = readBase('gross_block', 'transfers');
      return opening + additions - deletions - transfers;
    }
    if (sectionId === 'accumulated_depreciation' && rowId === 'close') {
      const opening = readBase('accumulated_depreciation', 'open');
      const charge = readBase('accumulated_depreciation', 'charge');
      const deletions = readBase('accumulated_depreciation', 'deletions');
      return opening + charge - deletions;
    }
    if (sectionId === 'net_carrying' && rowId === 'current') {
      const mappedCurrent = getDirectMovementCellValue('net_carrying', 'current', category);
      if (mappedCurrent !== null) return mappedCurrent;
      const grossClose = getInvestmentComputedCellValue('gross_block', 'close', category) ?? 0;
      const depClose = getInvestmentComputedCellValue('accumulated_depreciation', 'close', category) ?? 0;
      return grossClose - depClose;
    }
    return null;
  }

  const resolveMovementCellValue = React.useCallback((
    sectionId: string | undefined,
    rowId: string | undefined,
    category: string,
  ): number | null => {
    const computed = getInvestmentComputedCellValue(sectionId, rowId, category);
    if (computed !== null) return computed;
    return getDirectMovementCellValue(sectionId, rowId, category);
  }, [getDirectMovementCellValue]);

  const isEditableMovementCell = React.useCallback((sectionId: string | undefined, rowId: string | undefined) => {
    if (!isInvestmentProperty || !drilldownContext?.onUpdateNote) return false;
    if (!sectionId || !rowId) return false;
    if (sectionId === 'gross_block') return ['open', 'additions', 'deletions', 'transfers'].includes(rowId);
    if (sectionId === 'accumulated_depreciation') return ['open', 'charge', 'deletions'].includes(rowId);
    if (sectionId === 'net_carrying') return rowId === 'previous';
    return false;
  }, [isInvestmentProperty, drilldownContext]);

  const renderSupplementary = () => (
    <>
      {format.supplementary?.map((sup) => {
        const columns = sup.columns ?? ['Particulars', 'Current Period', 'Previous Period'];
        return (
          <div key={sup.id} className="mt-4">
            <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sup.label}</h4>
            <table className="w-full text-xs table-fixed">
              <thead>
                <tr>
                  {columns.map((col, ci) => (
                    ci === 0 ? <TH key={ci}>{col}</TH> : <THR key={ci}>{col}</THR>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sup.rows?.map((label, ri) => {
                  const rowToken = toKey(label) || `row_${ri + 1}`;
                  return (
                    <tr key={`${sup.id}-${ri}`} className="border-b border-slate-50 hover:bg-slate-50/40">
                      <td className="py-1.5 px-3 text-[11px] text-slate-600">{label}</td>
                      {columns.slice(1).map((col, ci) => {
                        const colToken = toKey(col) || `col_${ci + 1}`;
                        const colLower = safeLower(col);
                        const isNumeric = includesAny(colLower, ['current', 'previous', 'period']);
                        const fallbackValue = columns.length <= 3
                          ? String(ci === 0 ? getVal(rows, label, 'current') : getVal(rows, label, 'previous'))
                          : '';
                        const cellValue = readSupplementaryCell(sup.id, rowToken, colToken, fallbackValue);
                        const editCellKey = `sup:${sup.id}:${rowToken}:${colToken}`;
                        const isEditing = activeSupplementaryEditCell === editCellKey;
                        return (
                          <td key={`${sup.id}-${ri}-${colToken}`} className="py-1 px-2">
                            {isEditing ? (
                              <input
                                autoFocus
                                type="text"
                                defaultValue={cellValue}
                                onBlur={(event) => {
                                  const raw = event.target.value;
                                  const normalized = isNumeric
                                    ? (parseNumericInput(raw) ?? null)
                                    : raw.trim();
                                  const payload = isNumeric
                                    ? (normalized === null ? '' : String(normalized))
                                    : String(normalized);
                                  void persistSupplementaryCell(sup.id, rowToken, colToken, payload);
                                  setActiveSupplementaryEditCell((prev) => (prev === editCellKey ? null : prev));
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault();
                                    (event.currentTarget as HTMLInputElement).blur();
                                  }
                                  if (event.key === 'Escape') {
                                    event.preventDefault();
                                    setActiveSupplementaryEditCell((prev) => (prev === editCellKey ? null : prev));
                                  }
                                }}
                                className={cn(
                                  'h-7 w-full rounded border border-slate-200 bg-white px-2 text-[11px] text-slate-700 focus:outline-none focus:ring-1 focus:ring-teal-400',
                                  isNumeric && 'text-right tabular-nums',
                                )}
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => setActiveSupplementaryEditCell(editCellKey)}
                                className={cn(
                                  'h-7 w-full rounded px-2 text-[11px] text-slate-700 hover:bg-slate-100/70 focus:outline-none focus:ring-1 focus:ring-teal-400',
                                  isNumeric ? 'text-right tabular-nums' : 'text-left',
                                )}
                                title="Click to edit"
                              >
                                {formatManualDisplayValue(cellValue, isNumeric)}
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </>
  );

  const perNumericColWidth = `${(66 / Math.max(categories.length + 1, 1)).toFixed(3)}%`;
  const investmentVarianceByCategory = isInvestmentProperty
    ? categories.map((cat) => {
        const grossClose = resolveMovementCellValue('gross_block', 'close', cat) ?? 0;
        const depClose = resolveMovementCellValue('accumulated_depreciation', 'close', cat) ?? 0;
        const netCurrent = resolveMovementCellValue('net_carrying', 'current', cat) ?? 0;
        return grossClose - depClose - netCurrent;
      })
    : [];
  const investmentVarianceTotal = investmentVarianceByCategory.reduce((sum, value) => sum + value, 0);

  return (
    <div className="space-y-6">
      {/* Main movement schedule */}
      <div ref={movementWrapRef} className="overflow-x-auto">
        <table className="w-full text-xs table-fixed min-w-[1100px]">
          <colgroup>
            <col style={{ width: '34%' }} />
            {categories.map(cat => (
              <col key={`col-${cat}`} style={{ width: perNumericColWidth }} />
            ))}
            <col style={{ width: perNumericColWidth }} />
          </colgroup>
          <thead>
            <tr>
              <TH className="sticky left-0 bg-white z-10 border-r border-slate-100">Particulars</TH>
              {categories.map(cat => (
                <TH key={cat} className="text-center leading-tight whitespace-normal px-2">{cat}</TH>
              ))}
              <TH className="text-center leading-tight whitespace-normal px-2">Total</TH>
            </tr>
          </thead>
          <tbody>
            {sections.map((sec, si) => {
              const sectionId = String(sec.id || toKey(sec.label || '')).trim();
              return (
                <React.Fragment key={si}>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <td className="py-2 px-3 text-[11px] font-bold text-slate-700 sticky left-0 z-20 border-r border-slate-200 bg-slate-50">
                      {sec.label}
                    </td>
                    {categories.map((cat) => (
                      <td key={`sec-${sectionId}-${cat}`} className="py-2 px-3 border-r border-slate-100" />
                    ))}
                    <td className="py-2 px-3" />
                  </tr>
                  {(sec.rows ?? []).map(resolveRow).map((fr, ri) => {
                    const rowId = String(fr.id || toKey(fr.label || '')).trim();
                    const isTotal = fr.type === 'total';
                    const categoryValues = categories.map((cat) => ({
                      category: cat,
                      value: resolveMovementCellValue(sectionId, rowId, cat),
                    }));
                    const presentValues = categoryValues
                      .map((entry) => entry.value)
                      .filter((v): v is number => v !== null);
                    const totalCellValue = resolveMovementCellValue(sectionId, rowId, 'Total');
                    const derivedTotal = presentValues.length > 0
                      ? presentValues.reduce((sum, value) => sum + value, 0)
                      : totalCellValue;
                    const canDrilldown =
                      Boolean(drilldownContext?.onDrilldown) &&
                      (!isInvestmentProperty || (sectionId === 'net_carrying' && rowId === 'current'));
                    const resolveCellDrilldownPayload = (categoryLabel: string, current: number | null) => {
                      if (!canDrilldown) return null;
                      const secKey = String(sectionId || '').trim();
                      const baseRowKey = secKey && rowId
                        ? `${secKey}_${rowId}_${toKey(categoryLabel) || 'total'}`
                        : '';
                      const displayLabel = sec.label
                        ? `${sec.label} - ${fr.label} - ${categoryLabel}`
                        : `${fr.label} - ${categoryLabel}`;
                      return buildDrilldownRequest(
                        note,
                        rows,
                        fr.label,
                        current ?? 0,
                        0,
                        sec.label,
                        {
                          rowKeyOverride: baseRowKey,
                          sectionKeyOverride: secKey,
                          rowLabelOverride: displayLabel,
                        },
                      );
                    };
                    const totalDrilldownPayload = resolveCellDrilldownPayload('Total', derivedTotal);
                    const isTotalDrilldownClickable = Boolean(totalDrilldownPayload && drilldownContext?.onDrilldown);
                    const editableRow = isEditableMovementCell(sectionId, rowId);
                    const triggerDrilldown = (payload: NoteLedgerDrilldownRequest | null) => {
                      if (!payload || !drilldownContext?.onDrilldown) return;
                      drilldownContext.onDrilldown(payload);
                    };

                    return (
                      <tr key={ri} className={cn('border-b', isTotal ? 'border-slate-300 bg-slate-50/50' : 'border-slate-50', 'hover:bg-slate-50/30')}>
                        <td
                          className={cn(
                            'py-1.5 px-3 text-[11px] align-middle sticky left-0 bg-white z-10 border-r border-slate-100 whitespace-normal break-words',
                            isTotal && 'font-bold text-slate-800',
                            isTotalDrilldownClickable && 'cursor-pointer hover:text-teal-700',
                          )}
                          onClick={isTotalDrilldownClickable ? () => triggerDrilldown(totalDrilldownPayload) : undefined}
                          title={isTotalDrilldownClickable ? 'View mapped ledgers' : undefined}
                        >
                          {fr.label}
                        </td>
                        {categoryValues.map(({ category, value }) => {
                          const allowManualInput = editableRow;
                          const cellPayload = resolveCellDrilldownPayload(category, value);
                          const isCellDrilldownClickable = Boolean(cellPayload && !allowManualInput && drilldownContext?.onDrilldown);
                          const editCellKey = `mov:${sectionId}:${rowId}:${category}`;
                          const isEditing = activeMovementEditCell === editCellKey;
                          return (
                            <td
                              key={category}
                              className={cn(
                                'py-1.5 px-3 text-right text-[11px] tabular-nums align-middle whitespace-nowrap',
                                isTotal && 'font-bold',
                                isCellDrilldownClickable && 'cursor-pointer hover:text-teal-700',
                              )}
                              onClick={isCellDrilldownClickable ? () => triggerDrilldown(cellPayload) : undefined}
                              title={isCellDrilldownClickable ? 'View mapped ledgers' : undefined}
                            >
                              {allowManualInput ? (
                                isEditing ? (
                                  <input
                                    autoFocus
                                    type="text"
                                    defaultValue={value === null ? '' : String(value)}
                                    onBlur={(event) => {
                                      const parsed = parseNumericInput(event.target.value);
                                      void persistMovementManualValue(sectionId, rowId, category, parsed);
                                      setActiveMovementEditCell((prev) => (prev === editCellKey ? null : prev));
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        (event.currentTarget as HTMLInputElement).blur();
                                      }
                                      if (event.key === 'Escape') {
                                        event.preventDefault();
                                        setActiveMovementEditCell((prev) => (prev === editCellKey ? null : prev));
                                      }
                                    }}
                                    className="h-7 w-full rounded border border-slate-200 bg-white px-2 text-right text-[11px] tabular-nums text-slate-700 focus:outline-none focus:ring-1 focus:ring-teal-400"
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setActiveMovementEditCell(editCellKey)}
                                    className="h-7 w-full rounded px-2 text-right text-[11px] tabular-nums text-slate-700 hover:bg-slate-100/70 focus:outline-none focus:ring-1 focus:ring-teal-400"
                                    title="Click to edit"
                                  >
                                    {value === null ? '-' : fmt(value)}
                                  </button>
                                )
                              ) : value === null ? '-' : fmt(value)}
                            </td>
                          );
                        })}
                        <td
                          className={cn(
                            'py-1.5 px-3 text-right text-[11px] tabular-nums align-middle whitespace-nowrap',
                            isTotal && 'font-bold',
                            isTotalDrilldownClickable && 'cursor-pointer hover:text-teal-700',
                          )}
                          onClick={isTotalDrilldownClickable ? () => triggerDrilldown(totalDrilldownPayload) : undefined}
                          title={isTotalDrilldownClickable ? 'View mapped ledgers' : undefined}
                        >
                          {derivedTotal === null ? '-' : fmt(derivedTotal)}
                        </td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              );
            })}
            {isInvestmentProperty && (
              <tr className="border-t-2 border-red-300 bg-red-50/70">
                <td className="py-2 px-3 text-[11px] font-bold text-red-700 sticky left-0 z-10 bg-red-50/90 border-r border-red-200">
                  Variance (Gross close - Accumulated depreciation close - Net carrying current)
                </td>
                {investmentVarianceByCategory.map((value, idx) => (
                  <td key={`variance-${idx}`} className="py-2 px-3 text-right text-[11px] font-bold tabular-nums text-red-700">
                    {fmt(value)}
                  </td>
                ))}
                <td className="py-2 px-3 text-right text-[11px] font-bold tabular-nums text-red-800">
                  {fmt(investmentVarianceTotal)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Supplementary tables */}
      {renderSupplementary()}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// TRADE RECEIVABLES / PAYABLES WITH AGEING â€” Main rows + ECL movement + Ageing grid
// Used by: Note 9 (Trade Receivables), Note 17 (Trade Payables)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function WithAgeingTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const mainRows = (format.main_rows ?? []).map(resolveRow);
  const ageing = format.ageing_schedule;
  const ecl = format.movement_schedule;
  const msme = format.msme_disclosure;

  return (
    <div className="space-y-6">
      {/* Main table */}
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr>
            <TH className="w-[50%]">Particulars</TH>
            <THR className="w-[25%]">As at Current Period</THR>
            <THR className="w-[25%]">As at Previous Period</THR>
          </tr>
        </thead>
        <tbody>
          <SubSectionHeader label="Unsecured, considered good" colSpan={3} />
          {mainRows.map((fr, ri) => {
            if (fr.sub_rows) {
              return (
                <React.Fragment key={ri}>
                  <DataRow label={fr.label} current={0} previous={0} bold sectionLabel="main" />
                  {fr.sub_rows.map((sr, sri) => (
                    <DataRow
                      key={sri}
                      label={sr}
                      current={getValForNote(note, rows, sr, 'current', 'main')}
                      previous={getValForNote(note, rows, sr, 'previous', 'main')}
                      indent={1}
                      sectionLabel="main"
                    />
                  ))}
                </React.Fragment>
              );
            }
            return (
              <DataRow
                key={ri}
                label={fr.label}
                current={getValForNote(note, rows, fr.label, 'current', 'main')}
                previous={getValForNote(note, rows, fr.label, 'previous', 'main')}
                deduction={fr.is_deduction}
                sectionLabel="main"
              />
            );
          })}
          <TotalRow
            label="Total"
            current={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.current ?? 0), 0)}
            previous={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.previous ?? 0), 0)}
            double
          />
        </tbody>
      </table>

      {/* ECL Movement schedule */}
      {ecl && (
        <div>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{ecl.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {ecl.rows.map((label, ri) => (
                <DataRow key={ri} label={label} current={getValForNote(note, rows, label, 'current', 'ecl_movement')} previous={getValForNote(note, rows, label, 'previous', 'ecl_movement')}
                         bold={includesLower(label, 'closing')} border={includesLower(label, 'closing')} sectionLabel="ecl_movement" />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* MSME Disclosure */}
      {msme && (
        <div>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{msme.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[66%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {(msme.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow key={ri} label={fr.label} current={getValForNote(note, rows, fr.label, 'current', 'msme_disclosure')} previous={getValForNote(note, rows, fr.label, 'previous', 'msme_disclosure')} sectionLabel="msme_disclosure" />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Ageing schedule */}
      {ageing && (
        <div>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{ageing.label}</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[600px]">
              <thead>
                <tr>
                  <TH className="sticky left-0 bg-white z-10">Particulars</TH>
                  <th colSpan={ageing.periods.length} className="text-center py-2 px-3 text-[10px] font-bold text-slate-500 uppercase border-b-2 border-slate-300">
                    Outstanding for the following periods from due date of payment
                  </th>
                  <THR>Total</THR>
                </tr>
                <tr>
                  <th className="sticky left-0 bg-white z-10" />
                  {ageing.periods.map(p => (
                    <THR key={p} className="text-[9px] min-w-[70px]">{p}</THR>
                  ))}
                  <THR />
                </tr>
              </thead>
              <tbody>
                {ageing.categories.map((cat, ci) => (
                  <tr key={ci} className="border-b border-slate-50 hover:bg-slate-50/50">
                    <td className="py-1.5 px-3 text-[10px] text-slate-600 sticky left-0 bg-white z-10">{cat}</td>
                    {ageing.periods.map(p => (
                      <td key={p} className="py-1.5 px-3 text-right text-[10px] tabular-nums text-slate-600">
                        {getVal(rows, `ageing_${cat}_${p}`) || '-'}
                      </td>
                    ))}
                    <td className="py-1.5 px-3 text-right text-[10px] tabular-nums font-semibold">
                      {getVal(rows, `ageing_${cat}_total`) || '-'}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-slate-300 font-bold">
                  <td className="py-1.5 px-3 text-[10px] text-slate-800 sticky left-0 bg-white z-10">Total</td>
                  {ageing.periods.map(p => (
                    <td key={p} className="py-1.5 px-3 text-right text-[10px] tabular-nums text-slate-800">-</td>
                  ))}
                  <td className="py-1.5 px-3 text-right text-[10px] tabular-nums text-slate-800">-</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// DEFERRED TAX â€” DTA/DTL sections + reconciliation + movement
// Used by: Note 10
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function DeferredTaxTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [];
  const recon = format.reconciliation;

  return (
    <div className="space-y-6">
      {/* Main DTA/DTL table */}
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
        </thead>
        <tbody>
          {sections.map((sec, si) => (
            <React.Fragment key={si}>
              <SectionHeader label={sec.label} colSpan={3} />
              {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow
                  key={ri}
                  label={fr.label}
                  current={getVal(rows, fr.label, 'current', sec.label)}
                  previous={getVal(rows, fr.label, 'previous', sec.label)}
                  sectionLabel={sec.label}
                />
              ))}
            </React.Fragment>
          ))}
          <TotalRow label="Deferred tax asset / (liability) (net)"
            current={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.current ?? 0), 0)}
            previous={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.previous ?? 0), 0)}
            double />
        </tbody>
      </table>

      {/* Reconciliation */}
      {recon && (
        <div>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{recon.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {(recon.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow
                  key={ri}
                  label={fr.label}
                  current={getVal(rows, fr.label, 'current', recon.label)}
                  previous={getVal(rows, fr.label, 'previous', recon.label)}
                  bold={includesLower(fr.label, 'closing')}
                  border={includesLower(fr.label, 'closing')}
                  sectionLabel={recon.label}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Movement table */}
      {format.detail_tables?.map(dt => (
        <div key={dt.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{dt.label}</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[600px]">
              <thead>
                <tr>
                  {(dt.columns ?? []).map((col, ci) => ci === 0 ? <TH key={ci}>{col}</TH> : <THR key={ci}>{col}</THR>)}
                </tr>
              </thead>
              <tbody>
                {(dt.rows ?? []).map(resolveRow).map((fr, ri) => (
                  <tr key={ri} className="border-b border-slate-50 hover:bg-slate-50/50">
                    <td className="py-1.5 px-3 text-[10px] text-slate-600">{fr.label}</td>
                    {(dt.columns ?? []).slice(1).map((_, ci) => (
                      <td key={ci} className="py-1.5 px-3 text-right text-[10px] tabular-nums text-slate-600">-</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// BORROWINGS â€” NC/Current split + detail tables + pledged assets + changes
// Used by: Note 14
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function BorrowingsTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [];
  const detailTables = format.detail_tables ?? [];
  const pledged = format.pledged_assets;

  return (
    <div className="space-y-6">
      {/* Main borrowings table */}
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
        </thead>
        <tbody>
          {sections.map((sec, si) => (
            <React.Fragment key={si}>
              <SectionHeader label={sec.label} colSpan={3} />
              {sec.sub_label && <SubSectionHeader label={sec.sub_label} colSpan={3} />}
              {(sec.rows ?? []).map(resolveRow).map((fr, ri) => {
                if (fr.is_total || includesLower(fr.label, 'total')) {
                  return (
                    <TotalRow
                      key={ri}
                      label={fr.label}
                      current={getVal(rows, fr.label, 'current', sec.label)}
                      previous={getVal(rows, fr.label, 'previous', sec.label)}
                    />
                  );
                }
                if (fr.items) {
                  return (
                    <React.Fragment key={ri}>
                      {fr.sub_label && <SubSectionHeader label={fr.sub_label} colSpan={3} />}
                      {fr.items.map((item, ii) => (
                        <DataRow
                          key={ii}
                          label={item}
                          current={getVal(rows, item, 'current', sec.label)}
                          previous={getVal(rows, item, 'previous', sec.label)}
                          indent={1}
                          sectionLabel={sec.label}
                        />
                      ))}
                    </React.Fragment>
                  );
                }
                return (
                  <DataRow
                    key={ri}
                    label={fr.label}
                    current={getVal(rows, fr.label, 'current', sec.label)}
                    previous={getVal(rows, fr.label, 'previous', sec.label)}
                    indent={1}
                    sectionLabel={sec.label}
                  />
                );
              })}
            </React.Fragment>
          ))}
        </tbody>
      </table>

      {/* Detail tables (term loans, related party, changes) */}
      {detailTables.map(dt => (
        <div key={dt.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{dt.label}</h4>
          {dt.columns ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[700px]">
                <thead>
                  <tr>
                    {dt.columns.map((col, ci) => ci === 0 ? <TH key={ci}>{col}</TH> : <THR key={ci} className="text-[9px]">{col}</THR>)}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-slate-50">
                    {dt.columns.map((_, ci) => (
                      <td key={ci} className="py-1.5 px-3 text-[10px] text-slate-400 text-center">{'\u2014'}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ) : dt.rows ? (
            <table className="w-full text-xs table-fixed">
              <thead>
                <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
              </thead>
              <tbody>
                {(dt.rows ?? []).map(resolveRow).map((fr, ri) => (
                  <DataRow
                    key={ri}
                    label={fr.label}
                    current={getVal(rows, fr.label, 'current', dt.id || dt.label)}
                    previous={getVal(rows, fr.label, 'previous', dt.id || dt.label)}
                    bold={includesLower(fr.label, 'end') || includesLower(fr.label, 'total')}
                    border={includesLower(fr.label, 'end') || includesLower(fr.label, 'total')}
                    sectionLabel={dt.id || dt.label}
                  />
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ))}

      {/* Pledged assets */}
      {pledged && (
        <div>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{pledged.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {(pledged.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow
                  key={ri}
                  label={fr.label}
                  current={getVal(rows, fr.label, 'current', pledged.label)}
                  previous={getVal(rows, fr.label, 'previous', pledged.label)}
                  bold={includesLower(fr.label, 'total')}
                  border={includesLower(fr.label, 'total')}
                  sectionLabel={pledged.label}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// TAX EXPENSE â€” Current/Deferred + Reconciliation
// Used by: Note 23
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function TaxExpenseTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [];

  return (
    <div className="space-y-6">
      {sections.map(sec => {
        const sectionKey = (sec.id ?? sec.label ?? '').toString();
        const sectionRows = (sec.rows ?? []).map(resolveRow);
        const computedSectionTotal = (field: 'current' | 'previous'): number =>
          sectionRows.reduce((sum, row) => {
            if (row.is_total) return sum;
            if (row.sub_rows && row.sub_rows.length > 0) {
              return sum + row.sub_rows.reduce((sub, subRow) => sub + getVal(rows, subRow, field, sectionKey), 0);
            }
            return sum + getVal(rows, row.label, field, sectionKey);
          }, 0);

        return (
        <div key={sec.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sec.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {sectionRows.map((fr, ri) => {
                if (fr.is_total) {
                  const explicitTotalRow = findDataRow(rows, fr.label, sectionKey) ?? findDataRow(rows, fr.label);
                  const currentTotal = explicitTotalRow ? (explicitTotalRow.current ?? 0) : computedSectionTotal('current');
                  const previousTotal = explicitTotalRow ? (explicitTotalRow.previous ?? 0) : computedSectionTotal('previous');
                  return (
                    <TotalRow
                      key={ri}
                      label={fr.label}
                      current={currentTotal}
                      previous={previousTotal}
                      double
                    />
                  );
                }
                if (fr.sub_rows) {
                  return (
                    <React.Fragment key={ri}>
                      <SubSectionHeader label={fr.label} colSpan={3} />
                      {fr.sub_rows.map((sr, sri) => (
                        <DataRow
                          key={sri}
                          label={sr}
                          current={getVal(rows, sr, 'current', sectionKey)}
                          previous={getVal(rows, sr, 'previous', sectionKey)}
                          indent={1}
                          sectionLabel={sec.label}
                        />
                      ))}
                    </React.Fragment>
                  );
                }
                return (
                  <DataRow
                    key={ri}
                    label={fr.label}
                    current={getVal(rows, fr.label, 'current', sectionKey)}
                    previous={getVal(rows, fr.label, 'previous', sectionKey)}
                    sectionLabel={sec.label}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )})}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// OTHER EQUITY â€” Retained earnings + Capital reserve breakdown
// Used by: Note 13
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function OtherEquityTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [];
  const explicitTotalRow = findDataRow(rows, 'Total');
  const computedTotal = sections.reduce(
    (acc, sec) => {
      const sectionKey = (sec.id ?? sec.label ?? '').toString();
      acc.current += getValForNote(note, rows, 'Closing balance', 'current', sectionKey);
      acc.previous += getValForNote(note, rows, 'Closing balance', 'previous', sectionKey);
      return acc;
    },
    { current: 0, previous: 0 },
  );

  return (
    <div className="space-y-6">
      {sections.map(sec => {
        const sectionKey = (sec.id ?? sec.label ?? '').toString();
        return (
        <div key={sec.id}>
          <div className="mb-2">
            <h4 className="text-[11px] font-bold text-slate-700">{sec.label}</h4>
            {sec.description && <p className="text-[10px] text-slate-400 mt-0.5 italic">{sec.description}</p>}
          </div>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow key={ri} label={fr.label} current={getValForNote(note, rows, fr.label, 'current', sectionKey)} previous={getValForNote(note, rows, fr.label, 'previous', sectionKey)}
                         bold={includesLower(fr.label, 'closing') || includesLower(fr.label, 'total')}
                         border={includesLower(fr.label, 'closing')} />
              ))}
            </tbody>
          </table>
        </div>
      )})}
      <TotalRow
        label="Total Other Equity"
        current={explicitTotalRow ? Number(explicitTotalRow.current ?? 0) : computedTotal.current}
        previous={explicitTotalRow ? Number(explicitTotalRow.previous ?? 0) : computedTotal.previous}
        double
      />
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// SHARE CAPITAL â€” Main table + reconciliation + holdings breakdown
// Used by: Note 12
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function ShareCapitalTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const mainRows = (format.main_rows ?? []).map(resolveRow);
  const recon = format.reconciliation;
  const subSections = format.sub_sections ?? [];

  return (
    <div className="space-y-6">
      {/* Main share capital table */}
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
        </thead>
        <tbody>
          {mainRows.map((fr, ri) => (
            <DataRow key={ri} label={fr.label} current={getVal(rows, fr.label, 'current')} previous={getVal(rows, fr.label, 'previous')}
                     bold={includesLower(fr.label, 'total')} border={includesLower(fr.label, 'total')} />
          ))}
        </tbody>
      </table>

      {/* Reconciliation */}
      {recon && (
        <div>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{recon.label}</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[500px]">
              <thead>
                <tr>
                  <TH />
                  <th colSpan={2} className="text-center py-2 px-3 text-[10px] font-bold text-slate-500 uppercase border-b-2 border-slate-300">Current Period</th>
                  <th colSpan={2} className="text-center py-2 px-3 text-[10px] font-bold text-slate-500 uppercase border-b-2 border-slate-300">Previous Period</th>
                </tr>
                <tr>
                  <TH className="w-[36%]" />
                  <THR className="text-[9px]">No. of shares</THR>
                  <THR className="text-[9px]">Amount</THR>
                  <THR className="text-[9px]">No. of shares</THR>
                  <THR className="text-[9px]">Amount</THR>
                </tr>
              </thead>
              <tbody>
                {(recon.rows ?? []).map(resolveRow).map((fr, ri) => (
                  <tr key={ri} className={cn('border-b', includesLower(fr.label, 'end') ? 'border-slate-300' : 'border-slate-50')}>
                    <td className={cn('py-1.5 px-3 text-[10px]', includesLower(fr.label, 'end') && 'font-bold text-slate-800')}>{fr.label}</td>
                    <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">-</td>
                    <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">-</td>
                    <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">-</td>
                    <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">-</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-sections: Terms, Holdings, Promoters */}
      {subSections.map(ss => (
        <div key={ss.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{ss.label}</h4>
          {ss.type === 'text' ? (
            <p className="text-[10px] text-slate-500 italic leading-relaxed">
              The company has one class of equity shares having a par value of INR 10 each.
              Each shareholder is eligible for one vote per share.
            </p>
          ) : ss.columns ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[500px]">
                <thead>
                  <tr>{ss.columns.map((col, ci) => ci === 0 ? <TH key={ci}>{col}</TH> : <THR key={ci} className="text-[9px]">{col}</THR>)}</tr>
                </thead>
                <tbody>
                  <tr className="border-b border-slate-50">
                    {ss.columns.map((_, ci) => (
                      <td key={ci} className="py-1.5 px-3 text-[10px] text-slate-400 text-center">{'\u2014'}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// REVENUE â€” Income breakdown + sub-tables (reconciliation, timing, contracts)
// Used by: Note 18
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function RevenueTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const mainRows = (format.main_rows ?? []).map(resolveRow);
  const subTables = format.sub_tables ?? [];

  return (
    <div className="space-y-6">
      <table className="w-full text-xs table-fixed">
        <thead>
          <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
        </thead>
        <tbody>
          {mainRows.map((fr, ri) => {
            if (fr.sub_rows) {
              return (
                <React.Fragment key={ri}>
                  <SubSectionHeader label={fr.label} colSpan={3} />
                  {fr.sub_rows.map((sr, sri) => (
                    <DataRow key={sri} label={sr} current={getVal(rows, sr, 'current')} previous={getVal(rows, sr, 'previous')} indent={1} />
                  ))}
                </React.Fragment>
              );
            }
            return <DataRow key={ri} label={fr.label} current={getVal(rows, fr.label, 'current')} previous={getVal(rows, fr.label, 'previous')} />;
          })}
          <TotalRow
            label="Total Revenue"
            current={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.current ?? 0), 0)}
            previous={rows.filter(r => (r.type ?? 'row') === 'row').reduce((s, r) => s + (r.previous ?? 0), 0)}
            double
          />
        </tbody>
      </table>

      {subTables.map(st => (
        <div key={st.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{st.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {(st.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow key={ri} label={fr.label} current={getVal(rows, fr.label, 'current')} previous={getVal(rows, fr.label, 'previous')}
                         bold={includesLower(fr.label, 'total')} border={includesLower(fr.label, 'total')} />
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// FINANCIAL RATIOS â€” Ratio cards with components
// Used by: Note 33
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function RatiosTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  const ratios = format.ratios ?? [];

  return (
    <div className="space-y-4">
      {ratios.map(ratio => (
        <div key={ratio.id} className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="bg-slate-50 px-3 py-2 border-b border-slate-200">
            <h4 className="text-[11px] font-bold text-slate-700">{ratio.label}</h4>
          </div>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {ratio.components.map((comp, ci) => {
                const isResult = comp.includes('ratio') || comp.includes('[%]') || comp.includes('=');
                return (
                  <DataRow
                    key={ci}
                    label={comp}
                    current={getVal(rows, comp, 'current')}
                    previous={getVal(rows, comp, 'previous')}
                    bold={isResult}
                    border={isResult}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// RELATED PARTY â€” Party list + transactions + balances
// Used by: Note 28
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function RelatedPartyTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  const sections = format.sections ?? [];

  return (
    <div className="space-y-6">
      {sections.map(sec => (
        <div key={sec.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sec.label}</h4>
          {sec.type === 'key_value' && sec.keys ? (
            <div className="space-y-1.5">
              {sec.keys.map(k => (
                <div key={k} className="flex gap-3 text-[10px]">
                  <span className="font-semibold text-slate-600 w-48 shrink-0">{k}</span>
                  <span className="text-slate-500">{findDataRow(rows, k)?.label ?? '\u2014'}</span>
                </div>
              ))}
            </div>
          ) : (
            <table className="w-full text-xs table-fixed">
              <thead>
                <tr>
                  {(sec.columns ?? ['Particulars', 'Current Period', 'Previous Period']).map((col, ci) => (
                    ci === 0 ? <TH key={ci}>{col}</TH> : <THR key={ci}>{col}</THR>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.filter(r => r.group === sec.id || (!r.group && sec.id === 'transactions')).map((r, ri) => (
                  <DataRow key={ri} label={r.label} current={r.current ?? 0} previous={r.previous ?? 0} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// LIQUIDITY RISK â€” Maturity analysis (5-col matrix)
// Used by: Note 30
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function RiskManagementTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  const sections = format.sections ?? [];

  return (
    <div className="space-y-6">
      {sections.map(sec => (
        <div key={sec.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sec.label}</h4>
          {sec.type === 'text' ? (
            <p className="text-[10px] text-slate-500 italic leading-relaxed">
              {findDataRow(rows, sec.id ?? '')?.label ?? 'Disclosure text to be provided.'}
            </p>
          ) : sec.columns ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[600px]">
                <thead>
                  <tr>{sec.columns.map((col, ci) => ci === 0 ? <TH key={ci}>{col}</TH> : <THR key={ci} className="text-[9px]">{col}</THR>)}</tr>
                </thead>
                <tbody>
                  {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                    <tr key={ri} className="border-b border-slate-50 hover:bg-slate-50/30">
                      <td className="py-1.5 px-3 text-[10px] text-slate-600">{fr.label}</td>
                      {sec.columns!.slice(1).map((_, ci) => (
                        <td key={ci} className="py-1.5 px-3 text-right text-[10px] tabular-nums text-slate-600">-</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <table className="w-full text-xs table-fixed">
              <thead>
                <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
              </thead>
              <tbody>
                {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                  <DataRow key={ri} label={fr.label} current={getVal(rows, fr.label, 'current')} previous={getVal(rows, fr.label, 'previous')} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// LEASES â€” Lease income + future rentals
// Used by: Note 25
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function LeasesTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  if (rows.length === 0) return <EmptyNote />;

  const sections = format.sections ?? [];

  return (
    <div className="space-y-6">
      {sections.map(sec => (
        <div key={sec.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sec.label}</h4>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
            </thead>
            <tbody>
              {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                <DataRow key={ri} label={fr.label} current={getVal(rows, fr.label, 'current')} previous={getVal(rows, fr.label, 'previous')} />
              ))}
              <TotalRow
                label="Total"
                current={(sec.rows ?? []).map(resolveRow).reduce((s, fr) => s + getVal(rows, fr.label, 'current'), 0)}
                previous={(sec.rows ?? []).map(resolveRow).reduce((s, fr) => s + getVal(rows, fr.label, 'previous'), 0)}
              />
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// FINANCIAL INSTRUMENTS â€” Carrying value / Fair value matrix
// Used by: Note 29
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function FinancialInstrumentsTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  const sections = format.sections ?? [];

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs table-fixed min-w-[700px]">
        <thead>
          <tr>
            <TH className="w-[200px]">Particulars</TH>
            <THR>Carrying value</THR>
            <th colSpan={3} className="text-center py-2 px-3 text-[10px] font-bold text-slate-500 uppercase border-b-2 border-slate-300">Fair value</th>
          </tr>
          <tr>
            <th />
            <th />
            <THR className="text-[9px]">Level 1</THR>
            <THR className="text-[9px]">Level 2</THR>
            <THR className="text-[9px]">Level 3</THR>
          </tr>
        </thead>
        <tbody>
          {sections.map((sec, si) => (
            <React.Fragment key={si}>
              <SectionHeader label={sec.label} colSpan={5} />
              {sec.sub_label && <SubSectionHeader label={sec.sub_label} colSpan={5} />}
              {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                <tr key={ri} className="border-b border-slate-50 hover:bg-slate-50/30">
                  <td className="py-1.5 px-3 text-[10px] text-slate-600">{fr.label}</td>
                  <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">{getVal(rows, fr.label) || '-'}</td>
                  <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">-</td>
                  <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">-</td>
                  <td className="py-1.5 px-3 text-right text-[10px] tabular-nums">{getVal(rows, fr.label) || '-'}</td>
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// COMMITMENTS â€” Capital commitments table + contingent text
// Used by: Note 26
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function CommitmentsTable({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const rows = note.table_data ?? [];
  const sections = format.sections ?? [];

  return (
    <div className="space-y-6">
      {sections.map(sec => (
        <div key={sec.id}>
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sec.label}</h4>
          {sec.type === 'text' ? (
            <p className="text-[10px] text-slate-500 italic leading-relaxed">
              {findDataRow(rows, 'contingent')?.label ?? 'No contingent liabilities as at the balance sheet date.'}
            </p>
          ) : (
            <table className="w-full text-xs table-fixed">
              <thead>
                <tr><TH className="w-[50%]">Particulars</TH><THR>Current Period</THR><THR>Previous Period</THR></tr>
              </thead>
              <tbody>
                {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                  <DataRow key={ri} label={fr.label} current={getVal(rows, fr.label, 'current')} previous={getVal(rows, fr.label, 'previous')} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}

// Narrative disclosures (text-only notes)
function NarrativeDisclosure({ note, format }: { note: FinancialNote; format: NoteTableFormat }) {
  const sections = format.sections ?? [];

  return (
    <div className="space-y-5">
      {sections.map((sec, idx) => (
        <div key={sec.id ?? idx} className="rounded-lg border border-slate-100 bg-slate-50/40 p-3">
          <h4 className="text-[11px] font-bold text-slate-700 mb-2">{sec.label}</h4>
          {sec.description && (
            <p className="text-[11px] leading-relaxed text-slate-600 mb-2">{sec.description}</p>
          )}
          {(sec.rows ?? []).length > 0 && (
            <ul className="list-disc pl-4 space-y-1">
              {(sec.rows ?? []).map(resolveRow).map((fr, ri) => (
                <li key={ri} className="text-[11px] leading-relaxed text-slate-600">
                  {fr.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {note.text_content && (
        <div className="rounded-lg border border-slate-100 p-3">
          <p className="text-[11px] leading-relaxed text-slate-600 whitespace-pre-wrap">
            {note.text_content}
          </p>
        </div>
      )}
    </div>
  );
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// DISPATCHER â€” Routes to the correct renderer based on table_format.type
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

const RENDERER_MAP: Record<string, React.FC<{ note: FinancialNote; format: NoteTableFormat }>> = {
  simple: SimpleNoteTable,
  split_current_noncurrent: SplitCurrentNonCurrentTable,
  movement_schedule: MovementScheduleTable,
  with_ageing: WithAgeingTable,
  deferred_tax: DeferredTaxTable,
  borrowings: BorrowingsTable,
  tax: TaxExpenseTable,
  other_equity: OtherEquityTable,
  share_capital: ShareCapitalTable,
  revenue: RevenueTable,
  ratios: RatiosTable,
  related_party: RelatedPartyTable,
  risk_management: RiskManagementTable,
  financial_instruments: FinancialInstrumentsTable,
  leases: LeasesTable,
  commitments: CommitmentsTable,
  narrative: NarrativeDisclosure,
};

/**
 * Main export â€” renders the correct note table format based on note.extra.table_format.type.
 * Falls back to null (caller should render the legacy editor).
 */
export function NoteFormatRenderer({
  note,
  onDrilldown,
  onUpdateNote,
}: {
  note: FinancialNote;
  onDrilldown?: NoteDrilldownHandler;
  onUpdateNote?: (data: Partial<FinancialNote>) => Promise<void>;
}): React.JSX.Element | null {
  const format = note.extra?.table_format;
  if (!format?.type) return null;

  const Renderer = RENDERER_MAP[format.type];
  if (!Renderer) return null;

  return (
    <NoteDrilldownContext.Provider
      value={{
        note,
        rows: note.table_data ?? [],
        onDrilldown,
        onUpdateNote,
      }}
    >
      <Renderer note={note} format={format} />
    </NoteDrilldownContext.Provider>
  );
}

