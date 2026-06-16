import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Card, GridTable } from '../components/Ui';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { get26asApiBase, get26asApiBases, set26asApiBase } from '../lib/apiBase';
import { formatInr, getShowAmountDecimals, onAmountDecimalPreferenceChange, setShowAmountDecimals } from '../lib/currency';
import { formatDisplayDate, formatDisplayDateTime, isDateOnlyColumnName, isDateTimeColumnName, parseDisplayDate } from '../lib/dateFormat';
import DataIngestionPage from '../tdsIsolated/pages/DataIngestionPage';
import TdsReceivablesPage from '../tdsIsolated/pages/TdsReceivablesPage';
import CredilinkPage from './credilink/CredilinkPage';
import ReconHubPage from './recon-hub/ReconHubPage';
import ReportPage from './report/ReportPage';

type Dashboard = {
  totalClients: number;
  clientsPending26AS: number;
  clientsPendingBooks: number;
  reconciliationInProgress: number;
  completed: number;
  highRiskMismatches: number;
  total26AS: number;
  totalBooks: number;
  recentActivity: Array<{ action: string; createdAt: string; entityName: string }>;
};

type Client = { id: string; pan: string; name: string; entityType: string; status: string; archived: boolean };
type ClientYear = {
  id: string;
  clientId: string;
  financialYear: string;
  assessmentYear: string;
  status: string;
  locked?: boolean;
  createdAt?: string;
  updatedAt?: string;
};
type Mismatch = { id: string; type: string; riskLevel: string; status: string; reviewed: boolean; ignored: boolean };
type UploadedDocument = {
  id: string;
  clientId: string;
  clientYearId: string;
  name: string;
  type: string;
  sourceTag: string;
  fileSize: number;
  createdAt: string;
};

type SaveSummarySortDir = 'asc' | 'desc';
type Save26asSummarySortBy = 'part' | 'name' | 'tan' | 'section' | 'transaction_date' | 'amount' | 'tax' | 'deposited';
type BooksSaveSummaryCategory = 'new' | 'modified' | 'deleted' | 'duplicate' | 'invalid';
type SaveBooksSummarySortBy = 'row' | 'category' | 'status' | 'accounting_date' | 'voucher_type' | 'invoice_no' | 'party_name' | 'pan' | 'invoice_total' | 'tds_payable' | 'tds_receivable';
type DataDockColumnSort = { column: string; dir: SaveSummarySortDir };
type DataDockFilterPopupState = {
  open: boolean;
  column: string;
  label: string;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

type Save26asSummaryRow = {
  row_no: number;
  part: string;
  name: string;
  tan: string;
  section_code: string;
  transaction_date: string;
  booking_date: string;
  booking_status: string;
  amount: number;
  tax_value: number;
  deposited: number;
  remarks: string;
};

type SaveBooksSummaryRow = {
  local_id: string;
  row_no: number;
  category: BooksSaveSummaryCategory;
  row_status: string;
  saveable: boolean;
  status: 'Valid' | 'Invalid';
  selected: boolean;
  accounting_date: string;
  voucher_type: string;
  voucher_no: string;
  invoice_date: string;
  invoice_no: string;
  party_name: string;
  party_pan: string;
  party_tan: string;
  taxable_value: number;
  gst_amount: number;
  other: number;
  total_invoice_amount: number;
  tds_payable_amount: number;
  tds_receivable_amount: number;
  narration: string;
  error_text: string;
  changed_fields: string[];
  validation_errors: string[];
  existing_id: string | null;
  record_key: string;
  existing_data: Record<string, unknown>;
  new_data: Record<string, unknown>;
  row_payload: Record<string, unknown>;
};

const SELECTED_COMPANY_KEY = 'selected_company_id';
const SELECTED_COMPANY_NAME_KEY = 'selected_company_name';
const SELECTED_COMPANY_PAN_KEY = 'selected_company_pan';
const SELECTED_COMPANY_EVENT = 'selected-company-id-change';
const DEFAULT_PLACEHOLDER_PAN = 'ABCDE1234F';
const ACTIVE_CLIENT_YEAR_KEY = 'taxlens_26as_active_client_year_id';
const ACTIVE_FINANCIAL_YEAR_KEY = 'taxlens_26as_active_financial_year';
const ENTITY_ID_STORAGE_KEYS = [SELECTED_COMPANY_KEY, 'selected_entity_id', 'selectedCompanyId', 'selectedEntityId'];
const ENTITY_NAME_STORAGE_KEYS = [SELECTED_COMPANY_NAME_KEY, 'selected_entity_name', 'selectedCompanyName', 'selectedEntityName'];
const ENTITY_PAN_STORAGE_KEYS = [SELECTED_COMPANY_PAN_KEY, 'selected_entity_pan', 'selectedCompanyPan', 'selectedEntityPan'];

function rememberActiveClientYear(year: ClientYear | null) {
  if (!year) return;
  localStorage.setItem(ACTIVE_CLIENT_YEAR_KEY, String(year.id || ''));
  localStorage.setItem(ACTIVE_FINANCIAL_YEAR_KEY, normalizeFinancialYear(year.financialYear || ''));
}

function resolvePreferredClientYear(years: ClientYear[]) {
  if (!years.length) return null;
  const activeId = String(localStorage.getItem(ACTIVE_CLIENT_YEAR_KEY) || '');
  if (activeId) {
    const byId = years.find((year) => String(year.id || '') === activeId);
    if (byId) return byId;
  }
  const activeFy = normalizeFinancialYear(localStorage.getItem(ACTIVE_FINANCIAL_YEAR_KEY) || '');
  if (activeFy) {
    const byFy = years.find((year) => normalizeFinancialYear(year.financialYear || '') === activeFy);
    if (byFy) return byFy;
  }
  const sorted = [...years].sort((left, right) => Number(String(left.financialYear || '0').slice(0, 4)) - Number(String(right.financialYear || '0').slice(0, 4)));
  return sorted[0] || years[0];
}

function normalizePanValue(value: unknown) {
  return String(value ?? '').trim().toUpperCase();
}

function resolvePreferredPan(...values: unknown[]) {
  for (const value of values) {
    const pan = normalizePanValue(value);
    if (pan && pan !== DEFAULT_PLACEHOLDER_PAN) return pan;
  }
  return '';
}

function moduleApiUrl(path: string) {
  return `${get26asApiBase()}${path}`;
}

function parsePositiveEntityId(value: unknown) {
  const parsed = Number(value ?? '');
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readFirstStoredValue(keys: string[]) {
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (String(value || '').trim()) return value;
  }
  return '';
}

function readStoredEntityId() {
  for (const key of ENTITY_ID_STORAGE_KEYS) {
    const parsed = parsePositiveEntityId(localStorage.getItem(key));
    if (parsed) return parsed;
  }
  return null;
}

function getEntityContext() {
  const fromGlobal = (globalThis as any).__TAXLENS_26AS_ENTITY__;
  const localId = readStoredEntityId();
  const globalId = parsePositiveEntityId(fromGlobal?.id);
  const id = localId ?? globalId ?? null;
  const globalMatches = Boolean(id && globalId === id);
  const cachedName = readFirstStoredValue(ENTITY_NAME_STORAGE_KEYS);
  const cachedPan = readFirstStoredValue(ENTITY_PAN_STORAGE_KEYS);
  const name = (globalMatches ? fromGlobal?.name : null) || cachedName || null;
  const pan = resolvePreferredPan((globalMatches ? fromGlobal?.pan : null), cachedPan) || null;
  return { id, name, pan };
}

function currentFinancialYear() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const start = month >= 4 ? year : year - 1;
  const endShort = String((start + 1) % 100).padStart(2, '0');
  return `${start}-${endShort}`;
}

function assessmentYearFromFinancialYear(financialYear: string) {
  const parts = financialYear.split('-');
  const start = Number(parts[0]);
  if (!Number.isFinite(start)) return '2026-27';
  const ayStart = start + 1;
  const ayEndShort = String((ayStart + 1) % 100).padStart(2, '0');
  return `${ayStart}-${ayEndShort}`;
}

function buildFinancialYearOptions(count = 8) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const currentStart = month >= 4 ? year : year - 1;
  const options: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = currentStart - i;
    options.push(`${start}-${String((start + 1) % 100).padStart(2, '0')}`);
  }
  return options;
}
function buildFinancialYearOptionsFrom(startYear = 2020, futureYears = 2) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const currentStart = month >= 4 ? year : year - 1;
  const endYear = Math.max(currentStart + futureYears, startYear);
  const options: string[] = [];
  for (let start = startYear; start <= endYear; start += 1) {
    options.push(`${start}-${String((start + 1) % 100).padStart(2, '0')}`);
  }
  return options;
}

function normalizeFinancialYear(value: string) {
  const raw = String(value || '').trim();
  const text = raw
    .toUpperCase()
    .replace(/^F\.?\s*Y\.?\s*:?/, '')
    .replace(/\s+/g, '');
  const fullMatch = text.match(/(20\d{2})[-/:](20\d{2})/);
  if (fullMatch) return `${fullMatch[1]}-${fullMatch[2].slice(-2)}`;
  const shortMatch = text.match(/(20\d{2})[-/:](\d{2})/);
  if (shortMatch) return `${shortMatch[1]}-${shortMatch[2]}`;
  return raw;
}

function dedupeClientYears(rows: ClientYear[]) {
  const byScope = new Map<string, ClientYear>();
  rows.forEach((row) => {
    const financialYear = normalizeFinancialYear(row.financialYear);
    const key = `${row.clientId}::${financialYear}`;
    const existing = byScope.get(key);
    if (!existing) {
      byScope.set(key, { ...row, financialYear });
      return;
    }
    const existingTs = String(existing.updatedAt || existing.createdAt || '');
    const rowTs = String((row as any).updatedAt || (row as any).createdAt || '');
    if (rowTs > existingTs) {
      byScope.set(key, { ...row, financialYear });
    }
  });
  return Array.from(byScope.values());
}

function fmt(n: number) {
  return formatInr(n);
}
function fmtNumber(n: number) {
  return new Intl.NumberFormat('en-IN').format(Math.round(n || 0));
}
function compactYearRange(value: string) {
  const match = String(value || '').match(/^(\d{4})-(\d{4})$/);
  if (!match) return value;
  return `${match[1]}-${match[2].slice(-2)}`;
}
function friendlyColumn(column: string) {
  const source = String(column || '');
  const prefix = source.startsWith('parent_') ? 'Parent ' : source.startsWith('child_') ? 'Child ' : '';
  const raw = source.replace(/^parent_/, '').replace(/^child_/, '');
  return `${prefix}${raw.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}`;
}

function stableNumericScopeId(seed: string) {
  let hash = 0;
  const text = String(seed || '');
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function buildIsolatedTdsCompanyId(entityId: unknown, clientId: string) {
  const parsedEntityId = Number(entityId || 0);
  if (Number.isFinite(parsedEntityId) && parsedEntityId > 0) {
    return 260000000 + parsedEntityId;
  }
  return 260000000 + (stableNumericScopeId(clientId || '26as-default') % 100000000);
}

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
function toErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return 'Unexpected error';
}
function isNotFoundHttpError(error: unknown) {
  const message = toErrorMessage(error);
  return message.includes('(404)') || /not found/i.test(message);
}

