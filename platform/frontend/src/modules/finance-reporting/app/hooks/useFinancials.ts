// @ts-nocheck
import { useState, useEffect, useCallback } from 'react';
import api from '../lib/api';
import { useCompany } from '../contexts/CompanyContext';
import { DEFAULT_FINANCIAL_BASIS, type FinancialBasis } from '../lib/financialBasis';

const FINANCIAL_SCOPE_BRANCH_KEY_PREFIX = 'financials_scope_branch';
const FINANCIAL_SCOPE_GSTIN_KEY_PREFIX = 'financials_scope_gstin';
const FINANCIAL_SCOPE_BOOK_KEY_PREFIX = 'financials_scope_book';
export const FINANCIAL_SCOPE_CHANGED_EVENT = 'financial-scope-changed';

function scopeStorageKey(prefix: string, companyId: number): string {
  return `${prefix}:${companyId}`;
}

function parsePositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/* â”€â”€ Types â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export interface FinancialPeriod {
  id: number;
  company_id: number;
  financial_basis: FinancialBasis;
  name: string;
  start_date: string;
  end_date: string;
  previous_period_id: number | null;
  previous_start_date: string | null;
  previous_end_date: string | null;
  previous_period_name?: string | null;
  is_audited: boolean;
  status: string;
}

export type FinancialStandard = 'schedule_iii' | 'ind_as';
export interface FinancialScopeFilters {
  branch_id?: number | null;
  entity_gstin_id?: number | null;
  entity_book_id?: number | null;
}

export function readFinancialScope(companyId: number | null): FinancialScopeFilters {
  if (!companyId) return {};
  return {
    branch_id: parsePositiveInt(localStorage.getItem(scopeStorageKey(FINANCIAL_SCOPE_BRANCH_KEY_PREFIX, companyId))),
    entity_gstin_id: parsePositiveInt(localStorage.getItem(scopeStorageKey(FINANCIAL_SCOPE_GSTIN_KEY_PREFIX, companyId))),
    entity_book_id: parsePositiveInt(localStorage.getItem(scopeStorageKey(FINANCIAL_SCOPE_BOOK_KEY_PREFIX, companyId))),
  };
}

export function saveFinancialScope(companyId: number | null, scope: FinancialScopeFilters): void {
  if (!companyId) return;
  const mappings: Array<[string, number | null | undefined]> = [
    [FINANCIAL_SCOPE_BRANCH_KEY_PREFIX, scope.branch_id],
    [FINANCIAL_SCOPE_GSTIN_KEY_PREFIX, scope.entity_gstin_id],
    [FINANCIAL_SCOPE_BOOK_KEY_PREFIX, scope.entity_book_id],
  ];
  for (const [prefix, value] of mappings) {
    const key = scopeStorageKey(prefix, companyId);
    if (value && value > 0) localStorage.setItem(key, String(value));
    else localStorage.removeItem(key);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(FINANCIAL_SCOPE_CHANGED_EVENT, {
        detail: {
          companyId,
          scope: readFinancialScope(companyId),
        },
      })
    );
  }
}

export interface LineItem {
  id: number;
  period_id: number;
  statement: string;
  section: string;
  parent_id: number | null;
  label: string;
  note_ref: string | null;
  current_amount: number;
  previous_amount: number;
  is_total: boolean;
  is_heading: boolean;
  display_order: number;
  is_editable: boolean;
  extra: Record<string, unknown> | null;
}

export type NoteRowType = 'row' | 'section_header' | 'subtotal' | 'total';

export interface NoteTableRow {
  type?: NoteRowType;
  label: string;
  current?: number;
  previous?: number;
  group?: string;
  ledger_id?: number;
  ledger_name?: string;
  row_key?: string;
  section_key?: string;
  source?: string;
  ledger_count?: number;
}

export interface NoteValidationResult {
  note_id: number;
  note_number: string;
  title: string;
  note_type: string | null;
  note_total: number;
  statement_balance: number;
  difference: number;
  matches: boolean;
  has_data: boolean;
  is_auto_populated: boolean;
}

export interface FinancialNote {
  id: number;
  period_id: number;
  note_number: string;
  title: string;
  content_type: string;
  text_content: string | null;
  table_data: NoteTableRow[] | null;
  display_order: number;
  note_type: string | null;
  statement_balance: number | null;
  is_auto_populated: boolean;
  extra: NoteExtra | null;
}

/** V2 metadata stored in note.extra - defines table format, sections, movement schedules */
export interface NoteExtra {
  note_type?: string;
  has_movement?: boolean;
  statement?: string;
  note_identifier?: string;
  manual_tracking?: Record<string, unknown>;
  manual_movement?: Record<string, number>;
  manual_supplementary?: Record<string, Record<string, Record<string, string>>>;
  statement_link?: {
    statement?: string;
    line_ids?: string[];
    line_labels?: string[];
    primary_line_id?: string | null;
    primary_line_label?: string | null;
  };
  table_format?: NoteTableFormat;
}

