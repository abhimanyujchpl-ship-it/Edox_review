import React, { useEffect, useMemo, useState } from 'react';
import { Badge } from '../../components/Ui';
import { formatInr } from '../../lib/currency';
import { formatDisplayDate, parseDisplayDate } from '../../lib/dateFormat';
import { assessmentYearFromFinancialYear, buildReconHubFinancialYears, currentFinancialYear } from '../recon-hub/reconHubApi';
import type { ReconHubBooksSource, ReconHubFrequency, ReconHubMonth, ReconHubQuarter } from '../recon-hub/reconHubTypes';
import {
  type BooksTdsTransaction,
  type CredilinkStatus,
  type DataDock26asTransaction,
  type MappingType,
  type SmartMatchSuggestion,
} from './credilinkData';
import {
  buildTaxBridgeExportUrl,
  deleteTaxBridgeMapping,
  loadTaxBridgeAudit,
  loadTaxBridgeReport,
  loadTaxBridgeWorkspace,
  saveTaxBridgeMapping,
  type TaxBridgeAuditResponse,
  type TaxBridgeDashboard,
  type TaxBridgeReportResponse,
  type TaxBridgeSplitAllocation,
  type TaxBridgeWorkspaceResponse,
} from './credilinkApi';
import './CredilinkPage.css';

const TAXLENS_ENTITY_CHANGED_EVENT = 'taxlens-entity-changed';
const SELECTED_COMPANY_EVENT = 'selected-company-id-change';
const ENTITY_NAME_STORAGE_KEYS = ['selected_company_name', 'selected_entity_name', 'selectedCompanyName', 'selectedEntityName'];
const ENTITY_PAN_STORAGE_KEYS = ['selected_company_pan', 'selected_entity_pan', 'selectedCompanyPan', 'selectedEntityPan'];
const ENTITY_ID_STORAGE_KEYS = ['selected_company_id', 'selected_entity_id', 'selectedCompanyId', 'selectedEntityId'];
const ACTIVE_FINANCIAL_YEAR_KEY = 'taxlens_26as_active_financial_year';
const ACTIVE_CLIENT_YEAR_KEY = 'taxlens_26as_active_client_year_id';

const BOOKS_SOURCE_OPTIONS: Array<{ value: ReconHubBooksSource; label: string }> = [
  { value: 'edox_connector', label: 'Edox Connector' },
  { value: 'edox_books', label: 'Edox Books' },
  { value: 'tally_ledger', label: 'Tally-Ledger' },
  { value: 'tally_transaction', label: 'Tally-Transaction' },
  { value: 'zoho_ledger', label: 'Zoho-Ledger' },
  { value: 'zoho_transaction', label: 'Zoho-Transaction' },
];

const FREQUENCY_OPTIONS: Array<{ value: ReconHubFrequency; label: string }> = [
  { value: 'yearly', label: 'Yearly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
];

const QUARTER_OPTIONS: ReconHubQuarter[] = ['Q1', 'Q2', 'Q3', 'Q4'];
const MONTH_OPTIONS: ReconHubMonth[] = [
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
  'January',
  'February',
  'March',
];
const BOOKS_STATUS_OPTIONS: Array<'all' | CredilinkStatus> = ['all', 'Unlinked', 'Connected', 'Partial', 'Review Required', 'Ignored'];
const REPORT_VIEW_OPTIONS: Array<{ key: ReportViewKey; label: string }> = [
  { key: 'books_mapped', label: 'Books Mapped' },
  { key: 'books_unmapped', label: 'Books Unmapped' },
  { key: 'books_exceptions', label: 'Books Exceptions' },
  { key: 'dock_mapped', label: '26AS Mapped' },
  { key: 'dock_unmapped', label: '26AS Unmapped' },
  { key: 'dock_exceptions', label: '26AS Exceptions' },
];
const FALLBACK_DASHBOARD: TaxBridgeDashboard = {
  totalBooksTds: 0,
  total26asTds: 0,
  connectedAmount: 0,
  pendingAmount: 0,
  exceptions: 0,
  progress: 0,
};

type BooksFilters = {
  search: string;
  section: string;
  party: string;
  status: 'all' | CredilinkStatus;
  amountMin: string;
  amountMax: string;
  dateFrom: string;
  dateTo: string;
  branch: string;
  edoxId: string;
  voucherType: string;
  voucherNo: string;
  refType: string;
  refNo: string;
};

type DataDockFilters = {
  search: string;
  section: string;
  sort: 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
};

type MatchIndicators = Pick<SmartMatchSuggestion, 'amountMatch' | 'taxableAmountMatch' | 'tdsAmountMatch' | 'sectionMatch' | 'tanMatch' | 'dateMatch'>;
type WorkspaceAction = 'Connect' | 'Auto Connect' | 'Split Connect' | 'Review' | 'Ignore' | 'Bulk Connect';
type MappingModeSelection = 'auto' | MappingType;
type ReportViewKey = 'books_mapped' | 'books_unmapped' | 'books_exceptions' | 'dock_mapped' | 'dock_unmapped' | 'dock_exceptions';
type ColumnFilterPanel = 'books' | 'dock';
type ColumnFilterPopupState = {
  open: boolean;
  panel: ColumnFilterPanel;
  key: string;
  label: string;
  top: number;
  left: number;
  width: number;
};

const CLOSED_COLUMN_FILTER_POPUP: ColumnFilterPopupState = {
  open: false,
  panel: 'books',
  key: '',
  label: '',
  top: 0,
  left: 0,
  width: 280,
};

function readFirstStoredValue(keys: string[]) {
  if (typeof localStorage === 'undefined') return '';
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (String(value || '').trim()) return value || '';
  }
  return '';
}

function getEntityContext() {
  const fromGlobal = (globalThis as any).__TAXLENS_26AS_ENTITY__ || {};
  return {
    id: String(fromGlobal.id || readFirstStoredValue(ENTITY_ID_STORAGE_KEYS) || ''),
    name: String(fromGlobal.name || readFirstStoredValue(ENTITY_NAME_STORAGE_KEYS) || 'Entity not selected'),
    pan: String(fromGlobal.pan || readFirstStoredValue(ENTITY_PAN_STORAGE_KEYS) || 'PAN unavailable'),
    activeClientYearId: typeof localStorage === 'undefined' ? '' : localStorage.getItem(ACTIVE_CLIENT_YEAR_KEY) || '',
  };
}

function getInitialFinancialYear() {
  if (typeof localStorage === 'undefined') return currentFinancialYear();
  return localStorage.getItem(ACTIVE_FINANCIAL_YEAR_KEY) || currentFinancialYear();
}