function csvCell(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function triggerDownload(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function exportRowsAsExcelCsv(fileName: string, headers: string[], rows: Array<Array<unknown>>) {
  const csv = [
    headers.map(csvCell).join(','),
    ...rows.map((row) => row.map(csvCell).join(','))
  ].join('\n');
  triggerDownload(fileName, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
}

const DEFAULT_DATA_DOCK_FILTER_POPUP: DataDockFilterPopupState = {
  open: false,
  column: '',
  label: '',
  top: 0,
  left: 0,
  width: 360,
  maxHeight: 420
};

function normalizeDockFilterValue(value: unknown, column = '') {
  if (column) {
    const formatted = formatDataDockCellValue({ key: column, label: friendlyColumn(column) }, value);
    if (!React.isValidElement(formatted)) return String(formatted ?? '').trim();
  }
  return String(value ?? '').trim();
}

function buildDockFilterSet(filters: Record<string, string[]>): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {};
  Object.entries(filters || {}).forEach(([column, values]) => {
    const normalized = (values || []).map((value) => normalizeDockFilterValue(value, column)).filter(Boolean);
    if (normalized.length) out[column] = new Set(normalized);
  });
  return out;
}

function buildDockFilterOptions<TRow>(
  rows: TRow[],
  column: string,
  filters: Record<string, string[]>,
  resolveValue: (row: TRow, column: string) => unknown
) {
  const filterSet = buildDockFilterSet(filters);
  const scopedRows = rows.filter((row) => {
    for (const [filterColumn, selected] of Object.entries(filterSet)) {
      if (filterColumn === column || !selected.size) continue;
      if (!selected.has(normalizeDockFilterValue(resolveValue(row, filterColumn)))) return false;
    }
    return true;
  });
  const values = [
    ...scopedRows.map((row) => normalizeDockFilterValue(resolveValue(row, column), column)),
    ...(filters[column] || []).map((value) => normalizeDockFilterValue(value, column))
  ].filter(Boolean);
  return Array.from(new Set(values)).sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

function rowMatchesDockFilters<TRow>(
  row: TRow,
  filters: Record<string, string[]>,
  resolveValue: (row: TRow, column: string) => unknown
) {
  const filterSet = buildDockFilterSet(filters);
  for (const [column, selected] of Object.entries(filterSet)) {
    if (!selected.size) continue;
    if (!selected.has(normalizeDockFilterValue(resolveValue(row, column), column))) return false;
  }
  return true;
}

function compareDockColumnValues(left: unknown, right: unknown, direction: SaveSummarySortDir, column = '') {
  if (isDateOnlyColumnName(column) || isDateTimeColumnName(column)) {
    const leftDate = parseDisplayDate(left);
    const rightDate = parseDisplayDate(right);
    if (leftDate && rightDate) {
      const result = leftDate.getTime() - rightDate.getTime();
      return direction === 'asc' ? result : -result;
    }
  }
  const leftNumber = Number(String(left ?? '').replace(/,/g, ''));
  const rightNumber = Number(String(right ?? '').replace(/,/g, ''));
  const bothNumeric = Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && (String(left ?? '').trim() || String(right ?? '').trim());
  const result = bothNumeric
    ? leftNumber - rightNumber
    : normalizeDockFilterValue(left).localeCompare(normalizeDockFilterValue(right), undefined, { numeric: true });
  return direction === 'asc' ? result : -result;
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: SaveSummarySortDir | null }) {
  return (
    <span className={`dd-filter-icon ${active || sortDir ? 'active' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" />
      </svg>
      {sortDir ? <span className="dd-sort-caret">{sortDir === 'asc' ? '^' : 'v'}</span> : null}
    </span>
  );
}

function formatDataDockCellValue(column: { key: string; label: string }, value: unknown): React.ReactNode {
  if (value === null || value === undefined || value === '') return '-';
  if (Array.isArray(value)) return value.join(' | ') || '-';
  const columnText = `${column.key} ${column.label}`.toLowerCase();
  if (isDateTimeColumnName(columnText)) return formatDisplayDateTime(value);
  if (isDateOnlyColumnName(columnText)) return formatDisplayDate(value);
  const numeric = Number(String(value).replace(/,/g, ''));
  if (
    Number.isFinite(numeric)
    && /(amount|tds|tcs|tax|deposited|credited|debited|total|value|short)/.test(columnText)
  ) {
    return fmt(numeric);
  }
  return String(value);
}

function DataDockFilterableTable<TRow>({
  columns,
  rows,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  page,
  pageSize,
  onPageChange,
  resolveValue,
  renderCell,
  getRowKey,
  emptyText = 'No rows match current filters.'
}: {
  columns: Array<{ key: string; label: string }>;
  rows: TRow[];
  filters: Record<string, string[]>;
  onFiltersChange: (next: Record<string, string[]>) => void;
  sort: DataDockColumnSort | null;
  onSortChange: (next: DataDockColumnSort | null) => void;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  resolveValue: (row: TRow, column: string) => unknown;
  renderCell?: (row: TRow, column: { key: string; label: string }) => React.ReactNode;
  getRowKey?: (row: TRow, index: number) => string;
  emptyText?: string;
}) {
  const [popup, setPopup] = useState<DataDockFilterPopupState>(DEFAULT_DATA_DOCK_FILTER_POPUP);
  const [popupSearch, setPopupSearch] = useState('');
  const [popupSelection, setPopupSelection] = useState<string[]>([]);
  const [detailRow, setDetailRow] = useState<{ row: TRow; index: number } | null>(null);
  const popupSearchRef = useRef<HTMLInputElement | null>(null);

  const filteredRows = useMemo(
    () => rows.filter((row) => rowMatchesDockFilters(row, filters, resolveValue)),
    [rows, filters, resolveValue]
  );
  const sortedRows = useMemo(() => {
    const next = [...filteredRows];
    if (sort?.column) {
      next.sort((left, right) => compareDockColumnValues(resolveValue(left, sort.column), resolveValue(right, sort.column), sort.dir, sort.column));
    }
    return next;
  }, [filteredRows, resolveValue, sort]);
  const showAllRows = pageSize <= 0;
  const effectivePageSize = showAllRows ? Math.max(sortedRows.length, 1) : pageSize;
  const totalPages = showAllRows ? 1 : Math.max(1, Math.ceil(sortedRows.length / effectivePageSize));
  const safePage = showAllRows ? 1 : Math.min(Math.max(1, page), totalPages);
  const pageRows = showAllRows ? sortedRows : sortedRows.slice((safePage - 1) * effectivePageSize, safePage * effectivePageSize);
  const visibleStart = pageRows.length ? (showAllRows ? 1 : (safePage - 1) * effectivePageSize + 1) : 0;
  const visibleEnd = showAllRows ? sortedRows.length : Math.min(safePage * effectivePageSize, sortedRows.length);

  const popupOptions = useMemo(() => {
    if (!popup.open || !popup.column) return [];
    const options = buildDockFilterOptions(rows, popup.column, filters, resolveValue);
    const query = popupSearch.trim().toLowerCase();
    return query ? options.filter((value) => value.toLowerCase().includes(query)) : options;
  }, [filters, popup.column, popup.open, popupSearch, resolveValue, rows]);

  useEffect(() => {
    if (page !== safePage) onPageChange(safePage);
  }, [onPageChange, page, safePage]);

  useEffect(() => {
    if (!popup.open) return;
    popupSearchRef.current?.focus();
  }, [popup.open]);

  useEffect(() => {
    if (!popup.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
        return;
      }
      if (event.key === 'Enter') {
        onFiltersChange({ ...filters, [popup.column]: popupSelection });
        onPageChange(1);
        setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filters, onFiltersChange, onPageChange, popup, popupSelection]);

  function openPopup(column: { key: string; label: string }, anchor: HTMLElement) {
    const options = buildDockFilterOptions(rows, column.key, filters, resolveValue);
    const rect = anchor.getBoundingClientRect();
    const viewportPadding = 12;
    const popupGap = 8;
    const popupWidth = Math.min(360, Math.max(260, window.innerWidth - viewportPadding * 2));
    const spaceBelow = window.innerHeight - rect.bottom - popupGap - viewportPadding;
    const spaceAbove = rect.top - popupGap - viewportPadding;
    const opensBelow = spaceBelow >= 220 || spaceBelow >= spaceAbove;
    const maxHeight = Math.max(180, Math.min(460, opensBelow ? spaceBelow : spaceAbove));
    const top = opensBelow
      ? Math.min(window.innerHeight - viewportPadding - 180, rect.bottom + popupGap)
      : Math.max(viewportPadding, rect.top - popupGap - maxHeight);
    const left = Math.min(Math.max(viewportPadding, rect.left), window.innerWidth - popupWidth - viewportPadding);
    setPopup({ open: true, column: column.key, label: column.label, top, left, width: popupWidth, maxHeight });
    setPopupSearch('');
    setPopupSelection(filters[column.key]?.length ? [...filters[column.key]] : [...options]);
  }

  function applyFilterSelection() {
    if (!popup.column) return;
    onFiltersChange({ ...filters, [popup.column]: popupSelection });
    onPageChange(1);
    setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
  }

  function clearFilterSelection() {
    if (!popup.column) return;
    const next = { ...filters };
    delete next[popup.column];
    onFiltersChange(next);
    onPageChange(1);
    setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
  }

  return (
    <div className={`dd-filterable-table-block ${showAllRows ? 'show-all' : ''}`}>
      <div className="dd-filter-table-meta">
        <span>Showing {visibleStart}-{visibleEnd} of {sortedRows.length} rows</span>
        {Object.values(filters).some((values) => values?.length) ? <span>Column filters active</span> : null}
      </div>
      <div className="dd-filter-table-wrap">
        <table className="dd-filter-table">
          <thead>
            <tr>
              <th className="dd-row-action-cell">Row</th>
              {columns.map((column) => {
                const filtered = Boolean(filters[column.key]?.length);
                const sortDir = sort?.column === column.key ? sort.dir : null;
                return (
                  <th key={column.key}>
                    <button
                      type="button"
                      className={`dd-filter-header ${filtered || sortDir ? 'active' : ''}`}
                      onClick={(event) => openPopup(column, event.currentTarget)}
                    >
                      <span>{column.label}</span>
                      <FilterHeaderIcon active={filtered} sortDir={sortDir} />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row, index) => (
              <tr key={getRowKey ? getRowKey(row, index) : `dd-filter-row-${safePage}-${index}`}>
                <td className="dd-row-action-cell">
                  <button
                    type="button"
                    className="dd-row-view-btn"
                    onClick={() => setDetailRow({ row, index: showAllRows ? index : (safePage - 1) * effectivePageSize + index })}
                  >
                    View Row
                  </button>
                </td>
                {columns.map((column) => (
                  <td key={column.key}>
                    {renderCell ? renderCell(row, column) : formatDataDockCellValue(column, resolveValue(row, column.key))}
                  </td>
                ))}
              </tr>
            ))}
            {!pageRows.length ? (
              <tr>
                <td colSpan={columns.length + 1} className="dd-summary-empty">{emptyText}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {detailRow ? (
        <div className="dd-row-detail-backdrop" onClick={() => setDetailRow(null)}>
          <div className="dd-row-detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="dd-row-detail-header">
              <div>
                <h4>Full Row</h4>
                <p>Row {detailRow.index + 1} of {sortedRows.length}</p>
              </div>
              <button type="button" onClick={() => setDetailRow(null)}>Close</button>
            </div>
            <div className="dd-row-detail-grid">
              {columns.map((column) => (
                <div key={`detail-${column.key}`} className="dd-row-detail-item">
                  <div className="dd-row-detail-label">{column.label}</div>
                  <div className="dd-row-detail-value">
                    {formatDataDockCellValue(column, resolveValue(detailRow.row, column.key))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {popup.open ? (
        <div className="dd-filter-popup-backdrop" onClick={() => setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP)}>
          <div
            className="dd-filter-popup"
            style={{ top: popup.top, left: popup.left, width: popup.width, maxHeight: popup.maxHeight }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dd-filter-popup-head">
              <strong>{popup.label}</strong>
              <button type="button" onClick={() => setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP)}>Close</button>
            </div>
            <div className="dd-filter-sort-row">
              <button type="button" onClick={() => { onSortChange({ column: popup.column, dir: 'asc' }); onPageChange(1); }}>Sort A to Z</button>
              <button type="button" onClick={() => { onSortChange({ column: popup.column, dir: 'desc' }); onPageChange(1); }}>Sort Z to A</button>
            </div>
            <input
              ref={popupSearchRef}
              className="dd-filter-popup-search"
              value={popupSearch}
              onChange={(event) => setPopupSearch(event.target.value)}
              placeholder="Search values"
            />
            <div className="dd-filter-option-list">
              <label className="dd-filter-option">
                <input
                  type="checkbox"
                  checked={popupOptions.length > 0 && popupOptions.every((value) => popupSelection.includes(value))}
                  onChange={(event) => {
                    if (event.target.checked) {
                      setPopupSelection(Array.from(new Set([...popupSelection, ...popupOptions])));
                    } else {
                      setPopupSelection((current) => current.filter((value) => !popupOptions.includes(value)));
                    }
                  }}
                />
                <span>(Select All)</span>
              </label>
              {popupOptions.length === 0 ? <p className="dd-filter-empty">No values found.</p> : null}
              {popupOptions.map((value) => (
                <label key={value} className="dd-filter-option">
                  <input
                    type="checkbox"
                    checked={popupSelection.includes(value)}
                    onChange={(event) => {
                      setPopupSelection((current) => (
                        event.target.checked
                          ? Array.from(new Set([...current, value]))
                          : current.filter((item) => item !== value)
                      ));
                    }}
                  />
                  <span title={value}>{value}</span>
                </label>
              ))}
            </div>
            <div className="dd-filter-status">
              {filters[popup.column]?.length ? `Active filter values: ${filters[popup.column].length}` : 'No active filter on this column.'}
            </div>
            <div className="dd-filter-actions">
              <button type="button" className="dd-filter-clear" onClick={clearFilterSelection}>Clear Filter</button>
              <div>
                <button type="button" onClick={() => setPopup(DEFAULT_DATA_DOCK_FILTER_POPUP)}>Cancel</button>
                <button type="button" className="dd-filter-apply" onClick={applyFilterSelection}>Apply</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function build26asPreviewTableKey(partName: unknown, tableName: unknown, tableIndex: number) {
  return `${String(partName || 'PART')}::${String(tableName || `TABLE-${tableIndex}`)}::${tableIndex}`;
}

function rowMatches26asQuickFilters(row: Record<string, unknown>, partName: string, search: string, partFilter: string, tanFilter: string, sectionFilter: string) {
  const rowText = JSON.stringify(row || {}).toLowerCase();
  if (search && !rowText.includes(search.toLowerCase())) return false;
  if (partFilter && String((row as any).part || partName || '') !== partFilter) return false;
  if (tanFilter && !rowText.includes(tanFilter.toLowerCase())) return false;
  if (sectionFilter && !rowText.includes(sectionFilter.toLowerCase())) return false;
  return true;
}

const BOOKS_PREVIEW_COLUMNS: Array<{ key: string; label: string }> = [
  { key: '_row_no', label: 'Row' },
  { key: 'accounting_date', label: 'Accounting Date' },
  { key: 'voucher_type', label: 'Voucher Type' },
  { key: 'voucher_no', label: 'Voucher No' },
  { key: 'invoice_date', label: 'Invoice Date' },
  { key: 'invoice_no', label: 'Invoice No' },
  { key: 'party_name', label: 'Party Name' },
  { key: 'party_pan', label: 'PAN' },
  { key: 'party_tan', label: 'TAN' },
  { key: 'taxable_value', label: 'Taxable' },
  { key: 'gst_amount', label: 'GST' },
  { key: 'other', label: 'Other' },
  { key: 'total_invoice_amount', label: 'Invoice Total' },
  { key: 'tds_payable_amount', label: 'TDS Payable' },
  { key: 'tds_receivable_amount', label: 'TDS Receivable' },
  { key: '_errors', label: 'Errors' }
];

const BOOKS_NUMERIC_FIELDS = new Set([
  'taxable_value',
  'gst_amount',
  'other',
  'total_invoice_amount',
  'tds_payable_amount',
  'tds_receivable_amount'
]);

const BOOKS_EDITABLE_FIELDS = [
  'accounting_date',
  'voucher_type',
  'voucher_no',
  'invoice_date',
  'invoice_no',
  'party_name',
  'party_pan',
  'party_tan',
  'party_accounts_classification',
  'party_head_classification',
  'books_ledger_name',
  'expense_accounts_classification',
  'expense_head_classification',
  'taxable_value',
  'gst_amount',
  'other',
  'total_invoice_amount',
  'tds_payable_amount',
  'tds_receivable_amount',
  'narration'
];

const BOOKS_SUMMARY_FIELD_LABELS: Record<string, string> = {
  accounting_date: 'Accounting Date',
  voucher_type: 'Voucher Type',
  voucher_no: 'Voucher No',
  invoice_date: 'Invoice Date',
  invoice_no: 'Invoice No',
  party_name: 'Party Name',
  party_pan: 'PAN',
  party_tan: 'TAN',
  party_accounts_classification: 'Party A/cs Classification',
  party_head_classification: 'Party Head Classification',
  books_ledger_name: 'Books Ledger Name',
  expense_accounts_classification: 'Expense A/cs Classification',
  expense_head_classification: 'Expense Head Classification',
  taxable_value: 'Taxable',
  gst_amount: 'GST',
  other: 'Other',
  total_invoice_amount: 'Invoice Total',
  tds_payable_amount: 'TDS Payable',
  tds_receivable_amount: 'TDS Receivable',
  narration: 'Narration'
};

function normalizeBooksPreviewRow(row: any, index: number) {
  return {
    ...row,
    _local_id: String(row?._local_id || `books-row-${Date.now()}-${index + 1}`),
    _row_no: Number(row?._row_no || index + 1),
    _row_deleted: Boolean(row?._row_deleted),
    _is_valid: row?._is_valid !== false,
    _errors: Array.isArray(row?._errors) ? row._errors : []
  };
}

function stripBooksPreviewUiRow(row: any) {
  const payload: Record<string, unknown> = {};
  BOOKS_EDITABLE_FIELDS.forEach((field) => {
    payload[field] = row?.[field] ?? '';
  });
  return payload;
}

function saveCategoryLabel(category: BooksSaveSummaryCategory) {
  if (category === 'new') return 'New';
  if (category === 'modified') return 'Modified';
  if (category === 'deleted') return 'Deleted';
  if (category === 'duplicate') return 'Duplicate';
  return 'Invalid';
}

function booksSummaryFieldLabel(field: string) {
  return BOOKS_SUMMARY_FIELD_LABELS[field] || friendlyColumn(field);
}

function IsolatedTdsWorkspace({
  companyId,
  companyName,
  profileEntityId,
  profileEntityName,
  children
}: {
  companyId: number;
  companyName: string;
  profileEntityId?: number | null;
  profileEntityName?: string | null;
  children?: React.ReactNode;
}) {
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const scopeKey = '__TAXLENS_26AS_TDS_SCOPE__';
    const profileContext = (globalThis as any).__TAXLENS_26AS_ENTITY__;
    (globalThis as any)[scopeKey] = {
      companyId,
      companyName,
      profileEntityId: profileEntityId ?? profileContext?.id ?? null,
      profileEntityName: profileEntityName || profileContext?.name || null,
      source: 'taxlens-26as'
    };
    setReady(true);
    return () => {
      if ((globalThis as any)[scopeKey]) delete (globalThis as any)[scopeKey];
    };
  }, [companyId, companyName, profileEntityId, profileEntityName]);

  if (!ready) {
    return <div style={{ padding: 8, color: '#475569', fontSize: 12 }}>Preparing isolated workspace...</div>;
  }

  return children || <DataIngestionPage key={`isolated-tds-${companyId}`} />;
}

export function TdsReceivables() {
  const { clients } = useClientsYears();
  const entity = getEntityContext();
  const selectedClient = clients[0] || null;
  const selectedEntityName = entity.name || selectedClient?.name || 'Selected Entity';
  const isolatedTdsCompanyId = useMemo(
    () => buildIsolatedTdsCompanyId(entity.id, selectedClient?.id || ''),
    [entity.id, selectedClient?.id],
  );
  const isolatedTdsCompanyName = `${selectedEntityName} (26AS Isolated)`;

  return (
    <IsolatedTdsWorkspace
      companyId={isolatedTdsCompanyId}
      companyName={isolatedTdsCompanyName}
      profileEntityId={entity.id}
      profileEntityName={selectedEntityName}
    >
      <TdsReceivablesPage key={`tds-receivables-${isolatedTdsCompanyId}`} />
    </IsolatedTdsWorkspace>
  );
}

function useClientsYears() {
  const [clients, setClients] = useState<Client[]>([]);
  const [years, setYears] = useState<ClientYear[]>([]);
  const [entityRefreshTick, setEntityRefreshTick] = useState(0);
  async function load() {
    try {
      const entity = getEntityContext();
      let allClients: Client[] = [];
      let allYearsRaw: ClientYear[] = [];
      try { allClients = await apiGet<Client[]>('/clients'); } catch { allClients = []; }
      try { allYearsRaw = await apiGet<ClientYear[]>('/years'); } catch { allYearsRaw = []; }
      const allYears = dedupeClientYears(allYearsRaw);

      if (!entity.id) {
        setClients(allClients);
        setYears(allYears);
        return;
      }
      const entityPan = normalizePanValue(entity.pan);
      const scopedEntityPan = PAN_RE.test(entityPan) ? entityPan : '';

      let selectedClient = allClients.find((client: any) => String((client as any).externalEntityId || '') === String(entity.id));

      if (!selectedClient && entity.name) {
        const byName = allClients.find((client) => String(client.name || '').trim().toLowerCase() === String(entity.name || '').trim().toLowerCase());
        if (byName) {
          selectedClient = byName;
          if (String((byName as any).externalEntityId || '') !== String(entity.id)) {
            try {
              const patched = await apiPatch<Client>(`/clients/${byName.id}`, { externalEntityId: entity.id });
              selectedClient = patched;
            } catch {
              selectedClient = { ...(byName as any), externalEntityId: entity.id } as Client;
            }
          }
        }
      }

      if (!selectedClient && scopedEntityPan) {
        const byPan = allClients.find((client) => normalizePanValue(client.pan) === scopedEntityPan);
        if (byPan) {
          selectedClient = byPan;
          if (String((byPan as any).externalEntityId || '') !== String(entity.id)) {
            try {
              const patched = await apiPatch<Client>(`/clients/${byPan.id}`, { externalEntityId: entity.id });
              selectedClient = patched;
            } catch {
              selectedClient = { ...(byPan as any), externalEntityId: entity.id } as Client;
            }
          }
        }
      }

      if (!selectedClient) {
        selectedClient = await apiPost<Client>('/clients', {
          name: entity.name || `Selected Entity ${entity.id}`,
          pan: scopedEntityPan || '',
          entityType: 'Company',
          contactEmail: '',
          contactPhone: '',
          status: 'Not Started',
          externalEntityId: entity.id
        });
      }

      if (selectedClient && scopedEntityPan && String(selectedClient.pan || '').trim().toUpperCase() !== scopedEntityPan) {
        try {
          selectedClient = await apiPatch<Client>(`/clients/${selectedClient.id}`, { pan: scopedEntityPan });
        } catch {
          selectedClient = { ...selectedClient, pan: scopedEntityPan } as Client;
        }
      }

      const resolvedPan = resolvePreferredPan(scopedEntityPan, selectedClient?.pan);
      if (entity.name) {
        localStorage.setItem(SELECTED_COMPANY_NAME_KEY, entity.name);
        if (resolvedPan) localStorage.setItem(SELECTED_COMPANY_PAN_KEY, resolvedPan);
        else localStorage.removeItem(SELECTED_COMPANY_PAN_KEY);
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entity.id, name: entity.name, pan: resolvedPan || null };
      } else if (selectedClient?.name) {
        localStorage.setItem(SELECTED_COMPANY_NAME_KEY, selectedClient.name);
        if (resolvedPan) localStorage.setItem(SELECTED_COMPANY_PAN_KEY, resolvedPan);
        else localStorage.removeItem(SELECTED_COMPANY_PAN_KEY);
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entity.id, name: selectedClient.name, pan: resolvedPan || null };
      }

      const entityYears = allYears.filter((year) => year.clientId === selectedClient!.id);
      setClients([selectedClient]);
      if (entityYears.length === 0) {
        const fy = currentFinancialYear();
        try {
          const createdYear = await apiPost<ClientYear>('/years', {
            clientId: selectedClient.id,
            financialYear: fy,
            assessmentYear: assessmentYearFromFinancialYear(fy),
            status: 'Not Started'
          });
          setYears([createdYear]);
        } catch {
          setYears([]);
        }
        return;
      }

      setYears(entityYears);
    } catch {
      // Keep previous state to avoid blanking selected entity on transient failures.
    }
  }
  useEffect(() => { load(); }, [entityRefreshTick]);
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === SELECTED_COMPANY_KEY) setEntityRefreshTick((x) => x + 1);
    }
    function onSelectedCompanyChanged() {
      setEntityRefreshTick((x) => x + 1);
    }
    function onEntityChanged() {
      setEntityRefreshTick((x) => x + 1);
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChanged as EventListener);
    window.addEventListener('taxlens-entity-changed', onEntityChanged as EventListener);
    const interval = window.setInterval(() => {
      const current = localStorage.getItem(SELECTED_COMPANY_KEY);
      const marker = (window as any).__TAXLENS_26AS_LAST_ENTITY__;
      if (current !== marker) {
        (window as any).__TAXLENS_26AS_LAST_ENTITY__ = current;
        setEntityRefreshTick((x) => x + 1);
      }
    }, 1000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChanged as EventListener);
      window.removeEventListener('taxlens-entity-changed', onEntityChanged as EventListener);
      window.clearInterval(interval);
    };
  }, []);
  return { clients, years, reload: load };
}

type CustomerProfileRow = {
  id?: string;
  local_id: string;
  entity_id?: string;
  customer_name: string;
  pan: string;
  tan: string;
  ledgers: string;
  record_key: string;
  status?: string;
  source?: 'saved' | 'manual' | 'uploaded';
  marked_deleted?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

type CustomerProfileStatus = 'Saved' | 'New' | 'Modified' | 'Deleted' | 'Duplicate' | 'Invalid';
type CustomerProfileSummaryCategory = 'new' | 'modified' | 'deleted' | 'duplicate' | 'invalid';

type CustomerProfileSummaryItem = {
  local_id: string;
  category: CustomerProfileSummaryCategory;
  rowStatus: CustomerProfileStatus;
  row: CustomerProfileRow;
  saveable: boolean;
  validationErrors: string[];
  duplicateReason: string;
  modifiedFields: Array<{ field: string; oldValue: string; newValue: string }>;
};

type ProfileActivity = {
  id: string;
  label: string;
  detail: string;
  at: string;
  kind: 'ok' | 'warn' | 'risk' | 'info';
};

const CUSTOMER_PROFILE_FIELDS: Array<{ key: keyof Pick<CustomerProfileRow, 'customer_name' | 'pan' | 'tan' | 'ledgers'>; label: string }> = [
  { key: 'customer_name', label: 'Customer Name' },
  { key: 'pan', label: 'PAN' },
  { key: 'tan', label: 'TAN' },
  { key: 'ledgers', label: 'Ledgers' }
];

const CUSTOMER_SUMMARY_META: Record<CustomerProfileSummaryCategory, { label: string; kind: 'ok' | 'warn' | 'risk' | 'info' }> = {
  new: { label: 'New', kind: 'ok' },
  modified: { label: 'Modified', kind: 'warn' },
  deleted: { label: 'Deleted', kind: 'risk' },
  duplicate: { label: 'Duplicate', kind: 'warn' },
  invalid: { label: 'Invalid', kind: 'risk' }
};

const CUSTOMER_PROFILE_FILTER_COLUMNS = [
  { key: 'customer_name', label: 'Customer Name' },
  { key: 'pan', label: 'PAN' },
  { key: 'tan', label: 'TAN' },
  { key: 'ledgers', label: 'Ledgers' },
  { key: 'status', label: 'Status' }
];

type UploadConfigSource = 'edox_connector' | 'edox_books' | 'tally' | 'zoho';
type UploadConfigMode = 'books_template' | 'ledger_upload';
type UploadConfigMultiBranch = 'Yes' | 'No';
type UploadConfigBranchMode = 'single_tally_multiple_branches' | 'multiple_tally_per_branch';
type UploadConfigEditableRow = {
  local_id: string;
  record_key: string;
  upload_mode: UploadConfigMode;
  source: UploadConfigSource;
  has_multiple_branches: UploadConfigMultiBranch;
  tally_branch_mode: UploadConfigBranchMode | '';
  branch_name: string;
  tally_name: string;
  status: 'active' | 'inactive' | 'deleted';
  is_new: boolean;
  is_editing: boolean;
  edit_snapshot?: {
    upload_mode: UploadConfigMode;
    source: UploadConfigSource;
    has_multiple_branches: UploadConfigMultiBranch;
    tally_branch_mode: UploadConfigBranchMode | '';
    branch_name: string;
    tally_name: string;
    status: 'active' | 'inactive' | 'deleted';
  };
  pre_delete_status?: 'active' | 'inactive';
};

const uploadConfigSourceOptions: Array<{ key: UploadConfigSource; label: string }> = [
  { key: 'edox_connector', label: 'Edox Connector' },
  { key: 'edox_books', label: 'Edox Books' },
  { key: 'tally', label: 'Tally' },
  { key: 'zoho', label: 'Zoho' }
];
const uploadConfigBranchModeOptions: Array<{ key: UploadConfigBranchMode; label: string }> = [
  { key: 'single_tally_multiple_branches', label: 'Multiple branches in single tally' },
  { key: 'multiple_tally_per_branch', label: 'Multiple tally for each branch' }
];

function pickUploadConfigPayload(payload: Record<string, any> | undefined, keys: string[], fallback = ''): string {
  for (const key of keys) {
    const value = payload?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value);
  }
  return fallback;
}

function slugifyUploadConfigKey(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

function normalizeUploadConfigSource(value: unknown): UploadConfigSource {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'edox_connector' || raw === 'edox connector') return 'edox_connector';
  if (raw === 'edox_books' || raw === 'edox books') return 'edox_books';
  if (raw === 'zoho') return 'zoho';
  return 'tally';
}

function normalizeUploadConfigMultiBranch(value: unknown): UploadConfigMultiBranch {
  const raw = String(value || '').trim().toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(raw)) return 'Yes';
  return 'No';
}

function normalizeUploadConfigMode(value: unknown): UploadConfigMode {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'ledger_upload' || raw === 'ledger upload' || raw === 'ledger') return 'ledger_upload';
  return 'books_template';
}

function normalizeUploadConfigBranchMode(value: unknown): UploadConfigBranchMode | '' {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'single_tally_multiple_branches') return 'single_tally_multiple_branches';
  if (raw === 'multiple_tally_per_branch') return 'multiple_tally_per_branch';
  return '';
}

function normalizeUploadConfigStatus(value: unknown): 'active' | 'inactive' | 'deleted' {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'deleted') return 'deleted';
  if (raw === 'inactive') return 'inactive';
  return 'active';
}

function applyUploadConfigDependencies(row: UploadConfigEditableRow): UploadConfigEditableRow {
  const next: UploadConfigEditableRow = { ...row };
  if (next.source !== 'tally') {
    next.has_multiple_branches = 'No';
    next.tally_branch_mode = '';
    next.branch_name = '';
    next.tally_name = '';
    return next;
  }
  if (next.has_multiple_branches !== 'Yes') {
    next.has_multiple_branches = 'No';
    next.tally_branch_mode = '';
    next.branch_name = '';
    return next;
  }
  if (next.tally_branch_mode !== 'multiple_tally_per_branch') {
    next.branch_name = '';
  }
  if (!next.tally_branch_mode) {
    next.branch_name = '';
  }
  return next;
}

function createUploadConfigRow(): UploadConfigEditableRow {
  return {
    local_id: `uc-default-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
    record_key: '',
    upload_mode: 'books_template',
    source: 'tally',
    has_multiple_branches: 'No',
    tally_branch_mode: '',
    branch_name: '',
    tally_name: '',
    status: 'active',
    is_new: true,
    is_editing: true
  };
}

function mapUploadConfigMasterRows(rows: any[]): UploadConfigEditableRow[] {
  return (rows || []).map((row, idx) => {
    const payload = row?.payload || {};
    const uploadMode = normalizeUploadConfigMode(
      pickUploadConfigPayload(payload, ['upload_mode', 'upload_type', 'books_template_or_ledger_upload'], 'books_template')
    );
    const source = normalizeUploadConfigSource(pickUploadConfigPayload(payload, ['source', 'data_source'], 'tally'));
    const hasMultipleBranches = normalizeUploadConfigMultiBranch(
      payload?.has_multiple_branches ?? payload?.multiple_branches ?? payload?.is_multiple_branch ?? false
    );
    const branchMode = normalizeUploadConfigBranchMode(
      pickUploadConfigPayload(payload, ['tally_branch_mode', 'branch_mode', 'tally_mode'], '')
    );
    return applyUploadConfigDependencies({
      local_id: `uc-${row?.id || row?.record_key || idx}`,
      record_key: String(row?.record_key || ''),
      upload_mode: uploadMode,
      source,
      has_multiple_branches: hasMultipleBranches,
      tally_branch_mode: branchMode,
      branch_name: pickUploadConfigPayload(payload, ['branch_name', 'branch'], ''),
      tally_name: pickUploadConfigPayload(payload, ['tally_name', 'tally'], ''),
      status: normalizeUploadConfigStatus(row?.status),
      is_new: false,
      is_editing: false
    });
  });
}

function emptyCustomerProfileDraft() {
  return { customer_name: '', pan: '', tan: '', ledgers: '' };
}

function customerProfileLocalId(prefix = 'customer') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeCustomerProfilePan(value: unknown) {
  return normalizePanValue(value);
}

function normalizeCustomerProfileTan(value: unknown) {
  return String(value ?? '').trim().toUpperCase();
}

function normalizeCustomerProfileText(value: unknown) {
  return String(value ?? '').trim();
}

function normalizeCustomerProfileDraft(input: Partial<CustomerProfileRow> | Record<string, unknown>) {
  return {
    customer_name: normalizeCustomerProfileText((input as any).customer_name ?? (input as any).customerName ?? (input as any)['Customer Name'] ?? (input as any).name),
    pan: normalizeCustomerProfilePan((input as any).pan ?? (input as any).PAN ?? (input as any)['Customer PAN']),
    tan: normalizeCustomerProfileTan((input as any).tan ?? (input as any).TAN ?? (input as any)['Customer TAN'] ?? (input as any)['Party TAN']),
    ledgers: normalizeCustomerProfileText((input as any).ledgers ?? (input as any).ledger ?? (input as any).Ledger ?? (input as any)['Ledger Name'])
  };
}

function buildCustomerProfileRecordKey(input: Pick<CustomerProfileRow, 'customer_name' | 'pan' | 'tan'> | { customer_name?: string; pan?: string; tan?: string }) {
  const pan = normalizeCustomerProfilePan(input.pan);
  if (pan) return `PAN:${pan}`;
  const tan = normalizeCustomerProfileTan(input.tan);
  if (tan) return `TAN:${tan}`;
  return `NAME:${normalizeCustomerProfileText(input.customer_name).toLowerCase()}`;
}

function makeCustomerProfileRow(input: any, source: CustomerProfileRow['source'] = 'saved'): CustomerProfileRow {
  const draft = normalizeCustomerProfileDraft(input || {});
  return {
    ...draft,
    id: input?.id ? String(input.id) : undefined,
    local_id: input?.local_id || input?.id || customerProfileLocalId(source || 'customer'),
    entity_id: input?.entity_id ? String(input.entity_id) : undefined,
    record_key: String(input?.record_key || buildCustomerProfileRecordKey(draft)),
    status: input?.status || 'active',
    source,
    marked_deleted: String(input?.status || '').toLowerCase() === 'deleted',
    createdAt: input?.createdAt,
    updatedAt: input?.updatedAt
  };
}

function validateCustomerProfileRow(input: Pick<CustomerProfileRow, 'customer_name' | 'pan' | 'tan'>) {
  const errors: string[] = [];
  if (!normalizeCustomerProfileText(input.customer_name)) errors.push('Customer Name is required');
  if (!normalizeCustomerProfilePan(input.pan)) errors.push('PAN is required');
  else if (!PAN_RE.test(normalizeCustomerProfilePan(input.pan))) errors.push('PAN must be in valid format');
  if (!normalizeCustomerProfileTan(input.tan)) errors.push('TAN is required');
  else if (!TAN_RE.test(normalizeCustomerProfileTan(input.tan))) errors.push('TAN must be in valid format');
  return errors;
}

function customerProfileChangedFields(row: CustomerProfileRow, baseline?: CustomerProfileRow) {
  if (!baseline) return [];
  return CUSTOMER_PROFILE_FIELDS
    .filter((field) => normalizeCustomerProfileText(row[field.key]) !== normalizeCustomerProfileText(baseline[field.key]))
    .map((field) => ({
      field: field.label,
      oldValue: normalizeCustomerProfileText(baseline[field.key]) || '-',
      newValue: normalizeCustomerProfileText(row[field.key]) || '-'
    }));
}

function getPlatformAuthToken() {
  return (
    localStorage.getItem('platform_auth_token')
    || localStorage.getItem('auth_token')
    || localStorage.getItem('access_token')
    || sessionStorage.getItem('platform_auth_token')
    || sessionStorage.getItem('auth_token')
    || sessionStorage.getItem('access_token')
    || ''
  );
}

async function updatePlatformEntityProfile(entityId: number, payload: { name: string; pan: string }) {
  const params = new URLSearchParams();
  const workspaceId = localStorage.getItem('selected_workspace_id');
  if (workspaceId) params.set('workspace_id', workspaceId);
  const url = `/api/companies/${encodeURIComponent(String(entityId))}${params.toString() ? `?${params.toString()}` : ''}`;
  const token = getPlatformAuthToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      display_name: payload.name,
      tally_company_name: payload.name,
      pan: payload.pan || null
    })
  });
  if (!response.ok) {
    let message = 'Platform entity update failed';
    try {
      const parsed = await response.json();
      message = parsed?.detail || parsed?.error || message;
    } catch {
      // Keep the generic message.
    }
    throw new Error(message);
  }
  return response.json().catch(() => null);
}

function publishProfileEntityContext(entityId: number | null, name: string, pan: string) {
  if (entityId) ENTITY_ID_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, String(entityId)));
  else ENTITY_ID_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  if (name) ENTITY_NAME_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, name));
  else ENTITY_NAME_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  if (pan) ENTITY_PAN_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, pan));
  else ENTITY_PAN_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entityId, name: name || null, pan: pan || null };
  window.dispatchEvent(new Event('entities-updated'));
  window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: entityId, companyName: name || null, entityName: name || null } }));
  window.dispatchEvent(new CustomEvent('taxlens-entity-changed', { detail: { id: entityId, name: name || null, pan: pan || null } }));
}