export interface NoteTableFormat {
  type: string; // simple | movement_schedule | split_current_noncurrent | with_ageing | share_capital | borrowings | etc.
  columns?: string[];
  rows?: (string | NoteFormatRow)[];
  sections?: NoteFormatSection[];
  supplementary?: NoteFormatSupplementary[];
  movement_schedule?: NoteFormatMovementSchedule;
  ageing_schedule?: NoteFormatAgeingSchedule;
  msme_disclosure?: NoteFormatSection;
  reconciliation?: NoteFormatSection;
  detail_tables?: NoteFormatSection[];
  pledged_assets?: NoteFormatSection;
  main_rows?: (string | NoteFormatRow)[];
  sub_tables?: NoteFormatSection[];
  sub_sections?: NoteFormatSection[];
  ratios?: NoteFormatRatio[];
  asset_categories?: string[];
}

export interface NoteFormatRow {
  id?: string;
  label: string;
  type?: string;
  sub_rows?: string[];
  sub_label?: string;
  is_total?: boolean;
  is_heading?: boolean;
  is_deduction?: boolean;
  is_ratio?: boolean;
  items?: string[];
  columns?: string[];
  components?: string[];
  formula?: string;
  rows?: (string | NoteFormatRow)[];
  description?: string;
}

export interface NoteFormatSection {
  id?: string;
  label: string;
  sub_label?: string;
  type?: string;
  description?: string;
  rows?: (string | NoteFormatRow)[];
  columns?: string[];
  keys?: string[];
  periods?: string[];
  categories?: string[];
  items?: string[];
}

export interface NoteFormatSupplementary {
  id: string;
  label: string;
  columns?: string[];
  rows?: string[];
}

export interface NoteFormatMovementSchedule {
  label: string;
  rows: string[];
}

export interface NoteFormatAgeingSchedule {
  label: string;
  periods: string[];
  categories: string[];
}

export interface NoteFormatRatio {
  id: string;
  label: string;
  formula?: string;
  components: string[];
}

export interface Annexure {
  id: number;
  period_id: number;
  note_id: number | null;
  title: string;
  columns: Array<{ key: string; label: string; type?: string }> | null;
  rows: Array<Record<string, unknown>> | null;
  display_order: number;
}

export interface ComputeResult {
  ledgers_total: number;
  ledgers_mapped: number;
  unmapped_ledgers: string[];
  items_updated: number;
  notes_updated: number;
  note_amounts: Record<string, number>;
  source?: 'vouchers' | 'trial_balance';
  trial_balance_id?: number | null;
}

export interface ComputePreview {
  period: { id: number; name: string; start: string; end: string };
  total_ledgers: number;
  total_voucher_lines: number;
  source?: 'vouchers' | 'trial_balance';
  trial_balance_id?: number | null;
  mapped: Array<{
    ledger: string;
    group: string;
    primary_group: string;
    opening: number;
    dr: number;
    cr: number;
    net_movement: number;
    closing: number;
    note_ref: string;
    statement: string;
    sign: number;
    display_amount: number;
  }>;
  unmapped: Array<{
    ledger: string;
    group: string;
    primary_group: string;
    opening: number;
    dr: number;
    cr: number;
    net_movement: number;
    closing: number;
  }>;
}