function dateKeyFromParts(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function financialYearStartYear(financialYear: string) {
  const start = Number(String(financialYear || '').split('-')[0]);
  return Number.isFinite(start) ? start : new Date().getFullYear();
}

function financialYearFromAssessmentYear(assessmentYear: string) {
  const start = Number(String(assessmentYear || '').split('-')[0]);
  if (!Number.isFinite(start)) return '';
  return `${start - 1}-${String(start).slice(-2)}`;
}

function monthYearForFinancialYear(financialYear: string, month: ReconHubMonth) {
  const startYear = financialYearStartYear(financialYear);
  const monthNumber = MONTH_OPTIONS.indexOf(month) + 4;
  if (monthNumber <= 12) return { year: startYear, month: monthNumber };
  return { year: startYear + 1, month: monthNumber - 12 };
}

function monthEndDay(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

function dateKeyToTime(value: string) {
  const parsed = parseDisplayDate(value);
  if (!parsed) return null;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

function sameDateKey(left: string, right: string) {
  const leftTime = dateKeyToTime(left);
  const rightTime = dateKeyToTime(right);
  return leftTime !== null && leftTime === rightTime;
}

function buildCredilinkPeriodRange(
  financialYear: string,
  frequency: ReconHubFrequency,
  quarter: ReconHubQuarter,
  month: ReconHubMonth,
  fromDate: string,
  toDate: string,
) {
  const startYear = financialYearStartYear(financialYear);
  let from = dateKeyFromParts(startYear, 4, 1);
  let to = dateKeyFromParts(startYear + 1, 3, 31);
  let label = `FY ${financialYear}`;

  if (frequency === 'quarterly') {
    const ranges: Record<ReconHubQuarter, { from: string; to: string }> = {
      Q1: { from: dateKeyFromParts(startYear, 4, 1), to: dateKeyFromParts(startYear, 6, 30) },
      Q2: { from: dateKeyFromParts(startYear, 7, 1), to: dateKeyFromParts(startYear, 9, 30) },
      Q3: { from: dateKeyFromParts(startYear, 10, 1), to: dateKeyFromParts(startYear, 12, 31) },
      Q4: { from: dateKeyFromParts(startYear + 1, 1, 1), to: dateKeyFromParts(startYear + 1, 3, 31) },
    };
    const next = ranges[quarter];
    from = next.from;
    to = next.to;
    label = `${quarter} (${formatDisplayDate(from)} to ${formatDisplayDate(to)})`;
  } else if (frequency === 'monthly') {
    const next = monthYearForFinancialYear(financialYear, month);
    from = dateKeyFromParts(next.year, next.month, 1);
    to = dateKeyFromParts(next.year, next.month, monthEndDay(next.year, next.month));
    label = `${month} (${formatDisplayDate(from)} to ${formatDisplayDate(to)})`;
  } else if (frequency === 'custom') {
    if (!fromDate || !toDate) return null;
    from = fromDate;
    to = toDate;
    label = `Custom (${formatDisplayDate(from)} to ${formatDisplayDate(to)})`;
  }

  const fromTime = dateKeyToTime(from);
  const toTime = dateKeyToTime(to);
  if (fromTime === null || toTime === null) return null;
  return { from, to, fromTime, toTime, label };
}

function statusClassName(status: CredilinkStatus) {
  return status.toLowerCase().replace(/\s+/g, '-');
}

function dataDockStatusClassName(status: DataDock26asTransaction['status']) {
  return status.toLowerCase();
}

function confidenceTone(score: number) {
  if (score >= 95) return 'perfect';
  if (score >= 80) return 'suggested';
  return 'mismatch';
}

function indicatorTone(matched: boolean) {
  return matched ? 'perfect' : 'mismatch';
}

function resolveMappingType(bookCount: number, dockCount: number): MappingType {
  if (bookCount > 1 && dockCount > 1) return 'Many-to-Many Mapping';
  if (bookCount > 1 && dockCount === 1) return 'Many-to-One Mapping';
  if (bookCount === 1 && dockCount > 1) return 'One-to-Many Mapping';
  return 'One-to-One Mapping';
}

function buildLookup<T extends { id: string }>(rows: T[]) {
  return rows.reduce((acc, row) => {
    acc[row.id] = row;
    return acc;
  }, {} as Record<string, T>);
}

function sumAmount<T>(rows: T[], pick: (row: T) => number) {
  return rows.reduce((sum, row) => sum + pick(row), 0);
}

function allSelected<T extends { id: string }>(rows: T[], selectedIds: string[]) {
  return rows.length > 0 && rows.every((row) => selectedIds.includes(row.id));
}

function unionIds(current: string[], ids: string[]) {
  return Array.from(new Set([...current, ...ids]));
}

function removeIds(current: string[], ids: string[]) {
  const remove = new Set(ids);
  return current.filter((id) => !remove.has(id));
}

function IndicatorChip({ label, matched }: { label: string; matched: boolean }) {
  return <span className={`credilink-indicator ${indicatorTone(matched)}`}>{label}</span>;
}

function EmptyState({ label }: { label: string }) {
  return <div className="credilink-empty-state">{label}</div>;
}

function FilterHeaderIcon({ active }: { active: boolean }) {
  return (
    <span className={`credilink-filter-icon${active ? ' active' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <path d="M2 3h12L9.2 8.5v3.7l-2.4 1V8.5L2 3z" />
      </svg>
    </span>
  );
}

function displayText(value: unknown) {
  const text = String(value ?? '').trim();
  return text || '-';
}

function actionToPayload(action: WorkspaceAction): 'connect' | 'auto_connect' | 'split_connect' | 'review' | 'ignore' | 'bulk_connect' {
  if (action === 'Auto Connect') return 'auto_connect';
  if (action === 'Split Connect') return 'split_connect';
  if (action === 'Bulk Connect') return 'bulk_connect';
  if (action === 'Review') return 'review';
  if (action === 'Ignore') return 'ignore';
  return 'connect';
}

export default function CredilinkPage() {
  const [entityContext, setEntityContext] = useState(getEntityContext);
  const [booksSource, setBooksSource] = useState<ReconHubBooksSource>('edox_connector');
  const [financialYear, setFinancialYear] = useState(getInitialFinancialYear);
  const [frequency, setFrequency] = useState<ReconHubFrequency>('yearly');
  const [quarter, setQuarter] = useState<ReconHubQuarter>('Q1');
  const [month, setMonth] = useState<ReconHubMonth>('April');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [booksFilters, setBooksFilters] = useState<BooksFilters>({
    search: '',
    section: 'all',
    party: 'all',
    status: 'all',
    amountMin: '',
    amountMax: '',
    dateFrom: '',
    dateTo: '',
    branch: '',
    edoxId: '',
    voucherType: '',
    voucherNo: '',
    refType: '',
    refNo: '',
  });
  const [dockFilters, setDockFilters] = useState<DataDockFilters>({
    search: '',
    section: 'all',
    sort: 'date-desc',
  });
  const [columnFilterPopup, setColumnFilterPopup] = useState<ColumnFilterPopupState>(CLOSED_COLUMN_FILTER_POPUP);
  const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
  const [selectedDockIds, setSelectedDockIds] = useState<string[]>([]);
  const [mappingModeSelection, setMappingModeSelection] = useState<MappingModeSelection>('auto');
  const [workspaceMessage, setWorkspaceMessage] = useState('Ready for smart matching');
  const [refreshCount, setRefreshCount] = useState(0);
  const [workspace, setWorkspace] = useState<TaxBridgeWorkspaceResponse | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [booksPage, setBooksPage] = useState(1);
  const [dockPage, setDockPage] = useState(1);
  const [savingAction, setSavingAction] = useState<WorkspaceAction | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditData, setAuditData] = useState<TaxBridgeAuditResponse | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportView, setReportView] = useState<ReportViewKey>('books_mapped');
  const [reportData, setReportData] = useState<TaxBridgeReportResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState('');
  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [splitAllocations, setSplitAllocations] = useState<TaxBridgeSplitAllocation[]>([]);

  useEffect(() => {
    function updateEntityContext() {
      setEntityContext(getEntityContext());
    }

    window.addEventListener(TAXLENS_ENTITY_CHANGED_EVENT, updateEntityContext as EventListener);
    window.addEventListener(SELECTED_COMPANY_EVENT, updateEntityContext as EventListener);
    return () => {
      window.removeEventListener(TAXLENS_ENTITY_CHANGED_EVENT, updateEntityContext as EventListener);
      window.removeEventListener(SELECTED_COMPANY_EVENT, updateEntityContext as EventListener);
    };
  }, []);

  const hasLiveWorkspace = Boolean(workspace);

  const selectedBookKey = selectedBookIds.join('|');
  useEffect(() => {
    if (!selectedBookIds.length) return;
    const suggestionPool = workspace?.suggestions || [];
    const suggestion = suggestionPool.find((item) => item.booksIds.some((id) => selectedBookIds.includes(id)));
    if (suggestion) setSelectedDockIds(suggestion.dataDockIds);
  }, [selectedBookKey, selectedBookIds, workspace]);

  const fyOptions = useMemo(() => {
    const options = buildReconHubFinancialYears(10);
    return options.includes(financialYear) ? options : [financialYear, ...options];
  }, [financialYear]);
  const assessmentYear = useMemo(() => assessmentYearFromFinancialYear(financialYear), [financialYear]);
  const periodRange = useMemo(
    () => buildCredilinkPeriodRange(financialYear, frequency, quarter, month, fromDate, toDate),
    [financialYear, frequency, quarter, month, fromDate, toDate],
  );
  const scopeParams = useMemo(() => ({
    entity_id: entityContext.id,
    client_id: entityContext.id,
    client_year_id: entityContext.activeClientYearId,
    financial_year: financialYear,
    assessment_year: assessmentYear,
    books_source: booksSource,
    from_date: periodRange?.from || '',
    to_date: periodRange?.to || '',
  }), [assessmentYear, booksSource, entityContext.activeClientYearId, entityContext.id, financialYear, periodRange?.from, periodRange?.to]);

  useEffect(() => {
    let cancelled = false;
    async function loadWorkspace() {
      setWorkspaceLoading(true);
      try {
        const result = await loadTaxBridgeWorkspace({
          ...scopeParams,
          books_search: booksFilters.search,
          books_section: booksFilters.section === 'all' ? '' : booksFilters.section,
          books_party: booksFilters.party === 'all' ? '' : booksFilters.party,
          books_status: booksFilters.status === 'all' ? '' : booksFilters.status,
          amount_min: booksFilters.amountMin,
          amount_max: booksFilters.amountMax,
          books_date_from: booksFilters.dateFrom,
          books_date_to: booksFilters.dateTo,
          books_branch: booksFilters.branch,
          books_edox_id: booksFilters.edoxId,
          books_voucher_type: booksFilters.voucherType,
          books_voucher_no: booksFilters.voucherNo,
          books_ref_type: booksFilters.refType,
          books_ref_no: booksFilters.refNo,
          books_page: booksPage,
          books_page_size: 100,
          dock_search: dockFilters.search,
          dock_section: dockFilters.section === 'all' ? '' : dockFilters.section,
          dock_sort: dockFilters.sort,
          dock_page: dockPage,
          dock_page_size: 100,
        });
        if (cancelled) return;
        setWorkspace(result);
        setWorkspaceError('');
      } catch (error) {
        if (cancelled) return;
        setWorkspace(null);
        setWorkspaceError(error instanceof Error ? error.message : 'Unable to load live TaxBridge workspace');
      } finally {
        if (!cancelled) setWorkspaceLoading(false);
      }
    }

    void loadWorkspace();
    return () => {
      cancelled = true;
    };
  }, [booksFilters, booksPage, dockFilters, dockPage, refreshCount, scopeParams]);

  useEffect(() => {
    setBooksPage(1);
  }, [booksFilters, scopeParams]);

  useEffect(() => {
    setDockPage(1);
  }, [dockFilters, scopeParams]);

  useEffect(() => {
    if (!reportOpen) return undefined;
    let cancelled = false;
    async function loadReport() {
      setReportLoading(true);
      try {
        const result = await loadTaxBridgeReport(scopeParams);
        if (cancelled) return;
        setReportData(result);
        setReportError('');
      } catch (error) {
        if (cancelled) return;
        setReportData(null);
        setReportError(error instanceof Error ? error.message : 'Unable to load mapped/unmapped report');
      } finally {
        if (!cancelled) setReportLoading(false);
      }
    }

    void loadReport();
    return () => {
      cancelled = true;
    };
  }, [reportOpen, refreshCount, scopeParams]);

  const bookSectionOptions = useMemo(
    () => workspace?.filters.books_sections || [],
    [workspace],
  );
  const bookPartyOptions = useMemo(
    () => workspace?.filters.books_parties || [],
    [workspace],
  );
  const bookBranchOptions = useMemo(
    () => workspace?.filters.books_branches || [],
    [workspace],
  );
  const bookVoucherTypeOptions = useMemo(
    () => workspace?.filters.books_voucher_types || [],
    [workspace],
  );
  const bookRefTypeOptions = useMemo(
    () => workspace?.filters.books_ref_types || [],
    [workspace],
  );
  const dockSectionOptions = useMemo(
    () => workspace?.filters.dock_sections || [],
    [workspace],
  );

  const filteredBooksRows = useMemo(() => {
    return workspace?.books.rows || [];
  }, [workspace]);

  const filteredDockRows = useMemo(() => {
    return workspace?.dataDock.rows || [];
  }, [workspace]);

  const booksLookup = useMemo(() => buildLookup(filteredBooksRows), [filteredBooksRows]);
  const dockLookup = useMemo(() => buildLookup(filteredDockRows), [filteredDockRows]);

  const selectedBooksRows = useMemo(
    () => selectedBookIds.map((id) => booksLookup[id]).filter((row): row is BooksTdsTransaction => Boolean(row)),
    [booksLookup, selectedBookIds],
  );
  const selectedDockRows = useMemo(
    () => selectedDockIds.map((id) => dockLookup[id]).filter((row): row is DataDock26asTransaction => Boolean(row)),
    [dockLookup, selectedDockIds],
  );
  const suggestionPool = workspace?.suggestions || [];
  const suggestedMatches = useMemo(
    () => suggestionPool
      .filter((item) => item.booksIds.some((id) => selectedBookIds.includes(id)))
      .filter((item) => item.booksIds.every((id) => booksLookup[id]) && item.dataDockIds.every((id) => dockLookup[id])),
    [booksLookup, dockLookup, selectedBookIds, suggestionPool],
  );
  const activeSuggestion = suggestedMatches[0];
  const autoMappingType = resolveMappingType(selectedBooksRows.length, selectedDockRows.length);
  const currentMappingType = mappingModeSelection === 'auto' ? autoMappingType : mappingModeSelection;
  const selectedBooksAmount = sumAmount(selectedBooksRows, (row) => row.tdsAmount);
  const selectedDockAmount = sumAmount(selectedDockRows, (row) => row.tdsAmount);
  const selectedBooksTaxableAmount = sumAmount(selectedBooksRows, (row) => row.grossAmount);
  const selectedDockTaxableAmount = sumAmount(selectedDockRows, (row) => row.grossAmount);
  const taxableAmountMatch = Math.abs(selectedBooksTaxableAmount - selectedDockTaxableAmount) <= 1;
  const tdsAmountMatch = Math.abs(selectedBooksAmount - selectedDockAmount) <= 1;
  const fallbackIndicators: MatchIndicators = {
    amountMatch: taxableAmountMatch && tdsAmountMatch,
    taxableAmountMatch,
    tdsAmountMatch,
    sectionMatch: selectedBooksRows.length > 0 && selectedDockRows.length > 0 && selectedDockRows.every((dock) => selectedBooksRows.some((book) => book.section === dock.section)),
    tanMatch: selectedBooksRows.length > 0 && selectedDockRows.length > 0 && selectedDockRows.every((dock) => selectedBooksRows.some((book) => book.tan === dock.tan)),
    dateMatch: selectedBooksRows.length > 0
      && selectedDockRows.length > 0
      && selectedBooksRows.every((book) => selectedDockRows.some((dock) => sameDateKey(book.date, dock.transactionDate)))
      && selectedDockRows.every((dock) => selectedBooksRows.some((book) => sameDateKey(book.date, dock.transactionDate))),
  };
  const matchIndicators: MatchIndicators = { ...fallbackIndicators, ...(activeSuggestion || {}) };
  const currentConfidence = activeSuggestion?.confidence || (fallbackIndicators.amountMatch && fallbackIndicators.tanMatch && fallbackIndicators.dateMatch ? 95 : 74);

  const dashboard = workspace?.dashboard || FALLBACK_DASHBOARD;
  const totalBooksTds = dashboard.totalBooksTds || FALLBACK_DASHBOARD.totalBooksTds;
  const totalDockTds = dashboard.total26asTds || FALLBACK_DASHBOARD.total26asTds;
  const connectedAmount = dashboard.connectedAmount || FALLBACK_DASHBOARD.connectedAmount;
  const pendingAmount = dashboard.pendingAmount || FALLBACK_DASHBOARD.pendingAmount;
  const exceptions = dashboard.exceptions || FALLBACK_DASHBOARD.exceptions;
  const reconciliationProgress = dashboard.progress || FALLBACK_DASHBOARD.progress;
  const refreshedAt = useMemo(
    () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    [refreshCount],
  );
  const activeReportRows = useMemo(() => {
    if (!reportData) return [];
    if (reportView === 'books_mapped') return reportData.books.mapped;
    if (reportView === 'books_unmapped') return reportData.books.unmapped;
    if (reportView === 'books_exceptions') return reportData.books.exceptions;
    if (reportView === 'dock_mapped') return reportData.dataDock.mapped;
    if (reportView === 'dock_unmapped') return reportData.dataDock.unmapped;
    return reportData.dataDock.exceptions;
  }, [reportData, reportView]);
  const activeReportLabel = REPORT_VIEW_OPTIONS.find((option) => option.key === reportView)?.label || 'Mapped / Unmapped';
  const activeReportIsBooks = reportView.startsWith('books_');

  const updateBooksFilter = <K extends keyof BooksFilters>(key: K, value: BooksFilters[K]) => {
    setBooksFilters((previous) => ({ ...previous, [key]: value }));
  };

  const updateDockFilter = <K extends keyof DataDockFilters>(key: K, value: DataDockFilters[K]) => {
    setDockFilters((previous) => ({ ...previous, [key]: value }));
  };

  const closeColumnFilter = () => setColumnFilterPopup(CLOSED_COLUMN_FILTER_POPUP);

  const openColumnFilter = (panel: ColumnFilterPanel, key: string, label: string, anchor: HTMLButtonElement) => {
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(320, Math.max(260, rect.width + 96));
    const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
    const estimatedHeight = panel === 'books' && (key === 'date' || key === 'amount') ? 232 : 190;
    const top = window.innerHeight - rect.bottom > estimatedHeight + 16
      ? rect.bottom + 6
      : Math.max(12, rect.top - estimatedHeight - 6);

    setColumnFilterPopup({
      open: true,
      panel,
      key,
      label,
      top,
      left,
      width,
    });
  };

  const booksColumnFilterActive = (key: string) => {
    if (key === 'date') return Boolean(booksFilters.dateFrom || booksFilters.dateTo);
    if (key === 'amount') return Boolean(booksFilters.amountMin || booksFilters.amountMax);
    if (key === 'party') return booksFilters.party !== 'all' || Boolean(booksFilters.search);
    if (key === 'section' || key === 'status') return booksFilters[key] !== 'all';
    return Boolean(booksFilters[key as keyof BooksFilters]);
  };

  const dockColumnFilterActive = (key: string) => {
    if (key === 'dockSearch') return Boolean(dockFilters.search);
    if (key === 'dockSection') return dockFilters.section !== 'all';
    if (key === 'dockSortDate') return dockFilters.sort.startsWith('date');
    if (key === 'dockSortAmount') return dockFilters.sort.startsWith('amount');
    return false;
  };

  const clearColumnFilter = () => {
    const { panel, key } = columnFilterPopup;
    if (panel === 'books') {
      if (key === 'date') setBooksFilters((previous) => ({ ...previous, dateFrom: '', dateTo: '' }));
      else if (key === 'amount') setBooksFilters((previous) => ({ ...previous, amountMin: '', amountMax: '' }));
      else if (key === 'section') updateBooksFilter('section', 'all');
      else if (key === 'party') setBooksFilters((previous) => ({ ...previous, party: 'all', search: '' }));
      else if (key === 'status') updateBooksFilter('status', 'all');
      else if (key in booksFilters) updateBooksFilter(key as keyof BooksFilters, '' as never);
    } else if (key === 'dockSearch') {
      updateDockFilter('search', '');
    } else if (key === 'dockSection') {
      updateDockFilter('section', 'all');
    } else {
      updateDockFilter('sort', 'date-desc');
    }
    closeColumnFilter();
  };

  const renderColumnFilterHeader = (panel: ColumnFilterPanel, key: string, label: string, align: 'left' | 'right' = 'left') => {
    const active = panel === 'books' ? booksColumnFilterActive(key) : dockColumnFilterActive(key);
    return (
      <button
        type="button"
        className={`credilink-th-button ${active ? 'active' : ''} ${align === 'right' ? 'number' : ''}`}
        onClick={(event) => openColumnFilter(panel, key, label, event.currentTarget)}
      >
        <span>{label}</span>
        <FilterHeaderIcon active={active} />
      </button>
    );
  };

  const renderBooksFilterControl = () => {
    const key = columnFilterPopup.key;
    if (key === 'date') {
      return (
        <div className="credilink-filter-control-grid two">
          <label>
            From
            <input type="date" value={booksFilters.dateFrom} onChange={(event) => updateBooksFilter('dateFrom', event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={booksFilters.dateTo} onChange={(event) => updateBooksFilter('dateTo', event.target.value)} />
          </label>
        </div>
      );
    }

    if (key === 'amount') {
      return (
        <div className="credilink-filter-control-grid two">
          <label>
            Min TDS
            <input inputMode="decimal" value={booksFilters.amountMin} onChange={(event) => updateBooksFilter('amountMin', event.target.value)} />
          </label>
          <label>
            Max TDS
            <input inputMode="decimal" value={booksFilters.amountMax} onChange={(event) => updateBooksFilter('amountMax', event.target.value)} />
          </label>
        </div>
      );
    }

    if (key === 'section') {
      return (
        <label className="credilink-filter-field">
          Section
          <select value={booksFilters.section} onChange={(event) => updateBooksFilter('section', event.target.value)}>
            <option value="all">All Sections</option>
            {bookSectionOptions.map((section) => (
              <option key={section} value={section}>{section}</option>
            ))}
          </select>
        </label>
      );
    }

    if (key === 'party') {
      return (
        <div className="credilink-filter-control-grid">
          <label>
            Search
            <input value={booksFilters.search} placeholder="Party, TAN, voucher, ref, EDOX" onChange={(event) => updateBooksFilter('search', event.target.value)} />
          </label>
          <label>
            Party
            <select value={booksFilters.party} onChange={(event) => updateBooksFilter('party', event.target.value)}>
              <option value="all">All Parties</option>
              {bookPartyOptions.map((party) => (
                <option key={party} value={party}>{party}</option>
              ))}
            </select>
          </label>
        </div>
      );
    }

    if (key === 'status') {
      return (
        <label className="credilink-filter-field">
          Status
          <select value={booksFilters.status} onChange={(event) => updateBooksFilter('status', event.target.value as BooksFilters['status'])}>
            {BOOKS_STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>{status === 'all' ? 'All Statuses' : status}</option>
            ))}
          </select>
        </label>
      );
    }

    if (key === 'branch') {
      return (
        <label className="credilink-filter-field">
          Branch
          <select value={booksFilters.branch} onChange={(event) => updateBooksFilter('branch', event.target.value)}>
            <option value="">All Branches</option>
            {bookBranchOptions.map((branch) => (
              <option key={branch} value={branch}>{branch}</option>
            ))}
          </select>
        </label>
      );
    }

    if (key === 'voucherType') {
      return (
        <label className="credilink-filter-field">
          Voucher Type
          <select value={booksFilters.voucherType} onChange={(event) => updateBooksFilter('voucherType', event.target.value)}>
            <option value="">All Voucher Types</option>
            {bookVoucherTypeOptions.map((voucherType) => (
              <option key={voucherType} value={voucherType}>{voucherType}</option>
            ))}
          </select>
        </label>
      );
    }

    if (key === 'refType') {
      return (
        <label className="credilink-filter-field">
          Ref Type
          <select value={booksFilters.refType} onChange={(event) => updateBooksFilter('refType', event.target.value)}>
            <option value="">All Ref Types</option>
            {bookRefTypeOptions.map((refType) => (
              <option key={refType} value={refType}>{refType}</option>
            ))}
          </select>
        </label>
      );
    }

    const textFields: Record<string, { label: string; placeholder: string; field: keyof BooksFilters }> = {
      search: { label: 'Search', placeholder: 'Party, TAN, voucher, ref, EDOX', field: 'search' },
      edoxId: { label: 'EDOX ID', placeholder: 'Enter EDOX ID', field: 'edoxId' },
      voucherNo: { label: 'Voucher No', placeholder: 'Enter voucher number', field: 'voucherNo' },
      refNo: { label: 'Ref No', placeholder: 'Enter reference number', field: 'refNo' },
    };
    const field = textFields[key] || textFields.search;

    return (
      <label className="credilink-filter-field">
        {field.label}
        <input value={String(booksFilters[field.field] || '')} placeholder={field.placeholder} onChange={(event) => updateBooksFilter(field.field, event.target.value as never)} />
      </label>
    );
  };

  const renderDockFilterControl = () => {
    if (columnFilterPopup.key === 'dockSection') {
      return (
        <label className="credilink-filter-field">
          Section
          <select value={dockFilters.section} onChange={(event) => updateDockFilter('section', event.target.value)}>
            <option value="all">All Sections</option>
            {dockSectionOptions.map((section) => (
              <option key={section} value={section}>{section}</option>
            ))}
          </select>
        </label>
      );
    }

    if (columnFilterPopup.key === 'dockSortDate') {
      return (
        <label className="credilink-filter-field">
          Date Sort
          <select value={dockFilters.sort} onChange={(event) => updateDockFilter('sort', event.target.value as DataDockFilters['sort'])}>
            <option value="date-desc">Newest First</option>
            <option value="date-asc">Oldest First</option>
          </select>
        </label>
      );
    }

    if (columnFilterPopup.key === 'dockSortAmount') {
      return (
        <label className="credilink-filter-field">
          Amount Sort
          <select value={dockFilters.sort} onChange={(event) => updateDockFilter('sort', event.target.value as DataDockFilters['sort'])}>
            <option value="amount-desc">High to Low</option>
            <option value="amount-asc">Low to High</option>
          </select>
        </label>
      );
    }

    return (
      <label className="credilink-filter-field">
        Search
        <input value={dockFilters.search} placeholder="Deductor, TAN, batch" onChange={(event) => updateDockFilter('search', event.target.value)} />
      </label>
    );
  };

  useEffect(() => {
    if (!columnFilterPopup.open) return undefined;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeColumnFilter();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [columnFilterPopup.open]);

  const toggleBookSelection = (id: string, checked: boolean) => {
    setSelectedBookIds((previous) => (checked ? unionIds(previous, [id]) : removeIds(previous, [id])));
  };

  const toggleDockSelection = (id: string, checked: boolean) => {
    setSelectedDockIds((previous) => (checked ? unionIds(previous, [id]) : removeIds(previous, [id])));
  };

  const toggleVisibleBooks = (checked: boolean) => {
    const visibleIds = filteredBooksRows.map((row) => row.id);
    setSelectedBookIds((previous) => (checked ? unionIds(previous, visibleIds) : removeIds(previous, visibleIds)));
  };

  const toggleVisibleDockRows = (checked: boolean) => {
    const visibleIds = filteredDockRows.map((row) => row.id);
    setSelectedDockIds((previous) => (checked ? unionIds(previous, visibleIds) : removeIds(previous, visibleIds)));
  };

  const selectSuggestion = (suggestion: SmartMatchSuggestion) => {
    setSelectedBookIds(suggestion.booksIds);
    setSelectedDockIds(suggestion.dataDockIds);
    if (mappingModeSelection === 'auto') {
      setWorkspaceMessage(`${suggestion.mappingType} selected at ${suggestion.confidence}% confidence`);
    } else {
      setWorkspaceMessage(`${mappingModeSelection} selected manually at ${suggestion.confidence}% confidence`);
    }
  };

  const buildMappingPayload = (action: WorkspaceAction, allocations?: TaxBridgeSplitAllocation[]) => ({
    ...scopeParams,
    action: actionToPayload(action),
    mapping_type: currentMappingType,
    books_ids: selectedBookIds,
    data_dock_ids: selectedDockIds,
    allocations,
    period: {
      from_date: periodRange?.from || '',
      to_date: periodRange?.to || '',
    },
  });

  const persistWorkspaceAction = async (action: WorkspaceAction, allocations?: TaxBridgeSplitAllocation[]) => {
    setSavingAction(action);
    try {
      const saved = await saveTaxBridgeMapping(buildMappingPayload(action, allocations));
      setWorkspaceMessage(`${action}: saved ${saved.mapping.mapping_type} at ${saved.mapping.confidence || currentConfidence}% confidence`);
      setRefreshCount((count) => count + 1);
    } catch (error) {
      setWorkspaceMessage(error instanceof Error ? `${action} failed: ${error.message}` : `${action} failed`);
    } finally {
      setSavingAction(null);
    }
  };

  const openSplitAllocation = () => {
    if (!selectedBookIds.length || !selectedDockIds.length) {
      setWorkspaceMessage('Select Books and 26AS rows before split allocation');
      return;
    }
    const totalDockAmount = selectedDockRows.reduce((sum, row) => sum + row.tdsAmount, 0);
    const nextAllocations = selectedDockRows.map((row) => ({
      data_dock_id: row.id,
      amount: totalDockAmount ? Number(((row.tdsAmount / totalDockAmount) * selectedBooksAmount).toFixed(2)) : row.tdsAmount,
      notes: '',
    }));
    setSplitAllocations(nextAllocations);
    setSplitModalOpen(true);
  };

  const handleWorkspaceAction = (action: WorkspaceAction) => {
    if (!selectedBookIds.length) {
      setWorkspaceMessage('Select at least one Books transaction');
      return;
    }

    if (action === 'Split Connect') {
      openSplitAllocation();
      return;
    }

    if (action === 'Review') {
      void persistWorkspaceAction(action);
      return;
    }

    if (action === 'Ignore') {
      void persistWorkspaceAction(action);
      return;
    }

    const suggestion = activeSuggestion || suggestedMatches[0];
    const nextDockIds = selectedDockIds.length ? selectedDockIds : suggestion?.dataDockIds || [];
    if (!nextDockIds.length) {
      setWorkspaceMessage('Select at least one 26AS transaction');
      return;
    }

    setSelectedDockIds(nextDockIds);
    void persistWorkspaceAction(action);
  };

  const confirmSplitAllocation = () => {
    setSplitModalOpen(false);
    void persistWorkspaceAction('Split Connect', splitAllocations);
  };

  const handleLoadAudit = async () => {
    setAuditOpen((open) => !open);
    if (auditData) return;
    try {
      const result = await loadTaxBridgeAudit(scopeParams);
      setAuditData(result);
    } catch (error) {
      setWorkspaceMessage(error instanceof Error ? error.message : 'Unable to load audit trail');
    }
  };

  const handleDeleteLatestMapping = async () => {
    const latest = workspace?.mappings?.[0];
    if (!latest) {
      setWorkspaceMessage('No saved mapping available to unmap');
      return;
    }
    try {
      await deleteTaxBridgeMapping(latest.id);
      setWorkspaceMessage('Latest mapping removed');
      setRefreshCount((count) => count + 1);
    } catch (error) {
      setWorkspaceMessage(error instanceof Error ? error.message : 'Unable to remove mapping');
    }
  };

  const handleExport = () => {
    window.open(buildTaxBridgeExportUrl(scopeParams), '_blank', 'noopener,noreferrer');
  };

  const handleDragStart = (event: React.DragEvent<HTMLElement>, type: 'books' | 'dock', id: string) => {
    event.dataTransfer.setData('text/plain', `${type}:${id}`);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    const [type, id] = event.dataTransfer.getData('text/plain').split(':');
    if (type === 'books' && booksLookup[id]) setSelectedBookIds((previous) => unionIds(previous, [id]));
    if (type === 'dock' && dockLookup[id]) setSelectedDockIds((previous) => unionIds(previous, [id]));
  };

  return (
    <div className="credilink-screen">
      <header className="credilink-dashboard-header">
        <div className="credilink-brand-row">
          <div className="credilink-brand-block">
            <span className="credilink-kicker">TaxBridge</span>
            <h1>Smart 26AS &lt;-&gt; Books Reconciliation</h1>
            <div className="credilink-badges">
              <Badge label={entityContext.name} kind="info" />
              <Badge label={entityContext.pan} kind="ok" />
              <Badge label={workspaceError ? 'API offline' : hasLiveWorkspace ? 'Live API' : 'Loading API'} kind={workspaceError ? 'risk' : hasLiveWorkspace ? 'ok' : 'warn'} />
              {workspaceLoading && <Badge label="Syncing" kind="warn" />}
              <Badge label={`Updated ${refreshedAt}`} kind="info" />
            </div>
          </div>
          <div className="credilink-selection-grid">
            <div className="credilink-control-field">
              <label>Books Source</label>
              <select value={booksSource} onChange={(event) => setBooksSource(event.target.value as ReconHubBooksSource)}>
                {BOOKS_SOURCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="credilink-control-field">
              <label>FY/Tax Year</label>
              <select value={financialYear} onChange={(event) => setFinancialYear(event.target.value)}>
                {fyOptions.map((fy) => (
                  <option key={fy} value={fy}>{fy}</option>
                ))}
              </select>
            </div>
            <div className="credilink-control-field">
              <label>Frequency</label>
              <select value={frequency} onChange={(event) => setFrequency(event.target.value as ReconHubFrequency)}>
                {FREQUENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            {frequency === 'quarterly' && (
              <div className="credilink-control-field">
                <label>Quarter</label>
                <select value={quarter} onChange={(event) => setQuarter(event.target.value as ReconHubQuarter)}>
                  {QUARTER_OPTIONS.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </div>
            )}
            {frequency === 'monthly' && (
              <div className="credilink-control-field">
                <label>Month</label>
                <select value={month} onChange={(event) => setMonth(event.target.value as ReconHubMonth)}>
                  {MONTH_OPTIONS.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </div>
            )}
            {frequency === 'custom' && (
              <>
                <div className="credilink-control-field">
                  <label>From Date</label>
                  <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
                </div>
                <div className="credilink-control-field">
                  <label>To Date</label>
                  <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
                </div>
              </>
            )}
            <button className="credilink-primary-button" type="button" onClick={() => setRefreshCount((count) => count + 1)}>
              Refresh
            </button>
            <button className="credilink-secondary-button" type="button" onClick={handleExport}>
              Export
            </button>
            <button className="credilink-secondary-button" type="button" onClick={() => setReportOpen((open) => !open)}>
              {reportOpen ? 'Hide Report' : 'Mapped Report'}
            </button>
            <button className="credilink-secondary-button" type="button" onClick={() => void handleLoadAudit()}>
              Audit
            </button>
            <button className="credilink-secondary-button" type="button" onClick={() => void handleDeleteLatestMapping()}>
              Unmap Last
            </button>
          </div>
        </div>

        <div className="credilink-kpi-grid">
          <div className="credilink-kpi-card">
            <span>Total Books TDS</span>
            <strong>{formatInr(totalBooksTds)}</strong>
          </div>
          <div className="credilink-kpi-card">
            <span>Total 26AS TDS</span>
            <strong>{formatInr(totalDockTds)}</strong>
          </div>
          <div className="credilink-kpi-card connected">
            <span>Connected Amount</span>
            <strong>{formatInr(connectedAmount)}</strong>
          </div>
          <div className="credilink-kpi-card pending">
            <span>Pending Amount</span>
            <strong>{formatInr(pendingAmount)}</strong>
          </div>
          <div className="credilink-kpi-card exception">
            <span>Exceptions</span>
            <strong>{exceptions}</strong>
          </div>
        </div>

        <div className="credilink-progress-shell">
          <div className="credilink-progress-meta">
            <strong>Reconciliation Progress: {Math.round(reconciliationProgress)}% Complete</strong>
            <span>{periodRange?.label || 'Select custom range'} | AY {assessmentYear || '-'}</span>
          </div>
          <div className="credilink-progress-track" aria-label="Reconciliation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={reconciliationProgress} role="progressbar">
            <div className="credilink-progress-fill" style={{ width: `${Math.min(100, Math.max(0, reconciliationProgress))}%` }} />
          </div>
        </div>
      </header>

      {workspaceError && (
        <div className="credilink-workspace-message">
          Live API unavailable. No sample transactions are shown. {workspaceError}
        </div>
      )}

      {reportOpen && (
        <section className="credilink-panel credilink-report-panel">
          <div className="credilink-panel-header">
            <div>
              <span className="credilink-panel-eyebrow">Credilink Report</span>
              <h2>Mapped / Unmapped Report</h2>
            </div>
            <div className="credilink-report-actions">
              <span className="credilink-count-pill">{reportLoading ? 'Loading' : `${activeReportRows.length} rows`}</span>
              <button className="credilink-secondary-button" type="button" onClick={handleExport}>Export CSV</button>
              <button className="credilink-secondary-button" type="button" onClick={() => setReportOpen(false)}>Close</button>
            </div>
          </div>

          {reportError && <div className="credilink-workspace-message">{reportError}</div>}

          <div className="credilink-report-stat-grid">
            <div>
              <span>Books Mapped</span>
              <strong>{reportData?.summary.booksMapped || 0}</strong>
              <small>{formatInr(reportData?.summary.booksMappedTds || 0)}</small>
            </div>
            <div>
              <span>Books Unmapped</span>
              <strong>{reportData?.summary.booksUnmapped || 0}</strong>
              <small>{formatInr(reportData?.summary.booksUnmappedTds || 0)}</small>
            </div>
            <div>
              <span>26AS Mapped</span>
              <strong>{reportData?.summary.dataDockMapped || 0}</strong>
              <small>{formatInr(reportData?.summary.dataDockMappedTds || 0)}</small>
            </div>
            <div>
              <span>26AS Unmapped</span>
              <strong>{reportData?.summary.dataDockUnmapped || 0}</strong>
              <small>{formatInr(reportData?.summary.dataDockUnmappedTds || 0)}</small>
            </div>
            <div>
              <span>Exceptions</span>
              <strong>{(reportData?.summary.booksExceptions || 0) + (reportData?.summary.dataDockExceptions || 0)}</strong>
              <small>Review / Ignored</small>
            </div>
          </div>

          <div className="credilink-report-tabs" role="tablist" aria-label="Credilink report views">
            {REPORT_VIEW_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                className={reportView === option.key ? 'active' : ''}
                onClick={() => setReportView(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="credilink-table-shell credilink-report-table-shell">
            <table className="credilink-data-table credilink-report-table">
              <thead>
                {activeReportIsBooks ? (
                  <tr>
                    <th>Date</th>
                    <th>Party Name</th>
                    <th>TAN</th>
                    <th>Section</th>
                    <th>Vch No</th>
                    <th>Ref No</th>
                    <th className="number-cell">Taxable Amount</th>
                    <th className="number-cell">TDS Amount</th>
                    <th>Status</th>
                    <th>Mapping ID</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Transaction Date</th>
                    <th>Deductor Name</th>
                    <th>TAN No.</th>
                    <th>Section</th>
                    <th className="number-cell">Taxable Amount</th>
                    <th className="number-cell">TDS Amount</th>
                    <th>FY</th>
                    <th>Status</th>
                    <th>Mapping ID</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {activeReportIsBooks ? (
                  (activeReportRows as BooksTdsTransaction[]).map((row) => (
                    <tr key={`report-book-${row.id}`}>
                      <td>{formatDisplayDate(row.date)}</td>
                      <td>
                        <strong>{row.partyName}</strong>
                        <span>{displayText(row.branch)}</span>
                      </td>
                      <td>{displayText(row.tan)}</td>
                      <td>{row.section}</td>
                      <td>{displayText(row.voucherNo)}</td>
                      <td>{displayText(row.refNo)}</td>
                      <td className="number-cell">{formatInr(row.grossAmount)}</td>
                      <td className="number-cell">{formatInr(row.tdsAmount)}</td>
                      <td><span className={`credilink-status-chip ${statusClassName(row.status)}`}>{row.status}</span></td>
                      <td>{displayText(row.mappingId)}</td>
                    </tr>
                  ))
                ) : (
                  (activeReportRows as DataDock26asTransaction[]).map((row) => (
                    <tr key={`report-dock-${row.id}`}>
                      <td>{formatDisplayDate(row.transactionDate)}</td>
                      <td>
                        <strong>{row.deductorName}</strong>
                        <span>{displayText(row.importBatch)}</span>
                      </td>
                      <td>{displayText(row.tan)}</td>
                      <td>{row.section}</td>
                      <td className="number-cell">{formatInr(row.grossAmount)}</td>
                      <td className="number-cell">{formatInr(row.tdsAmount)}</td>
                      <td>{displayText(row.financialYear || financialYearFromAssessmentYear(row.assessmentYear))}</td>
                      <td><span className={`credilink-dock-status ${dataDockStatusClassName(row.status)}`}>{row.status}</span></td>
                      <td>{displayText(row.mappingId)}</td>
                    </tr>
                  ))
                )}
                {!activeReportRows.length && (
                  <tr>
                    <td className="credilink-report-empty-cell" colSpan={activeReportIsBooks ? 10 : 9}>
                      {reportLoading ? 'Loading report rows.' : `No ${activeReportLabel.toLowerCase()} rows found.`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {auditOpen && (
        <section className="credilink-panel credilink-audit-panel">
          <div className="credilink-panel-header">
            <div>
              <span className="credilink-panel-eyebrow">Audit Trail</span>
              <h2>Saved Credit Link Actions</h2>
            </div>
            <span className="credilink-count-pill">{auditData?.audit.length || 0} events</span>
          </div>
          <div className="credilink-audit-list">
            {(auditData?.audit || []).slice(0, 8).map((event, index) => (
              <div key={String(event.id || index)} className="credilink-audit-item">
                <strong>{String(event.action || 'Audit Event')}</strong>
                <span>{formatDisplayDate(String(event.timestamp || event.createdAt || ''))} | {String(event.actorId || event.userId || 'system')}</span>
              </div>
            ))}
            {!auditData?.audit.length && <EmptyState label="No saved Credit Link actions yet." />}
          </div>
        </section>
      )}

      <main className="credilink-workspace">
        <section className="credilink-panel credilink-books-panel">
          <div className="credilink-panel-header">
            <div>
              <span className="credilink-panel-eyebrow">Left Panel</span>
              <h2>Books TDS Receivables</h2>
            </div>
            <button className="credilink-secondary-button" type="button" disabled={!selectedBookIds.length || Boolean(savingAction)} onClick={() => handleWorkspaceAction('Bulk Connect')}>
              {savingAction === 'Bulk Connect' ? 'Saving' : 'Bulk Connect'}
            </button>
          </div>

          <div className="credilink-table-shell">
            <table className="credilink-data-table">
              <thead>
                <tr>
                  <th className="select-col">
                    <input
                      aria-label="Select all visible Books transactions"
                      type="checkbox"
                      checked={allSelected(filteredBooksRows, selectedBookIds)}
                      onChange={(event) => toggleVisibleBooks(event.target.checked)}
                    />
                  </th>
                  <th>{renderColumnFilterHeader('books', 'date', 'Date')}</th>
                  <th>{renderColumnFilterHeader('books', 'branch', 'Branch')}</th>
                  <th>{renderColumnFilterHeader('books', 'edoxId', 'EDOX ID')}</th>
                  <th>{renderColumnFilterHeader('books', 'voucherType', 'Vch Type')}</th>
                  <th>{renderColumnFilterHeader('books', 'voucherNo', 'Vch No')}</th>
                  <th>{renderColumnFilterHeader('books', 'refType', 'Ref Type')}</th>
                  <th>{renderColumnFilterHeader('books', 'refNo', 'Ref No')}</th>
                  <th className="party-col">{renderColumnFilterHeader('books', 'party', 'Party Name')}</th>
                  <th>{renderColumnFilterHeader('books', 'section', 'Section')}</th>
                  <th className="number-cell">Gross Amount</th>
                  <th className="number-cell">{renderColumnFilterHeader('books', 'amount', 'TDS Amount', 'right')}</th>
                  <th>{renderColumnFilterHeader('books', 'status', 'Status')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredBooksRows.map((row) => {
                  const status: CredilinkStatus = row.status;
                  const selected = selectedBookIds.includes(row.id);
                  return (
                    <tr
                      key={row.id}
                      className={selected ? 'selected-row' : ''}
                      draggable
                      onDragStart={(event) => handleDragStart(event, 'books', row.id)}
                      onClick={() => setSelectedBookIds([row.id])}
                    >
                      <td className="select-col">
                        <input
                          aria-label={`Select ${row.partyName}`}
                          checked={selected}
                          type="checkbox"
                          onChange={(event) => toggleBookSelection(row.id, event.target.checked)}
                          onClick={(event) => event.stopPropagation()}
                        />
                      </td>
                      <td>{formatDisplayDate(row.date)}</td>
                      <td>{displayText(row.branch)}</td>
                      <td>{displayText(row.edoxId)}</td>
                      <td>{displayText(row.voucherType)}</td>
                      <td>{displayText(row.voucherNo)}</td>
                      <td>{displayText(row.refType)}</td>
                      <td>{displayText(row.refNo)}</td>
                      <td>
                        <strong>{row.partyName}</strong>
                        <span>{row.tan}</span>
                      </td>
                      <td>{row.section}</td>
                      <td className="number-cell">{formatInr(row.grossAmount)}</td>
                      <td className="number-cell">{formatInr(row.tdsAmount)}</td>
                      <td><span className={`credilink-status-chip ${statusClassName(status)}`}>{status}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!filteredBooksRows.length && <EmptyState label="No Books transactions found." />}
          </div>
          {workspace && (
            <div className="credilink-pagination">
              <span>Books page {workspace.books.page} of {workspace.books.total_pages} | {workspace.books.total} rows</span>
              <div>
                <button type="button" disabled={booksPage <= 1} onClick={() => setBooksPage((page) => Math.max(1, page - 1))}>Prev</button>
                <button type="button" disabled={booksPage >= workspace.books.total_pages} onClick={() => setBooksPage((page) => page + 1)}>Next</button>
              </div>
            </div>
          )}
        </section>

        <section
          className="credilink-panel credilink-match-panel"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          <div className="credilink-panel-header">
            <div>
              <span className="credilink-panel-eyebrow">Center Panel</span>
              <h2>Smart Match Workspace</h2>
            </div>
            <span className={`credilink-confidence ${confidenceTone(currentConfidence)}`}>{currentConfidence}%</span>
          </div>

          <div className="credilink-selected-summary">
            <div>
              <span>Selected Books Transaction</span>
              <strong>{selectedBooksRows.length ? `${selectedBooksRows.length} selected | ${formatInr(selectedBooksAmount)}` : 'None selected'}</strong>
            </div>
            <div>
              <span>Selected 26AS Transaction</span>
              <strong>{selectedDockRows.length ? `${selectedDockRows.length} selected | ${formatInr(selectedDockAmount)}` : 'None selected'}</strong>
            </div>
            <div>
              <span>Mapping Mode</span>
              <select
                aria-label="Select mapping mode"
                value={mappingModeSelection}
                onChange={(event) => {
                  const value = event.target.value as MappingModeSelection;
                  setMappingModeSelection(value);
                  setWorkspaceMessage(value === 'auto' ? `Auto mode: ${autoMappingType}` : `${value} selected manually`);
                }}
              >
                <option value="auto">Auto - {autoMappingType}</option>
                <option value="One-to-One Mapping">One-to-One Mapping</option>
                <option value="One-to-Many Mapping">One-to-Many Mapping</option>
                <option value="Many-to-One Mapping">Many-to-One Mapping</option>
                <option value="Many-to-Many Mapping">Many-to-Many Mapping</option>
              </select>
            </div>
          </div>

          <div className="credilink-match-canvas">
            <div className="credilink-match-stack">
              {selectedBooksRows.length ? selectedBooksRows.map((row) => (
                <div key={row.id} className="credilink-match-card books">
                  <span>{formatDisplayDate(row.date)} | {row.section}</span>
                  <strong>{row.partyName}</strong>
                  <small>Vch {displayText(row.voucherType)} / {displayText(row.voucherNo)} | Ref {displayText(row.refType)} / {displayText(row.refNo)}</small>
                  <small>{displayText(row.edoxId)} | Branch {displayText(row.branch)}</small>
                  <small>{formatInr(row.tdsAmount)} TDS</small>
                </div>
              )) : <EmptyState label="Select Books rows." />}
            </div>
            <div className="credilink-connection-column" aria-hidden="true">
              <div className={`credilink-connection-arrow ${confidenceTone(currentConfidence)}`}>
                <span />
              </div>
              <span>{currentMappingType}</span>
            </div>
            <div className="credilink-match-stack">
              {selectedDockRows.length ? selectedDockRows.map((row) => (
                <div key={row.id} className="credilink-match-card dock">
                  <span>{formatDisplayDate(row.transactionDate)} | {row.section}</span>
                  <strong>{row.deductorName}</strong>
                  <small>TAN {displayText(row.tan)} | Taxable {formatInr(row.grossAmount)}</small>
                  <small>{formatInr(row.tdsAmount)} TDS</small>
                </div>
              )) : <EmptyState label="Select 26AS rows." />}
            </div>
          </div>

          <div className="credilink-indicator-row">
            <IndicatorChip label="Taxable Amount Match" matched={Boolean(matchIndicators.taxableAmountMatch)} />
            <IndicatorChip label="TDS Amount Match" matched={Boolean(matchIndicators.tdsAmountMatch)} />
            <IndicatorChip label="Section Match" matched={matchIndicators.sectionMatch} />
            <IndicatorChip label="TAN Match" matched={matchIndicators.tanMatch} />
            <IndicatorChip label="Transaction Date Match" matched={matchIndicators.dateMatch} />
          </div>

          <div className="credilink-actions-row">
            <button type="button" disabled={Boolean(savingAction)} onClick={() => handleWorkspaceAction('Connect')}>{savingAction === 'Connect' ? 'Saving' : 'Connect'}</button>
            <button type="button" disabled={Boolean(savingAction)} onClick={() => handleWorkspaceAction('Auto Connect')}>{savingAction === 'Auto Connect' ? 'Saving' : 'Auto Connect'}</button>
            <button type="button" disabled={Boolean(savingAction)} onClick={() => handleWorkspaceAction('Split Connect')}>Split Connect</button>
            <button type="button" disabled={Boolean(savingAction)} onClick={() => handleWorkspaceAction('Review')}>{savingAction === 'Review' ? 'Saving' : 'Review'}</button>
            <button type="button" disabled={Boolean(savingAction)} onClick={() => handleWorkspaceAction('Ignore')}>{savingAction === 'Ignore' ? 'Saving' : 'Ignore'}</button>
          </div>

          <div className="credilink-suggestion-list">
            <div className="credilink-suggestion-header">
              <strong>AI Suggested Matches</strong>
              <span>{suggestedMatches.length} suggestions</span>
            </div>
            {suggestedMatches.length ? suggestedMatches.map((suggestion) => (
              <button
                key={suggestion.id}
                className={`credilink-suggestion ${confidenceTone(suggestion.confidence)}`}
                type="button"
                onClick={() => selectSuggestion(suggestion)}
              >
                <span>
                  <strong>{suggestion.confidence}%</strong>
                  {suggestion.mappingType}
                </span>
                <small>Variance {formatInr(suggestion.variance)}</small>
              </button>
            )) : <EmptyState label="No suggestions for current selection." />}
          </div>

          <div className="credilink-workspace-message">{workspaceMessage}</div>
        </section>

        <section className="credilink-panel credilink-dock-panel">
          <div className="credilink-panel-header">
            <div>
              <span className="credilink-panel-eyebrow">Right Panel</span>
              <h2>26AS Data Dock Transactions</h2>
            </div>
            <span className="credilink-count-pill">{filteredDockRows.length} rows</span>
          </div>

          <div className="credilink-table-shell">
            <table className="credilink-data-table">
              <thead>
                <tr>
                  <th className="select-col">
                    <input
                      aria-label="Select all visible 26AS transactions"
                      type="checkbox"
                      checked={allSelected(filteredDockRows, selectedDockIds)}
                      onChange={(event) => toggleVisibleDockRows(event.target.checked)}
                    />
                  </th>
                  <th>{renderColumnFilterHeader('dock', 'dockSearch', 'Deductor Name')}</th>
                  <th>{renderColumnFilterHeader('dock', 'dockSearch', 'TAN No.')}</th>
                  <th>{renderColumnFilterHeader('dock', 'dockSection', 'Section')}</th>
                  <th>{renderColumnFilterHeader('dock', 'dockSortDate', 'Transaction Date')}</th>
                  <th className="number-cell">{renderColumnFilterHeader('dock', 'dockSortAmount', 'Taxable Amount', 'right')}</th>
                  <th className="number-cell">{renderColumnFilterHeader('dock', 'dockSortAmount', 'TDS Amount', 'right')}</th>
                  <th>{renderColumnFilterHeader('dock', 'dockSearch', 'FY')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredDockRows.map((row) => {
                  const selected = selectedDockIds.includes(row.id);
                  const dockStatus = row.status;
                  return (
                    <tr
                      key={row.id}
                      className={selected ? 'selected-row' : ''}
                      draggable
                      onDragStart={(event) => handleDragStart(event, 'dock', row.id)}
                      onClick={() => setSelectedDockIds([row.id])}
                    >
                      <td className="select-col">
                        <input
                          aria-label={`Select ${row.deductorName}`}
                          checked={selected}
                          type="checkbox"
                          onChange={(event) => toggleDockSelection(row.id, event.target.checked)}
                          onClick={(event) => event.stopPropagation()}
                        />
                      </td>
                      <td>
                        <strong>{row.deductorName}</strong>
                        <span>{row.importBatch}</span>
                      </td>
                      <td>{displayText(row.tan)}</td>
                      <td>{row.section}</td>
                      <td>{formatDisplayDate(row.transactionDate)}</td>
                      <td className="number-cell">{formatInr(row.grossAmount)}</td>
                      <td className="number-cell">
                        {formatInr(row.tdsAmount)}
                        <span className={`credilink-dock-status ${dataDockStatusClassName(dockStatus)}`}>{dockStatus}</span>
                      </td>
                      <td>{displayText(row.financialYear || financialYearFromAssessmentYear(row.assessmentYear))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!filteredDockRows.length && <EmptyState label="No 26AS transactions found." />}
          </div>
          {workspace && (
            <div className="credilink-pagination">
              <span>26AS page {workspace.dataDock.page} of {workspace.dataDock.total_pages} | {workspace.dataDock.total} rows</span>
              <div>
                <button type="button" disabled={dockPage <= 1} onClick={() => setDockPage((page) => Math.max(1, page - 1))}>Prev</button>
                <button type="button" disabled={dockPage >= workspace.dataDock.total_pages} onClick={() => setDockPage((page) => page + 1)}>Next</button>
              </div>
            </div>
          )}
        </section>
      </main>

      {columnFilterPopup.open && (
        <>
          <button className="credilink-column-filter-backdrop" type="button" aria-label="Close column filter" onClick={closeColumnFilter} />
          <div
            className="credilink-column-filter-popover"
            role="dialog"
            aria-label={`Filter ${columnFilterPopup.label}`}
            style={{ top: columnFilterPopup.top, left: columnFilterPopup.left, width: columnFilterPopup.width }}
          >
            <div className="credilink-column-filter-title">
              <strong>{columnFilterPopup.label}</strong>
              <button type="button" onClick={closeColumnFilter}>Close</button>
            </div>
            <div className="credilink-column-filter-body">
              {columnFilterPopup.panel === 'books' ? renderBooksFilterControl() : renderDockFilterControl()}
            </div>
            <div className="credilink-column-filter-actions">
              <button type="button" onClick={clearColumnFilter}>Clear Filter</button>
              <button type="button" className="primary" onClick={closeColumnFilter}>Apply</button>
            </div>
          </div>
        </>
      )}

      {splitModalOpen && (
        <div className="credilink-modal-backdrop" role="presentation" onClick={() => setSplitModalOpen(false)}>
          <div className="credilink-modal" role="dialog" aria-modal="true" aria-label="Split allocation" onClick={(event) => event.stopPropagation()}>
            <div className="credilink-panel-header">
              <div>
                <span className="credilink-panel-eyebrow">Split Connect</span>
                <h2>Allocate selected Books TDS across 26AS rows</h2>
              </div>
              <span className="credilink-count-pill">{formatInr(selectedBooksAmount)}</span>
            </div>
            <div className="credilink-allocation-list">
              {splitAllocations.map((allocation, index) => {
                const dockRow = dockLookup[allocation.data_dock_id];
                return (
                  <label key={allocation.data_dock_id} className="credilink-allocation-row">
                    <span>{dockRow?.deductorName || allocation.data_dock_id}</span>
                    <input
                      aria-label={`Allocation for ${dockRow?.deductorName || allocation.data_dock_id}`}
                      inputMode="decimal"
                      value={allocation.amount}
                      onChange={(event) => {
                        const value = Number(String(event.target.value).replace(/,/g, ''));
                        setSplitAllocations((previous) => previous.map((row, rowIndex) => (
                          rowIndex === index ? { ...row, amount: Number.isFinite(value) ? value : 0 } : row
                        )));
                      }}
                    />
                  </label>
                );
              })}
            </div>
            <div className="credilink-modal-actions">
              <button type="button" className="credilink-secondary-button" onClick={() => setSplitModalOpen(false)}>Cancel</button>
              <button type="button" className="credilink-primary-button" onClick={confirmSplitAllocation}>Save Split</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