export function Profile() {
  const { clients, years, reload } = useClientsYears();
  const entity = getEntityContext();
  const selectedClient = entity.id ? clients[0] || null : null;
  const selectedYears = selectedClient ? years.filter((year) => year.clientId === selectedClient.id) : [];
  const activeYear = resolvePreferredClientYear(selectedYears);
  const resolvedPan = resolvePreferredPan(entity.pan, selectedClient?.pan);
  const [entityDraft, setEntityDraft] = useState({ name: entity.name || '', pan: resolvedPan || '' });
  const [entityEditing, setEntityEditing] = useState(false);
  const [entitySaving, setEntitySaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileActivities, setProfileActivities] = useState<ProfileActivity[]>([]);
  const [uploadConfigRows, setUploadConfigRows] = useState<UploadConfigEditableRow[]>(() => [createUploadConfigRow()]);
  const [uploadConfigLoading, setUploadConfigLoading] = useState(false);
  const [uploadConfigSaving, setUploadConfigSaving] = useState(false);

  const [customerRows, setCustomerRows] = useState<CustomerProfileRow[]>([]);
  const [customerSnapshotRows, setCustomerSnapshotRows] = useState<CustomerProfileRow[]>([]);
  const [customerDraft, setCustomerDraft] = useState(emptyCustomerProfileDraft());
  const [customerColumnFilters, setCustomerColumnFilters] = useState<Record<string, string[]>>({});
  const [customerColumnSort, setCustomerColumnSort] = useState<DataDockColumnSort | null>(null);
  const [customerFilterPopup, setCustomerFilterPopup] = useState<DataDockFilterPopupState>(DEFAULT_DATA_DOCK_FILTER_POPUP);
  const [customerFilterSearch, setCustomerFilterSearch] = useState('');
  const [customerFilterSelection, setCustomerFilterSelection] = useState<string[]>([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerSaving, setCustomerSaving] = useState(false);
  const [rowEditing, setRowEditing] = useState<Record<string, boolean>>({});
  const [rowDrafts, setRowDrafts] = useState<Record<string, ReturnType<typeof emptyCustomerProfileDraft>>>({});
  const [showSummary, setShowSummary] = useState(false);
  const [summarySelection, setSummarySelection] = useState<Record<string, boolean>>({});
  const [summaryFilter, setSummaryFilter] = useState<'all' | CustomerProfileSummaryCategory>('all');
  const [uploadPreview, setUploadPreview] = useState<any>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const customerFilterSearchRef = useRef<HTMLInputElement | null>(null);
  const customerFilterPopupRef = useRef<HTMLDivElement | null>(null);
  const activeUploadConfigEntityRef = useRef('');
  const activeCustomerEntityRef = useRef('');
  const entityScopeSignature = [
    entity.id || '',
    normalizeCustomerProfileText(entity.name || ''),
    normalizeCustomerProfilePan(entity.pan || '')
  ].join('|');

  function getProfileEntityScope(scopedEntityId: number | string | null = entity.id) {
    const context = getEntityContext();
    return {
      entity_id: scopedEntityId ? String(scopedEntityId) : '',
      entity_name: normalizeCustomerProfileText(context.name || entityDraft.name || entity.name || ''),
      entity_pan: normalizeCustomerProfilePan(context.pan || entityDraft.pan || entity.pan || '')
    };
  }

  function getProfileEntityScopeKey(scope: ReturnType<typeof getProfileEntityScope>) {
    return [scope.entity_id, scope.entity_name, scope.entity_pan].join('|');
  }

  function showProfileStatus(label: string, detail: string, kind: ProfileActivity['kind'] = 'info') {
    setProfileMessage(detail);
    setProfileActivities((current) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label,
        detail,
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        kind
      },
      ...current
    ].slice(0, 6));
  }

  function showProfileIssue(label: string, detail: string) {
    setProfileError(detail);
    showProfileStatus(label, detail, 'risk');
  }

  function findCustomerProfileDuplicate(input: Pick<CustomerProfileRow, 'pan' | 'tan'>, skipLocalId = '') {
    const pan = normalizeCustomerProfilePan(input.pan);
    const tan = normalizeCustomerProfileTan(input.tan);
    const duplicatePan = pan && customerRows.find((row) =>
      !row.marked_deleted
        && row.local_id !== skipLocalId
        && normalizeCustomerProfilePan(row.pan) === pan
    );
    if (duplicatePan) return `PAN ${pan} already exists for ${duplicatePan.customer_name || 'another customer'}.`;
    const duplicateTan = tan && customerRows.find((row) =>
      !row.marked_deleted
        && row.local_id !== skipLocalId
        && normalizeCustomerProfileTan(row.tan) === tan
    );
    if (duplicateTan) return `TAN ${tan} already exists for ${duplicateTan.customer_name || 'another customer'}.`;
    return '';
  }

  useEffect(() => {
    setEntityDraft({ name: entity.name || selectedClient?.name || '', pan: resolvedPan || '' });
  }, [entity.id, entity.name, resolvedPan, selectedClient?.name]);

  const snapshotById = useMemo(() => {
    const map = new Map<string, CustomerProfileRow>();
    customerSnapshotRows.forEach((row) => {
      if (row.id) map.set(row.id, row);
    });
    return map;
  }, [customerSnapshotRows]);

  const snapshotByRecordKey = useMemo(() => {
    const map = new Map<string, CustomerProfileRow>();
    customerSnapshotRows.forEach((row) => {
      if (row.record_key) map.set(row.record_key, row);
    });
    return map;
  }, [customerSnapshotRows]);

  const duplicatePanMap = useMemo(() => {
    const counts: Record<string, number> = {};
    customerRows.forEach((row) => {
      if (row.marked_deleted) return;
      const pan = normalizeCustomerProfilePan(row.pan);
      if (!pan) return;
      counts[pan] = (counts[pan] || 0) + 1;
    });
    return counts;
  }, [customerRows]);

  const duplicateTanMap = useMemo(() => {
    const counts: Record<string, number> = {};
    customerRows.forEach((row) => {
      if (row.marked_deleted) return;
      const tan = normalizeCustomerProfileTan(row.tan);
      if (!tan) return;
      counts[tan] = (counts[tan] || 0) + 1;
    });
    return counts;
  }, [customerRows]);

  const rowStatusMap = useMemo<Record<string, CustomerProfileStatus>>(() => {
    const map: Record<string, CustomerProfileStatus> = {};
    customerRows.forEach((row) => {
      if (row.marked_deleted) {
        map[row.local_id] = 'Deleted';
        return;
      }
      const validationErrors = validateCustomerProfileRow(row);
      if (validationErrors.length) {
        map[row.local_id] = 'Invalid';
        return;
      }
      const pan = normalizeCustomerProfilePan(row.pan);
      if (pan && (duplicatePanMap[pan] || 0) > 1) {
        map[row.local_id] = 'Duplicate';
        return;
      }
      const tan = normalizeCustomerProfileTan(row.tan);
      if (tan && (duplicateTanMap[tan] || 0) > 1) {
        map[row.local_id] = 'Duplicate';
        return;
      }
      const baseline = row.id ? snapshotById.get(row.id) : snapshotByRecordKey.get(row.record_key);
      if (!baseline) {
        map[row.local_id] = 'New';
        return;
      }
      map[row.local_id] = customerProfileChangedFields(row, baseline).length ? 'Modified' : 'Saved';
    });
    return map;
  }, [customerRows, duplicatePanMap, duplicateTanMap, snapshotById, snapshotByRecordKey]);

  function resolveCustomerFilterValue(row: CustomerProfileRow, column: string) {
    if (column === 'status') return rowStatusMap[row.local_id] || 'Saved';
    return (row as any)?.[column] ?? '';
  }

  const filteredCustomerRows = useMemo(() => {
    const rows = customerRows.filter((row) => rowMatchesDockFilters(row, customerColumnFilters, resolveCustomerFilterValue));
    if (!customerColumnSort?.column) return rows;
    return [...rows].sort((left, right) =>
      compareDockColumnValues(
        resolveCustomerFilterValue(left, customerColumnSort.column),
        resolveCustomerFilterValue(right, customerColumnSort.column),
        customerColumnSort.dir,
        customerColumnSort.column
      )
    );
  }, [customerColumnFilters, customerColumnSort, customerRows, rowStatusMap]);

  const customerFilterPopupOptions = useMemo(() => {
    if (!customerFilterPopup.open || !customerFilterPopup.column) return [];
    const options = buildDockFilterOptions(customerRows, customerFilterPopup.column, customerColumnFilters, resolveCustomerFilterValue);
    const query = customerFilterSearch.trim().toLowerCase();
    return query ? options.filter((value) => value.toLowerCase().includes(query)) : options;
  }, [customerColumnFilters, customerFilterPopup.column, customerFilterPopup.open, customerFilterSearch, customerRows, rowStatusMap]);

  useEffect(() => {
    if (!customerFilterPopup.open) return;
    customerFilterSearchRef.current?.focus();
  }, [customerFilterPopup.open]);

  useEffect(() => {
    if (!customerFilterPopup.open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && customerFilterPopupRef.current?.contains(target)) return;
      setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [customerFilterPopup.open]);

  useEffect(() => {
    if (!customerFilterPopup.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
        return;
      }
      if (event.key === 'Enter') {
        setCustomerColumnFilters({ ...customerColumnFilters, [customerFilterPopup.column]: customerFilterSelection });
        setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [customerColumnFilters, customerFilterPopup, customerFilterSelection]);

  function openCustomerFilterPopup(column: { key: string; label: string }, anchor: HTMLElement) {
    const options = buildDockFilterOptions(customerRows, column.key, customerColumnFilters, resolveCustomerFilterValue);
    const rect = anchor.getBoundingClientRect();
    const viewportPadding = 12;
    const popupGap = 8;
    const popupWidth = Math.min(360, Math.max(260, window.innerWidth - viewportPadding * 2));
    const spaceBelow = window.innerHeight - rect.bottom - popupGap - viewportPadding;
    const spaceAbove = rect.top - popupGap - viewportPadding;
    const opensBelow = spaceBelow >= 220 || spaceBelow >= spaceAbove;
    const maxHeight = Math.max(180, Math.min(460, opensBelow ? spaceBelow : spaceAbove));
    const top = opensBelow
      ? Math.min(window.innerHeight - viewportPadding - 180, rect.bottom + popupGap)
      : Math.max(viewportPadding, rect.top - popupGap - maxHeight);
    const left = Math.min(Math.max(viewportPadding, rect.left), window.innerWidth - popupWidth - viewportPadding);
    setCustomerFilterPopup({ open: true, column: column.key, label: column.label, top, left, width: popupWidth, maxHeight });
    setCustomerFilterSearch('');
    setCustomerFilterSelection(customerColumnFilters[column.key]?.length ? [...customerColumnFilters[column.key]] : [...options]);
  }

  function applyCustomerFilterSelection() {
    if (!customerFilterPopup.column) return;
    setCustomerColumnFilters({ ...customerColumnFilters, [customerFilterPopup.column]: customerFilterSelection });
    setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
  }

  function clearCustomerFilterSelection() {
    if (!customerFilterPopup.column) return;
    const next = { ...customerColumnFilters };
    delete next[customerFilterPopup.column];
    setCustomerColumnFilters(next);
    setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
  }

  function clearAllCustomerColumnFilters() {
    setCustomerColumnFilters({});
    setCustomerColumnSort(null);
    setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
  }

  const summaryItems = useMemo<CustomerProfileSummaryItem[]>(() => {
    return customerRows
      .map((row) => {
        const rowStatus = rowStatusMap[row.local_id] || 'Saved';
        if (rowStatus === 'Saved') return null;
        const category: CustomerProfileSummaryCategory =
          rowStatus === 'New' ? 'new'
            : rowStatus === 'Modified' ? 'modified'
              : rowStatus === 'Deleted' ? 'deleted'
                : rowStatus === 'Duplicate' ? 'duplicate'
                  : 'invalid';
        const baseline = row.id ? snapshotById.get(row.id) : snapshotByRecordKey.get(row.record_key);
        const duplicateReasons = [
          normalizeCustomerProfilePan(row.pan) && (duplicatePanMap[normalizeCustomerProfilePan(row.pan)] || 0) > 1 ? 'PAN duplicated in working table.' : '',
          normalizeCustomerProfileTan(row.tan) && (duplicateTanMap[normalizeCustomerProfileTan(row.tan)] || 0) > 1 ? 'TAN duplicated in working table.' : ''
        ].filter(Boolean);
        return {
          local_id: row.local_id,
          category,
          rowStatus,
          row,
          saveable: rowStatus === 'New' || rowStatus === 'Modified' || rowStatus === 'Deleted',
          validationErrors: validateCustomerProfileRow(row),
          duplicateReason: rowStatus === 'Duplicate' ? duplicateReasons.join(' ') : '',
          modifiedFields: rowStatus === 'Modified' ? customerProfileChangedFields(row, baseline) : []
        } as CustomerProfileSummaryItem;
      })
      .filter(Boolean) as CustomerProfileSummaryItem[];
  }, [customerRows, duplicatePanMap, duplicateTanMap, rowStatusMap, snapshotById, snapshotByRecordKey]);

  const summaryCounts = useMemo<Record<CustomerProfileSummaryCategory, number>>(() => {
    return summaryItems.reduce(
      (acc, item) => {
        acc[item.category] += 1;
        return acc;
      },
      { new: 0, modified: 0, deleted: 0, duplicate: 0, invalid: 0 }
    );
  }, [summaryItems]);

  const customerStatusCounts = useMemo<Record<CustomerProfileStatus, number>>(() => {
    return customerRows.reduce(
      (acc, row) => {
        const status = rowStatusMap[row.local_id] || 'Saved';
        acc[status] += 1;
        return acc;
      },
      { Saved: 0, New: 0, Modified: 0, Deleted: 0, Duplicate: 0, Invalid: 0 }
    );
  }, [customerRows, rowStatusMap]);

  const visibleSummaryItems = summaryItems.filter((item) => summaryFilter === 'all' || item.category === summaryFilter);
  const selectedSummaryCount = summaryItems.filter((item) => summarySelection[item.local_id] && item.saveable).length;

  const primaryUploadConfigRow = useMemo(
    () => uploadConfigRows.find((row) => row.status !== 'deleted') || uploadConfigRows[0] || null,
    [uploadConfigRows]
  );
  const isUploadConfigPerBranchMode = useMemo(
    () => Boolean(
      primaryUploadConfigRow
      && primaryUploadConfigRow.source === 'tally'
      && primaryUploadConfigRow.has_multiple_branches === 'Yes'
      && primaryUploadConfigRow.tally_branch_mode === 'multiple_tally_per_branch'
    ),
    [primaryUploadConfigRow]
  );
  const isUploadConfigTallyMode = useMemo(
    () => Boolean(primaryUploadConfigRow && primaryUploadConfigRow.source === 'tally'),
    [primaryUploadConfigRow]
  );
  const canAddUploadConfigRow = isUploadConfigPerBranchMode;

  async function loadUploadConfigRows(options?: { silent?: boolean; entityId?: number | string | null; reset?: boolean }) {
    const scopedEntityId = options?.entityId ?? entity.id;
    const requestScope = getProfileEntityScope(scopedEntityId);
    const requestEntityId = requestScope.entity_id;
    const requestScopeKey = getProfileEntityScopeKey(requestScope);
    activeUploadConfigEntityRef.current = requestScopeKey;
    if (options?.reset) setUploadConfigRows([createUploadConfigRow()]);
    if (!requestEntityId) {
      setUploadConfigRows([createUploadConfigRow()]);
      return;
    }
    setUploadConfigLoading(true);
    setProfileError('');
    try {
      const query = new URLSearchParams();
      query.set('entity_id', requestScope.entity_id);
      if (requestScope.entity_name) query.set('entity_name', requestScope.entity_name);
      if (requestScope.entity_pan) query.set('entity_pan', requestScope.entity_pan);
      const response = await apiGet<{ rows: any[] }>(`/profile/upload-config?${query.toString()}`);
      if (activeUploadConfigEntityRef.current !== requestScopeKey || String(getEntityContext().id || '') !== requestEntityId) return;
      const rows = mapUploadConfigMasterRows(response?.rows || []);
      setUploadConfigRows(rows.length ? rows : [createUploadConfigRow()]);
      if (!options?.silent) showProfileStatus('Loaded', `Upload config rows loaded: ${rows.length}`, 'info');
    } catch (error: any) {
      if (activeUploadConfigEntityRef.current === requestScopeKey) {
        setUploadConfigRows([createUploadConfigRow()]);
        setProfileError(error?.response?.data?.detail || error?.message || toErrorMessage(error));
      }
    } finally {
      if (activeUploadConfigEntityRef.current === requestScopeKey) setUploadConfigLoading(false);
    }
  }

  useEffect(() => {
    void loadUploadConfigRows({ silent: true, entityId: entity.id, reset: true });
  }, [entityScopeSignature]);

  function updatePrimaryUploadConfig(patch: Partial<UploadConfigEditableRow>) {
    setProfileError('');
    setUploadConfigRows((prev) => {
      if (!prev.length) return prev;
      const primaryIdx = prev.findIndex((row) => row.status !== 'deleted');
      const targetIdx = primaryIdx >= 0 ? primaryIdx : 0;

      return prev.map((row, idx) => {
        const globalPatch: Partial<UploadConfigEditableRow> = {};
        if (patch.upload_mode !== undefined) globalPatch.upload_mode = patch.upload_mode;
        if (patch.source !== undefined) globalPatch.source = patch.source;
        if (patch.has_multiple_branches !== undefined) globalPatch.has_multiple_branches = patch.has_multiple_branches;
        if (patch.tally_branch_mode !== undefined) globalPatch.tally_branch_mode = patch.tally_branch_mode;

        if (idx !== targetIdx) {
          if (!Object.keys(globalPatch).length) return row;
          return applyUploadConfigDependencies({ ...row, ...globalPatch });
        }
        const next = applyUploadConfigDependencies({ ...row, ...patch });
        if (patch.status && patch.status !== 'deleted') next.pre_delete_status = undefined;
        return next;
      });
    });
  }

  function updatePrimaryUploadConfigTallyName(value: string) {
    setUploadConfigRows((prev) => {
      if (!prev.length) return prev;
      const primaryIdx = prev.findIndex((row) => row.status !== 'deleted');
      const targetIdx = primaryIdx >= 0 ? primaryIdx : 0;
      return prev.map((row, idx) => (idx === targetIdx ? { ...row, tally_name: value } : row));
    });
  }

  function addUploadConfigRow() {
    setProfileError('');
    setUploadConfigRows((prev) => {
      const base = prev.find((row) => row.status !== 'deleted') || prev[0];
      const uploadMode = base?.upload_mode || 'books_template';
      const source = base?.source || 'tally';
      const hasMultiple = base?.has_multiple_branches || 'No';
      const branchMode = base?.tally_branch_mode || '';
      return [
        {
          local_id: `uc-new-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
          record_key: '',
          upload_mode: uploadMode,
          source,
          has_multiple_branches: hasMultiple,
          tally_branch_mode: branchMode,
          branch_name: '',
          tally_name: '',
          status: 'active',
          is_new: true,
          is_editing: true
        },
        ...prev
      ];
    });
  }

  function updateUploadConfigRow(localId: string, patch: Partial<UploadConfigEditableRow>) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        const next = applyUploadConfigDependencies({ ...row, ...patch });
        if (patch.status && patch.status !== 'deleted') next.pre_delete_status = undefined;
        return next;
      })
    );
  }

  function startUploadConfigRowEdit(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId || row.status === 'deleted' || row.is_editing) return row;
        return {
          ...row,
          is_editing: true,
          edit_snapshot: {
            upload_mode: row.upload_mode,
            source: row.source,
            has_multiple_branches: row.has_multiple_branches,
            tally_branch_mode: row.tally_branch_mode,
            branch_name: row.branch_name,
            tally_name: row.tally_name,
            status: row.status
          }
        };
      })
    );
  }

  function cancelUploadConfigRowEdit(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        if (!row.edit_snapshot) return { ...row, is_editing: false };
        return applyUploadConfigDependencies({
          ...row,
          upload_mode: row.edit_snapshot.upload_mode,
          source: row.edit_snapshot.source,
          has_multiple_branches: row.edit_snapshot.has_multiple_branches,
          tally_branch_mode: row.edit_snapshot.tally_branch_mode,
          branch_name: row.edit_snapshot.branch_name,
          tally_name: row.edit_snapshot.tally_name,
          status: row.edit_snapshot.status,
          is_editing: false,
          edit_snapshot: undefined
        });
      })
    );
  }

  function commitUploadConfigRowEdit(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) =>
        row.local_id === localId
          ? applyUploadConfigDependencies({
            ...row,
            branch_name: row.branch_name.trim(),
            tally_name: row.tally_name.trim(),
            is_editing: false,
            edit_snapshot: undefined
          })
          : row
      )
    );
  }

  function toggleUploadConfigRowDelete(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        if (row.status === 'deleted') {
          return {
            ...row,
            status: row.pre_delete_status || 'active',
            pre_delete_status: undefined,
            is_editing: false,
            edit_snapshot: undefined
          };
        }
        return {
          ...row,
          status: 'deleted',
          pre_delete_status: row.status === 'inactive' ? 'inactive' : 'active',
          is_editing: false,
          edit_snapshot: undefined
        };
      })
    );
  }

  async function saveUploadConfig() {
    setProfileError('');
    setProfileMessage('');
    if (!entity.id) {
      showProfileIssue('Required', 'Select an entity first.');
      return;
    }
    if (!uploadConfigRows.length) {
      showProfileIssue('Required', 'No upload config rows available. Add at least one row.');
      return;
    }
    const primary = uploadConfigRows.find((row) => row.status !== 'deleted') || uploadConfigRows[0];
    if (!primary) {
      showProfileIssue('Required', 'No upload config row available.');
      return;
    }
    const normalizedPrimary = applyUploadConfigDependencies(primary);
    const perBranchMode =
      normalizedPrimary.source === 'tally'
      && normalizedPrimary.has_multiple_branches === 'Yes'
      && normalizedPrimary.tally_branch_mode === 'multiple_tally_per_branch';
    const queue = perBranchMode
      ? uploadConfigRows.filter((row) => !(row.status === 'deleted' && !row.record_key.trim()))
      : [normalizedPrimary];

    if (!queue.length) {
      showProfileStatus('Ready', 'No database rows to save.', 'ok');
      return;
    }

    if (!normalizedPrimary.source) {
      showProfileIssue('Required', 'Source is required.');
      return;
    }
    if (normalizedPrimary.source === 'tally') {
      if (!normalizedPrimary.tally_name.trim() && !perBranchMode) {
        showProfileIssue('Required', 'Tally name is required.');
        return;
      }
      if (normalizedPrimary.has_multiple_branches === 'Yes' && !normalizedPrimary.tally_branch_mode) {
        showProfileIssue('Required', 'Select branch setup mode.');
        return;
      }
    }

    if (perBranchMode) {
      for (let index = 0; index < queue.length; index += 1) {
        const row = applyUploadConfigDependencies(queue[index]);
        if (row.status === 'deleted') continue;
        if (!row.branch_name.trim()) {
          showProfileIssue('Required', `Branch name is required for row ${index + 1}.`);
          return;
        }
        if (!row.tally_name.trim()) {
          showProfileIssue('Required', `Tally name is required for row ${index + 1}.`);
          return;
        }
      }
    }

    setUploadConfigSaving(true);
    try {
      const requestEntityId = String(entity.id);
      const requestScope = getProfileEntityScope(requestEntityId);
      const requestScopeKey = getProfileEntityScopeKey(requestScope);
      activeUploadConfigEntityRef.current = requestScopeKey;
      const usedKeys = new Set<string>();
      const rows = queue.map((queueRow, idx) => {
        const row = applyUploadConfigDependencies(queueRow);
        const slugSeed = [row.upload_mode, row.source, row.branch_name, row.tally_name, row.has_multiple_branches, row.tally_branch_mode].join('-');
        const fallback = slugifyUploadConfigKey(slugSeed) || `row_${idx + 1}`;
        const baseKey = row.record_key.trim() || `upload-config-${fallback}`;
        let key = baseKey;
        let suffix = 1;
        while (usedKeys.has(key)) {
          suffix += 1;
          key = `${baseKey}-${suffix}`;
        }
        usedKeys.add(key);

        return {
          record_key: key,
          status: row.status,
          payload: {
            upload_mode: normalizedPrimary.upload_mode,
            upload_type: normalizedPrimary.upload_mode,
            source: normalizedPrimary.source,
            data_source: normalizedPrimary.source,
            has_multiple_branches: normalizedPrimary.has_multiple_branches === 'Yes',
            tally_branch_mode:
              normalizedPrimary.source === 'tally' && normalizedPrimary.has_multiple_branches === 'Yes'
                ? normalizedPrimary.tally_branch_mode
                : '',
            branch_name:
              normalizedPrimary.source === 'tally'
              && normalizedPrimary.has_multiple_branches === 'Yes'
              && normalizedPrimary.tally_branch_mode === 'multiple_tally_per_branch'
                ? row.branch_name.trim()
                : '',
            tally_name:
              normalizedPrimary.source === 'tally'
                ? (
                  normalizedPrimary.tally_branch_mode === 'multiple_tally_per_branch'
                    ? row.tally_name.trim()
                    : normalizedPrimary.tally_name.trim()
                )
                : ''
          }
        };
      });
      const response = await apiPost<{ entity_id?: string; persisted?: boolean; database_rows?: number; rows: any[] }>('/profile/upload-config/commit', {
        ...requestScope,
        rows
      });
      if (activeUploadConfigEntityRef.current !== requestScopeKey || String(getEntityContext().id || '') !== requestEntityId) return;
      const savedRows = mapUploadConfigMasterRows(response?.rows || []);
      setUploadConfigRows(savedRows.length ? savedRows : [createUploadConfigRow()]);
      await loadUploadConfigRows({ silent: true, entityId: requestEntityId });
      showProfileStatus(
        'Saved',
        `Upload config saved to database for Entity ID ${response?.entity_id || requestEntityId}. Rows: ${response?.database_rows ?? savedRows.length}.`,
        response?.persisted === false ? 'warn' : 'ok'
      );
    } catch (error: any) {
      setProfileError(error?.response?.data?.detail || error?.message || 'Unable to save upload config');
    } finally {
      setUploadConfigSaving(false);
    }
  }

  async function loadCustomerRows(options?: { silent?: boolean; entityId?: number | string | null; reset?: boolean }) {
    const scopedEntityId = options?.entityId ?? entity.id;
    const requestScope = getProfileEntityScope(scopedEntityId);
    const requestEntityId = requestScope.entity_id;
    const requestScopeKey = getProfileEntityScopeKey(requestScope);
    activeCustomerEntityRef.current = requestScopeKey;
    if (options?.reset) {
      setProfileMessage('');
      setProfileError('');
      setProfileActivities([]);
      setCustomerRows([]);
      setCustomerSnapshotRows([]);
      setRowEditing({});
      setRowDrafts({});
      setSummarySelection({});
      setShowSummary(false);
      setUploadPreview(null);
      setCustomerColumnFilters({});
      setCustomerColumnSort(null);
      setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP);
      setCustomerFilterSearch('');
      setCustomerFilterSelection([]);
    }
    if (!requestEntityId) {
      setCustomerRows([]);
      setCustomerSnapshotRows([]);
      setRowEditing({});
      setRowDrafts({});
      setSummarySelection({});
      setShowSummary(false);
      return;
    }
    setCustomerLoading(true);
    setProfileError('');
    try {
      const query = new URLSearchParams();
      query.set('entity_id', requestScope.entity_id);
      if (requestScope.entity_name) query.set('entity_name', requestScope.entity_name);
      if (requestScope.entity_pan) query.set('entity_pan', requestScope.entity_pan);
      const response = await apiGet<{ rows: any[] }>(`/profile/customers?${query.toString()}`);
      if (activeCustomerEntityRef.current !== requestScopeKey || String(getEntityContext().id || '') !== requestEntityId) return;
      const rows = (response.rows || []).map((row) => makeCustomerProfileRow(row, 'saved'));
      setCustomerRows(rows.map((row) => ({ ...row })));
      setCustomerSnapshotRows(rows.map((row) => ({ ...row })));
      setRowEditing({});
      setRowDrafts({});
      if (!options?.silent) showProfileStatus('Loaded', `Customer rows loaded: ${rows.length}`, 'info');
    } catch (error) {
      if (activeCustomerEntityRef.current === requestScopeKey) setProfileError(toErrorMessage(error));
    } finally {
      if (activeCustomerEntityRef.current === requestScopeKey) setCustomerLoading(false);
    }
  }

  useEffect(() => {
    void loadCustomerRows({ silent: true, entityId: entity.id, reset: true });
  }, [entityScopeSignature]);

  async function saveEntityProfile() {
    const name = normalizeCustomerProfileText(entityDraft.name);
    const pan = normalizeCustomerProfilePan(entityDraft.pan);
    if (!name) {
      showProfileIssue('Required', 'Entity name is required.');
      return;
    }
    if (pan && !PAN_RE.test(pan)) {
      showProfileIssue('Invalid', 'PAN must be in valid format.');
      return;
    }
    setEntitySaving(true);
    setProfileError('');
    setProfileMessage('');
    let platformSaved = false;
    try {
      if (entity.id) {
        try {
          await updatePlatformEntityProfile(Number(entity.id), { name, pan });
          platformSaved = true;
        } catch (platformError) {
          platformSaved = false;
        }
      }
      if (selectedClient?.id) {
        await apiPatch<Client>(`/clients/${selectedClient.id}`, {
          name,
          pan,
          externalEntityId: entity.id || undefined
        });
      } else {
        await apiPost<Client>('/clients', {
          name,
          pan,
          entityType: 'Company',
          status: 'Active',
          archived: false,
          externalEntityId: entity.id || undefined
        });
      }
      publishProfileEntityContext(entity.id, name, pan);
      await reload();
      setEntityEditing(false);
      showProfileStatus('Saved', platformSaved ? 'Entity Profile saved and dropdown updated.' : 'Entity Profile saved in 26AS. Platform dropdown update was not available in this runtime.', 'ok');
    } catch (error) {
      setProfileError(toErrorMessage(error));
    } finally {
      setEntitySaving(false);
    }
  }

  function addCustomerRow() {
    const draft = normalizeCustomerProfileDraft(customerDraft);
    const errors = validateCustomerProfileRow(draft);
    if (errors.length) {
      showProfileIssue('Required', errors[0]);
      return;
    }
    const duplicateMessage = findCustomerProfileDuplicate(draft);
    if (duplicateMessage) {
      showProfileIssue('Duplicate', duplicateMessage);
      return;
    }
    const row: CustomerProfileRow = {
      ...draft,
      local_id: customerProfileLocalId('new'),
      record_key: buildCustomerProfileRecordKey(draft),
      source: 'manual',
      status: 'active'
    };
    setCustomerRows((current) => [row, ...current]);
    setCustomerDraft(emptyCustomerProfileDraft());
    showProfileStatus('Added', `Customer staged: ${draft.customer_name}. Click Review & Save, then Confirm Save to write to database.`, 'warn');
  }

  function startRowEdit(row: CustomerProfileRow) {
    setRowEditing((current) => ({ ...current, [row.local_id]: true }));
    setRowDrafts((current) => ({ ...current, [row.local_id]: normalizeCustomerProfileDraft(row) }));
    showProfileStatus('Editing', `Editing customer: ${row.customer_name || row.pan || 'Selected row'}`, 'info');
  }

  function cancelRowEdit(row: CustomerProfileRow) {
    setRowEditing((current) => {
      const next = { ...current };
      delete next[row.local_id];
      return next;
    });
    setRowDrafts((current) => {
      const next = { ...current };
      delete next[row.local_id];
      return next;
    });
  }

  function commitRowEdit(row: CustomerProfileRow) {
    const draft = normalizeCustomerProfileDraft(rowDrafts[row.local_id] || row);
    const errors = validateCustomerProfileRow(draft);
    if (errors.length) {
      showProfileIssue('Required', errors[0]);
      return;
    }
    const duplicateMessage = findCustomerProfileDuplicate(draft, row.local_id);
    if (duplicateMessage) {
      showProfileIssue('Duplicate', duplicateMessage);
      return;
    }
    setCustomerRows((current) =>
      current.map((item) => item.local_id === row.local_id
        ? { ...item, ...draft, record_key: buildCustomerProfileRecordKey(draft) }
        : item
      )
    );
    cancelRowEdit(row);
    showProfileStatus('Edited', `Customer edited in working table: ${draft.customer_name || row.customer_name || draft.pan}. Click Review & Save, then Confirm Save to write to database.`, 'warn');
  }

  function toggleDeleteRow(row: CustomerProfileRow) {
    const willDelete = !row.marked_deleted;
    setCustomerRows((current) => {
      if (!row.id) return current.filter((item) => item.local_id !== row.local_id);
      return current.map((item) => item.local_id === row.local_id ? { ...item, marked_deleted: !item.marked_deleted } : item);
    });
    showProfileStatus(
      willDelete ? 'Deleted' : 'Restored',
      row.id
        ? `${row.customer_name || row.pan || 'Customer row'} ${willDelete ? 'marked for deletion in working table. Confirm Save writes it to database.' : 'restored in working table.'}`
        : `${row.customer_name || row.pan || 'New customer row'} removed before save.`,
      willDelete ? 'risk' : 'info'
    );
  }

  async function downloadCustomerTemplate() {
    try {
      const response = await fetch(moduleApiUrl('/profile/customers/template'));
      if (!response.ok) throw new Error('Template download failed');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = '26as_customer_profile_template.xlsx';
      anchor.click();
      URL.revokeObjectURL(url);
      showProfileStatus('Downloaded', 'Customer template downloaded.', 'info');
    } catch (error) {
      setProfileError(toErrorMessage(error));
    }
  }

  async function uploadCustomerTemplate(file: File | null) {
    if (!file) return;
    setCustomerLoading(true);
    setProfileError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const scope = getProfileEntityScope(entity.id);
      if (scope.entity_id) form.append('entity_id', scope.entity_id);
      if (scope.entity_name) form.append('entity_name', scope.entity_name);
      if (scope.entity_pan) form.append('entity_pan', scope.entity_pan);
      const response = await fetch(moduleApiUrl('/profile/customers/upload-preview'), { method: 'POST', body: form });
      if (!response.ok) {
        let message = 'Unable to preview upload file.';
        try {
          const parsed = await response.json();
          message = parsed?.error || message;
        } catch {
          // Keep generic message.
        }
        throw new Error(message);
      }
      const preview = await response.json();
      setUploadPreview(preview);
      const validRows = (preview.preview_rows || [])
        .filter((row: any) => row.status === 'valid')
        .map((row: any) => makeCustomerProfileRow({ ...(row.payload || {}), record_key: row.record_key }, 'uploaded'));
      let skippedDuplicateRows = 0;
      const nextRows = [...customerRows];
      validRows.forEach((incoming) => {
        const existingByPanIndex = nextRows.findIndex((row) => !row.marked_deleted && row.record_key === incoming.record_key);
        const duplicateTanIndex = nextRows.findIndex((row) =>
          !row.marked_deleted
            && row.record_key !== incoming.record_key
            && normalizeCustomerProfileTan(row.tan) === normalizeCustomerProfileTan(incoming.tan)
        );
        if (duplicateTanIndex >= 0) {
          skippedDuplicateRows += 1;
          return;
        }
        if (existingByPanIndex >= 0) {
          nextRows[existingByPanIndex] = { ...nextRows[existingByPanIndex], ...incoming, id: nextRows[existingByPanIndex].id, local_id: nextRows[existingByPanIndex].local_id };
        } else {
          nextRows.unshift(incoming);
        }
      });
      setCustomerRows(nextRows);
      showProfileStatus(
        'Uploaded',
        `Upload preview complete. Staged ${validRows.length - skippedDuplicateRows} valid row(s). Invalid: ${preview.invalid_rows || 0}. Duplicate skipped: ${skippedDuplicateRows}.`,
        validRows.length && !skippedDuplicateRows ? 'warn' : skippedDuplicateRows ? 'risk' : 'info'
      );
    } catch (error) {
      setProfileError(toErrorMessage(error));
    } finally {
      setCustomerLoading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  }

  function openSaveSummary() {
    if (!summaryItems.length) {
      showProfileStatus('Ready', 'No customer changes to save.', 'ok');
      return;
    }
    const nextSelection: Record<string, boolean> = {};
    summaryItems.forEach((item) => {
      nextSelection[item.local_id] = item.saveable;
    });
    setSummarySelection(nextSelection);
    setSummaryFilter('all');
    setShowSummary(true);
    showProfileStatus('Review', `Save summary opened: ${summaryItems.length} changed row(s).`, 'warn');
  }

  async function confirmSaveSummary() {
    if (!entity.id) {
      showProfileIssue('Required', 'Select an entity first.');
      return;
    }
    const requestEntityId = String(entity.id);
    const items = summaryItems.filter((item) => summarySelection[item.local_id] && item.saveable);
    if (!items.length) {
      showProfileIssue('Required', 'Select at least one valid summary item.');
      return;
    }
    setCustomerSaving(true);
    setProfileError('');
    try {
      const response = await apiPost<{ created: number; updated: number; deleted: number; entity_id?: string; persisted?: boolean; database_rows?: number; rows: any[] }>('/profile/customers/commit-summary', {
        ...getProfileEntityScope(requestEntityId),
        items: items.map((item) => ({
          id: item.row.id,
          category: item.category,
          saveable: item.saveable,
          row: item.row,
          marked_deleted: item.row.marked_deleted
        }))
      });
      if (String(getEntityContext().id || '') !== requestEntityId) return;
      const rows = (response.rows || []).map((row) => makeCustomerProfileRow(row, 'saved'));
      setCustomerRows(rows.map((row) => ({ ...row })));
      setCustomerSnapshotRows(rows.map((row) => ({ ...row })));
      await loadCustomerRows({ silent: true, entityId: requestEntityId });
      setShowSummary(false);
      showProfileStatus(
        'Saved',
        `Customer profile saved to database for Entity ID ${response?.entity_id || requestEntityId}. Rows: ${response?.database_rows ?? rows.length}. New: ${response.created || 0}, Modified: ${response.updated || 0}, Deleted: ${response.deleted || 0}.`,
        response?.persisted === false ? 'warn' : 'ok'
      );
    } catch (error) {
      setProfileError(toErrorMessage(error));
    } finally {
      setCustomerSaving(false);
    }
  }

  const entityFieldsDisabled = !entityEditing || entitySaving;
  const profileBusy = entitySaving || customerLoading || customerSaving || uploadConfigLoading || uploadConfigSaving;
  const currentProfileStatus = profileError || profileMessage || 'Ready to load, edit, save, or upload customer profile details.';
  const profileStatusCards: Array<{ label: string; value: number; detail: string; kind: ProfileActivity['kind'] }> = [
    { label: 'Loaded', value: customerSnapshotRows.length, detail: 'rows from database', kind: 'info' },
    { label: 'Saved', value: customerStatusCounts.Saved, detail: 'unchanged rows', kind: 'ok' },
    { label: 'New', value: customerStatusCounts.New, detail: 'ready to save', kind: 'warn' },
    { label: 'Edited', value: customerStatusCounts.Modified, detail: 'modified rows', kind: 'warn' },
    { label: 'Deleted', value: customerStatusCounts.Deleted, detail: 'marked rows', kind: 'risk' },
    { label: 'Issues', value: customerStatusCounts.Duplicate + customerStatusCounts.Invalid, detail: 'duplicate/invalid', kind: customerStatusCounts.Duplicate + customerStatusCounts.Invalid ? 'risk' : 'ok' }
  ];
  const activeCustomerCount = customerRows.filter((row) => !row.marked_deleted).length;
  const pendingSaveCount = summaryItems.filter((item) => item.saveable).length;
  const profileIssueCount = customerStatusCounts.Duplicate + customerStatusCounts.Invalid;
  const activeUploadConfigCount = uploadConfigRows.filter((row) => row.status === 'active').length;
  const uploadModeLabel = primaryUploadConfigRow?.upload_mode === 'ledger_upload' ? 'Ledger Upload' : 'Books Template';
  const sourceLabel = uploadConfigSourceOptions.find((source) => source.key === primaryUploadConfigRow?.source)?.label || 'Tally';
  const branchModeLabel = isUploadConfigPerBranchMode
    ? 'Branch-wise'
    : primaryUploadConfigRow?.has_multiple_branches === 'Yes'
      ? 'Single Tally / Multi Branch'
      : 'Single Branch';
  const readinessSteps: Array<{ label: string; detail: string; kind: ProfileActivity['kind'] }> = [
    { label: 'Entity', detail: entityDraft.name ? entityDraft.name : 'Not selected', kind: entityDraft.name ? 'ok' : 'warn' },
    { label: 'Upload Config', detail: activeUploadConfigCount ? `${activeUploadConfigCount} active` : 'Draft', kind: activeUploadConfigCount ? 'ok' : 'warn' },
    { label: 'Customers', detail: `${activeCustomerCount} mapped`, kind: activeCustomerCount ? 'ok' : 'info' },
    { label: 'Review', detail: pendingSaveCount ? `${pendingSaveCount} pending` : 'Clear', kind: pendingSaveCount ? 'warn' : profileIssueCount ? 'risk' : 'ok' }
  ];

  return (
    <div className="panel portal-sync-screen profile-screen">
      <div className="profile-hero">
        <div className="profile-hero-copy">
          <div className="profile-eyebrow">26AS Profile Workspace</div>
          <h3>Profile Control Desk</h3>
          <div className="profile-hero-subline">
            <span>{entityDraft.name || 'No entity selected'}</span>
            <span>PAN {entityDraft.pan || '-'}</span>
            <span>FY {activeYear?.financialYear || currentFinancialYear()}</span>
          </div>
        </div>
        <div className="profile-hero-command">
          <span>Workspace</span>
          <strong>{profileBusy ? 'Working' : pendingSaveCount ? 'Review' : 'Ready'}</strong>
          <small>{profileIssueCount ? `${profileIssueCount} issue(s)` : 'Healthy'}</small>
        </div>
        <div className="profile-readiness-rail">
          {readinessSteps.map((step) => (
            <div key={step.label} className={`profile-readiness-step is-${step.kind}`}>
              <span>{step.label}</span>
              <strong>{step.detail}</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="profile-alert-stack">
        {profileError ? <Card title="Error" tone="rose"><p>{profileError}</p></Card> : null}
      </div>

      <div className="profile-card-shell profile-status-card">
        <Card title="Status Details">
          <div className="profile-status-panel">
            <div className="profile-status-header">
              <div>
                <span className="profile-status-kicker">Current Status</span>
                <strong>{currentProfileStatus}</strong>
              </div>
              <Badge label={profileBusy ? 'Processing' : 'Ready'} kind={profileBusy ? 'warn' : 'ok'} />
            </div>
            <div className="profile-status-grid">
              {profileStatusCards.map((item) => (
                <div key={item.label} className={`profile-status-tile is-${item.kind}`}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                  <small>{item.detail}</small>
                </div>
              ))}
            </div>
            <div className="profile-activity-list">
              {profileActivities.length ? profileActivities.map((activity) => (
                <div key={activity.id} className={`profile-activity-item is-${activity.kind}`}>
                  <Badge label={activity.label} kind={activity.kind} />
                  <span>{activity.detail}</span>
                  <time>{activity.at}</time>
                </div>
              )) : (
                <div className="profile-activity-empty">Waiting for the first profile event.</div>
              )}
            </div>
          </div>
        </Card>
      </div>

      <div className="profile-card-shell profile-upload-config-card">
        <Card title="Upload Config">
          <div className="upload-config-panel">
            <div className="upload-config-header">
              <p className="upload-config-heading">Upload Configuration (Entity-wise)</p>
              <span className="upload-config-chip">Entity ID: {entity.id || '-'}</span>
              <div className="upload-config-actions">
                <button
                  type="button"
                  onClick={saveUploadConfig}
                  disabled={uploadConfigSaving || uploadConfigLoading}
                  className="upload-config-save-btn"
                >
                  {uploadConfigSaving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>

            <div className="upload-config-meta-strip">
              <span>Mode <strong>{uploadModeLabel}</strong></span>
              <span>Source <strong>{sourceLabel}</strong></span>
              <span>Branch <strong>{branchModeLabel}</strong></span>
              <span>Active <strong>{activeUploadConfigCount}</strong></span>
            </div>

            <div className="upload-config-field-grid">
              <div>
                <p className="upload-config-label">Source</p>
                <select
                  value={primaryUploadConfigRow?.source || 'tally'}
                  onChange={(event) => updatePrimaryUploadConfig({ source: event.target.value as UploadConfigSource })}
                >
                  {uploadConfigSourceOptions.map((source) => (
                    <option key={source.key} value={source.key}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <p className="upload-config-label">Multiple Branch?</p>
                <select
                  value={primaryUploadConfigRow?.has_multiple_branches || 'No'}
                  onChange={(event) => updatePrimaryUploadConfig({ has_multiple_branches: event.target.value as UploadConfigMultiBranch })}
                  disabled={!isUploadConfigTallyMode}
                >
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                </select>
              </div>
              <div>
                <p className="upload-config-label">Branch Setup</p>
                <select
                  value={primaryUploadConfigRow?.tally_branch_mode || ''}
                  onChange={(event) => updatePrimaryUploadConfig({ tally_branch_mode: event.target.value as UploadConfigBranchMode })}
                  disabled={!isUploadConfigTallyMode || (primaryUploadConfigRow?.has_multiple_branches || 'No') !== 'Yes'}
                >
                  <option value="">Select mode</option>
                  {uploadConfigBranchModeOptions.map((mode) => (
                    <option key={mode.key} value={mode.key}>
                      {mode.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {isUploadConfigTallyMode && !isUploadConfigPerBranchMode ? (
              <div className="upload-config-tally-name">
                <p className="upload-config-label">Tally Name</p>
                <input
                  value={primaryUploadConfigRow?.tally_name || ''}
                  onChange={(event) => updatePrimaryUploadConfigTallyName(event.target.value)}
                  placeholder="Tally Name"
                />
              </div>
            ) : null}

            {canAddUploadConfigRow ? (
              <div className="upload-config-row-actions">
                <button type="button" onClick={addUploadConfigRow} className="upload-config-add-btn">
                  Add Row
                </button>
              </div>
            ) : null}

            {isUploadConfigPerBranchMode ? (
              <div className="upload-config-table-wrap">
                <table className="upload-config-table">
                  <thead>
                    <tr>
                      <th>Branch Name</th>
                      <th>Tally Name</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uploadConfigRows.map((row) => {
                      const rowDisabled = row.status === 'deleted' || !row.is_editing;
                      return (
                        <tr key={row.local_id} className={row.status === 'deleted' ? 'is-deleted' : ''}>
                          <td>
                            <input
                              value={row.branch_name}
                              onChange={(event) => updateUploadConfigRow(row.local_id, { branch_name: event.target.value })}
                              placeholder="Branch Name"
                              disabled={rowDisabled}
                            />
                          </td>
                          <td>
                            <input
                              value={row.tally_name}
                              onChange={(event) => updateUploadConfigRow(row.local_id, { tally_name: event.target.value })}
                              placeholder="Tally Name"
                              disabled={rowDisabled}
                            />
                          </td>
                          <td>
                            <select
                              value={row.status === 'deleted' ? 'inactive' : row.status}
                              onChange={(event) => updateUploadConfigRow(row.local_id, { status: event.target.value as 'active' | 'inactive' })}
                              disabled={rowDisabled}
                            >
                              <option value="active">active</option>
                              <option value="inactive">inactive</option>
                            </select>
                          </td>
                          <td>
                            <div className="upload-config-table-actions">
                              {row.status === 'deleted' ? (
                                <>
                                  <span>Deleted</span>
                                  <button type="button" onClick={() => toggleUploadConfigRowDelete(row.local_id)} className="upload-config-undo-btn">
                                    Undo Delete
                                  </button>
                                </>
                              ) : row.is_editing ? (
                                <>
                                  <button type="button" onClick={() => commitUploadConfigRowEdit(row.local_id)} className="upload-config-done-btn">
                                    Done
                                  </button>
                                  <button type="button" onClick={() => cancelUploadConfigRowEdit(row.local_id)} className="upload-config-cancel-btn">
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button type="button" onClick={() => startUploadConfigRowEdit(row.local_id)} className="upload-config-edit-btn">
                                    Edit
                                  </button>
                                  <button type="button" onClick={() => toggleUploadConfigRowDelete(row.local_id)} className="upload-config-delete-btn">
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {!uploadConfigRows.length ? (
                      <tr>
                        <td colSpan={4} className="upload-config-empty-cell">
                          No rows found. Click Add Row to create branch-wise tally mapping.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </Card>
      </div>

      <div className="profile-section-grid">
        <div className="profile-card-shell profile-entity-card">
          <Card title="Entity Profile">
            <div className="profile-form-row profile-entity-row">
              <label className="portal-field">
                <span>Entity Name</span>
                <input value={entityDraft.name} disabled={entityFieldsDisabled} onChange={(event) => setEntityDraft((current) => ({ ...current, name: event.target.value }))} />
              </label>
              <label className="portal-field">
                <span>PAN</span>
                <input value={entityDraft.pan} disabled={entityFieldsDisabled} onChange={(event) => setEntityDraft((current) => ({ ...current, pan: event.target.value.toUpperCase() }))} />
              </label>
              <div className="portal-badge-row profile-chip-row">
                <Badge label={selectedClient ? 'Mapped' : 'Needs Mapping'} kind={selectedClient ? 'ok' : 'warn'} />
                <Badge label={`FY: ${activeYear?.financialYear || currentFinancialYear()}`} kind="info" />
              </div>
              <div className="profile-action-row">
                <button className="btn-secondary" onClick={() => setEntityEditing(true)} disabled={entitySaving}>Edit</button>
                <button className="btn-primary" onClick={saveEntityProfile} disabled={entitySaving}>{entitySaving ? 'Saving...' : 'Save'}</button>
                <button className="btn-secondary" onClick={reload} disabled={entitySaving}>Load</button>
              </div>
            </div>
          </Card>
        </div>

        <div className="profile-card-shell profile-customer-card">
          <Card title="Customer Profile">
            <div className="profile-form-row profile-customer-form">
              <label className="portal-field">
                <span>Customer Name *</span>
                <input required value={customerDraft.customer_name} onChange={(event) => setCustomerDraft((current) => ({ ...current, customer_name: event.target.value }))} />
              </label>
              <label className="portal-field">
                <span>PAN *</span>
                <input required value={customerDraft.pan} onChange={(event) => setCustomerDraft((current) => ({ ...current, pan: event.target.value.toUpperCase() }))} />
              </label>
              <label className="portal-field">
                <span>TAN *</span>
                <input required value={customerDraft.tan} onChange={(event) => setCustomerDraft((current) => ({ ...current, tan: event.target.value.toUpperCase() }))} />
              </label>
              <label className="portal-field">
                <span>Ledgers</span>
                <input value={customerDraft.ledgers} onChange={(event) => setCustomerDraft((current) => ({ ...current, ledgers: event.target.value }))} />
              </label>
              <div className="profile-action-row profile-customer-actions">
                <button className="btn-secondary" onClick={addCustomerRow}>Add Customer</button>
                <button className="btn-secondary" onClick={() => void loadCustomerRows()} disabled={customerLoading}>{customerLoading ? 'Loading...' : 'Load'}</button>
                <button className="btn-primary" onClick={openSaveSummary} disabled={customerSaving}>Review & Save</button>
                <button className="btn-secondary" onClick={downloadCustomerTemplate}>Download Template</button>
                <input ref={uploadInputRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={(event) => void uploadCustomerTemplate(event.target.files?.[0] || null)} />
                <button className="btn-secondary" onClick={() => uploadInputRef.current?.click()}>Upload Excel</button>
              </div>
            </div>

            <div className="portal-badge-row profile-chip-row">
              <Badge label={`Rows: ${customerRows.filter((row) => !row.marked_deleted).length}`} kind="info" />
              <Badge label={`Unsaved: ${summaryItems.filter((item) => item.saveable).length}`} kind="warn" />
              {uploadPreview ? <Badge label={`Upload valid: ${uploadPreview.valid_rows || 0}/${uploadPreview.total_rows || 0}`} kind="ok" /> : null}
            </div>

            <div className="profile-customer-filter-meta">
              <span>Showing {filteredCustomerRows.length} of {customerRows.length} rows</span>
              {Object.values(customerColumnFilters).some((values) => values?.length) ? <span>Column filters active</span> : null}
              {customerColumnSort ? <span>Sorted by {CUSTOMER_PROFILE_FILTER_COLUMNS.find((column) => column.key === customerColumnSort.column)?.label || customerColumnSort.column}</span> : null}
              <button
                type="button"
                onClick={clearAllCustomerColumnFilters}
                disabled={!Object.values(customerColumnFilters).some((values) => values?.length) && !customerColumnSort}
              >
                Clear Filters
              </button>
            </div>

            <div className="table-wrap table-scroll profile-table-wrap">
              <table className="profile-table">
                <thead>
                  <tr>
                    {CUSTOMER_PROFILE_FILTER_COLUMNS.map((column) => {
                      const filtered = Boolean(customerColumnFilters[column.key]?.length);
                      const sortDir = customerColumnSort?.column === column.key ? customerColumnSort.dir : null;
                      return (
                        <th key={column.key}>
                          <button
                            type="button"
                            className={`dd-filter-header profile-filter-header ${filtered || sortDir ? 'active' : ''}`}
                            onClick={(event) => openCustomerFilterPopup(column, event.currentTarget)}
                          >
                            <span>{column.label}</span>
                            <FilterHeaderIcon active={filtered} sortDir={sortDir} />
                          </button>
                        </th>
                      );
                    })}
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCustomerRows.map((row) => {
                    const isEditing = Boolean(rowEditing[row.local_id]) && !row.marked_deleted;
                    const draft = rowDrafts[row.local_id] || normalizeCustomerProfileDraft(row);
                    const status = rowStatusMap[row.local_id] || 'Saved';
                    return (
                      <tr key={row.local_id} className={status === 'Invalid' || status === 'Duplicate' ? 'row-error' : ''}>
                        <td>
                          {isEditing
                            ? <input value={draft.customer_name} onChange={(event) => setRowDrafts((current) => ({ ...current, [row.local_id]: { ...draft, customer_name: event.target.value } }))} />
                            : row.customer_name}
                        </td>
                        <td>
                          {isEditing
                            ? <input value={draft.pan} onChange={(event) => setRowDrafts((current) => ({ ...current, [row.local_id]: { ...draft, pan: event.target.value.toUpperCase() } }))} />
                            : row.pan}
                        </td>
                        <td>
                          {isEditing
                            ? <input value={draft.tan} onChange={(event) => setRowDrafts((current) => ({ ...current, [row.local_id]: { ...draft, tan: event.target.value.toUpperCase() } }))} />
                            : row.tan || '-'}
                        </td>
                        <td>
                          {isEditing
                            ? <input value={draft.ledgers} onChange={(event) => setRowDrafts((current) => ({ ...current, [row.local_id]: { ...draft, ledgers: event.target.value } }))} />
                            : row.ledgers || '-'}
                        </td>
                        <td><Badge label={status} kind={status === 'Saved' ? 'ok' : status === 'Invalid' || status === 'Deleted' ? 'risk' : 'warn'} /></td>
                        <td>
                          <div className="quick-row profile-table-actions">
                            {isEditing ? (
                              <>
                                <button className="btn-primary" onClick={() => commitRowEdit(row)}>Apply</button>
                                <button className="btn-secondary" onClick={() => cancelRowEdit(row)}>Cancel</button>
                              </>
                            ) : (
                              <>
                                <button className="btn-secondary" onClick={() => startRowEdit(row)} disabled={row.marked_deleted}>Edit</button>
                                <button className="btn-warning" onClick={() => toggleDeleteRow(row)}>{row.marked_deleted ? 'Undo' : 'Delete'}</button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!filteredCustomerRows.length ? (
                    <tr><td colSpan={6} className="profile-empty-cell">No customer rows match current filters.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {customerFilterPopup.open && typeof document !== 'undefined' ? createPortal((
              <div
                ref={customerFilterPopupRef}
                className="dd-filter-popup profile-filter-popup"
                style={{ top: customerFilterPopup.top, left: customerFilterPopup.left, width: customerFilterPopup.width, maxHeight: customerFilterPopup.maxHeight }}
                onClick={(event) => event.stopPropagation()}
              >
                  <div className="dd-filter-popup-head">
                    <strong>{customerFilterPopup.label}</strong>
                    <button type="button" onClick={() => setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP)}>Close</button>
                  </div>
                  <div className="dd-filter-sort-row">
                    <button type="button" onClick={() => setCustomerColumnSort({ column: customerFilterPopup.column, dir: 'asc' })}>Sort A to Z</button>
                    <button type="button" onClick={() => setCustomerColumnSort({ column: customerFilterPopup.column, dir: 'desc' })}>Sort Z to A</button>
                  </div>
                  <input
                    ref={customerFilterSearchRef}
                    className="dd-filter-popup-search"
                    value={customerFilterSearch}
                    onChange={(event) => setCustomerFilterSearch(event.target.value)}
                    placeholder="Search values"
                  />
                  <div className="dd-filter-option-list">
                    <label className="dd-filter-option">
                      <input
                        type="checkbox"
                        checked={customerFilterPopupOptions.length > 0 && customerFilterPopupOptions.every((value) => customerFilterSelection.includes(value))}
                        onChange={(event) => {
                          if (event.target.checked) {
                            setCustomerFilterSelection(Array.from(new Set([...customerFilterSelection, ...customerFilterPopupOptions])));
                          } else {
                            setCustomerFilterSelection((current) => current.filter((value) => !customerFilterPopupOptions.includes(value)));
                          }
                        }}
                      />
                      <span>(Select All)</span>
                    </label>
                    {customerFilterPopupOptions.length === 0 ? <p className="dd-filter-empty">No values found.</p> : null}
                    {customerFilterPopupOptions.map((value) => (
                      <label key={value} className="dd-filter-option">
                        <input
                          type="checkbox"
                          checked={customerFilterSelection.includes(value)}
                          onChange={(event) => {
                            setCustomerFilterSelection((current) => (
                              event.target.checked
                                ? Array.from(new Set([...current, value]))
                                : current.filter((item) => item !== value)
                            ));
                          }}
                        />
                        <span title={value}>{value}</span>
                      </label>
                    ))}
                  </div>
                  <div className="dd-filter-status">
                    {customerColumnFilters[customerFilterPopup.column]?.length
                      ? `Active filter values: ${customerColumnFilters[customerFilterPopup.column].length}`
                      : 'No active filter on this column.'}
                  </div>
                  <div className="dd-filter-actions">
                    <button type="button" className="dd-filter-clear" onClick={clearCustomerFilterSelection}>Clear Filter</button>
                    <div>
                      <button type="button" onClick={() => setCustomerFilterPopup(DEFAULT_DATA_DOCK_FILTER_POPUP)}>Cancel</button>
                      <button type="button" className="dd-filter-apply" onClick={applyCustomerFilterSelection}>Apply</button>
                    </div>
                  </div>
              </div>
            ), document.body) : null}
          </Card>
        </div>
      </div>

      {showSummary ? (
        <div className="profile-card-shell profile-summary-card">
          <Card title="Save Summary">
            <div className="portal-badge-row profile-chip-row">
              {(Object.keys(CUSTOMER_SUMMARY_META) as CustomerProfileSummaryCategory[]).map((category) => (
                <Badge key={category} label={`${CUSTOMER_SUMMARY_META[category].label}: ${summaryCounts[category]}`} kind={CUSTOMER_SUMMARY_META[category].kind} />
              ))}
            </div>
            <div className="profile-summary-toolbar">
              <select value={summaryFilter} onChange={(event) => setSummaryFilter(event.target.value as any)}>
                <option value="all">All Summary Rows</option>
                {(Object.keys(CUSTOMER_SUMMARY_META) as CustomerProfileSummaryCategory[]).map((category) => (
                  <option key={category} value={category}>{CUSTOMER_SUMMARY_META[category].label}</option>
                ))}
              </select>
              <div className="quick-row profile-action-row">
                <Badge label={`Selected: ${selectedSummaryCount}`} kind="info" />
                <button className="btn-secondary" onClick={() => setShowSummary(false)}>Cancel</button>
                <button className="btn-primary" disabled={customerSaving || selectedSummaryCount < 1} onClick={confirmSaveSummary}>
                  {customerSaving ? 'Saving...' : 'Confirm Save'}
                </button>
              </div>
            </div>
            <div className="table-wrap table-scroll profile-table-wrap">
              <table className="profile-table">
                <thead>
                  <tr>
                    <th>Select</th>
                    <th>Category</th>
                    <th>Customer Name</th>
                    <th>PAN</th>
                    <th>TAN</th>
                    <th>Ledgers</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSummaryItems.map((item) => (
                    <tr key={item.local_id} className={!item.saveable ? 'row-error' : ''}>
                      <td><input type="checkbox" checked={Boolean(summarySelection[item.local_id])} disabled={!item.saveable} onChange={(event) => setSummarySelection((current) => ({ ...current, [item.local_id]: event.target.checked }))} /></td>
                      <td><Badge label={CUSTOMER_SUMMARY_META[item.category].label} kind={CUSTOMER_SUMMARY_META[item.category].kind} /></td>
                      <td>{item.row.customer_name || '-'}</td>
                      <td>{item.row.pan || '-'}</td>
                      <td>{item.row.tan || '-'}</td>
                      <td>{item.row.ledgers || '-'}</td>
                      <td>
                        {item.modifiedFields.length ? item.modifiedFields.map((field) => `${field.field}: ${field.oldValue} -> ${field.newValue}`).join(' | ')
                          : item.duplicateReason || item.validationErrors.join(', ') || item.rowStatus}
                      </td>
                    </tr>
                  ))}
                  {!visibleSummaryItems.length ? (
                    <tr><td colSpan={7} className="profile-empty-cell">No save summary rows for selected filter.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

export function TaxHubDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [entity, setEntity] = useState(getEntityContext);
  const entitySignature = useMemo(() => [entity.id || '', entity.name || '', entity.pan || ''].join('|'), [entity.id, entity.name, entity.pan]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setError('');
        setData(null);
        const query = entity.id ? `?entity_id=${encodeURIComponent(String(entity.id))}` : '';
        const next = await apiGet<Dashboard>(`/dashboard${query}`);
        if (!cancelled) setData(next);
      } catch {
        if (!cancelled) setError('Unable to load dashboard. Start compliance_26AS backend at :3310.');
      }
    })();
    return () => { cancelled = true; };
  }, [entity.id, entitySignature]);

  useEffect(() => {
    let lastSignature = entitySignature;
    function syncEntityContext() {
      const next = getEntityContext();
      const nextSignature = [next.id || '', next.name || '', next.pan || ''].join('|');
      if (nextSignature === lastSignature) return;
      lastSignature = nextSignature;
      setEntity(next);
    }
    function onStorage(event: StorageEvent) {
      if (event.key && ![...ENTITY_ID_STORAGE_KEYS, ...ENTITY_NAME_STORAGE_KEYS, ...ENTITY_PAN_STORAGE_KEYS].includes(event.key)) return;
      syncEntityContext();
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(SELECTED_COMPANY_EVENT, syncEntityContext as EventListener);
    window.addEventListener('taxlens-entity-changed', syncEntityContext as EventListener);
    const interval = window.setInterval(syncEntityContext, 1000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SELECTED_COMPANY_EVENT, syncEntityContext as EventListener);
      window.removeEventListener('taxlens-entity-changed', syncEntityContext as EventListener);
      window.clearInterval(interval);
    };
  }, [entitySignature]);

  if (error) return <Card title="Tax Hub"><p>{error}</p></Card>;
  if (!data) return <Card title="Tax Hub"><p>Loading...</p></Card>;
  const items = [
    ['Selected Entity', entity.name || 'Not Selected'], ['Pending 26AS', data.clientsPending26AS], ['Pending Books', data.clientsPendingBooks], ['In Progress', data.reconciliationInProgress],
    ['Completed', data.completed], ['High Risk', data.highRiskMismatches], ['26AS TDS', fmt(data.total26AS)], ['Books TDS', fmt(data.totalBooks)]
  ];
  return (
    <div className="panel">
      <div className="grid">{items.map(([k, v]) => <Card key={String(k)} title={String(k)} value={String(v)} tone="mint" />)}</div>
      <Card title="Recent Activity"><GridTable columns={['Event', 'Entity', 'At']} rows={data.recentActivity.slice(0, 10).map((x) => ({ Event: x.action, Entity: x.entityName, At: formatDisplayDateTime(x.createdAt) }))} /></Card>
    </div>
  );
}

export function ClientVaultList() {
  const { clients, years, reload } = useClientsYears();
  const entity = getEntityContext();

  const rows = clients.map((c) => {
    const y = years.filter((x) => x.clientId === c.id).slice(-1)[0];
    return { PAN: c.pan, Client: c.name, Entity: c.entityType, FY: y?.financialYear || '-', AY: y?.assessmentYear || '-', Status: y?.status || c.status };
  });

  return (
    <div className="panel">
      <Card title="Entity Sync">
        <p>26AS uses the global top-bar selected entity.</p>
        <p><strong>Current Entity:</strong> {entity.name || 'No entity selected'}</p>
        <button onClick={reload}>Refresh Entity Sync</button>
      </Card>
      <Card title="Entity Mapping"><GridTable columns={['PAN', 'Client', 'Entity', 'FY', 'AY', 'Status']} rows={rows} /></Card>
    </div>
  );
}

export function PortalSync() {
  const { clients, years } = useClientsYears();
  const [clientId, setClientId] = useState('');
  const [clientYearId, setClientYearId] = useState('');
  const [financialYear, setFinancialYear] = useState(currentFinancialYear());
  const [portalType, setPortalType] = useState<'TRACES' | 'IT_PORTAL'>('TRACES');
  const [pan, setPan] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [saveCredentials, setSaveCredentials] = useState(false);
  const [otp, setOtp] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [session, setSession] = useState<any>(null);
  const [automationRun, setAutomationRun] = useState<any>(null);
  const [history, setHistory] = useState<{ sessions: any[]; history: any[]; audit: any[] }>({ sessions: [], history: [], audit: [] });
  const [records, setRecords] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState('');
  const [filterTan, setFilterTan] = useState('');
  const [filterSection, setFilterSection] = useState('');
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceFile, setSourceFile] = useState<any>(null);
  const fyOptions = Array.from(new Set([
    ...buildFinancialYearOptions(20),
    ...years.filter((y) => y.clientId === clientId).map((y) => y.financialYear)
  ]));

  useEffect(() => {
    if (!clients.length) {
      setClientId('');
      return;
    }
    setClientId((current) => (clients.some((client) => client.id === current) ? current : clients[0].id));
  }, [clients]);

  useEffect(() => {
    const y = years.find((x) => x.clientId === clientId && x.financialYear === financialYear) || years.find((x) => x.clientId === clientId);
    if (y) {
      setClientYearId(y.id);
      setFinancialYear(y.financialYear);
    }
  }, [clientId, years]);
  useEffect(() => {
    const c = clients.find((x) => x.id === clientId);
    if (c) setPan(c.pan || '');
  }, [clientId, clients]);

  const selectedClient = clients.find((x) => x.id === clientId);
  const selectedYear = years.find((x) => x.id === clientYearId);
  const assessmentYear = assessmentYearFromFinancialYear(financialYear);

  async function ensureClientYearForSelectedFY() {
    if (!clientId) return '';
    const existing = years.find((y) => y.clientId === clientId && y.financialYear === financialYear);
    if (existing) return existing.id;
    const created = await apiPost<ClientYear>('/years', {
      clientId,
      financialYear,
      assessmentYear: assessmentYearFromFinancialYear(financialYear),
      status: 'Not Started'
    });
    setClientYearId(created.id);
    return created.id;
  }

  async function loadHistoryAndPreview(nextPage = page) {
    const [h, p] = await Promise.all([
      apiGet<{ sessions: any[]; history: any[]; audit: any[] }>('/portal/form26as/history'),
      apiGet<{ rows: any[]; total: number }>(`/portal/form26as/preview?page=${nextPage}&pageSize=${pageSize}&sortBy=${encodeURIComponent(sortBy)}&sortOrder=${sortOrder}&search=${encodeURIComponent(search)}&financial_year=${encodeURIComponent(financialYear)}&entity_id=${encodeURIComponent(String(getEntityContext().id || ''))}&tan=${encodeURIComponent(filterTan)}&section_code=${encodeURIComponent(filterSection)}`)
    ]);
    setHistory(h);
    setRecords(p.rows);
    setTotal(p.total);
  }
  useEffect(() => {
    loadHistoryAndPreview().catch(() => setStateMsg('Unable to load portal sync history.'));
  }, [page, pageSize, sortBy, sortOrder]);

  async function startSync() {
    if (!selectedClient) {
      setStateMsg('Select entity first.');
      return;
    }
    if (!PAN_RE.test(pan.trim().toUpperCase())) {
      setStateMsg('Enter a valid PAN before starting sync.');
      return;
    }
    if (!consent) {
      setStateMsg('Consent is required before login.');
      return;
    }
    setBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const started = await apiPost<any>('/portal/form26as/sync/start', {
        entity_id: getEntityContext().id || selectedClient.id,
        entity_name: selectedClient.name,
        client_id: selectedClient.id,
        pan: pan.toUpperCase(),
        financial_year: financialYear,
        portal_type: portalType,
        password,
        save_credentials: saveCredentials
      });
      setSession(started);
      let run: any = null;
      try {
        run = await apiPost<any>('/portal/form26as/automation/start', {
          session_id: started.id,
          portal_type: portalType,
          pan: pan.toUpperCase(),
          password,
          financial_year: financialYear,
          assessment_year: assessmentYear
        });
        setAutomationRun(run);
      } catch (automationError) {
        setAutomationRun(null);
        setStateMsg(`Sync started. Automation launch failed: ${toErrorMessage(automationError)}. You can continue via OTP/CAPTCHA/manual upload fallback.`);
      }
      if (ensuredClientYearId) setClientYearId(ensuredClientYearId);
      if (run) setStateMsg(`Sync started. Automation status: ${run.status}.`);
      await loadHistoryAndPreview(1);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function syncStep(step: 'login' | 'otp' | 'captcha' | 'download') {
    if (!session) return;
    setBusy(true);
    try {
      if (step === 'otp' && automationRun?.id) {
        const nextRun = await apiPost<any>(`/portal/form26as/automation/${automationRun.id}/otp`, { otp });
        setAutomationRun(nextRun);
        setStateMsg(`Automation status: ${nextRun.status}`);
      } else if (step === 'captcha' && automationRun?.id) {
        const nextRun = await apiPost<any>(`/portal/form26as/automation/${automationRun.id}/captcha`, { captcha });
        setAutomationRun(nextRun);
        setStateMsg(`Automation status: ${nextRun.status}`);
      } else {
        const next = await apiPost<any>(`/portal/form26as/sync/${session.id}/step`, { step, otp, captcha });
        setSession(next);
        setStateMsg(`Sync status: ${next.status}`);
      }
      await loadHistoryAndPreview();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function uploadFallback(file: File | null) {
    if (!file || !session) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('source_type', 'Manual Upload');
      const response = await fetch(moduleApiUrl(`/portal/form26as/upload/${session.id}`), { method: 'POST', body: form });
      const parsed = await response.json();
      if (!response.ok) throw new Error(parsed?.error || 'Manual upload failed');
      setStateMsg(`Parsed ${parsed.parsedRows.length} rows from manual upload.`);
      await loadHistoryAndPreview(1);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveBatch() {
    if (!session?.sync_batch_id) return;
    setBusy(true);
    try {
      const result = await apiPost<any>('/portal/form26as/save', { sync_batch_id: session.sync_batch_id });
      setStateMsg(`Saved ${result.recordsSaved} records.`);
      await loadHistoryAndPreview();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function download(format: 'pdf' | 'xlsx') {
    if (!session?.sync_batch_id) return;
    const resp = await fetch(moduleApiUrl(`/portal/form26as/download/${session.sync_batch_id}/${format}`));
    if (!resp.ok) {
      const msg = await resp.text();
      setStateMsg(msg || 'Download failed.');
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'pdf' ? `26AS_${financialYear}_${selectedClient?.name || 'ENTITY'}.pdf` : `26AS_${financialYear}_${selectedClient?.name || 'ENTITY'}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setStateMsg(`Downloaded ${format.toUpperCase()} and saved to document history.`);
  }

  async function loadSourceFile() {
    if (!session?.sync_batch_id) return;
    try {
      const file = await apiGet<any>(`/portal/form26as/source-file/${session.sync_batch_id}`);
      setSourceFile(file);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function retrySync() {
    if (!session) return;
    const retried = await apiPost<any>(`/portal/form26as/retry/${session.id}`, { error_message: 'Retry requested by user' });
    setSession(retried);
    setStateMsg('Retry status marked. Continue with login/download steps.');
    await loadHistoryAndPreview();
  }

  async function refreshAutomationStatus() {
    if (!automationRun?.id) return;
    try {
      const s = await apiGet<any>(`/portal/form26as/automation/${automationRun.id}/status`);
      setAutomationRun(s);
      if (s.status === 'Failed') {
        const debugHint = s.debugPath ? ` Debug: ${s.debugPath}` : '';
        setStateMsg(`Automation failed: ${s.error || s.message || 'Unknown error'}.${debugHint} Use Retry Sync or manual upload fallback.`);
      }
      if (String(s?.error || '').toLowerCase().includes('permission denied')) {
        setStateMsg('TRACES blocked direct access (Permission Denied). System switched to fallback path. If still blocked, use Retry Sync or manual upload.');
      }
      if (s.status === 'Preview Ready') {
        setStateMsg(s.message || 'Automation completed and preview is ready.');
        await loadHistoryAndPreview(1);
      }
    } catch {
      // no-op
    }
  }
  useEffect(() => {
    if (!automationRun?.id) return;
    const id = window.setInterval(() => { refreshAutomationStatus(); }, 4000);
    return () => window.clearInterval(id);
  }, [automationRun?.id]);

  async function deleteStoredCredential() {
    if (!session) return;
    await apiDelete(`/portal/form26as/credentials/${session.id}`);
    setStateMsg('Stored credentials deleted.');
  }

  return (
    <div className="panel portal-sync-screen">
      <div className="portal-sync-hero">
        <div className="portal-sync-hero-orb" />
        <h3>Portal Sync Workspace</h3>
        <p>Securely sync Form 26AS, parse records, preview data, and save batches with full auditability.</p>
      </div>
      <Card title="Portal Sync - Simple 26AS Reconciliation">
        <div className="portal-sync-grid">
          <div className="portal-field">
            <label>Entity</label>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
          <div className="portal-field">
            <label>Financial Year</label>
            <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>{fyOptions.map((fy) => <option key={fy} value={fy}>{fy}</option>)}</select>
          </div>
          <div className="portal-field">
            <label>Assessment Year</label>
            <input value={assessmentYear} readOnly />
          </div>
          <div className="portal-field">
            <label>Portal Selection</label>
            <select value={portalType} onChange={(e) => setPortalType(e.target.value as any)}>
            <option value="TRACES">TRACES Portal</option>
            <option value="IT_PORTAL">Income Tax Portal</option>
            </select>
          </div>
          <div className="portal-field">
            <label>PAN / User ID</label>
            <input placeholder="PAN/User ID" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} />
          </div>
          <div className="portal-field">
            <label>Password</label>
            <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <label className="portal-check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Consent before login</label>
          <label className="portal-check"><input type="checkbox" checked={saveCredentials} onChange={(e) => setSaveCredentials(e.target.checked)} /> Save credentials encrypted</label>
        </div>
        <div className="portal-actions-row">
          <button className="btn-primary" onClick={startSync} disabled={busy}>Start Sync</button>
          <button className="btn-secondary" onClick={deleteStoredCredential} disabled={!session}>Delete Stored Credential</button>
        </div>
        <div className="portal-auth-block">
          <div className="portal-field"><label>OTP</label><input placeholder="OTP" value={otp} onChange={(e) => setOtp(e.target.value)} /></div>
          <div className="portal-field"><label>CAPTCHA</label><input placeholder="CAPTCHA" value={captcha} onChange={(e) => setCaptcha(e.target.value)} /></div>
          <div className="portal-actions-row">
            <button className="btn-secondary" onClick={() => syncStep('login')} disabled={!session || busy}>Login</button>
            <button className="btn-secondary" onClick={() => syncStep('otp')} disabled={!session || busy}>Submit OTP</button>
            <button className="btn-secondary" onClick={() => syncStep('captcha')} disabled={!session || busy}>Submit CAPTCHA</button>
            <button className="btn-primary" onClick={() => syncStep('download')} disabled={!session || busy}>Download & Parse</button>
          </div>
          <div className="portal-actions-row">
            <div className="portal-file"><input type="file" onChange={(e) => uploadFallback(e.target.files?.[0] || null)} /></div>
            <button className="btn-warning" onClick={retrySync} disabled={!session}>Retry Sync</button>
          </div>
        </div>
        <p className="portal-message">{stateMsg}</p>
        <div className="portal-badge-row">
          <Badge label={`Portal URL: ${portalType === 'TRACES' ? 'https://www.tdscpc.gov.in' : 'https://www.incometax.gov.in/iec/foportal/'}`} kind="info" />
          <Badge label={`Current Status: ${session?.status || 'Not Started'}`} kind={session?.status === 'Failed' ? 'risk' : 'info'} />
          <Badge label={`Automation: ${automationRun?.status || 'Not Started'}`} kind={automationRun?.status === 'Failed' ? 'risk' : 'info'} />
          {automationRun?.debugPath ? <Badge label={`Debug saved`} kind="warn" /> : null}
        </div>
      </Card>

      <Card title="Parsed 26AS Table">
        <div className="portal-filters-grid">
          <input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
          <input placeholder="Filter TAN" value={filterTan} onChange={(e) => setFilterTan(e.target.value)} />
          <input placeholder="Filter Section" value={filterSection} onChange={(e) => setFilterSection(e.target.value)} />
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="createdAt">Created</option><option value="entity_name">Entity Name</option><option value="tan">TAN</option><option value="amount_paid_or_credited">Amount</option>
          </select>
          <select value={sortOrder} onChange={(e) => setSortOrder(e.target.value as any)}><option value="desc">Desc</option><option value="asc">Asc</option></select>
          <button className="btn-primary" onClick={() => loadHistoryAndPreview(1)}>Apply</button>
        </div>
        <GridTable columns={['Entity Name', 'PAN', 'Financial Year', 'Assessment Year', 'TAN', 'Deductor Name', 'Section', 'Transaction Date', 'Booking Date', 'Amount Paid/Credited', 'TDS Deducted', 'TDS Deposited', 'Quarter', 'Source', 'Status', 'Remarks']} rows={records.map((r) => ({ 'Entity Name': r.entity_name, PAN: r.pan, 'Financial Year': r.financial_year, 'Assessment Year': r.assessment_year, TAN: r.tan, 'Deductor Name': r.deductor_name, Section: r.section_code, 'Transaction Date': r.transaction_date, 'Booking Date': r.booking_date, 'Amount Paid/Credited': r.amount_paid_or_credited, 'TDS Deducted': r.tds_deducted, 'TDS Deposited': r.tds_deposited, Quarter: r.quarter, Source: r.source_type, Status: r.status, Remarks: r.remarks }))} />
        <div className="portal-table-actions">
          <button className="btn-secondary" onClick={() => setPage(Math.max(1, page - 1))}>Prev</button>
          <span className="portal-page-text">Page {page} | Total {total}</span>
          <button className="btn-secondary" onClick={() => setPage(page + 1)}>Next</button>
          <select value={String(pageSize)} onChange={(e) => setPageSize(Number(e.target.value))}><option value="10">10</option><option value="20">20</option><option value="50">50</option></select>
          <button className="btn-secondary" onClick={loadSourceFile}>View Source File</button>
          <button className="btn-primary" onClick={saveBatch}>Save</button>
          <button className="btn-secondary" onClick={() => download('pdf')}>Download PDF</button>
          <button className="btn-secondary" onClick={() => download('xlsx')}>Download Excel</button>
        </div>
        {sourceFile ? <p className="portal-source-note">Source: {sourceFile.source_file_name} ({sourceFile.source_type})</p> : null}
      </Card>

      <Card title="Sync History">
        <GridTable columns={['Sync Date/Time', 'Status', 'Error Message', 'File Name', 'Record Count']} rows={history.history.slice(-25).reverse().map((x) => ({ 'Sync Date/Time': formatDisplayDateTime(x.sync_date_time), Status: x.status, 'Error Message': x.error_message || '-', 'File Name': x.file_name || '-', 'Record Count': x.record_count || 0 }))} />
      </Card>
    </div>
  );
}

export function DataDockUpload() {
  const { clients, years } = useClientsYears();
  const [clientId, setClientId] = useState('');
  const [financialYear, setFinancialYear] = useState(currentFinancialYear());
  const [clientYearId, setClientYearId] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [pickedFiles, setPickedFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [booksFiles, setBooksFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [password, setPassword] = useState('');
  const [requirePassword, setRequirePassword] = useState(false);
  const [importBatchId, setImportBatchId] = useState('');
  const [selectedFile, setSelectedFile] = useState('');
  const [candidates, setCandidates] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<any[]>([]);
  const [partsData, setPartsData] = useState<any[]>([]);
  const [partsSummary, setPartsSummary] = useState<any[]>([]);
  const [selectedPart, setSelectedPart] = useState('PART-I');
  const [uploadedReady, setUploadedReady] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const [headerReady, setHeaderReady] = useState(false);
  const [header, setHeader] = useState<any>({});
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState('');
  const [tanFilter, setTanFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [duplicateAction, setDuplicateAction] = useState('skip');
  const [busy, setBusy] = useState(false);
  const [loading26asPreview, setLoading26asPreview] = useState(false);
  const [booksBusy, setBooksBusy] = useState(false);
  const [loadingBooksPreview, setLoadingBooksPreview] = useState(false);
  const [booksPreviewRows, setBooksPreviewRows] = useState<any[]>([]);
  const [booksDraftIds, setBooksDraftIds] = useState<string[]>([]);
  const [booksPreviewSessionId, setBooksPreviewSessionId] = useState('');
  const [booksShowDecimals, setBooksShowDecimals] = useState<boolean>(() => getShowAmountDecimals());
  const [booksPreviewPageSize, setBooksPreviewPageSize] = useState(20);
  const [booksPreviewFilters, setBooksPreviewFilters] = useState<Record<string, string[]>>({});
  const [booksFilterPopup, setBooksFilterPopup] = useState<{ open: boolean; column: string; top: number; left: number }>({ open: false, column: '', top: 0, left: 0 });
  const [booksFilterPopupSearch, setBooksFilterPopupSearch] = useState('');
  const [booksFilterPopupSelection, setBooksFilterPopupSelection] = useState<string[]>([]);
  const [booksRowEditing, setBooksRowEditing] = useState<Record<string, boolean>>({});
  const [booksRowDrafts, setBooksRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [booksRowBaselines, setBooksRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [booksRowUndoSnapshots, setBooksRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [booksSummaryRows, setBooksSummaryRows] = useState<SaveBooksSummaryRow[]>([]);
  const [booksSummaryLoading, setBooksSummaryLoading] = useState(false);
  const [booksSummaryDuplicateMode, setBooksSummaryDuplicateMode] = useState<'overwrite' | 'append'>('overwrite');
  const [booksSavedRows, setBooksSavedRows] = useState<any[]>([]);
  const [booksSavedTotals, setBooksSavedTotals] = useState<any>({});
  const [booksEditId, setBooksEditId] = useState('');
  const [booksEditField, setBooksEditField] = useState('narration');
  const [booksEditValue, setBooksEditValue] = useState('');
  const [booksFilterFromDate, setBooksFilterFromDate] = useState('');
  const [booksFilterToDate, setBooksFilterToDate] = useState('');
  const [booksFilterPartyName, setBooksFilterPartyName] = useState('');
  const [booksFilterPan, setBooksFilterPan] = useState('');
  const [booksFilterInvoiceNo, setBooksFilterInvoiceNo] = useState('');
  const [booksFilterVoucherType, setBooksFilterVoucherType] = useState('');
  const [sortBy, setSortBy] = useState('part');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [form26asPreviewPageSize, setForm26asPreviewPageSize] = useState(12);
  const [booksPage, setBooksPage] = useState(1);
  const [booksSearch, setBooksSearch] = useState('');
  const [booksSortBy, setBooksSortBy] = useState('invoice_no');
  const [booksSortDir, setBooksSortDir] = useState<'asc' | 'desc'>('asc');
  const [form26asPreviewTableFilters, setForm26asPreviewTableFilters] = useState<Record<string, Record<string, string[]>>>({});
  const [form26asPreviewTableSorts, setForm26asPreviewTableSorts] = useState<Record<string, DataDockColumnSort | null>>({});
  const [show26asPreview, setShow26asPreview] = useState(true);
  const [showBooksWorkspace, setShowBooksWorkspace] = useState(true);
  const [activeDockSection, setActiveDockSection] = useState<'overview' | '26as' | 'books'>('overview');
  const [save26asPopupOpen, setSave26asPopupOpen] = useState(false);
  const [saveBooksPopupOpen, setSaveBooksPopupOpen] = useState(false);
  const [save26asSummarySearch, setSave26asSummarySearch] = useState('');
  const [save26asSummaryPartFilter, setSave26asSummaryPartFilter] = useState<string>('all');
  const [save26asSummarySortBy, setSave26asSummarySortBy] = useState<Save26asSummarySortBy>('part');
  const [save26asSummarySortDir, setSave26asSummarySortDir] = useState<SaveSummarySortDir>('asc');
  const [save26asSummaryPage, setSave26asSummaryPage] = useState(1);
  const [save26asSummaryPageSize, setSave26asSummaryPageSize] = useState(10);
  const [saveBooksSummarySearch, setSaveBooksSummarySearch] = useState('');
  const [saveBooksSummaryStatusFilter, setSaveBooksSummaryStatusFilter] = useState<'all' | 'valid' | 'invalid'>('all');
  const [saveBooksSummaryCategoryFilter, setSaveBooksSummaryCategoryFilter] = useState<'all' | BooksSaveSummaryCategory>('all');
  const [saveBooksSummarySortBy, setSaveBooksSummarySortBy] = useState<SaveBooksSummarySortBy>('row');
  const [saveBooksSummarySortDir, setSaveBooksSummarySortDir] = useState<SaveSummarySortDir>('asc');
  const [saveBooksSummaryPage, setSaveBooksSummaryPage] = useState(1);
  const [saveBooksSummaryPageSize, setSaveBooksSummaryPageSize] = useState(10);

  useEffect(() => {
    if (!clients.length) {
      setClientId('');
      return;
    }
    setClientId((current) => (clients.some((client) => client.id === current) ? current : clients[0].id));
  }, [clients]);

  useEffect(() => {
    if (!clientId) return;
    const entityYears = years
      .filter((year) => year.clientId === clientId)
      .sort((a, b) => Number(String(b.financialYear || '0').slice(0, 4)) - Number(String(a.financialYear || '0').slice(0, 4)));
    if (!entityYears.length) return;
    const hasSelected = entityYears.some((year) => year.financialYear === financialYear);
    if (!hasSelected) setFinancialYear(entityYears[0].financialYear);
  }, [clientId, years]);

  useEffect(() => {
    if (!clientId) {
      setClientYearId('');
      return;
    }
    const matchingYear = years.find((year) => year.clientId === clientId && year.financialYear === financialYear);
    setClientYearId(matchingYear?.id || '');
  }, [clientId, financialYear, years]);

  const clientYearRows = years.filter((year) => year.clientId === clientId);
  const fyOptions = Array.from(new Set([
    ...buildFinancialYearOptionsFrom(2020, 3),
    ...clientYearRows.map((year) => year.financialYear)
  ])).sort((left, right) => Number(String(left || '0').slice(0, 4)) - Number(String(right || '0').slice(0, 4)));

  const currentEntityContext = getEntityContext();
  const selectedClient = clients.find((client) => client.id === clientId);
  const selectedEntityName = selectedClient?.name || currentEntityContext.name || 'Not Selected';
  const assessmentYear = assessmentYearFromFinancialYear(financialYear);
  const headerFinancialYear = normalizeFinancialYear(String(header?.financial_year || ''));
  const headerAssessmentYear = normalizeFinancialYear(String(header?.assessment_year || ''));
  const saveFinancialYear = headerFinancialYear || normalizeFinancialYear(financialYear) || financialYear;
  const saveAssessmentYear = headerAssessmentYear || assessmentYearFromFinancialYear(saveFinancialYear);
  const isolatedTdsCompanyId = useMemo(
    () => buildIsolatedTdsCompanyId(currentEntityContext.id, clientId),
    [currentEntityContext.id, clientId]
  );
  const isolatedTdsCompanyName = `${selectedEntityName} (26AS Isolated)`;

  async function ensureClientYearForSelectedFY(
    scopeClientId = clientId,
    scopeFinancialYear = financialYear,
    scopeAssessmentYear = assessmentYearFromFinancialYear(scopeFinancialYear),
    syncClientYearState = true
  ) {
    if (!scopeClientId) throw new Error('Select entity first.');
    const normalizedScopeFinancialYear = normalizeFinancialYear(scopeFinancialYear || '');
    if (!normalizedScopeFinancialYear) throw new Error('Financial year is required.');
    const normalizedScopeAssessmentYear = normalizeFinancialYear(scopeAssessmentYear || '') || assessmentYearFromFinancialYear(normalizedScopeFinancialYear);
    const existing = years.find((year) => year.clientId === scopeClientId && year.financialYear === normalizedScopeFinancialYear);
    if (existing) {
      if (syncClientYearState) setClientYearId(existing.id);
      return existing.id;
    }
    const created = await apiPost<ClientYear>('/years', {
      clientId: scopeClientId,
      financialYear: normalizedScopeFinancialYear,
      assessmentYear: normalizedScopeAssessmentYear,
      status: 'Not Started'
    });
    if (syncClientYearState) setClientYearId(created.id);
    return created.id;
  }

  async function resolveClientIdFromSelectedEntity() {
    const inMemoryClientId = clientId || selectedClient?.id || clients[0]?.id || '';
    if (inMemoryClientId) return inMemoryClientId;

    const entity = getEntityContext();
    if (!entity.id) return '';
    const entityPan = normalizePanValue(entity.pan);
    const scopedEntityPan = PAN_RE.test(entityPan) ? entityPan : '';

    try {
      const allClients = await apiGet<Client[]>('/clients');
      let mappedClient = allClients.find((client: any) => String((client as any).externalEntityId || '') === String(entity.id));

      if (!mappedClient && entity.name) {
        mappedClient = allClients.find((client) => String(client.name || '').trim().toLowerCase() === String(entity.name || '').trim().toLowerCase());
      }
      if (!mappedClient && scopedEntityPan) {
        mappedClient = allClients.find((client) => normalizePanValue(client.pan) === scopedEntityPan);
      }

      if (!mappedClient) {
        mappedClient = await apiPost<Client>('/clients', {
          name: entity.name || `Selected Entity ${entity.id}`,
          pan: scopedEntityPan || '',
          entityType: 'Company',
          contactEmail: '',
          contactPhone: '',
          status: 'Not Started',
          externalEntityId: entity.id
        });
      } else if (String((mappedClient as any).externalEntityId || '') !== String(entity.id)) {
        try {
          mappedClient = await apiPatch<Client>(`/clients/${mappedClient.id}`, { externalEntityId: entity.id });
        } catch {
          mappedClient = { ...(mappedClient as any), externalEntityId: entity.id } as Client;
        }
      }
      if (mappedClient && scopedEntityPan && String(mappedClient.pan || '').trim().toUpperCase() !== scopedEntityPan) {
        try {
          mappedClient = await apiPatch<Client>(`/clients/${mappedClient.id}`, { pan: scopedEntityPan });
        } catch {
          mappedClient = { ...(mappedClient as any), pan: scopedEntityPan } as Client;
        }
      }

      if (mappedClient?.id) {
        setClientId(mappedClient.id);
        return mappedClient.id;
      }
    } catch {
      // Fall through and let caller show a scoped selection error.
    }

    return '';
  }

  function normalize26asPreviewRows(parsed: any) {
    const tdsRows = (parsed?.normalized?.tds || []).map((row: any) => ({
      ...row,
      part: 'PART-I',
      amount: Number(row.amount_paid_or_credited || 0),
      tax_value: Number(row.tds_deducted || 0),
      deposited: Number(row.tds_deposited || 0)
    }));
    const tcsRows = (parsed?.normalized?.tcs || []).map((row: any) => ({
      ...row,
      part: 'PART-VI',
      amount: Number(row.amount_paid_or_debited || 0),
      tax_value: Number(row.tax_collected || 0),
      deposited: Number(row.tcs_deposited || 0)
    }));
    const defaultRows = (parsed?.normalized?.defaults || []).map((row: any) => ({
      ...row,
      part: 'PART-X',
      amount: Number(row.short_payment || 0),
      tax_value: Number(row.short_deduction_or_collection || 0),
      deposited: Number(row.total_default || 0)
    }));
    return [...tdsRows, ...tcsRows, ...defaultRows];
  }

  function clear26asPreviewState() {
    setImportBatchId('');
    setPreviewRows([]);
    setPartsData([]);
    setPartsSummary([]);
    setHeader({});
    setHeaderReady(false);
    setUploadedReady(false);
    setForm26asPreviewTableFilters({});
    setForm26asPreviewTableSorts({});
  }

  function applyBooksPreviewRows(nextRows: any[]) {
    const normalized = (nextRows || []).map((row, index) => normalizeBooksPreviewRow(row, index));
    setBooksPreviewRows(normalized);
    setBooksRowEditing({});
    setBooksRowDrafts({});
    setBooksRowBaselines({});
    setBooksRowUndoSnapshots({});
    setBooksPreviewFilters({});
    setBooksFilterPopup({ open: false, column: '', top: 0, left: 0 });
    setBooksFilterPopupSearch('');
    setBooksFilterPopupSelection([]);
  }

  function open26asSaveSummary() {
    if (!previewRows.length) {
      setStatusMsg('No parsed 26AS rows available. Upload and convert before saving.');
      return;
    }
    setSave26asSummarySearch('');
    setSave26asSummaryPartFilter('all');
    setSave26asSummarySortBy('part');
    setSave26asSummarySortDir('asc');
    setSave26asSummaryPage(1);
    setSave26asSummaryPageSize(10);
    setSave26asPopupOpen(true);
  }

  async function openBooksSaveSummary() {
    if (!booksPreviewRows.length) {
      setStatusMsg('Upload and validate Books data before opening save summary.');
      return;
    }
    setBooksSummaryLoading(true);
    try {
      const payload = await apiPost<any>('/data-dock/books/save-summary', {
        clientId,
        clientYearId,
        entity_id: String(getEntityContext().id || clientId || ''),
        financial_year: financialYear,
        rows: booksPreviewRows.map((row) => ({
          ...stripBooksPreviewUiRow(row),
          _local_id: row._local_id,
          _row_no: row._row_no,
          _row_deleted: Boolean(row._row_deleted)
        }))
      });
      const summaryRows = (payload.summary_rows || []).map((item: any) => {
        const rowPayload = item.row_payload || {};
        const existingData = item.existing_data || {};
        const newData = item.new_data || rowPayload;
        const validationErrors = Array.isArray(item.validation_errors) ? item.validation_errors : [];
        const status: 'Valid' | 'Invalid' = validationErrors.length || item.category === 'invalid' ? 'Invalid' : 'Valid';
        return {
          local_id: String(item.local_id || ''),
          row_no: Number(item.row_no || 0),
          category: (item.category || 'new') as BooksSaveSummaryCategory,
          row_status: String(item.row_status || (status === 'Invalid' ? 'Invalid' : saveCategoryLabel((item.category || 'new') as BooksSaveSummaryCategory))),
          saveable: item.saveable !== false,
          selected: item.saveable !== false && item.category !== 'invalid',
          status,
          accounting_date: String(rowPayload.accounting_date || ''),
          voucher_type: String(rowPayload.voucher_type || ''),
          voucher_no: String(rowPayload.voucher_no || ''),
          invoice_date: String(rowPayload.invoice_date || ''),
          invoice_no: String(rowPayload.invoice_no || ''),
          party_name: String(rowPayload.party_name || ''),
          party_pan: String(rowPayload.party_pan || ''),
          party_tan: String(rowPayload.party_tan || ''),
          taxable_value: Number(rowPayload.taxable_value || 0),
          gst_amount: Number(rowPayload.gst_amount || 0),
          other: Number(rowPayload.other || 0),
          total_invoice_amount: Number(rowPayload.total_invoice_amount || 0),
          tds_payable_amount: Number(rowPayload.tds_payable_amount || 0),
          tds_receivable_amount: Number(rowPayload.tds_receivable_amount || 0),
          narration: String(rowPayload.narration || ''),
          error_text: validationErrors.join(' | '),
          changed_fields: Array.isArray(item.changed_fields) ? item.changed_fields : [],
          validation_errors: validationErrors,
          existing_id: item.existing_id ? String(item.existing_id) : null,
          record_key: String(item.record_key || ''),
          existing_data: existingData,
          new_data: newData,
          row_payload: newData
        } as SaveBooksSummaryRow;
      });
      setBooksSummaryRows(summaryRows);
      setSaveBooksSummarySearch('');
      setSaveBooksSummaryStatusFilter('all');
      setSaveBooksSummaryCategoryFilter('all');
      setSaveBooksSummarySortBy('row');
      setSaveBooksSummarySortDir('asc');
      setSaveBooksSummaryPage(1);
      setSaveBooksSummaryPageSize(10);
      setBooksSummaryDuplicateMode('overwrite');
      setSaveBooksPopupOpen(true);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksSummaryLoading(false);
    }
  }

  function closeBooksFilterPopup() {
    setBooksFilterPopup({ open: false, column: '', top: 0, left: 0 });
    setBooksFilterPopupSearch('');
    setBooksFilterPopupSelection([]);
  }

  function openBooksFilterPopup(column: string, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    setBooksFilterPopup({
      open: true,
      column,
      top: Math.min(rect.bottom + window.scrollY + 8, window.scrollY + window.innerHeight - 420),
      left: Math.min(rect.left + window.scrollX, window.scrollX + window.innerWidth - 380)
    });
    setBooksFilterPopupSearch('');
    setBooksFilterPopupSelection([...(booksPreviewFilters[column] || [])]);
  }

  function startBooksRowEdit(localId: string) {
    const row = booksPreviewRows.find((item) => String(item._local_id) === localId);
    if (!row || row._row_deleted) return;
    const baseline = stripBooksPreviewUiRow(row);
    setBooksRowBaselines((prev) => ({ ...prev, [localId]: baseline }));
    setBooksRowDrafts((prev) => ({ ...prev, [localId]: { ...baseline } }));
    setBooksRowEditing((prev) => ({ ...prev, [localId]: true }));
  }

  function cancelBooksRowEdit(localId: string) {
    setBooksRowEditing((prev) => ({ ...prev, [localId]: false }));
    setBooksRowDrafts((prev) => {
      const next = { ...prev };
      delete next[localId];
      return next;
    });
  }

  function updateBooksDraftValue(localId: string, field: string, value: string) {
    setBooksRowDrafts((prev) => ({
      ...prev,
      [localId]: {
        ...(prev[localId] || {}),
        [field]: value
      }
    }));
  }

  function commitBooksRowEdit(localId: string) {
    const draft = booksRowDrafts[localId];
    if (!draft) return;
    setBooksPreviewRows((rows) => rows.map((row, index) => {
      if (String(row._local_id) !== localId) return row;
      return normalizeBooksPreviewRow({ ...row, ...draft }, index);
    }));
    setBooksRowUndoSnapshots((prev) => ({ ...prev, [localId]: booksRowBaselines[localId] || {} }));
    cancelBooksRowEdit(localId);
  }

  function undoBooksCommittedRowEdit(localId: string) {
    const snapshot = booksRowUndoSnapshots[localId];
    if (!snapshot) return;
    setBooksPreviewRows((rows) => rows.map((row, index) => {
      if (String(row._local_id) !== localId) return row;
      return normalizeBooksPreviewRow({ ...row, ...snapshot }, index);
    }));
    setBooksRowUndoSnapshots((prev) => {
      const next = { ...prev };
      delete next[localId];
      return next;
    });
  }

  function toggleBooksRowDelete(localId: string) {
    setBooksPreviewRows((rows) => rows.map((row, index) => (
      String(row._local_id) === localId
        ? normalizeBooksPreviewRow({ ...row, _row_deleted: !row._row_deleted }, index)
        : row
    )));
    setBooksRowEditing((prev) => ({ ...prev, [localId]: false }));
  }

  function applyBooksFilterSelection() {
    const column = booksFilterPopup.column;
    if (!column) return;
    setBooksPreviewFilters((prev) => ({ ...prev, [column]: [...booksFilterPopupSelection] }));
    setBooksPage(1);
    closeBooksFilterPopup();
  }

  function clearBooksFilterSelection(column: string) {
    setBooksPreviewFilters((prev) => ({ ...prev, [column]: [] }));
    setBooksPage(1);
  }

  function toggleBooksSummarySelection(localId: string, checked: boolean) {
    setBooksSummaryRows((rows) => rows.map((row) => (
      row.local_id === localId
        ? { ...row, selected: checked && row.saveable }
        : row
    )));
  }

  function applyBooksSummaryGlobalSelection(selectSaveable: boolean) {
    setBooksSummaryRows((rows) => rows.map((row) => ({
      ...row,
      selected: selectSaveable ? row.saveable : false
    })));
  }

  async function downloadBooksTemplate(format: 'csv' | 'xlsx') {
    const response = await fetch(moduleApiUrl(`/data-dock/books/template?format=${format}`));
    if (!response.ok) {
      setStatusMsg('Unable to download Books template.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'xlsx' ? 'books_data_template.xlsx' : 'books_data_template.csv';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Books template downloaded.');
  }

  async function uploadBooksAndSync() {
    if (!clientId || booksFiles.length === 0) {
      setStatusMsg('Select entity and at least one Books file.');
      return;
    }
    setBooksBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const entityId = String(getEntityContext().id || clientId || '');
      const previewSessionId = `BOOKS-PREVIEW-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const previewPayloads = await Promise.all(booksFiles.map(async (file) => {
        const formPreview = new FormData();
        formPreview.append('file', file);
        formPreview.append('clientId', clientId);
        formPreview.append('clientYearId', ensuredClientYearId);
        formPreview.append('entity_id', entityId);
        formPreview.append('entity_name', selectedEntityName);
        formPreview.append('financial_year', financialYear);
        formPreview.append('assessment_year', assessmentYear);
        formPreview.append('preview_session_id', previewSessionId);
        const previewResponse = await fetch(moduleApiUrl('/data-dock/books/upload-preview'), { method: 'POST', body: formPreview });
        const preview = await previewResponse.json();
        if (!previewResponse.ok) throw new Error(preview?.error || `Books preview upload failed for ${file.name}`);
        return preview;
      }));

      const resolvedSessionId = String(previewPayloads.find((item: any) => item?.preview_session_id)?.preview_session_id || previewSessionId);
      setBooksPreviewSessionId(resolvedSessionId);
      setBooksDraftIds(previewPayloads.map((item: any) => item.draft_id).filter(Boolean));
      applyBooksPreviewRows(previewPayloads.flatMap((item: any) => item.rows || []));
      setBooksPage(1);

      const form = new FormData();
      form.append('clientId', clientId);
      form.append('clientYearId', ensuredClientYearId);
      form.append('type', 'Books');
      form.append('sourceTag', 'Client Upload');
      for (const file of booksFiles) form.append('files', file);
      const uploadResponse = await fetch(moduleApiUrl('/data/upload'), { method: 'POST', body: form });
      if (!uploadResponse.ok) throw new Error('Books upload failed');

      const uploadedRows = previewPayloads.flatMap((item: any) => item.rows || []);
      const errorCount = uploadedRows.filter((row: any) => !row._is_valid).length;
      setStatusMsg(errorCount ? `Books file uploaded with ${errorCount} validation errors. Fix and reupload.` : 'Books file uploaded and validated. Review preview and then Save Books Data.');
      setBooksFiles([]);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksBusy(false);
    }
  }

  async function loadLatestBooksPreview(options: { manual?: boolean } = {}) {
    if (!clientId) {
      setBooksDraftIds([]);
      applyBooksPreviewRows([]);
      setBooksPreviewSessionId('');
      return;
    }
    setLoadingBooksPreview(true);
    try {
      const entityId = String(getEntityContext().id || clientId || '');
      const params = new URLSearchParams();
      params.set('client_id', clientId);
      if (clientYearId) params.set('client_year_id', clientYearId);
      if (entityId) params.set('entity_id', entityId);
      if (financialYear) params.set('financial_year', financialYear);

      const payload = await apiGet<any>(`/data-dock/books/preview?${params.toString()}`);
      setBooksDraftIds(payload.draft_ids || []);
      applyBooksPreviewRows(payload.rows || []);
      setBooksPreviewSessionId(String(payload.preview_session_id || ''));
      setBooksPage(1);
      if (options.manual) {
        const sourceLabel = payload.preview_source === 'saved_db' ? 'database' : 'draft preview';
        setStatusMsg(`Loaded Books preview from ${sourceLabel} (${payload.total_rows || 0} rows).`);
      }
    } catch (error) {
      if (isNotFoundHttpError(error)) {
        setBooksDraftIds([]);
        applyBooksPreviewRows([]);
        setBooksPreviewSessionId('');
        if (options.manual) setStatusMsg('No saved Books preview found for selected entity and FY.');
        return;
      }
      if (options.manual) setStatusMsg(toErrorMessage(error));
    } finally {
      setLoadingBooksPreview(false);
    }
  }

  async function performSaveBooksData() {
    const selectedSummaryRows = booksSummaryRows.filter((row) => row.selected && row.saveable);
    if (!selectedSummaryRows.length) {
      setStatusMsg('Select at least one saveable Books summary row.');
      return;
    }
    setBooksBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const entityId = String(getEntityContext().id || clientId || '');
      const result = await apiPost<any>('/data-dock/books/commit-summary', {
        clientId,
        clientYearId: ensuredClientYearId,
        entity_id: entityId,
        entity_name: selectedEntityName,
        financial_year: financialYear,
        assessment_year: assessmentYear,
        duplicate_mode: booksSummaryDuplicateMode,
        selected_local_ids: selectedSummaryRows.map((row) => row.local_id),
        items: booksSummaryRows.map((row) => ({
          local_id: row.local_id,
          category: row.category,
          saveable: row.saveable,
          row_payload: row.row_payload,
          selected: row.selected
        }))
      });
      const summary = [
        `Inserted ${Number(result.inserted || 0)}`,
        `Updated ${Number(result.updated || 0)}`,
        `Deleted ${Number(result.deleted || 0)}`,
        `Skipped ${Number(result.skipped || 0)}`
      ].join(' | ');
      setStatusMsg(`Books save completed (${summary}).`);
      setSaveBooksPopupOpen(false);
      setBooksSummaryRows([]);
      await loadSavedBooksData({ scopeClientYearId: ensuredClientYearId });
      await loadLatestBooksPreview();
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksBusy(false);
    }
  }

  async function loadSavedBooksData(scope: { scopeClientId?: string; scopeClientYearId?: string } = {}) {
    const scopedClientId = scope.scopeClientId || clientId;
    const scopedClientYearId = scope.scopeClientYearId || clientYearId;
    if (!scopedClientId) {
      setBooksSavedRows([]);
      setBooksSavedTotals({});
      return;
    }

    const params = new URLSearchParams();
    params.set('client_id', scopedClientId);
    if (scopedClientYearId) params.set('client_year_id', scopedClientYearId);
    if (financialYear) params.set('financial_year', financialYear);
    if (booksFilterFromDate) params.set('from_date', booksFilterFromDate);
    if (booksFilterToDate) params.set('to_date', booksFilterToDate);
    if (booksFilterPartyName) params.set('party_name', booksFilterPartyName);
    if (booksFilterPan) params.set('pan', booksFilterPan);
    if (booksFilterInvoiceNo) params.set('invoice_no', booksFilterInvoiceNo);
    if (booksFilterVoucherType) params.set('voucher_type', booksFilterVoucherType);

    const data = await apiGet<any>(`/data-dock/books/saved?${params.toString()}`);
    setBooksSavedRows(data.rows || []);
    setBooksSavedTotals(data.totals || {});
  }

  async function deleteSavedBooksRow(id: string) {
    await apiDelete(`/data-dock/books/saved/${id}`);
    await loadSavedBooksData();
    setStatusMsg('Books row deleted.');
  }

  async function updateSavedBooksRow() {
    if (!booksEditId || !booksEditField) return;
    const payload: any = { [booksEditField]: booksEditValue };
    if (['taxable_value', 'gst_amount', 'other', 'total_invoice_amount', 'tds_payable_amount', 'tds_receivable_amount'].includes(booksEditField)) {
      payload[booksEditField] = Number(booksEditValue || 0);
    }
    await apiPatch(`/data-dock/books/saved/${booksEditId}`, payload);
    await loadSavedBooksData();
    setStatusMsg('Books row updated.');
  }

  async function exportSavedBooks(format: 'csv' | 'xlsx') {
    const params = new URLSearchParams();
    if (clientId) params.set('client_id', clientId);
    if (clientYearId) params.set('client_year_id', clientYearId);
    if (financialYear) params.set('financial_year', financialYear);
    const response = await fetch(moduleApiUrl(`/data-dock/books/export/${format}${params.toString() ? `?${params.toString()}` : ''}`));
    if (!response.ok) {
      setStatusMsg('Unable to export saved Books data.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'xlsx' ? `books_saved_${financialYear}.xlsx` : `books_saved_${financialYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    if (!clientId) {
      setBooksSavedRows([]);
      setBooksSavedTotals({});
      return;
    }
    loadSavedBooksData().catch(() => undefined);
  }, [clientId, clientYearId, financialYear]);

  async function loadLatest26asPreview(options: { manual?: boolean } = {}) {
    if (!clientId) {
      clear26asPreviewState();
      return;
    }
    setLoading26asPreview(true);
    try {
      const entityId = String(getEntityContext().id || clientId || '');
      const scopedPan = resolvePreferredPan(getEntityContext().pan, selectedClient?.pan, header?.pan);
      const fetchPreview = async (scope: { withClientId: boolean; withClientYearId: boolean; withEntityId: boolean }) => {
        const params = new URLSearchParams();
        if (scope.withClientId && clientId) params.set('client_id', clientId);
        if (scope.withClientYearId && clientYearId) params.set('client_year_id', clientYearId);
        if (scope.withEntityId && entityId) params.set('entity_id', entityId);
        if (financialYear) params.set('financial_year', financialYear);
        if (scopedPan) params.set('pan', scopedPan);
        return apiGet<any>(`/data-dock/26as/preview?${params.toString()}`);
      };

      let data: any;
      let loadMode: 'strict' | 'entity_fallback' | 'client_fallback' = 'strict';
      try {
        data = await fetchPreview({ withClientId: true, withClientYearId: true, withEntityId: true });
      } catch (primaryError) {
        if (!isNotFoundHttpError(primaryError)) throw primaryError;
        try {
          data = await fetchPreview({ withClientId: false, withClientYearId: false, withEntityId: true });
          loadMode = 'entity_fallback';
        } catch (entityFallbackError) {
          if (!isNotFoundHttpError(entityFallbackError)) throw entityFallbackError;
          data = await fetchPreview({ withClientId: true, withClientYearId: true, withEntityId: false });
          loadMode = 'client_fallback';
        }
      }

      const nextImportBatchId = String(data.import_batch_id || '');
      setImportBatchId(nextImportBatchId);
      setPreviewRows(normalize26asPreviewRows(data));
      setPartsData(data.parts || []);
      setPartsSummary(data.summary || []);
      setHeader(data.header || {});
      setHeaderReady(Boolean((data.parts || []).length || Object.keys(data.header || {}).length));
      setUploadedReady(Boolean(nextImportBatchId));
      if (options.manual) {
        const totalRows = (data.summary || []).reduce((count: number, part: any) => count + Number(part.record_count || 0), 0);
        const sourceLabel = data.preview_source === 'saved_db' ? 'database' : 'saved upload batch';
        const scopeLabel = loadMode === 'strict' ? '' : loadMode === 'entity_fallback' ? ' using entity+FY recovery' : ' using client+FY recovery';
        setStatusMsg(`Loaded 26AS preview from ${sourceLabel}${scopeLabel} (${totalRows} rows).`);
      }
    } catch (error) {
      if (isNotFoundHttpError(error)) {
        clear26asPreviewState();
        if (options.manual) setStatusMsg('No saved 26AS preview found for selected entity and FY.');
        return;
      }
      if (options.manual) setStatusMsg(toErrorMessage(error));
    } finally {
      setLoading26asPreview(false);
    }
  }

  useEffect(() => {
    if (!clientId) {
      clear26asPreviewState();
      setBooksDraftIds([]);
      applyBooksPreviewRows([]);
      setBooksPreviewSessionId('');
      return;
    }
    loadLatest26asPreview().catch(() => undefined);
    loadLatestBooksPreview().catch(() => undefined);
  }, [clientId, clientYearId, financialYear]);

  async function uploadZip() {
    const scopeClientId = await resolveClientIdFromSelectedEntity();
    const scopeEntityId = String(getEntityContext().id || '');
    if (!scopeClientId && !scopeEntityId) {
      setStatusMsg('Select entity first.');
      return;
    }
    if (!zipFile || !/\.zip$/i.test(zipFile.name)) {
      setStatusMsg('Please select a valid .zip file.');
      return;
    }
    setUploadedReady(false);
    setHeaderReady(false);
    setPreviewRows([]);
    setPartsData([]);
    setPartsSummary([]);
    setHeader({});
    try {
      const ensuredClientYearId = scopeClientId ? await ensureClientYearForSelectedFY(scopeClientId) : '';
      const entityId = String(scopeEntityId || scopeClientId || '');
      const scopeClient = clients.find((client) => client.id === scopeClientId) || selectedClient;
      const scopeEntityName = scopeClient?.name || selectedEntityName || currentEntityContext.name || '';
      const scopeEntityPan = (() => {
        const fromEntity = normalizePanValue(currentEntityContext.pan);
        if (PAN_RE.test(fromEntity)) return fromEntity;
        const fromClient = resolvePreferredPan(scopeClient?.pan);
        return PAN_RE.test(fromClient) ? fromClient : '';
      })();
      const form = new FormData();
      form.append('file', zipFile);
      if (scopeClientId) form.append('client_id', scopeClientId);
      if (ensuredClientYearId) form.append('client_year_id', ensuredClientYearId);
      form.append('entity_name', scopeEntityName);
      form.append('entity_id', entityId);
      form.append('pan', scopeEntityPan);
      form.append('financial_year', financialYear);
      form.append('assessment_year', assessmentYear);
      if (password) form.append('password', password);
      if (importBatchId) form.append('import_batch_id', importBatchId);
      if (selectedFile) form.append('selected_file', selectedFile);

      const currentBase = get26asApiBase();
      const uploadBases = [currentBase, ...get26asApiBases().filter((candidate) => candidate !== currentBase)];
      const shouldRetryBase = (status: number, errorMessage: string, attemptIndex: number) => (
        attemptIndex < uploadBases.length - 1
        && (
          status === 502
          || status === 503
          || status === 504
          || String(errorMessage || '').toLowerCase().includes('26as backend unavailable')
          || String(errorMessage || '').toLowerCase().includes('all connection attempts failed')
        )
      );

      setUploadProgress(0);

      const sendUpload = (attemptIndex: number) => {
        const base = uploadBases[attemptIndex];
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${base}/data-dock/26as/upload-zip`);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 400) {
              const errorText = String(data?.error || 'Upload failed');
              if (shouldRetryBase(xhr.status, errorText, attemptIndex)) {
                sendUpload(attemptIndex + 1);
                return;
              }
              setStatusMsg(errorText);
              return;
            }
            set26asApiBase(base);
            setImportBatchId(data.import_batch_id || importBatchId);
            setRequirePassword(!!data.password_required);
            setCandidates(data.candidates || []);
            if (data.password_required) {
              setUploadedReady(false);
              setStatusMsg('Password required. Enter password and click Upload ZIP again.');
              return;
            }
            if (data.file_selection_required) {
              setUploadedReady(false);
              setStatusMsg('Multiple files found. Select extracted file and click Upload ZIP again.');
              return;
            }
            setStatusMsg(`Uploaded ${zipFile.name}. Click Convert to parse and preview.`);
            setRequirePassword(false);
            setUploadedReady(true);
          } catch {
            if (attemptIndex < uploadBases.length - 1) {
              sendUpload(attemptIndex + 1);
              return;
            }
            setStatusMsg('Invalid server response');
          }
        };
        xhr.onerror = () => {
          if (attemptIndex < uploadBases.length - 1) {
            sendUpload(attemptIndex + 1);
            return;
          }
          setStatusMsg('Network error during upload');
        };
        xhr.send(form);
      };

      sendUpload(0);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    }
  }

  async function convertUploadedData() {
    if (!importBatchId) {
      setStatusMsg('Upload ZIP first.');
      return;
    }
    setConvertBusy(true);
    try {
      const data = await apiGet<any>(`/data-dock/26as/preview/${importBatchId}`);
      setPreviewRows(normalize26asPreviewRows(data));
      setPartsData(data.parts || []);
      setPartsSummary(data.summary || []);
      setHeader(data.header || {});
      setHeaderReady(true);
      const totalRows = (data.summary || []).reduce((count: number, part: any) => count + Number(part.record_count || 0), 0);
      setStatusMsg(`Converted and loaded ${totalRows} rows.`);
    } catch (error) {
      const message = toErrorMessage(error);
      if (message.includes('Document not found')) {
        setStatusMsg('Upload is not parse-ready yet. Complete password/file selection step and click Upload ZIP again, then Convert.');
      } else {
        setStatusMsg(message);
      }
    } finally {
      setConvertBusy(false);
    }
  }

  async function performSaveRecords() {
    if (!importBatchId) {
      setStatusMsg('Upload and convert 26AS data before saving.');
      return;
    }
    if (!previewRows.length) {
      setStatusMsg('No parsed 26AS rows available. Upload and convert before saving.');
      return;
    }
    setBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY(clientId, saveFinancialYear, saveAssessmentYear, false);
      const entityId = String(getEntityContext().id || clientId || '');
      const result = await apiPost<any>('/data-dock/26as/save', {
        import_batch_id: importBatchId,
        duplicate_action: duplicateAction || undefined,
        entity_id: entityId,
        entity_name: selectedEntityName,
        client_id: clientId,
        client_year_id: ensuredClientYearId,
        financial_year: saveFinancialYear,
        assessment_year: saveAssessmentYear
      });
      if (result.duplicate_warning) {
        setStatusMsg(`Detected ${result.duplicate_count} duplicate rows. Duplicate handling is currently set to "${duplicateAction}". Confirm save again to continue.`);
        open26asSaveSummary();
        return;
      }
      setStatusMsg(`Saved batch ${importBatchId} for ${selectedEntityName} (${saveFinancialYear}). Duplicates: ${result.duplicate_count || 0}`);
      setSave26asPopupOpen(false);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function downloadExcel() {
    if (!importBatchId) return;
    const response = await fetch(moduleApiUrl(`/data-dock/26as/download/${importBatchId}/excel`));
    if (!response.ok) {
      setStatusMsg('Unable to download Excel');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `26AS_${financialYear}_${(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Excel downloaded.');
  }

  function onPickSource(files: FileList | null) {
    const picked = Array.from(files || []);
    setPickedFiles(picked);
    const zip = picked.find((file) => /\.zip$/i.test(file.name)) || null;
    setZipFile(zip);
    setStatusMsg(zip ? `ZIP selected: ${zip.name}` : 'No ZIP selected. Please choose a .zip file.');
  }

  function onDropFiles(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    onPickSource(event.dataTransfer.files);
  }

  const filtered = previewRows.filter((row) => (
    (!search || JSON.stringify(row).toLowerCase().includes(search.toLowerCase()))
    && (!partFilter || row.part === partFilter)
    && (!tanFilter || String(row.tan || '').includes(tanFilter))
    && (!sectionFilter || String(row.section_code || '').includes(sectionFilter))
  ));
  const sorted = [...filtered].sort((a, b) => {
    const av = String(a[sortBy] || '');
    const bv = String(b[sortBy] || '');
    return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
  });
  const form26asEffectivePageSize = form26asPreviewPageSize <= 0 ? Math.max(sorted.length, 1) : form26asPreviewPageSize;
  const paged = form26asPreviewPageSize <= 0 ? sorted : sorted.slice((page - 1) * form26asEffectivePageSize, page * form26asEffectivePageSize);
  const totals = {
    amount: filtered.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    tax: filtered.reduce((sum, row) => sum + Number(row.tax_value || 0), 0),
    deposited: filtered.reduce((sum, row) => sum + Number(row.deposited || 0), 0)
  };

  const filteredBooks = booksPreviewRows.filter((row) => {
    if (booksSearch && !JSON.stringify(row).toLowerCase().includes(booksSearch.toLowerCase())) return false;
    for (const [column, selectedValues] of Object.entries(booksPreviewFilters)) {
      if (!selectedValues.length) continue;
      const rawValue = column === '_errors'
        ? (Array.isArray(row._errors) ? row._errors.join(' | ') : '')
        : row[column];
      const normalizedValue = String(rawValue ?? '');
      if (!selectedValues.includes(normalizedValue)) return false;
    }
    return true;
  });
  const sortedBooks = [...filteredBooks].sort((a, b) => {
    if (BOOKS_NUMERIC_FIELDS.has(booksSortBy)) {
      const av = Number(a[booksSortBy] || 0);
      const bv = Number(b[booksSortBy] || 0);
      return booksSortDir === 'asc' ? av - bv : bv - av;
    }
    const av = String(a[booksSortBy] || '');
    const bv = String(b[booksSortBy] || '');
    return booksSortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
  });
  const booksPreviewTotalPages = Math.max(1, Math.ceil(sortedBooks.length / booksPreviewPageSize));
  const booksPreviewSafePage = Math.min(booksPage, booksPreviewTotalPages);
  const pagedBooks = sortedBooks.slice((booksPreviewSafePage - 1) * booksPreviewPageSize, booksPreviewSafePage * booksPreviewPageSize);
  const booksTotals = {
    amount: filteredBooks.reduce((sum, row) => sum + (row._row_deleted ? 0 : Number(row.total_invoice_amount || 0)), 0),
    tax: filteredBooks.reduce((sum, row) => sum + (row._row_deleted ? 0 : Number(row.tds_payable_amount || 0)), 0),
    deposited: filteredBooks.reduce((sum, row) => sum + (row._row_deleted ? 0 : Number(row.tds_receivable_amount || 0)), 0)
  };
  const booksValidCount = booksPreviewRows.filter((row) => row._is_valid && !row._row_deleted).length;
  const booksInvalidCount = booksPreviewRows.filter((row) => !row._is_valid && !row._row_deleted).length;
  const booksDeletedCount = booksPreviewRows.filter((row) => row._row_deleted).length;

  const booksFilterPopupOptions = useMemo(() => {
    if (!booksFilterPopup.open || !booksFilterPopup.column) return [];
    const rawValues = filteredBooks.map((row) => {
      if (booksFilterPopup.column === '_errors') return Array.isArray(row._errors) ? row._errors.join(' | ') : '';
      return String(row[booksFilterPopup.column] ?? '');
    });
    const unique = Array.from(new Set(rawValues.map((value) => String(value ?? ''))));
    const q = booksFilterPopupSearch.trim().toLowerCase();
    if (!q) return unique;
    return unique.filter((value) => value.toLowerCase().includes(q));
  }, [booksFilterPopup.open, booksFilterPopup.column, filteredBooks, booksFilterPopupSearch]);

  const save26asSummaryRows = useMemo<Save26asSummaryRow[]>(() => {
    const pickField = (source: any, keys: string[]) => {
      for (const key of keys) {
        const value = source?.[key];
        if (value !== undefined && value !== null && String(value).trim()) return String(value);
      }
      return '';
    };
    const pickNumber = (source: any, keys: string[]) => {
      for (const key of keys) {
        const value = source?.[key];
        if (value === undefined || value === null || value === '') continue;
        const parsed = Number(String(value).replace(/,/g, '').trim());
        if (Number.isFinite(parsed)) return parsed;
      }
      return 0;
    };

    let nextRowNo = 1;
    const rowsFromParts = (partsData || []).flatMap((part: any) => {
      const partName = String(part?.part_name || '');
      const tables = Array.isArray(part?.tables) ? part.tables : [];
      return tables.flatMap((table: any) => {
        const tableRows = Array.isArray(table?.rows) ? table.rows : [];
        return tableRows.map((row: any) => ({
          row_no: nextRowNo++,
          part: partName || String(row?.part || ''),
          name: pickField(row, [
            'deductor_name',
            'collector_name',
            'name_of_deductor_collector',
            'name_of_deductor',
            'name_of_collector',
            'deductor',
            'collector',
            'name'
          ]),
          tan: pickField(row, [
            'tan',
            'tan_of_deductor_collector',
            'tan_of_deductor',
            'tan_of_collector',
            'parent_tan_of_deductor_collector',
            'child_tan_of_deductor_collector'
          ]),
          section_code: pickField(row, ['section_code', 'section', 'tds_section']),
          transaction_date: pickField(row, ['transaction_date', 'date_of_payment_credited', 'date_of_payment_credit']),
          booking_date: pickField(row, ['booking_date', 'date_of_booking']),
          booking_status: pickField(row, ['booking_status', 'status_of_booking']),
          amount: pickNumber(row, ['amount_paid_or_credited', 'amount_paid_or_debited', 'amount', 'short_payment']),
          tax_value: pickNumber(row, ['tds_deducted', 'tax_collected', 'tax_value', 'short_deduction_or_collection']),
          deposited: pickNumber(row, ['tds_deposited', 'tcs_deposited', 'deposited', 'total_default']),
          remarks: pickField(row, ['remarks', 'remark'])
        }));
      });
    });

    if (rowsFromParts.length) return rowsFromParts;

    return previewRows.map((row, index) => ({
      row_no: index + 1,
      part: String(row.part || ''),
      name: String(row.deductor_name || row.collector_name || row.name || ''),
      tan: String(row.tan || ''),
      section_code: String(row.section_code || ''),
      transaction_date: String(row.transaction_date || ''),
      booking_date: String(row.booking_date || ''),
      booking_status: String(row.booking_status || row.status_of_booking || ''),
      amount: Number(row.amount || 0),
      tax_value: Number(row.tax_value || 0),
      deposited: Number(row.deposited || 0),
      remarks: String(row.remarks || '')
    }));
  }, [partsData, previewRows]);

  const save26asSummaryPartOptions = useMemo(() => {
    const fromSummary = (partsSummary || [])
      .map((part: any) => String(part?.part_name || '').trim())
      .filter(Boolean);
    const fromRows = save26asSummaryRows
      .map((row) => String(row.part || '').trim())
      .filter(Boolean);
    const ordered: string[] = [];
    for (const part of fromSummary) {
      if (!ordered.includes(part)) ordered.push(part);
    }
    for (const part of fromRows) {
      if (!ordered.includes(part)) ordered.push(part);
    }
    return ordered;
  }, [partsSummary, save26asSummaryRows]);

  const save26asSummaryCounts = useMemo(() => {
    const perPart: Record<string, number> = {};
    for (const partName of save26asSummaryPartOptions) {
      const partSummary = (partsSummary || []).find((part: any) => String(part?.part_name || '') === partName);
      const partSummaryCount = Number(partSummary?.record_count || 0);
      const rowCount = save26asSummaryRows.filter((row) => row.part === partName).length;
      perPart[partName] = partSummaryCount || rowCount;
    }
    return {
      total: Object.values(perPart).reduce((sum, value) => sum + Number(value || 0), 0),
      perPart
    };
  }, [partsSummary, save26asSummaryRows, save26asSummaryPartOptions]);

  const save26asFilteredRows = useMemo(() => {
    const q = save26asSummarySearch.trim().toLowerCase();
    let rows = [...save26asSummaryRows];
    if (save26asSummaryPartFilter !== 'all') {
      rows = rows.filter((row) => row.part === save26asSummaryPartFilter);
    }
    if (q) {
      rows = rows.filter((row) => (
        row.part.toLowerCase().includes(q)
        || row.name.toLowerCase().includes(q)
        || row.tan.toLowerCase().includes(q)
        || row.section_code.toLowerCase().includes(q)
        || row.transaction_date.toLowerCase().includes(q)
        || row.booking_date.toLowerCase().includes(q)
        || row.booking_status.toLowerCase().includes(q)
        || row.remarks.toLowerCase().includes(q)
        || String(row.row_no).includes(q)
      ));
    }
    const direction = save26asSummarySortDir === 'asc' ? 1 : -1;
    rows.sort((left, right) => {
      if (save26asSummarySortBy === 'amount') return (left.amount - right.amount) * direction;
      if (save26asSummarySortBy === 'tax') return (left.tax_value - right.tax_value) * direction;
      if (save26asSummarySortBy === 'deposited') return (left.deposited - right.deposited) * direction;
      if (save26asSummarySortBy === 'part') return left.part.localeCompare(right.part) * direction;
      if (save26asSummarySortBy === 'name') return left.name.localeCompare(right.name) * direction;
      if (save26asSummarySortBy === 'tan') return left.tan.localeCompare(right.tan) * direction;
      if (save26asSummarySortBy === 'section') return left.section_code.localeCompare(right.section_code) * direction;
      return left.transaction_date.localeCompare(right.transaction_date) * direction;
    });
    return rows;
  }, [
    save26asSummaryRows,
    save26asSummarySearch,
    save26asSummaryPartFilter,
    save26asSummarySortBy,
    save26asSummarySortDir
  ]);

  const save26asSummaryTotalPages = Math.max(1, Math.ceil(save26asFilteredRows.length / save26asSummaryPageSize));
  const save26asSummarySafePage = Math.min(save26asSummaryPage, save26asSummaryTotalPages);
  const save26asSummaryPageRows = save26asFilteredRows.slice(
    (save26asSummarySafePage - 1) * save26asSummaryPageSize,
    save26asSummarySafePage * save26asSummaryPageSize
  );

  const saveBooksSummaryRows = booksSummaryRows;

  const saveBooksSummaryCounts = useMemo(() => {
    const valid = saveBooksSummaryRows.filter((row) => row.status === 'Valid').length;
    const invalid = saveBooksSummaryRows.filter((row) => row.status === 'Invalid').length;
    const selected = saveBooksSummaryRows.filter((row) => row.selected).length;
    const selectedSaveable = saveBooksSummaryRows.filter((row) => row.selected && row.saveable).length;
    const saveable = saveBooksSummaryRows.filter((row) => row.saveable).length;
    const categories = saveBooksSummaryRows.reduce((acc, row) => {
      acc[row.category] = Number(acc[row.category] || 0) + 1;
      return acc;
    }, { new: 0, modified: 0, deleted: 0, duplicate: 0, invalid: 0 } as Record<BooksSaveSummaryCategory, number>);
    return { total: saveBooksSummaryRows.length, valid, invalid, selected, selectedSaveable, saveable, categories };
  }, [saveBooksSummaryRows]);

  const saveBooksFilteredRows = useMemo(() => {
    const q = saveBooksSummarySearch.trim().toLowerCase();
    let rows = [...saveBooksSummaryRows];
    if (saveBooksSummaryCategoryFilter !== 'all') {
      rows = rows.filter((row) => row.category === saveBooksSummaryCategoryFilter);
    }
    if (saveBooksSummaryStatusFilter !== 'all') {
      const requiredStatus = saveBooksSummaryStatusFilter === 'valid' ? 'Valid' : 'Invalid';
      rows = rows.filter((row) => row.status === requiredStatus);
    }
    if (q) {
      rows = rows.filter((row) => (
        String(row.row_no).includes(q)
        || row.category.toLowerCase().includes(q)
        || row.status.toLowerCase().includes(q)
        || row.row_status.toLowerCase().includes(q)
        || row.accounting_date.toLowerCase().includes(q)
        || row.voucher_type.toLowerCase().includes(q)
        || row.voucher_no.toLowerCase().includes(q)
        || row.invoice_date.toLowerCase().includes(q)
        || row.invoice_no.toLowerCase().includes(q)
        || row.party_name.toLowerCase().includes(q)
        || row.party_pan.toLowerCase().includes(q)
        || row.party_tan.toLowerCase().includes(q)
        || row.changed_fields.join(' ').toLowerCase().includes(q)
        || row.error_text.toLowerCase().includes(q)
      ));
    }
    const direction = saveBooksSummarySortDir === 'asc' ? 1 : -1;
    rows.sort((left, right) => {
      if (saveBooksSummarySortBy === 'row') return (left.row_no - right.row_no) * direction;
      if (saveBooksSummarySortBy === 'category') return left.category.localeCompare(right.category) * direction;
      if (saveBooksSummarySortBy === 'status') return (left.row_status || left.status).localeCompare(right.row_status || right.status) * direction;
      if (saveBooksSummarySortBy === 'accounting_date') return left.accounting_date.localeCompare(right.accounting_date) * direction;
      if (saveBooksSummarySortBy === 'voucher_type') return left.voucher_type.localeCompare(right.voucher_type) * direction;
      if (saveBooksSummarySortBy === 'invoice_no') return left.invoice_no.localeCompare(right.invoice_no) * direction;
      if (saveBooksSummarySortBy === 'party_name') return left.party_name.localeCompare(right.party_name) * direction;
      if (saveBooksSummarySortBy === 'pan') return left.party_pan.localeCompare(right.party_pan) * direction;
      if (saveBooksSummarySortBy === 'invoice_total') return (left.total_invoice_amount - right.total_invoice_amount) * direction;
      if (saveBooksSummarySortBy === 'tds_payable') return (left.tds_payable_amount - right.tds_payable_amount) * direction;
      return (left.tds_receivable_amount - right.tds_receivable_amount) * direction;
    });
    return rows;
  }, [
    saveBooksSummaryRows,
    saveBooksSummarySearch,
    saveBooksSummaryCategoryFilter,
    saveBooksSummaryStatusFilter,
    saveBooksSummarySortBy,
    saveBooksSummarySortDir
  ]);

  const saveBooksSummaryTotalPages = Math.max(1, Math.ceil(saveBooksFilteredRows.length / saveBooksSummaryPageSize));
  const saveBooksSummarySafePage = Math.min(saveBooksSummaryPage, saveBooksSummaryTotalPages);
  const saveBooksSummaryPageRows = saveBooksFilteredRows.slice(
    (saveBooksSummarySafePage - 1) * saveBooksSummaryPageSize,
    saveBooksSummarySafePage * saveBooksSummaryPageSize
  );

  function exportBooksPreviewExcel() {
    const rowsToExport = sortedBooks.filter((row) => !row._row_deleted);
    if (!rowsToExport.length) {
      setStatusMsg('No Books preview rows available for export.');
      return;
    }
    exportRowsAsExcelCsv(
      `Books_Preview_${financialYear}_${String(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
      ['Row', 'Accounting Date', 'Voucher Type', 'Voucher No', 'Invoice Date', 'Invoice No', 'Party Name', 'PAN', 'TAN', 'Taxable', 'GST', 'Other', 'Invoice Total', 'TDS Payable', 'TDS Receivable', 'Narration', 'Status', 'Errors'],
      rowsToExport.map((row, index) => ([
        row._row_no || index + 1,
        formatDisplayDate(row.accounting_date, ''),
        row.voucher_type || '',
        row.voucher_no || '',
        formatDisplayDate(row.invoice_date, ''),
        row.invoice_no || '',
        row.party_name || '',
        row.party_pan || '',
        row.party_tan || '',
        Number(row.taxable_value || 0),
        Number(row.gst_amount || 0),
        Number(row.other || 0),
        Number(row.total_invoice_amount || 0),
        Number(row.tds_payable_amount || 0),
        Number(row.tds_receivable_amount || 0),
        row.narration || '',
        row._is_valid ? 'Valid' : 'Invalid',
        Array.isArray(row._errors) ? row._errors.join(' | ') : ''
      ]))
    );
    setStatusMsg(`Exported ${rowsToExport.length} Books preview row(s) to Excel.`);
  }

  function export26asSaveSummaryExcel() {
    if (!save26asFilteredRows.length) {
      setStatusMsg('No 26AS summary rows available for export.');
      return;
    }
    exportRowsAsExcelCsv(
      `26AS_Save_Summary_${financialYear}_${String(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
      ['Row', 'Part', 'Deductor/Collector', 'TAN', 'Section', 'Transaction Date', 'Booking Date', 'Booking Status', 'Amount', 'Tax', 'Deposited', 'Remarks'],
      save26asFilteredRows.map((row) => ([
        row.row_no,
        row.part,
        row.name,
        row.tan,
        row.section_code,
        formatDisplayDate(row.transaction_date, ''),
        formatDisplayDate(row.booking_date, ''),
        row.booking_status,
        row.amount,
        row.tax_value,
        row.deposited,
        row.remarks
      ]))
    );
    setStatusMsg(`Exported ${save26asFilteredRows.length} 26AS summary row(s) to Excel.`);
  }

  function exportBooksSaveSummaryExcel() {
    if (!saveBooksFilteredRows.length) {
      setStatusMsg('No Books summary rows available for export.');
      return;
    }
    exportRowsAsExcelCsv(
      `Books_Save_Summary_${financialYear}_${String(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
      ['Row', 'Category', 'Status', 'Accounting Date', 'Voucher Type', 'Voucher No', 'Invoice Date', 'Invoice No', 'Party Name', 'PAN', 'TAN', 'Invoice Total', 'TDS Payable', 'TDS Receivable', 'Details'],
      saveBooksFilteredRows.map((row) => ([
        row.row_no,
        saveCategoryLabel(row.category),
        row.row_status || row.status,
        formatDisplayDate(row.accounting_date, ''),
        row.voucher_type,
        row.voucher_no,
        formatDisplayDate(row.invoice_date, ''),
        row.invoice_no,
        row.party_name,
        row.party_pan,
        row.party_tan,
        row.total_invoice_amount,
        row.tds_payable_amount,
        row.tds_receivable_amount,
        row.changed_fields.length ? `Changed: ${row.changed_fields.join(', ')}` : row.error_text || row.row_status || 'Ready to save'
      ]))
    );
    setStatusMsg(`Exported ${saveBooksFilteredRows.length} Books summary row(s) to Excel.`);
  }

  const activePart = partsData.find((part) => part.part_name === selectedPart) || partsData[0];
  const activePartHasParentChild = !!activePart?.tables?.some((table: any) =>
    (table.columns || []).some((column: string) => String(column).includes('deductor_') || String(column).includes('collector_') || String(column).includes('total_'))
    && (table.columns || []).some((column: string) => String(column).includes('transaction_') || String(column).includes('section') || String(column).includes('status_of_booking'))
  );
  const scopedEntityPan = resolvePreferredPan(currentEntityContext.pan, selectedClient?.pan);
  const matchChecks = {
    pan: header.pan && scopedEntityPan ? String(header.pan).toUpperCase() === scopedEntityPan : null,
    fy: header.financial_year && financialYear ? String(header.financial_year) === String(financialYear) : null,
    ay: header.assessment_year && assessmentYear ? String(header.assessment_year) === String(assessmentYear) : null
  };
  const overallMatchStatus =
    [matchChecks.pan, matchChecks.fy, matchChecks.ay].every((value) => value === true) ? 'Matched'
      : [matchChecks.pan, matchChecks.fy, matchChecks.ay].some((value) => value === false) ? 'Mismatch'
        : 'Not Checked';
  const has26asWork = Boolean(importBatchId || previewRows.length || headerReady);
  const hasBooksWork = Boolean(booksDraftIds.length || booksPreviewRows.length || booksSavedRows.length);

  return (
    <div className="panel portal-sync-screen data-dock-screen">
      <div className="data-dock-header">
        <h1>Data Dock</h1>
        <p>{selectedEntityName}</p>
      </div>

      <Card title="Data Dock Modules">
        <div className="dd-module-grid">
          <button
            className={`dd-module-card ${activeDockSection === '26as' ? 'active' : ''}`}
            onClick={() => setActiveDockSection('26as')}
          >
            <h4>26AS</h4>
            <p>Upload ZIP, convert, preview and save 26AS data.</p>
            <div className="portal-badge-row">
              <Badge label={has26asWork ? 'In Progress' : 'Not Started'} kind={has26asWork ? 'ok' : 'warn'} />
              <Badge label={`Rows: ${previewRows.length}`} kind="info" />
            </div>
          </button>
          <button
            className={`dd-module-card ${activeDockSection === 'books' ? 'active' : ''}`}
            onClick={() => setActiveDockSection('books')}
          >
            <h4>Books Upload</h4>
            <p>Upload books files, validate preview, and save books data.</p>
            <div className="portal-badge-row">
              <Badge label={hasBooksWork ? 'In Progress' : 'Not Started'} kind={hasBooksWork ? 'ok' : 'warn'} />
              <Badge label={`Drafts: ${booksDraftIds.length}`} kind={booksDraftIds.length ? 'ok' : 'info'} />
            </div>
          </button>
        </div>
        {activeDockSection === '26as' ? (
          <div className="quick-row dd-module-action-row">
            <div className="portal-field dd-module-fy-field">
              <label>FY / Tax Year</label>
              <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>
                {fyOptions.map((fy) => <option key={fy} value={fy}>{`FY ${fy}`}</option>)}
              </select>
            </div>
            <button className="btn-secondary dd-btn" onClick={() => { setActiveDockSection('26as'); void loadLatest26asPreview({ manual: true }); }} disabled={loading26asPreview}>
              {loading26asPreview ? 'Loading 26AS...' : 'Load 26AS From Database'}
            </button>
            <button className="btn-secondary dd-btn" onClick={() => setActiveDockSection('overview')}>Back To Module Cards</button>
          </div>
        ) : null}
      </Card>

      {activeDockSection !== 'overview' && statusMsg ? <Card title="Status"><p>{statusMsg}</p></Card> : null}

      {activeDockSection === '26as' ? (
        <>
      <Card title="Upload 26AS (ZIP + Parse)">
        <div className="quick-row dd-upload-row" style={{ flexWrap: 'wrap' }}>
          <div
            className={`dd-dropzone ${dragOver ? 'active' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDropFiles}
            onClick={() => folderInputRef.current?.click()}
          >
            <input ref={folderInputRef} type="file" accept=".zip,application/zip" onChange={(e) => onPickSource(e.target.files)} />
            <span>Drag and drop ZIP here or click to choose ZIP</span>
          </div>
          <button className="btn-upload dd-btn dd-upload-btn" onClick={uploadZip}>{requirePassword ? 'Retry with Password' : 'Upload ZIP'}</button>
          <button className="btn-primary dd-btn dd-convert-btn" onClick={convertUploadedData} disabled={!uploadedReady || convertBusy}>{convertBusy ? 'Converting...' : 'Convert'}</button>
          <button className="btn-secondary dd-btn" onClick={() => loadLatest26asPreview({ manual: true })} disabled={loading26asPreview || convertBusy}>{loading26asPreview ? 'Loading Preview...' : 'Load From Database'}</button>
        </div>
        <div className="quick-row dd-upload-meta-row" style={{ flexWrap: 'wrap' }}>
          <input
            type="password"
            placeholder="ZIP password (only if required)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <select value={selectedFile} onChange={(e) => setSelectedFile(e.target.value)} disabled={candidates.length <= 1}>
            <option value="">Select extracted file (if prompted)</option>
            {candidates.map((entry) => <option key={entry}>{entry}</option>)}
          </select>
          {requirePassword ? <Badge label="Password Required" kind="warn" /> : null}
          {candidates.length > 1 ? <Badge label="File Selection Required" kind="warn" /> : null}
        </div>
        <p>Picked: {pickedFiles.length} file(s) | ZIP: {zipFile?.name || '-'} | Progress: {uploadProgress}%</p>
        <div style={{ height: 8, background: '#dbeafe', borderRadius: 12 }}>
          <div style={{ width: `${uploadProgress}%`, height: '100%', background: 'linear-gradient(90deg,#06b6d4,#2563eb)', borderRadius: 12, transition: 'width .25s ease' }} />
        </div>
      </Card>

      <Card title="Header Extracted">
        {!headerReady ? <p style={{ margin: 0, color: '#6b7280' }}>No extracted data yet. Upload and Convert to view details.</p>
          : (
            <div className="quick-row header-badges" style={{ flexWrap: 'wrap' }}>
              <Badge label={`Assessee: ${header.name_of_assessee || '-'}`} kind="warn" />
              <Badge label={`PAN: ${header.pan || '-'}`} kind="info" />
              <Badge label={`Created: ${formatDisplayDate(header.file_creation_date)}`} kind="info" />
              <Badge label={`FY: ${compactYearRange(header.financial_year || '-')}`} kind="ok" />
              <Badge label={`AY: ${compactYearRange(header.assessment_year || '-')}`} kind="ok" />
              <Badge label={`Address: ${header.address || '-'}`} kind="info" />
              <Badge label={`Match Status: ${overallMatchStatus}`} kind={overallMatchStatus === 'Matched' ? 'ok' : overallMatchStatus === 'Mismatch' ? 'risk' : 'warn'} />
            </div>
          )}
      </Card>

      <Card title="26AS Data Preview">
        <section className="preview-section">
          <div className="quick-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="portal-badge-row">
              <Badge label={`Rows: ${filtered.length}`} kind="info" />
              <Badge label={`Batch: ${importBatchId || '-'}`} kind="warn" />
            </div>
            <button className={`preview-toggle ${show26asPreview ? 'expanded' : 'collapsed'}`} onClick={() => setShow26asPreview((value) => !value)}>
              <span className="preview-toggle-label">{show26asPreview ? 'Hide Preview' : 'Show Preview'}</span>
              <span className="preview-toggle-icon">{show26asPreview ? '^' : 'v'}</span>
            </button>
          </div>

          {show26asPreview ? (
            <>
              <div className="quick-row filters" style={{ flexWrap: 'wrap' }}>
                <input placeholder="Search any field" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
                <select value={partFilter} onChange={(e) => setPartFilter(e.target.value)}><option value="">All Parts</option><option>PART-I</option><option>PART-VI</option><option>PART-X</option></select>
                <input placeholder="Filter TAN" value={tanFilter} onChange={(e) => setTanFilter(e.target.value)} />
                <input placeholder="Filter section" value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} />
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="part">Part</option><option value="tan">TAN</option><option value="section_code">Section</option><option value="transaction_date">Transaction Date</option></select>
                <select value={sortDir} onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}><option value="asc">Asc</option><option value="desc">Desc</option></select>
                <label className="dd-page-size-control">
                  <span>Rows</span>
                  <select
                    value={String(form26asPreviewPageSize)}
                    onChange={(e) => {
                      setForm26asPreviewPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                  >
                    <option value="12">12</option>
                    <option value="25">25</option>
                    <option value="50">50</option>
                    <option value="100">100</option>
                    <option value="0">All</option>
                  </select>
                </label>
              </div>

              <div className="quick-row part-tabs" style={{ flexWrap: 'nowrap', marginBottom: 6 }}>
                {partsSummary.map((part) => <button key={part.part_name} className={selectedPart === part.part_name ? 'btn-primary dd-btn' : 'btn-secondary dd-btn'} onClick={() => setSelectedPart(part.part_name)}>{part.part_name} ({part.record_count})</button>)}
              </div>

              {activePart ? (
                <>
                  <p style={{ margin: '4px 0', fontWeight: 600 }}>
                    {activePart.part_name} {activePart.part_title ? `- ${activePart.part_title}` : ''} ({activePart.status})
                    {' '}| Parent-child mode: <span style={{ color: activePartHasParentChild ? '#15803d' : '#64748b' }}>{activePartHasParentChild ? 'ON' : 'OFF'}</span>
                  </p>
                  {activePart.status === 'NO_TRANSACTIONS' ? <p style={{ margin: 0 }}>No Transactions Present</p> : null}
                  {activePart.tables.map((table: any, tableIndex: number) => {
                    const tableRows = (table.rows || []) as Array<Record<string, unknown>>;
                    const tableColumns = (table.columns || []).map((column: string) => ({ key: column, label: friendlyColumn(column) }));
                    const tableKey = build26asPreviewTableKey(activePart.part_name, table.table_name, tableIndex);
                    const filteredTableRows = tableRows.filter((row) => rowMatches26asQuickFilters(
                      row,
                      String(activePart.part_name || ''),
                      search,
                      partFilter,
                      tanFilter,
                      sectionFilter
                    ));
                    return (
                      <div key={`${activePart.part_name}-${table.table_name}-${tableIndex}`} style={{ marginTop: 8 }}>
                        <p style={{ margin: '4px 0', fontWeight: 600 }}>{table.table_name} (Rows: {filteredTableRows.length})</p>
                        <DataDockFilterableTable
                          columns={tableColumns}
                          rows={filteredTableRows}
                          filters={form26asPreviewTableFilters[tableKey] || {}}
                          onFiltersChange={(next) => setForm26asPreviewTableFilters((current) => ({ ...current, [tableKey]: next }))}
                          sort={form26asPreviewTableSorts[tableKey] || null}
                          onSortChange={(next) => setForm26asPreviewTableSorts((current) => ({ ...current, [tableKey]: next }))}
                          page={page}
                          pageSize={form26asPreviewPageSize}
                          onPageChange={setPage}
                          resolveValue={(row, column) => row[column] ?? ''}
                          getRowKey={(row, index) => `${tableKey}-${String((row as any).row_no || (row as any)._row_no || index)}`}
                        />
                      </div>
                    );
                  })}
                </>
              ) : null}

              <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <Badge label={`Total Amount: ${fmt(totals.amount)}`} kind="ok" />
                <Badge label={`Total TDS/TCS: ${fmt(totals.tax)}`} kind="warn" />
                <Badge label={`Total Deposited: ${fmt(totals.deposited)}`} kind="ok" />
                {form26asPreviewPageSize <= 0 ? <Badge label="Showing all rows" kind="info" /> : null}
                <button className="btn-secondary dd-btn" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={form26asPreviewPageSize <= 0 || page <= 1}>Prev</button>
                <button className="btn-secondary dd-btn" onClick={() => setPage((p) => p + 1)} disabled={form26asPreviewPageSize <= 0}>Next</button>
                <button className="btn-secondary dd-btn" onClick={downloadExcel} disabled={!importBatchId}>Download Excel</button>
                <button className="btn-primary dd-btn" onClick={open26asSaveSummary} disabled={busy || !importBatchId}>{busy ? 'Saving...' : 'Save 26AS Data'}</button>
              </div>
            </>
          ) : null}
        </section>
      </Card>
      </>
      ) : null}

      {activeDockSection === 'books' ? (
      <Card title="Books Upload & Review">
        <section className="preview-section">
          <div className="quick-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="portal-badge-row">
              <Badge label="Full Workspace" kind="info" />
              <Badge label="Includes Transaction / Ledger / COA Upload" kind="ok" />
            </div>
            <button className={`preview-toggle ${showBooksWorkspace ? 'expanded' : 'collapsed'}`} onClick={() => setShowBooksWorkspace((value) => !value)}>
              <span className="preview-toggle-label">{showBooksWorkspace ? 'Hide Books Workspace' : 'Show Books Workspace'}</span>
              <span className="preview-toggle-icon">{showBooksWorkspace ? '^' : 'v'}</span>
            </button>
          </div>

          {showBooksWorkspace ? (
            <div style={{ border: '1px solid #dbeafe', borderRadius: 12, padding: 10, background: '#f8fbff' }}>
              <div className="portal-badge-row" style={{ marginBottom: 8 }}>
                <Badge label={`26AS Isolated Company ID: ${isolatedTdsCompanyId}`} kind="info" />
                <Badge label={`Scope: ${isolatedTdsCompanyName}`} kind="ok" />
              </div>
              <IsolatedTdsWorkspace
                companyId={isolatedTdsCompanyId}
                companyName={isolatedTdsCompanyName}
                profileEntityId={currentEntityContext.id}
                profileEntityName={selectedEntityName}
              />
            </div>
          ) : null}
        </section>
      </Card>
      ) : null}

      {save26asPopupOpen ? (
        <div className="dd-modal-backdrop">
          <div className="dd-modal-card dd-modal-card-wide">
            <div className="dd-modal-header">
              <h4>26AS Save Summary</h4>
              <p>Confirm save for selected entity and FY scope.</p>
            </div>
            <div className="dd-modal-body">
              <div className="portal-badge-row">
                <Badge label={`Entity: ${selectedEntityName}`} kind="info" />
                <Badge label={`FY: ${saveFinancialYear}`} kind="ok" />
                <Badge label={`AY: ${saveAssessmentYear}`} kind="ok" />
                <Badge label={`Rows: ${save26asSummaryCounts.total}`} kind="warn" />
                <Badge label={`Batch: ${importBatchId || '-'}`} kind="warn" />
              </div>

              <div className="dd-summary-stat-grid">
                <div className="dd-summary-stat-card">
                  <p>Total Rows</p>
                  <strong>{fmtNumber(save26asSummaryCounts.total)}</strong>
                </div>
                {save26asSummaryPartOptions.map((partName) => (
                  <div key={`summary-part-${partName}`} className="dd-summary-stat-card">
                    <p>{partName}</p>
                    <strong>{fmtNumber(save26asSummaryCounts.perPart[partName] || 0)}</strong>
                  </div>
                ))}
              </div>

              <div className="dd-summary-toolbar">
                <input
                  value={save26asSummarySearch}
                  onChange={(e) => { setSave26asSummarySearch(e.target.value); setSave26asSummaryPage(1); }}
                  placeholder="Search in save summary"
                />
                <select value={save26asSummaryPartFilter} onChange={(e) => { setSave26asSummaryPartFilter(e.target.value); setSave26asSummaryPage(1); }}>
                  <option value="all">All Parts</option>
                  {save26asSummaryPartOptions.map((partName) => (
                    <option key={`summary-filter-${partName}`} value={partName}>{partName}</option>
                  ))}
                </select>
                <select value={save26asSummarySortBy} onChange={(e) => setSave26asSummarySortBy(e.target.value as Save26asSummarySortBy)}>
                  <option value="part">Sort: Part</option>
                  <option value="name">Sort: Name</option>
                  <option value="tan">Sort: TAN</option>
                  <option value="section">Sort: Section</option>
                  <option value="transaction_date">Sort: Transaction Date</option>
                  <option value="amount">Sort: Amount</option>
                  <option value="tax">Sort: Tax</option>
                  <option value="deposited">Sort: Deposited</option>
                </select>
                <select value={save26asSummarySortDir} onChange={(e) => setSave26asSummarySortDir(e.target.value as SaveSummarySortDir)}>
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
                <span className="dd-summary-chip">Filtered Rows: {save26asFilteredRows.length}</span>
              </div>

              <div className="dd-summary-table-wrap">
                <table className="dd-summary-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Part</th>
                      <th>Deductor/Collector</th>
                      <th>TAN</th>
                      <th>Section</th>
                      <th>Transaction Date</th>
                      <th>Booking Date</th>
                      <th>Booking Status</th>
                      <th>Amount</th>
                      <th>Tax</th>
                      <th>Deposited</th>
                      <th>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {save26asSummaryPageRows.map((row) => (
                      <tr key={`26as-summary-${row.row_no}-${row.part}-${row.tan}`}>
                        <td>{row.row_no}</td>
                        <td>{row.part || '-'}</td>
                        <td>{row.name || '-'}</td>
                        <td>{row.tan || '-'}</td>
                        <td>{row.section_code || '-'}</td>
                        <td>{formatDisplayDate(row.transaction_date)}</td>
                        <td>{formatDisplayDate(row.booking_date)}</td>
                        <td>{row.booking_status || '-'}</td>
                        <td>{fmt(row.amount)}</td>
                        <td>{fmt(row.tax_value)}</td>
                        <td>{fmt(row.deposited)}</td>
                        <td>{row.remarks || '-'}</td>
                      </tr>
                    ))}
                    {!save26asSummaryPageRows.length ? (
                      <tr>
                        <td colSpan={12} className="dd-summary-empty">No rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="dd-summary-pagination">
                <div>Page {save26asSummarySafePage}/{save26asSummaryTotalPages}</div>
                <div className="dd-summary-pagination-actions">
                  <button className="btn-secondary" onClick={() => setSave26asSummaryPage((p) => Math.max(1, p - 1))}>Prev</button>
                  <button className="btn-secondary" onClick={() => setSave26asSummaryPage((p) => Math.min(save26asSummaryTotalPages, p + 1))}>Next</button>
                  <select value={save26asSummaryPageSize} onChange={(e) => { setSave26asSummaryPageSize(Number(e.target.value)); setSave26asSummaryPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>

              <div className="quick-row dd-summary-duplicate-row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
                <label className="dd-modal-label">Duplicate Handling</label>
                <select value={duplicateAction} onChange={(e) => setDuplicateAction(e.target.value)}>
                  <option value="skip">Skip duplicates</option>
                  <option value="overwrite_all">Overwrite all existing data</option>
                  <option value="append">Append to existing data</option>
                  <option value="replace">Replace existing batch (Legacy)</option>
                  <option value="new_version">Save as new version (Legacy)</option>
                </select>
              </div>
            </div>
            <div className="dd-modal-actions">
              <button className="btn-secondary" onClick={export26asSaveSummaryExcel} disabled={!save26asFilteredRows.length}>Export Excel</button>
              <button className="btn-secondary" onClick={() => setSave26asPopupOpen(false)} disabled={busy}>Cancel</button>
              <button className="btn-primary" onClick={performSaveRecords} disabled={busy || !importBatchId}>{busy ? 'Saving...' : 'Confirm Save'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {saveBooksPopupOpen ? (
        <div className="dd-modal-backdrop">
          <div className="dd-modal-card dd-modal-card-wide">
            <div className="dd-modal-header">
              <h4>Books Save Summary</h4>
              <p>Confirm save for selected entity and FY scope.</p>
            </div>
            <div className="dd-modal-body">
              <div className="portal-badge-row">
                <Badge label={`Entity: ${selectedEntityName}`} kind="info" />
                <Badge label={`FY: ${financialYear}`} kind="ok" />
                <Badge label={`AY: ${assessmentYear}`} kind="ok" />
                <Badge label={`Rows: ${saveBooksSummaryCounts.total}`} kind="warn" />
                <Badge label={`Valid: ${saveBooksSummaryCounts.valid}`} kind="ok" />
                <Badge label={`Invalid: ${saveBooksSummaryCounts.invalid}`} kind={saveBooksSummaryCounts.invalid ? 'risk' : 'ok'} />
                <Badge label={`Selected: ${saveBooksSummaryCounts.selected}`} kind="info" />
                <Badge label={`Selected Saveable: ${saveBooksSummaryCounts.selectedSaveable}`} kind="ok" />
              </div>

              <div className="dd-summary-stat-grid">
                <div className="dd-summary-stat-card">
                  <p>Total Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.total)}</strong>
                </div>
                <div className="dd-summary-stat-card">
                  <p>Valid Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.valid)}</strong>
                </div>
                <div className="dd-summary-stat-card">
                  <p>Invalid Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.invalid)}</strong>
                </div>
                <div className="dd-summary-stat-card">
                  <p>Selected Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.selected)}</strong>
                </div>
              </div>
              <div className="portal-badge-row">
                <Badge label={`New: ${saveBooksSummaryCounts.categories.new}`} kind="ok" />
                <Badge label={`Modified: ${saveBooksSummaryCounts.categories.modified}`} kind="warn" />
                <Badge label={`Deleted: ${saveBooksSummaryCounts.categories.deleted}`} kind="risk" />
                <Badge label={`Duplicate: ${saveBooksSummaryCounts.categories.duplicate}`} kind="info" />
                <Badge label={`Saveable: ${saveBooksSummaryCounts.saveable}`} kind="ok" />
              </div>

              <div className="dd-summary-toolbar">
                <button className="btn-secondary" onClick={() => applyBooksSummaryGlobalSelection(true)}>Select All Saveable</button>
                <button className="btn-secondary" onClick={() => applyBooksSummaryGlobalSelection(false)}>Clear Selection</button>
                <input
                  value={saveBooksSummarySearch}
                  onChange={(e) => { setSaveBooksSummarySearch(e.target.value); setSaveBooksSummaryPage(1); }}
                  placeholder="Search in save summary"
                />
                <select value={saveBooksSummaryCategoryFilter} onChange={(e) => { setSaveBooksSummaryCategoryFilter(e.target.value as 'all' | BooksSaveSummaryCategory); setSaveBooksSummaryPage(1); }}>
                  <option value="all">All Categories</option>
                  <option value="new">New</option>
                  <option value="modified">Modified</option>
                  <option value="deleted">Deleted</option>
                  <option value="duplicate">Duplicate</option>
                  <option value="invalid">Invalid</option>
                </select>
                <select value={saveBooksSummaryStatusFilter} onChange={(e) => { setSaveBooksSummaryStatusFilter(e.target.value as 'all' | 'valid' | 'invalid'); setSaveBooksSummaryPage(1); }}>
                  <option value="all">All Status</option>
                  <option value="valid">Valid</option>
                  <option value="invalid">Invalid</option>
                </select>
                <select value={saveBooksSummarySortBy} onChange={(e) => setSaveBooksSummarySortBy(e.target.value as SaveBooksSummarySortBy)}>
                  <option value="row">Sort: Row</option>
                  <option value="category">Sort: Category</option>
                  <option value="status">Sort: Status</option>
                  <option value="accounting_date">Sort: Accounting Date</option>
                  <option value="voucher_type">Sort: Voucher Type</option>
                  <option value="invoice_no">Sort: Invoice No</option>
                  <option value="party_name">Sort: Party Name</option>
                  <option value="pan">Sort: PAN</option>
                  <option value="invoice_total">Sort: Invoice Total</option>
                  <option value="tds_payable">Sort: TDS Payable</option>
                  <option value="tds_receivable">Sort: TDS Receivable</option>
                </select>
                <select value={saveBooksSummarySortDir} onChange={(e) => setSaveBooksSummarySortDir(e.target.value as SaveSummarySortDir)}>
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
                <select value={booksSummaryDuplicateMode} onChange={(e) => setBooksSummaryDuplicateMode(e.target.value as 'overwrite' | 'append')}>
                  <option value="overwrite">Duplicates: Overwrite</option>
                  <option value="append">Duplicates: Append</option>
                </select>
                <span className="dd-summary-chip">Filtered Rows: {saveBooksFilteredRows.length}</span>
              </div>

              <div className="dd-summary-table-wrap">
                <table className="dd-summary-table">
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Row</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Accounting Date</th>
                      <th>Voucher Type</th>
                      <th>Voucher No</th>
                      <th>Invoice Date</th>
                      <th>Invoice No</th>
                      <th>Party Name</th>
                      <th>PAN</th>
                      <th>TAN</th>
                      <th>Invoice Total</th>
                      <th>TDS Payable</th>
                      <th>TDS Receivable</th>
                      <th>Changes / Errors</th>
                    </tr>
                  </thead>
                  <tbody>
                    {saveBooksSummaryPageRows.map((row) => (
                      <tr key={`books-summary-${row.local_id}`} className={row.status === 'Invalid' ? 'dd-summary-row-invalid' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={row.selected}
                            disabled={!row.saveable}
                            onChange={(e) => toggleBooksSummarySelection(row.local_id, e.target.checked)}
                          />
                        </td>
                        <td>{row.row_no}</td>
                        <td>{saveCategoryLabel(row.category)}</td>
                        <td>
                          {row.row_status || row.status}
                          <div style={{ fontSize: 11, color: '#64748b' }}>{row.status}</div>
                        </td>
                        <td>{formatDisplayDate(row.accounting_date)}</td>
                        <td>{row.voucher_type || '-'}</td>
                        <td>{row.voucher_no || '-'}</td>
                        <td>{formatDisplayDate(row.invoice_date)}</td>
                        <td>{row.invoice_no || '-'}</td>
                        <td>{row.party_name || '-'}</td>
                        <td>{row.party_pan || '-'}</td>
                        <td>{row.party_tan || '-'}</td>
                        <td>{fmt(row.total_invoice_amount)}</td>
                        <td>{fmt(row.tds_payable_amount)}</td>
                        <td>{fmt(row.tds_receivable_amount)}</td>
                        <td>
                          {row.category === 'modified' && row.changed_fields.length ? (
                            <div style={{ maxHeight: 180, overflow: 'auto', border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 6 }}>
                              <table style={{ minWidth: 360, fontSize: 11 }}>
                                <thead>
                                  <tr style={{ textAlign: 'left', color: '#92400e' }}>
                                    <th style={{ padding: '4px 6px' }}>Field</th>
                                    <th style={{ padding: '4px 6px' }}>Old Value</th>
                                    <th style={{ padding: '4px 6px' }}>New Value</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {row.changed_fields.map((field) => {
                                    const oldValue = row.existing_data?.[field];
                                    const newValue = row.new_data?.[field];
                                    const oldText = BOOKS_NUMERIC_FIELDS.has(field) ? fmt(Number(oldValue || 0)) : String(oldValue || '-');
                                    const newText = BOOKS_NUMERIC_FIELDS.has(field) ? fmt(Number(newValue || 0)) : String(newValue || '-');
                                    return (
                                      <tr key={`${row.local_id}-${field}`} style={{ borderTop: '1px solid #fde68a' }}>
                                        <td style={{ padding: '4px 6px', fontWeight: 600 }}>{booksSummaryFieldLabel(field)}</td>
                                        <td style={{ padding: '4px 6px', color: '#b91c1c' }}>{oldText}</td>
                                        <td style={{ padding: '4px 6px', color: '#065f46', fontWeight: 600 }}>{newText}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ) : row.category === 'deleted' ? (
                            <span style={{ color: '#b91c1c' }}>Marked for deletion from saved records.</span>
                          ) : row.category === 'duplicate' ? (
                            <span style={{ color: '#6d28d9' }}>Duplicate row with no field changes.</span>
                          ) : row.category === 'invalid' ? (
                            <span style={{ color: '#b91c1c' }}>{row.error_text || 'Validation failed.'}</span>
                          ) : (
                            <span style={{ color: '#475569' }}>Ready to save.</span>
                          )}
                          {!row.saveable ? <div style={{ marginTop: 4, fontSize: 11, color: '#64748b' }}>Not saveable</div> : null}
                        </td>
                      </tr>
                    ))}
                    {!saveBooksSummaryPageRows.length ? (
                      <tr>
                        <td colSpan={16} className="dd-summary-empty">No rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="dd-summary-pagination">
                <div>Page {saveBooksSummarySafePage}/{saveBooksSummaryTotalPages}</div>
                <div className="dd-summary-pagination-actions">
                  <button className="btn-secondary" onClick={() => setSaveBooksSummaryPage((p) => Math.max(1, p - 1))}>Prev</button>
                  <button className="btn-secondary" onClick={() => setSaveBooksSummaryPage((p) => Math.min(saveBooksSummaryTotalPages, p + 1))}>Next</button>
                  <select value={saveBooksSummaryPageSize} onChange={(e) => { setSaveBooksSummaryPageSize(Number(e.target.value)); setSaveBooksSummaryPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="dd-modal-actions">
              <button className="btn-secondary" onClick={exportBooksSaveSummaryExcel} disabled={!saveBooksFilteredRows.length}>Export Excel</button>
              <button className="btn-secondary" onClick={() => setSaveBooksPopupOpen(false)} disabled={booksBusy}>Cancel</button>
              <button className="btn-primary" onClick={performSaveBooksData} disabled={booksBusy || saveBooksSummaryCounts.selected === 0}>{booksBusy ? 'Saving...' : 'Confirm Save'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}


export function ImportHistory() {
  const [data, setData] = useState<any>({ batches: [], documents: [] });
  const [stateMsg, setStateMsg] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  async function load() {
    try {
      setData(await apiGet('/data/import-history'));
      setStateMsg('');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  useEffect(() => { load(); }, []);
  const batches = [...(data.batches || [])].reverse();
  const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
  const paged = batches.slice((page - 1) * pageSize, page * pageSize);
  return (
    <Card title="Import History">
      <div className="quick-row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <button onClick={load}>Refresh</button>
        <div className="quick-row">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
          <span>Page {page}/{totalPages}</span>
          <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
        </div>
      </div>
      {stateMsg && <p>{stateMsg}</p>}
      <GridTable columns={['Batch', 'Status', 'Errors', 'Created']} rows={paged.map((b: any) => ({ Batch: b.id.slice(0, 8), Status: b.status, Errors: b.errorCount, Created: formatDisplayDateTime(b.createdAt) }))} />
    </Card>
  );
}

export function DataPreview() {
  const [data, setData] = useState<any>({ form26as: [], books: [] });
  const [view, setView] = useState<'26AS' | 'Books'>('26AS');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [stateMsg, setStateMsg] = useState('');
  async function load() {
    try {
      setData(await apiGet('/data/preview'));
      setStateMsg('');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  useEffect(() => { load(); }, []);
  const rows = (view === '26AS' ? data.form26as : data.books).filter((x: any) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return [x.pan, x.tan, x.deductorName, x.section].join(' ').toLowerCase().includes(needle);
  });
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const paged = rows.slice((page - 1) * pageSize, page * pageSize);
  return (
    <Card title="Data Preview">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={view} onChange={(e) => { setView(e.target.value as '26AS' | 'Books'); setPage(1); }}>
          <option>26AS</option>
          <option>Books</option>
        </select>
        <input placeholder="Search PAN/TAN/Deductor/Section" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Badge label={`Rows: ${rows.length}`} kind="info" />
        <Badge label={`TDS Sum: ${fmt(rows.reduce((sum: number, x: any) => sum + Number(x.tdsDeducted || 0), 0))}`} kind="ok" />
        <button onClick={load}>Refresh</button>
      </div>
      {stateMsg && <p>{stateMsg}</p>}
      <GridTable columns={['PAN', 'TAN', 'Deductor', 'Section', 'TDS', 'Quarter']} rows={paged.map((x: any) => ({ PAN: x.pan, TAN: x.tan, Deductor: x.deductorName, Section: x.section, TDS: fmt(x.tdsDeducted), Quarter: x.quarter || '-' }))} />
      <div className="quick-row" style={{ marginTop: 8 }}>
        <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
        <span>Page {page}/{totalPages}</span>
        <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
      </div>
    </Card>
  );
}

export const screenRegistry: Record<string, React.ComponentType> = {
  'Tax Hub Dashboard': TaxHubDashboard,
  'Profile': Profile,
  'Client Vault List': ClientVaultList,
  'Add/Edit Client': ClientVaultList,
  'Client Detail': ClientVaultList,
  'Year Detail': ClientVaultList,
  'Data Dock Upload': DataDockUpload,
  'TDS Receivables': TdsReceivables,
  'Credilink': CredilinkPage,
  'ReconHub': ReconHubPage,
  'Report': ReportPage,
  'Import History': ImportHistory,
  'Data Preview': DataPreview
};