export interface LedgerMappingRow {
  ledger_id: number;
  ledger: string;
  group: string;
  primary_group: string;
  opening: number;
  closing: number;
  dr: number;
  cr: number;
  net: number;
  auto_note_ref: string | null;
  auto_statement: string | null;
  auto_sign: number | null;
  has_custom: boolean;
  custom_note_ref: string | null;
  custom_statement: string | null;
  custom_sign: number | null;
  custom_note_identifier: string | null;
  custom_note_section: string | null;
  custom_note_row_key: string | null;
  custom_note_row_label: string | null;
  note_ref: string | null;
  statement: string | null;
  sign: number | null;
  note_identifier: string | null;
  note_section: string | null;
  note_row_key: string | null;
  note_row_label: string | null;
  is_mapped: boolean;
}

export interface NoteRowCatalogRow {
  row_key: string;
  row_label: string;
  section_key?: string | null;
  section_label?: string | null;
}

export interface NoteRowCatalogEntry {
  note_ref: string;
  title: string;
  statement?: string | null;
  note_identifier: string;
  rows: NoteRowCatalogRow[];
}

export interface LedgerMappingImportResult {
  standard: FinancialStandard;
  rows_processed: number;
  updated: number;
  cleared: number;
  skipped: number;
  errors: Array<{ row: number; ledger_id?: number; error: string }>;
  error_count: number;
}

export interface MonthlyRow {
  label: string;
  section: string;
  note_ref: string | null;
  is_total: boolean;
  is_heading: boolean;
  monthly: number[];
  total: number;
}

export interface NoteMonthlyLedgerRow {
  label: string;
  monthly: number[];
  total: number;
  is_total: boolean;
  is_heading: boolean;
}

export interface NoteMonthlyGroup {
  note_ref: string;
  title: string;
  is_bs: boolean;
  rows: NoteMonthlyLedgerRow[];
}

export interface MonthlyPeriodSnapshot {
  months: string[];
  profit_loss: MonthlyRow[];
  balance_sheet: MonthlyRow[];
  cash_flow: MonthlyRow[];
  changes_in_equity: MonthlyRow[];
  notes: NoteMonthlyGroup[];
  period: { id: number; name: string; start: string; end: string };
}

export interface MonthlyData extends MonthlyPeriodSnapshot {
  previous_period?: MonthlyPeriodSnapshot | null;
}

/* â”€â”€ Periods hook â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export function usePeriods(financialBasis: FinancialBasis = DEFAULT_FINANCIAL_BASIS) {
  const { selectedCompanyId } = useCompany();
  const [periods, setPeriods] = useState<FinancialPeriod[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchPeriods = useCallback(async () => {
    if (!selectedCompanyId) { setPeriods([]); setSelectedPeriodId(null); return; }
    setLoading(true);
    try {
      const r = await api.get('/financials/periods', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      const list: FinancialPeriod[] = r.data;
      setPeriods(list);
      if (list.length > 0 && (!selectedPeriodId || !list.find(p => p.id === selectedPeriodId))) {
        setSelectedPeriodId(list[0].id);
      }
    } catch { setPeriods([]); }
    finally { setLoading(false); }
  }, [selectedCompanyId, financialBasis]);

  useEffect(() => { fetchPeriods(); }, [fetchPeriods]);

  const createPeriod = async (
    name: string,
    start: string,
    end: string,
    previousStartDate?: string | null,
    previousEndDate?: string | null
  ) => {
    const r = await api.post('/financials/periods', {
      company_id: selectedCompanyId,
      financial_basis: financialBasis,
      name,
      start_date: start,
      end_date: end,
      previous_start_date: previousStartDate || null,
      previous_end_date: previousEndDate || null,
    });
    await fetchPeriods();
    return r.data as FinancialPeriod;
  };

  const updatePeriod = async (
    periodId: number,
    data: {
      name: string;
      start_date: string;
      end_date: string;
      previous_start_date?: string | null;
      previous_end_date?: string | null;
    }
  ) => {
    const r = await api.put(`/financials/periods/${periodId}`, data);
    await fetchPeriods();
    return r.data as FinancialPeriod;
  };

  const seedPeriod = async (
    periodId: number,
    standard: FinancialStandard = 'schedule_iii',
    force = false
  ) => {
    await api.post(`/financials/periods/${periodId}/seed`, null, {
      params: { standard, force: force || undefined },
    });
  };

  const deletePeriod = async (periodId: number) => {
    await api.delete(`/financials/periods/${periodId}`);
    await fetchPeriods();
  };

  const computePeriod = async (
    periodId: number,
    standard: FinancialStandard = 'schedule_iii',
    scope?: FinancialScopeFilters,
    options?: { trial_balance_id?: number | null }
  ) => {
    const effectiveScope = scope ?? readFinancialScope(selectedCompanyId);
    const params: Record<string, unknown> = { standard };
    if (effectiveScope?.branch_id) params.branch_id = effectiveScope.branch_id;
    if (effectiveScope?.entity_gstin_id) params.entity_gstin_id = effectiveScope.entity_gstin_id;
    if (effectiveScope?.entity_book_id) params.entity_book_id = effectiveScope.entity_book_id;
    if (options?.trial_balance_id) params.trial_balance_id = options.trial_balance_id;
    const r = await api.post(`/financials/periods/${periodId}/compute`, null, { params });
    return r.data as ComputeResult;
  };

  const previewComputation = async (
    periodId: number,
    standard: FinancialStandard = 'schedule_iii',
    scope?: FinancialScopeFilters,
    options?: { trial_balance_id?: number | null }
  ) => {
    const effectiveScope = scope ?? readFinancialScope(selectedCompanyId);
    const params: Record<string, unknown> = { standard };
    if (effectiveScope?.branch_id) params.branch_id = effectiveScope.branch_id;
    if (effectiveScope?.entity_gstin_id) params.entity_gstin_id = effectiveScope.entity_gstin_id;
    if (effectiveScope?.entity_book_id) params.entity_book_id = effectiveScope.entity_book_id;
    if (options?.trial_balance_id) params.trial_balance_id = options.trial_balance_id;
    const r = await api.get(`/financials/periods/${periodId}/preview`, { params });
    return r.data as ComputePreview;
  };

  return {
    periods,
    selectedPeriodId,
    setSelectedPeriodId,
    loading,
    createPeriod,
    updatePeriod,
    seedPeriod,
    deletePeriod,
    computePeriod,
    previewComputation,
    refetch: fetchPeriods,
  };
}

/* â”€â”€ Line Items hook â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export function useLineItems(periodId: number | null, statement: string) {
  const [items, setItems] = useState<LineItem[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!periodId) { setItems([]); return; }
    setLoading(true);
    try {
      const r = await api.get('/financials/line-items', { params: { period_id: periodId, statement } });
      setItems(r.data);
    } catch { setItems([]); }
    finally { setLoading(false); }
  }, [periodId, statement]);

  useEffect(() => { fetch(); }, [fetch]);

  const updateItem = async (id: number, data: Partial<LineItem>) => {
    const r = await api.put(`/financials/line-items/${id}`, data);
    setItems(prev => prev.map(i => i.id === id ? r.data : i));
    return r.data as LineItem;
  };

  const addItem = async (data: Omit<LineItem, 'id' | 'is_editable' | 'extra'>) => {
    const r = await api.post('/financials/line-items', data);
    await fetch();
    return r.data as LineItem;
  };

  const deleteItem = async (id: number) => {
    await api.delete(`/financials/line-items/${id}`);
    setItems(prev => prev.filter(i => i.id !== id));
  };

  const bulkUpdate = async (updates: Array<{ id: number; current_amount?: number; previous_amount?: number }>) => {
    const r = await api.put('/financials/line-items-bulk', updates);
    setItems(prev => {
      const map = new Map((r.data as LineItem[]).map(i => [i.id, i]));
      return prev.map(i => map.get(i.id) ?? i);
    });
  };

  return { items, loading, updateItem, addItem, deleteItem, bulkUpdate, refetch: fetch };
}

/* â”€â”€ Notes hook â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export function useNotes(periodId: number | null, standard: FinancialStandard = 'schedule_iii') {
  const [notes, setNotes] = useState<FinancialNote[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!periodId) { setNotes([]); return; }
    setLoading(true);
    try {
      const r = await api.get('/financials/notes', { params: { period_id: periodId, standard } });
      setNotes(r.data);
    } catch { setNotes([]); }
    finally { setLoading(false); }
  }, [periodId, standard]);

  useEffect(() => { fetch(); }, [fetch]);

  const updateNote = async (id: number, data: Partial<FinancialNote>) => {
    const r = await api.put(`/financials/notes/${id}`, data);
    setNotes(prev => prev.map(n => n.id === id ? r.data : n));
    return r.data as FinancialNote;
  };

  const addNote = async (data: { period_id: number; note_number: string; title: string; content_type?: string; text_content?: string; table_data?: unknown[]; display_order?: number }) => {
    const r = await api.post('/financials/notes', data);
    await fetch();
    return r.data as FinancialNote;
  };

  const deleteNote = async (id: number) => {
    await api.delete(`/financials/notes/${id}`);
    setNotes(prev => prev.filter(n => n.id !== id));
  };

  const validateNotes = async (): Promise<NoteValidationResult[]> => {
    if (!periodId) return [];
    const r = await api.get(`/financials/periods/${periodId}/notes-validation`);
    return r.data as NoteValidationResult[];
  };

  const getNotePolicyText = async (noteId: number): Promise<string | null> => {
    const r = await api.get(`/financials/notes/${noteId}/policy`);
    return r.data?.policy_text ?? null;
  };

  return { notes, loading, updateNote, addNote, deleteNote, validateNotes, getNotePolicyText, refetch: fetch };
}

/* â”€â”€ Annexures hook â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export function useAnnexures(periodId: number | null) {
  const [annexures, setAnnexures] = useState<Annexure[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!periodId) { setAnnexures([]); return; }
    setLoading(true);
    try {
      const r = await api.get('/financials/annexures', { params: { period_id: periodId } });
      setAnnexures(r.data);
    } catch { setAnnexures([]); }
    finally { setLoading(false); }
  }, [periodId]);

  useEffect(() => { fetch(); }, [fetch]);

  const updateAnnexure = async (id: number, data: Partial<Annexure>) => {
    const r = await api.put(`/financials/annexures/${id}`, data);
    setAnnexures(prev => prev.map(a => a.id === id ? r.data : a));
    return r.data as Annexure;
  };

  const addAnnexure = async (data: { period_id: number; title: string; note_id?: number; columns?: unknown[]; rows?: unknown[]; display_order?: number }) => {
    const r = await api.post('/financials/annexures', data);
    await fetch();
    return r.data as Annexure;
  };

  const deleteAnnexure = async (id: number) => {
    await api.delete(`/financials/annexures/${id}`);
    setAnnexures(prev => prev.filter(a => a.id !== id));
  };

  return { annexures, loading, updateAnnexure, addAnnexure, deleteAnnexure, refetch: fetch };
}

/* â”€â”€ Ledger Mapping hook â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export function useLedgerMapping(
  companyId: number | null,
  periodId?: number | null,
  standard: FinancialStandard = 'schedule_iii',
  financialBasis: FinancialBasis = DEFAULT_FINANCIAL_BASIS,
  includeMovements = true,
) {
  const [mapping, setMapping] = useState<LedgerMappingRow[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!companyId) { setMapping([]); return; }
    setLoading(true);
    try {
      const params: Record<string, unknown> = { company_id: companyId, standard, include_movements: includeMovements };
      params.financial_basis = financialBasis;
      if (periodId) params.period_id = periodId;
      const r = await api.get('/financials/ledger-mapping', { params });
      setMapping(r.data);
    } catch { setMapping([]); }
    finally { setLoading(false); }
  }, [companyId, periodId, standard, financialBasis, includeMovements]);

  useEffect(() => { fetch(); }, [fetch]);

  const updateMapping = async (
    ledgerId: number,
    data: {
      note_ref?: string;
      statement?: string;
      sign?: number;
      note_identifier?: string;
      note_section?: string;
      note_row_key?: string;
      note_row_label?: string;
      clear?: boolean;
    }
  ) => {
    await api.put(`/financials/ledger-mapping/${ledgerId}`, data, {
      params: { financial_basis: financialBasis },
    });
    await fetch();
  };

  const bulkUpdateMapping = async (
    ledgerIds: number[],
    data: {
      note_ref?: string;
      statement?: string;
      sign?: number;
      note_identifier?: string;
      note_section?: string;
      note_row_key?: string;
      note_row_label?: string;
      clear?: boolean;
    }
  ) => {
    await api.put(
      '/financials/ledger-mapping-bulk',
      { ledger_ids: ledgerIds, ...data },
      { params: { financial_basis: financialBasis } }
    );
    await fetch();
  };

  const downloadMappingXlsx = async () => {
    if (!companyId) return;
    const params: Record<string, unknown> = { company_id: companyId, standard, financial_basis: financialBasis };
    if (periodId) params.period_id = periodId;

    const r = await api.get('/financials/ledger-mapping/xlsx', {
      params,
      responseType: 'blob',
    });
    const blob = new Blob([r.data], {
      type: r.headers['content-type'] || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const disposition = String(r.headers['content-disposition'] || '');
    const filenameMatch = disposition.match(/filename=\"?([^\";]+)\"?/i);
    const filename = filenameMatch?.[1] || `ledger_mapping_${standard}.xlsx`;
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const uploadMappingXlsx = async (file: File) => {
    if (!companyId) throw new Error('Company is not selected.');
    const params: Record<string, unknown> = { company_id: companyId, standard, financial_basis: financialBasis };
    if (periodId) params.period_id = periodId;

    const formData = new FormData();
    formData.append('file', file);
    const r = await api.post('/financials/ledger-mapping/xlsx-import', formData, {
      params,
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    await fetch();
    return r.data as LedgerMappingImportResult;
  };

  return {
    mapping,
    loading,
    updateMapping,
    bulkUpdateMapping,
    downloadMappingXlsx,
    uploadMappingXlsx,
    refetch: fetch,
  };
}

/* â”€â”€ Monthly Data hook â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export function useMonthlyData(
  periodId: number | null,
  standard: FinancialStandard = 'schedule_iii',
  scope?: FinancialScopeFilters
) {
  const { selectedCompanyId } = useCompany();
  const [data, setData] = useState<MonthlyData | null>(null);
  const [loading, setLoading] = useState(false);
  const [scopeVersion, setScopeVersion] = useState(0);

  useEffect(() => {
    const onScopeChanged = (event: Event) => {
      const customEvent = event as CustomEvent<{ companyId?: number }>;
      const changedCompanyId = Number(customEvent.detail?.companyId || 0);
      if (!selectedCompanyId || changedCompanyId !== selectedCompanyId) return;
      setScopeVersion((prev) => prev + 1);
    };
    window.addEventListener(FINANCIAL_SCOPE_CHANGED_EVENT, onScopeChanged as EventListener);
    return () => {
      window.removeEventListener(FINANCIAL_SCOPE_CHANGED_EVENT, onScopeChanged as EventListener);
    };
  }, [selectedCompanyId]);

  const fetch = useCallback(async () => {
    if (!periodId) { setData(null); return; }
    setLoading(true);
    try {
      const effectiveScope = scope ?? readFinancialScope(selectedCompanyId);
      const params: Record<string, unknown> = { standard };
      if (effectiveScope?.branch_id) params.branch_id = effectiveScope.branch_id;
      if (effectiveScope?.entity_gstin_id) params.entity_gstin_id = effectiveScope.entity_gstin_id;
      if (effectiveScope?.entity_book_id) params.entity_book_id = effectiveScope.entity_book_id;
      const r = await api.get(`/financials/periods/${periodId}/monthly`, { params });
      setData(r.data);
    } catch { setData(null); }
    finally { setLoading(false); }
  }, [periodId, standard, selectedCompanyId, scopeVersion, scope?.branch_id, scope?.entity_gstin_id, scope?.entity_book_id]);

  useEffect(() => { fetch(); }, [fetch]);

  return { data, loading, refetch: fetch };
}

/* â”€â”€ Format helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export const fmt = (n: number) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

export const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

