import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { Badge, Card, GridTable } from '../../components/Ui';
import { formatInr } from '../../lib/currency';
import { formatDisplayDate, formatDisplayDateTime, parseDisplayDate } from '../../lib/dateFormat';
import {
  assessmentYearFromFinancialYear,
  buildReconHubFinancialYears,
  getReconHubEntityContext,
  loadReconHubSavedTable,
  loadReconHubSnapshot,
  saveReconHubSavedTable,
  startReconHubReconciliation,
} from './reconHubApi';
import { getSectionDetailsReportYear } from '../report/sectionDetailsData';
import type {
  ReconHubBooksSource,
  ReconHubFrequency,
  ReconHubMonth,
  ReconHubPeriodSelection,
  ReconHubPreviewRow,
  ReconHubQuarter,
  ReconHubRun,
  ReconHubSavedTableRecord,
  ReconHubSnapshot,
} from './reconHubTypes';
import './ReconHubPage.css';

const EMPTY_SNAPSHOT: ReconHubSnapshot = {
  dashboard: {},
  preview: { form26as: [], books: [] },
  imports: { batches: [], documents: [] },
  runs: [],
  reconciliation: {},
};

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

type ReconHubTableColumnKey =
  | 'slNo'
  | 'partyTan'
  | 'partyName'
  | 'sectionNo'
  | 'transactionDate'
  | 'taxable26as'
  | 'booksTaxable'
  | 'taxableDifference'
  | 'tds26as'
  | 'booksTds'
  | 'tdsDifference'
  | 'status'
  | 'remarks';

type ReconHubTableColumn = {
  key: ReconHubTableColumnKey;
  label: string;
  align?: 'left' | 'right';
};

type ReconHubRowStatus = 'Matched' | 'Difference' | 'Not in 26AS' | 'Missing in Books';

type ReconHubTableRow = {
  slNo: number;
  partyTan: string;
  partyName: string;
  sectionNo: string;
  transactionDate: string;
  taxable26as: number;
  booksTaxable: number;
  taxableDifference: number;
  tds26as: number;
  booksTds: number;
  tdsDifference: number;
  status: ReconHubRowStatus;
  remarks: string;
};

type ReconHubAggregate = {
  partyTan: string;
  partyName: string;
  sectionNo: string;
  transactionDate: string;
  taxable: number;
  tds: number;
  rowCount: number;
};

type ReconHubPreviewSource = 'form26as' | 'books';
type ReconHubGroupByKey = 'tan' | 'sectionNo' | 'transactionDate';
type ReconHubGroupingState = Record<ReconHubGroupByKey, boolean>;
type ReconHubTableFilters = Partial<Record<ReconHubTableColumnKey, string[]>>;
type ReconHubTableSort = { col: ReconHubTableColumnKey; dir: 'asc' | 'desc' } | null;
type ReconHubReconcileProgressStatus = 'running' | 'completed' | 'failed';

type ReconHubReconcileProgress = {
  status: ReconHubReconcileProgressStatus;
  startedAt: number;
  updatedAt: number;
  estimatedMs: number;
  percent: number;
  completedAt?: number;
};

type ReconHubFilterPopupState = {
  open: boolean;
  col: ReconHubTableColumnKey | null;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

const RECON_TABLE_COLUMNS: ReconHubTableColumn[] = [
  { key: 'slNo', label: 'Sl. No.', align: 'right' },
  { key: 'partyTan', label: 'Party TAN' },
  { key: 'partyName', label: 'Party Name' },
  { key: 'sectionNo', label: 'Section No.' },
  { key: 'transactionDate', label: 'Transaction Date' },
  { key: 'taxable26as', label: '26AS Taxable', align: 'right' },
  { key: 'booksTaxable', label: 'Books Taxable', align: 'right' },
  { key: 'taxableDifference', label: 'Taxable Difference', align: 'right' },
  { key: 'tds26as', label: '26AS Tax', align: 'right' },
  { key: 'booksTds', label: 'Books Tax', align: 'right' },
  { key: 'tdsDifference', label: 'Tax Difference', align: 'right' },
  { key: 'status', label: 'Status' },
  { key: 'remarks', label: 'Remarks' },
];

const RECON_TABLE_COLUMN_LABELS = RECON_TABLE_COLUMNS.reduce((acc, column) => {
  acc[column.key] = column.label;
  return acc;
}, {} as Record<ReconHubTableColumnKey, string>);

const DEFAULT_FILTER_POPUP_STATE: ReconHubFilterPopupState = {
  open: false,
  col: null,
  top: 0,
  left: 0,
  width: 280,
  maxHeight: 420,
};

const TAN_PATTERN = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const DATE_LIKE_TEXT_PATTERN = /^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$|^\d{4}-\d{2}-\d{2}$/i;
const SECTION_LIKE_TEXT_PATTERN = /^[0-9]{3}[A-Z]{0,2}$/i;

const FORM26AS_TAN_KEYS = [
  'tan',
  'tan_of_deductor',
  'tan_of_collector',
  'Tan Of Deductor',
  'Tan Of Collector',
  'TAN',
  'deductorTan',
  'deductor_tan',
  'collectorTan',
  'collector_tan',
  'deductor_tan_no',
  'deductorTanNo',
  'deductor_tan_number',
  'form26asTan',
];

const BOOKS_TAN_KEYS = [
  'party_tan',
  'partyTan',
  'Party TAN',
  'tan',
  'TAN',
  'booksTan',
];

const FORM26AS_PARTY_NAME_KEYS = [
  'name_of_deductor',
  'name_of_collector',
  'Name Of Deductor',
  'Name Of Collector',
  'deductor_name',
  'deductorName',
  'collector_name',
  'collectorName',
];

const BOOKS_PARTY_NAME_KEYS = [
  'party_name',
  'partyName',
  'Party Name',
  'deductor',
  'ledgerName',
  'ledger_name',
  'vendorName',
  'vendor_name',
  'customerName',
  'customer_name',
];

const SECTION_KEYS = [
  'section_code',
  'section',
  'sectionNo',
  'section_no',
  'Section',
  'Section No',
  'tds_section',
  'expense_head_classification',
  'classification',
];

const FORM26AS_TRANSACTION_DATE_KEYS = [
  'transaction_date',
  'transactionDate',
  'Transaction Date',
  'date_of_payment_credited',
  'date_of_payment_credit',
  'date',
];

const BOOKS_TRANSACTION_DATE_KEYS = [
  'transaction_date',
  'transactionDate',
  'accounting_date',
  'invoice_date',
  'date',
];

const FORM26AS_TAXABLE_AMOUNT_KEYS = [
  'amount_paid_or_credited',
  'amount_paid_or_debited',
  'Amount Paid Credited Rs',
  'Amount Paid/Debited Rs',
  'amountPaidCredited',
  'amountPaidOrCredited',
  'taxableAmount',
  'grossAmount',
  'taxable_value',
  'taxableValue',
  'amount',
];

const BOOKS_TAXABLE_AMOUNT_KEYS = [
  'taxable_value',
  'taxableValue',
  'booksTaxable',
  'taxableAmount',
  'taxable_amount',
  'taxable',
  'transactionAmount',
  'transaction_amount',
];

const FORM26AS_TDS_AMOUNT_KEYS = [
  'tds_deducted',
  'tdsDeducted',
  'Tax Deducted Rs',
  'Tax Collected Rs',
  'tax_value',
  'taxValue',
  'tax_collected',
  'tdsAmount',
  'tds_amount',
  'tds',
  'tax',
];

const BOOKS_TDS_AMOUNT_KEYS = [
  'tds_receivable_amount',
  'tdsReceivableAmount',
  'booksTdsAmount',
  'tds_payable_amount',
  'tdsPayableAmount',
  'tdsAmount',
  'tds_amount',
  'tds',
  'tdsDeducted',
  'tds_deducted',
  'taxDeducted',
  'tax_deducted',
  'taxDeposited',
  'tax_deposited',
  'deductedAmount',
  'deducted_amount',
  'amountOfTaxDeducted',
  'amount_of_tax_deducted',
  'tax',
];

const TAXABLE_BLOCK_COLUMNS = new Set<ReconHubTableColumnKey>(['taxable26as', 'booksTaxable', 'taxableDifference']);
const TDS_BLOCK_COLUMNS = new Set<ReconHubTableColumnKey>(['tds26as', 'booksTds', 'tdsDifference']);
const DIFFERENCE_COLUMNS = new Set<ReconHubTableColumnKey>(['taxableDifference', 'tdsDifference']);

const GROUP_BY_OPTIONS: Array<{ key: ReconHubGroupByKey; label: string }> = [
  { key: 'tan', label: 'TAN' },
  { key: 'sectionNo', label: 'Section No.' },
  { key: 'transactionDate', label: 'Transaction Date' },
];

const RECON_STATUS_OPTIONS: ReconHubRowStatus[] = ['Matched', 'Difference', 'Not in 26AS', 'Missing in Books'];

const DEFAULT_GROUPING: ReconHubGroupingState = {
  tan: true,
  sectionNo: false,
  transactionDate: false,
};

const MULTIPLE_SECTIONS_LABEL = 'Multiple';
const RECON_HUB_LAST_STATE_KEY = 'taxlens_26as_reconhub_last_state_v3';

function visibleReconTableColumns(grouping: ReconHubGroupingState) {
  return RECON_TABLE_COLUMNS.filter((column) => {
    if (column.key === 'partyTan' || column.key === 'partyName') return grouping.tan;
    if (column.key === 'sectionNo') return grouping.sectionNo;
    if (column.key === 'transactionDate') return grouping.transactionDate;
    return true;
  });
}

function fmtCount(value: unknown) {
  return new Intl.NumberFormat('en-IN').format(Number(value || 0));
}

function fmtAmount(value: unknown) {
  return formatInr(Number(value || 0));
}

function fmtDate(value?: string) {
  return formatDisplayDateTime(value);
}

function fmtSavedDate(value?: string) {
  return value ? formatDisplayDateTime(value) : 'Not saved yet';
}

function shortId(value?: string) {
  return value ? value.slice(0, 8) : '-';
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function estimateReconHubReconciliationMs(form26asRows: number, booksRows: number) {
  const rowVolume = Math.max(1, Number(form26asRows || 0) + Number(booksRows || 0));
  return clampNumber(6000 + rowVolume * 18, 7000, 45000);
}

function formatProgressDuration(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (!minutes) return `${seconds}s`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

function latestRun(runs: ReconHubRun[]) {
  return [...runs].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
}

type ReconHubPersistedState = {
  entityId: string;
  clientYearId: string;
  snapshot: ReconHubSnapshot;
  booksSource: ReconHubBooksSource;
  financialYear: string;
  frequency: ReconHubFrequency;
  quarter: ReconHubQuarter;
  month: ReconHubMonth;
  fromDate: string;
  toDate: string;
  grouping: ReconHubGroupingState;
  reconcileProgress: ReconHubReconcileProgress | null;
  loadedAt: string;
  savedAt: string;
};

function readReconHubPersistedState(entity: ReturnType<typeof getReconHubEntityContext>): ReconHubPersistedState | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(RECON_HUB_LAST_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReconHubPersistedState>;
    const entityId = String(entity.id || '');
    if (!entityId || String(parsed.entityId || '') !== entityId) return null;
    if (String(parsed.clientYearId || '') !== String(entity.activeClientYearId || '')) return null;
    if (!parsed.snapshot || typeof parsed.snapshot !== 'object') return null;
    return {
      entityId,
      clientYearId: String(parsed.clientYearId || ''),
      snapshot: parsed.snapshot as ReconHubSnapshot,
      booksSource: (parsed.booksSource || 'edox_connector') as ReconHubBooksSource,
      financialYear: String(parsed.financialYear || entity.financialYear || ''),
      frequency: (parsed.frequency || 'yearly') as ReconHubFrequency,
      quarter: (parsed.quarter || 'Q1') as ReconHubQuarter,
      month: (parsed.month || 'April') as ReconHubMonth,
      fromDate: String(parsed.fromDate || ''),
      toDate: String(parsed.toDate || ''),
      grouping: parsed.grouping || DEFAULT_GROUPING,
      reconcileProgress: parsed.reconcileProgress || null,
      loadedAt: String(parsed.loadedAt || ''),
      savedAt: String(parsed.savedAt || ''),
    };
  } catch {
    return null;
  }
}

function writeReconHubPersistedState(state: ReconHubPersistedState) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(RECON_HUB_LAST_STATE_KEY, JSON.stringify(state));
  } catch {
    // Large uploaded previews can exceed the browser storage quota; the UI can still reload normally.
  }
}

function compareText(a: string, b: string) {
  return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFileToken(value: unknown) {
  return String(value || 'ENTITY').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'ENTITY';
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function exportReconRowsAsExcel(fileName: string, columns: ReconHubTableColumn[], rows: ReconHubTableRow[]) {
  const exportRows = rows.map((row) => {
    const next: Record<string, string | number> = {};
    columns.forEach((column) => {
      const value = row[column.key];
      next[column.label] = typeof value === 'number' ? value : formatReconTableCell(row, column);
    });
    return next;
  });
  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'ReconHub');
  const binary = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  triggerBlobDownload(
    new Blob([binary], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    fileName,
  );
}

function printReconRowsAsPdf(title: string, columns: ReconHubTableColumn[], rows: ReconHubTableRow[]) {
  if (typeof window === 'undefined') return false;
  const printWindow = window.open('', '_blank', 'noopener,noreferrer');
  if (!printWindow) return false;
  const header = columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('');
  const body = rows.map((row) => (
    `<tr>${columns.map((column) => `<td>${escapeHtml(formatReconTableCell(row, column))}</td>`).join('')}</tr>`
  )).join('');
  printWindow.document.write(`
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>${escapeHtml(title)}</title>
        <style>
          body { color: #0f172a; font-family: Arial, sans-serif; margin: 24px; }
          h1 { font-size: 18px; margin: 0 0 12px; }
          table { border-collapse: collapse; font-size: 10px; width: 100%; }
          th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; }
          th { background: #f1f5f9; }
          td { vertical-align: top; }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(title)}</h1>
        <table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>
      </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  window.setTimeout(() => printWindow.print(), 250);
  return true;
}

function normalizeColumnName(value: string) {
  return value.replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function hasUsableValue(value: unknown) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function normalizeText(value: unknown) {
  if (!hasUsableValue(value)) return '';
  return String(value).trim();
}

function normalizeTanDisplay(value: unknown) {
  const text = normalizeText(value).toUpperCase();
  return TAN_PATTERN.test(text) ? text : '';
}

function normalizePartyNameDisplay(value: unknown) {
  const text = normalizeText(value);
  if (!text || text === '-') return '';
  if (DATE_LIKE_TEXT_PATTERN.test(text)) return '';
  if (TAN_PATTERN.test(text.toUpperCase())) return '';
  if (SECTION_LIKE_TEXT_PATTERN.test(text.toUpperCase())) return '';
  return text;
}

function normalizeSectionDisplay(value: unknown) {
  const text = normalizeText(value).toUpperCase();
  if (!text || text === '-') return '';
  return DATE_LIKE_TEXT_PATTERN.test(text) ? '' : text;
}

function isRealSectionDisplay(value: string) {
  const text = normalizeSectionDisplay(value);
  return Boolean(text && text !== 'ALL SECTIONS');
}

function resolveReconSectionDisplay(form26asSection: string | undefined, booksSection: string | undefined) {
  const formSection = normalizeSectionDisplay(form26asSection);
  const bookSection = normalizeSectionDisplay(booksSection);
  const hasFormSection = isRealSectionDisplay(formSection);
  const hasBookSection = isRealSectionDisplay(bookSection);
  if (hasFormSection && hasBookSection) return formSection === bookSection ? formSection : bookSection;
  if (hasBookSection) return bookSection;
  if (hasFormSection) return formSection;
  return '-';
}

function normalizeSectionDescriptionKey(value: unknown) {
  return normalizeText(value)
    .toUpperCase()
    .replace(/\bSECTION\b/g, '')
    .replace(/\s+/g, '');
}

function sectionDescriptionRoot(value: unknown) {
  return normalizeSectionDescriptionKey(value).replace(/\([^)]*\)/g, '');
}

function buildSectionDescriptionLookup(financialYear: string) {
  const yearData = getSectionDetailsReportYear(financialYear);
  const exact = new Map<string, string>();
  const byRoot = new Map<string, string[]>();

  yearData.rows.forEach((row) => {
    const description = `${row.sectionNo} - ${row.description}`;
    const exactKey = normalizeSectionDescriptionKey(row.sectionNo);
    const rootKey = sectionDescriptionRoot(row.sectionNo);
    if (exactKey) exact.set(exactKey, description);
    if (rootKey) {
      const list = byRoot.get(rootKey) || [];
      list.push(description);
      byRoot.set(rootKey, list);
    }
  });

  return { financialYear: yearData.financialYear, exact, byRoot };
}

function resolveSectionDescription(value: string, lookup: ReturnType<typeof buildSectionDescriptionLookup>) {
  const sectionNo = normalizeSectionDisplay(value);
  if (!sectionNo || sectionNo === '-' || sectionNo === 'MULTIPLE' || sectionNo === 'ALL SECTIONS') return '';

  const exact = lookup.exact.get(normalizeSectionDescriptionKey(sectionNo));
  if (exact) return `FY ${lookup.financialYear}: ${exact}`;

  const variants = lookup.byRoot.get(sectionDescriptionRoot(sectionNo)) || [];
  if (!variants.length) return '';
  const visible = variants.slice(0, 4).join(' | ');
  return `FY ${lookup.financialYear}: ${visible}${variants.length > 4 ? ' | More variants in Report' : ''}`;
}

function normalizePartyNameForKey(value: string) {
  return value
    .replace(/\b(?:pvt|private|limited|ltd|llp|inc|company|co)\b\.?/gi, '')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();
}

function pickValue(row: ReconHubPreviewRow, keys: string[]) {
  for (const key of keys) {
    if (hasUsableValue(row[key])) return row[key];
  }

  const wanted = new Set(keys.map(normalizeColumnName));
  for (const [key, value] of Object.entries(row)) {
    if (wanted.has(normalizeColumnName(key)) && hasUsableValue(value)) return value;
  }

  return null;
}

function parseNumericAmount(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;
  const isBracketNegative = /^\(.*\)$/.test(trimmed);
  const clean = trimmed
    .replace(/\b(?:rs\.?|inr)\b/gi, '')
    .replace(/\u20b9/g, '')
    .replace(/,/g, '')
    .replace(/[()]/g, '')
    .trim();
  if (!clean) return null;

  const parsed = Number(clean);
  if (!Number.isFinite(parsed)) return null;
  return isBracketNegative ? -parsed : parsed;
}

function amountFromKeys(row: ReconHubPreviewRow, keys: string[]) {
  for (const key of keys) {
    const parsed = parseNumericAmount(row[key]);
    if (parsed !== null) return parsed;
  }

  const wanted = new Set(keys.map(normalizeColumnName));
  for (const [key, value] of Object.entries(row)) {
    if (!wanted.has(normalizeColumnName(key))) continue;
    const parsed = parseNumericAmount(value);
    if (parsed !== null) return parsed;
  }

  return 0;
}

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

function dateKeyFromParts(year: number, month: number, day: number) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseDateValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const excelDate = new Date(excelEpoch + value * 24 * 60 * 60 * 1000);
    return Number.isNaN(excelDate.getTime()) ? null : excelDate;
  }

  const text = normalizeText(value);
  if (!text || text === '-') return null;

  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const date = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmy) {
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    const date = new Date(year, Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toDateKey(date: Date) {
  return dateKeyFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function dateKeyToTime(value: string) {
  const date = parseDateValue(value);
  if (!date) return null;
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function normalizeDateDisplay(value: unknown) {
  const parsed = parseDateValue(value);
  if (parsed) return formatDisplayDate(parsed);
  return normalizeText(value) || '-';
}

function financialYearStartYear(financialYear: string) {
  const start = Number(String(financialYear || '').split('-')[0]);
  return Number.isFinite(start) ? start : new Date().getFullYear();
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

function buildReconHubPeriodRange(financialYear: string, selection: ReconHubPeriodSelection) {
  const startYear = financialYearStartYear(financialYear);
  let from = dateKeyFromParts(startYear, 4, 1);
  let to = dateKeyFromParts(startYear + 1, 3, 31);
  let label = `FY ${financialYear}`;

  if (selection.frequency === 'quarterly') {
    const ranges: Record<ReconHubQuarter, { from: string; to: string }> = {
      Q1: { from: dateKeyFromParts(startYear, 4, 1), to: dateKeyFromParts(startYear, 6, 30) },
      Q2: { from: dateKeyFromParts(startYear, 7, 1), to: dateKeyFromParts(startYear, 9, 30) },
      Q3: { from: dateKeyFromParts(startYear, 10, 1), to: dateKeyFromParts(startYear, 12, 31) },
      Q4: { from: dateKeyFromParts(startYear + 1, 1, 1), to: dateKeyFromParts(startYear + 1, 3, 31) },
    };
    const next = ranges[selection.quarter || 'Q1'];
    from = next.from;
    to = next.to;
    label = `${selection.quarter || 'Q1'} (${formatDisplayDate(from)} to ${formatDisplayDate(to)})`;
  } else if (selection.frequency === 'monthly') {
    const next = monthYearForFinancialYear(financialYear, selection.month || 'April');
    from = dateKeyFromParts(next.year, next.month, 1);
    to = dateKeyFromParts(next.year, next.month, monthEndDay(next.year, next.month));
    label = `${selection.month || 'April'} (${formatDisplayDate(from)} to ${formatDisplayDate(to)})`;
  } else if (selection.frequency === 'custom') {
    if (!selection.fromDate || !selection.toDate) return null;
    from = selection.fromDate;
    to = selection.toDate;
    label = `Custom (${formatDisplayDate(from)} to ${formatDisplayDate(to)})`;
  }

  const fromTime = dateKeyToTime(from);
  const toTime = dateKeyToTime(to);
  if (fromTime === null || toTime === null) return null;
  return { from, to, fromTime, toTime, label };
}

function getRowTransactionDate(row: ReconHubPreviewRow, source: ReconHubPreviewSource) {
  const keys = source === 'form26as' ? FORM26AS_TRANSACTION_DATE_KEYS : BOOKS_TRANSACTION_DATE_KEYS;
  return normalizeDateDisplay(pickValue(row, keys));
}

function filterRowsByPeriod(rows: ReconHubPreviewRow[] = [], source: ReconHubPreviewSource, range: ReturnType<typeof buildReconHubPeriodRange>, frequency: ReconHubFrequency) {
  if (!range) return rows;

  return rows.filter((row) => {
    const rawDate = pickValue(row, source === 'form26as' ? FORM26AS_TRANSACTION_DATE_KEYS : BOOKS_TRANSACTION_DATE_KEYS);
    const parsed = parseDateValue(rawDate);
    if (!parsed) return frequency === 'yearly';
    const rowTime = Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
    return rowTime >= range.fromTime && rowTime <= range.toTime;
  });
}

function buildGroupDisplayValue(value: string, selected: boolean, fallback: string) {
  if (!selected) return fallback;
  return value || '-';
}

function mergeSectionDisplayValue(current: string, next: string, groupingBySection: boolean) {
  const nextSection = normalizeSectionDisplay(next);
  const currentSection = normalizeSectionDisplay(current);

  if (!nextSection) return currentSection && currentSection !== 'ALL SECTIONS' ? current : '-';
  if (groupingBySection) return currentSection && currentSection !== '-' && currentSection !== 'ALL SECTIONS' ? current : nextSection;
  if (!currentSection || currentSection === '-' || currentSection === 'ALL SECTIONS') return nextSection;
  if (currentSection === 'MULTIPLE') return MULTIPLE_SECTIONS_LABEL;
  return currentSection === nextSection ? currentSection : MULTIPLE_SECTIONS_LABEL;
}

function buildGroupedTanKey(partyTan: string, partyName: string) {
  const tan = partyTan.trim().toUpperCase();
  const name = normalizePartyNameForKey(partyName);
  if (tan) return `tan:${tan}`;
  if (name) return `name:${name}`;
  return 'tan:__blank__';
}

function buildReconGroupKey(attrs: Pick<ReconHubAggregate, 'partyTan' | 'partyName' | 'sectionNo' | 'transactionDate'>, grouping: ReconHubGroupingState) {
  const parts: string[] = [];
  if (grouping.tan) parts.push(buildGroupedTanKey(attrs.partyTan, attrs.partyName));
  if (grouping.sectionNo) parts.push(`section:${attrs.sectionNo.trim().toUpperCase() || '__blank__'}`);
  if (grouping.transactionDate) parts.push(`date:${attrs.transactionDate || '__blank__'}`);
  return parts.length ? parts.join('|') : 'total';
}

function collectPreviewRows(rows: ReconHubPreviewRow[] = [], source: ReconHubPreviewSource, grouping: ReconHubGroupingState) {
  const map = new Map<string, ReconHubAggregate>();
  const taxableKeys = source === 'form26as' ? FORM26AS_TAXABLE_AMOUNT_KEYS : BOOKS_TAXABLE_AMOUNT_KEYS;
  const tdsKeys = source === 'form26as' ? FORM26AS_TDS_AMOUNT_KEYS : BOOKS_TDS_AMOUNT_KEYS;
  const tanKeys = source === 'form26as' ? FORM26AS_TAN_KEYS : BOOKS_TAN_KEYS;
  const partyNameKeys = source === 'form26as' ? FORM26AS_PARTY_NAME_KEYS : BOOKS_PARTY_NAME_KEYS;

  rows.forEach((row) => {
    const partyTan = normalizeTanDisplay(pickValue(row, tanKeys));
    const partyName = normalizePartyNameDisplay(pickValue(row, partyNameKeys));
    const sectionNo = normalizeSectionDisplay(pickValue(row, SECTION_KEYS));
    const transactionDate = getRowTransactionDate(row, source);
    const key = buildReconGroupKey({ partyTan, partyName, sectionNo, transactionDate }, grouping);
    const aggregate = map.get(key) || {
      partyTan: buildGroupDisplayValue(partyTan, grouping.tan, 'All TANs'),
      partyName: buildGroupDisplayValue(partyName, grouping.tan, 'All Parties'),
      sectionNo: mergeSectionDisplayValue('', sectionNo, grouping.sectionNo),
      transactionDate: buildGroupDisplayValue(transactionDate, grouping.transactionDate, 'All Dates'),
      taxable: 0,
      tds: 0,
      rowCount: 0,
    };

    if (grouping.tan && aggregate.partyTan === '-' && partyTan) aggregate.partyTan = partyTan;
    if (grouping.tan && aggregate.partyName === '-' && partyName) aggregate.partyName = partyName;
    aggregate.sectionNo = mergeSectionDisplayValue(aggregate.sectionNo, sectionNo, grouping.sectionNo);
    if (grouping.transactionDate && aggregate.transactionDate === '-' && transactionDate) aggregate.transactionDate = transactionDate;
    aggregate.taxable += amountFromKeys(row, taxableKeys);
    aggregate.tds += amountFromKeys(row, tdsKeys);
    aggregate.rowCount += 1;
    map.set(key, aggregate);
  });

  return map;
}

function almostZero(value: number) {
  return Math.abs(value) < 1;
}

function deriveStatus(form26as?: ReconHubAggregate, books?: ReconHubAggregate, taxableDifference = 0, tdsDifference = 0): ReconHubTableRow['status'] {
  if (!form26as) return 'Not in 26AS';
  if (!books) return 'Missing in Books';
  if (almostZero(taxableDifference) && almostZero(tdsDifference)) return 'Matched';
  return 'Difference';
}

function deriveRemarks(status: ReconHubTableRow['status'], taxableDifference: number, tdsDifference: number) {
  if (status === 'Matched') return 'Ready';
  if (status === 'Missing in Books') return 'Books data not found';
  if (status === 'Not in 26AS') return '26AS data not found';

  const notes: string[] = [];
  if (!almostZero(taxableDifference)) notes.push('Taxable variance');
  if (!almostZero(tdsDifference)) notes.push('Tax variance');
  return notes.join(', ') || 'Review';
}

function normalizeReconStatus(value: unknown): ReconHubRowStatus {
  const text = normalizeText(value).toLowerCase();
  if (text === 'matched') return 'Matched';
  if (text.includes('missing') && text.includes('book')) return 'Missing in Books';
  if ((text.includes('not') || text.includes('missing')) && (text.includes('26as') || text.includes('26 as'))) return 'Not in 26AS';
  return 'Difference';
}

function normalizeSavedReconTableRows(rows: Array<Record<string, unknown>> = []): ReconHubTableRow[] {
  return rows.map((row, index) => {
    const taxable26as = Number(row.taxable26as ?? row.taxable_26as ?? 0);
    const booksTaxable = Number(row.booksTaxable ?? row.books_taxable ?? 0);
    const tds26as = Number(row.tds26as ?? row.tds_26as ?? 0);
    const booksTds = Number(row.booksTds ?? row.books_tds ?? 0);
    const taxableDifference = Number(row.taxableDifference ?? row.taxable_difference ?? taxable26as - booksTaxable);
    const tdsDifference = Number(row.tdsDifference ?? row.tds_difference ?? tds26as - booksTds);
    const status = normalizeReconStatus(row.status);
    return {
      slNo: Number(row.slNo ?? row.sl_no ?? index + 1) || index + 1,
      partyTan: normalizeText(row.partyTan ?? row.party_tan) || '-',
      partyName: normalizeText(row.partyName ?? row.party_name) || '-',
      sectionNo: normalizeSectionDisplay(row.sectionNo ?? row.section_no) || '-',
      transactionDate: normalizeText(row.transactionDate ?? row.transaction_date) || '-',
      taxable26as,
      booksTaxable,
      taxableDifference,
      tds26as,
      booksTds,
      tdsDifference,
      status,
      remarks: normalizeText(row.remarks) || deriveRemarks(status, taxableDifference, tdsDifference),
    };
  });
}

function buildReconHubTableRows(form26asRows: ReconHubPreviewRow[] = [], booksRows: ReconHubPreviewRow[] = [], grouping: ReconHubGroupingState = DEFAULT_GROUPING) {
  const form26as = collectPreviewRows(form26asRows, 'form26as', grouping);
  const books = collectPreviewRows(booksRows, 'books', grouping);
  const keys = Array.from(new Set([...form26as.keys(), ...books.keys()]));

  return keys
    .map((key) => {
      const formRow = form26as.get(key);
      const booksRow = books.get(key);
      const taxable26as = formRow?.taxable || 0;
      const booksTaxable = booksRow?.taxable || 0;
      const tds26as = formRow?.tds || 0;
      const booksTds = booksRow?.tds || 0;
      const taxableDifference = taxable26as - booksTaxable;
      const tdsDifference = tds26as - booksTds;
      const status = deriveStatus(formRow, booksRow, taxableDifference, tdsDifference);

      return {
        slNo: 0,
        partyTan: formRow?.partyTan || booksRow?.partyTan || '-',
        partyName: formRow?.partyName || booksRow?.partyName || '-',
        sectionNo: resolveReconSectionDisplay(formRow?.sectionNo, booksRow?.sectionNo),
        transactionDate: formRow?.transactionDate || booksRow?.transactionDate || '-',
        taxable26as,
        booksTaxable,
        taxableDifference,
        tds26as,
        booksTds,
        tdsDifference,
        status,
        remarks: deriveRemarks(status, taxableDifference, tdsDifference),
      };
    })
    .sort((a, b) => compareText(`${a.partyTan} ${a.partyName} ${a.sectionNo} ${a.transactionDate}`, `${b.partyTan} ${b.partyName} ${b.sectionNo} ${b.transactionDate}`))
    .map((row, index) => ({ ...row, slNo: index + 1 }));
}

function formatReconTableCell(row: ReconHubTableRow, column: ReconHubTableColumn) {
  const value = row[column.key];
  if (typeof value === 'number' && column.key !== 'slNo') return formatInr(value);
  return value === null || value === undefined || value === '' ? '-' : String(value);
}

function getReconFilterValue(row: ReconHubTableRow, column: ReconHubTableColumn) {
  return formatReconTableCell(row, column);
}

function getReconSortValue(row: ReconHubTableRow, columnKey: ReconHubTableColumnKey) {
  const value = row[columnKey];
  if (columnKey === 'transactionDate') return parseDisplayDate(value)?.getTime() || 0;
  return typeof value === 'number' ? value : String(value || '').toLowerCase();
}

function filterReconTableRows(
  rows: ReconHubTableRow[],
  columns: ReconHubTableColumn[],
  filters: ReconHubTableFilters,
  excludedColumnKey?: ReconHubTableColumnKey,
) {
  const activeColumnFilters = columns
    .filter((column) => column.key !== excludedColumnKey && Object.prototype.hasOwnProperty.call(filters, column.key))
    .map((column) => ({
      column,
      allowed: new Set(filters[column.key] || []),
    }));

  if (!activeColumnFilters.length) return rows;

  return rows.filter((row) =>
    activeColumnFilters.every(({ column, allowed }) => allowed.has(getReconFilterValue(row, column))),
  );
}

function statusClassName(status: string) {
  return status.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function varianceClassName(value: number) {
  if (almostZero(value)) return 'variance-balanced';
  return value > 0 ? 'variance-positive' : 'variance-negative';
}

function columnBlockClassName(columnKey: ReconHubTableColumnKey) {
  const classes: string[] = [];
  if (TAXABLE_BLOCK_COLUMNS.has(columnKey)) classes.push('taxable-block');
  if (TDS_BLOCK_COLUMNS.has(columnKey)) classes.push('tds-block');
  if (columnKey === 'taxable26as' || columnKey === 'tds26as') classes.push('block-start');
  if (columnKey === 'taxableDifference' || columnKey === 'tdsDifference') classes.push('block-end');
  return classes.join(' ');
}

function cellClassName(row: ReconHubTableRow, column: ReconHubTableColumn) {
  const classes = [
    column.align === 'right' ? 'recon-hub-number-cell' : '',
    column.key === 'remarks' ? 'recon-hub-remarks-cell' : '',
    columnBlockClassName(column.key),
  ];

  if (DIFFERENCE_COLUMNS.has(column.key)) {
    classes.push('difference-cell', varianceClassName(Number(row[column.key] || 0)));
  }

  return classes.filter(Boolean).join(' ');
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: 'asc' | 'desc' | null }) {
  return (
    <span className={`recon-hub-filter-icon${active ? ' active' : ''}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 3h12L9.2 8.5v3.7l-2.4 1V8.5L2 3z" />
      </svg>
      {sortDir ? (
        <svg className="recon-hub-sort-icon" viewBox="0 0 10 10" aria-hidden="true">
          <path d={sortDir === 'asc' ? 'M5 2l4 5H1l4-5z' : 'M5 8L1 3h8L5 8z'} />
        </svg>
      ) : null}
    </span>
  );
}

export default function ReconHubPage() {
  const initialEntity = useMemo(() => getReconHubEntityContext(), []);
  const restoredState = useMemo(() => readReconHubPersistedState(initialEntity), [initialEntity]);
  const restoredSnapshotOnMountRef = useRef(Boolean(restoredState?.snapshot));
  const restoringSavedTableRef = useRef(false);
  const [snapshot, setSnapshot] = useState<ReconHubSnapshot>(restoredState?.snapshot || EMPTY_SNAPSHOT);
  const [busy, setBusy] = useState(!restoredState?.snapshot);
  const [message, setMessage] = useState('');
  const [loadedAt, setLoadedAt] = useState(restoredState?.loadedAt || '');
  const [lastSavedAt, setLastSavedAt] = useState(restoredState?.savedAt || '');
  const [booksSource, setBooksSource] = useState<ReconHubBooksSource>(restoredState?.booksSource || 'edox_connector');
  const [financialYear, setFinancialYear] = useState(restoredState?.financialYear || initialEntity.financialYear);
  const [frequency, setFrequency] = useState<ReconHubFrequency>(restoredState?.frequency || 'yearly');
  const [quarter, setQuarter] = useState<ReconHubQuarter>(restoredState?.quarter || 'Q1');
  const [month, setMonth] = useState<ReconHubMonth>(restoredState?.month || 'April');
  const [fromDate, setFromDate] = useState(restoredState?.fromDate || '');
  const [toDate, setToDate] = useState(restoredState?.toDate || '');
  const [reconciling, setReconciling] = useState(false);
  const [savingTable, setSavingTable] = useState(false);
  const [loadingSavedTable, setLoadingSavedTable] = useState(false);
  const [savedTableRowsOverride, setSavedTableRowsOverride] = useState<ReconHubTableRow[] | null>(null);
  const [reconcileProgress, setReconcileProgress] = useState<ReconHubReconcileProgress | null>(restoredState?.reconcileProgress || null);
  const [grouping, setGrouping] = useState<ReconHubGroupingState>(restoredState?.grouping || DEFAULT_GROUPING);
  const [tableFilters, setTableFilters] = useState<ReconHubTableFilters>({});
  const [tableSort, setTableSort] = useState<ReconHubTableSort>(null);
  const [filterPopup, setFilterPopup] = useState<ReconHubFilterPopupState>(DEFAULT_FILTER_POPUP_STATE);
  const [filterSearch, setFilterSearch] = useState('');
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const filterSearchInputRef = useRef<HTMLInputElement | null>(null);
  const fyOptions = useMemo(() => buildReconHubFinancialYears(12), []);

  const load = useCallback(async () => {
    setBusy(true);
    setSavedTableRowsOverride(null);
    try {
      const context = getReconHubEntityContext();
      const scopedId = context.id ? String(context.id) : '';
      const next = await loadReconHubSnapshot({
        clientId: scopedId,
        clientYearId: context.activeClientYearId,
        entityId: scopedId,
        financialYear,
        booksSource,
      });
      setSnapshot(next);
      const booksMeta = next.preview.books_meta;
      const firstIssue = booksMeta?.attempts?.find((attempt) =>
        Number(attempt.status || 0) >= 400 || attempt.mappingMissing || attempt.detail || attempt.mappingMessage
      );
      const issueText = String(firstIssue?.detail || firstIssue?.mappingMessage || '').trim();
      setMessage(!next.preview.books?.length && issueText ? `TDS Receivables: ${issueText}` : '');
      setLoadedAt(new Date().toISOString());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to load ReconHub.');
    } finally {
      setBusy(false);
    }
  }, [booksSource, financialYear]);

  useEffect(() => {
    if (restoredSnapshotOnMountRef.current) {
      restoredSnapshotOnMountRef.current = false;
      return;
    }
    void load();
  }, [load]);

  const entity = useMemo(() => getReconHubEntityContext(), [loadedAt]);
  useEffect(() => {
    const entityId = String(entity.id || '');
    if (!entityId || !loadedAt) return;
    writeReconHubPersistedState({
      entityId,
      clientYearId: String(entity.activeClientYearId || ''),
      snapshot,
      booksSource,
      financialYear,
      frequency,
      quarter,
      month,
      fromDate,
      toDate,
      grouping,
      reconcileProgress,
      loadedAt,
      savedAt: new Date().toISOString(),
    });
  }, [booksSource, entity.activeClientYearId, entity.id, financialYear, frequency, fromDate, grouping, loadedAt, month, quarter, reconcileProgress, snapshot, toDate]);

  useEffect(() => {
    if (restoringSavedTableRef.current) {
      return;
    }
    setSavedTableRowsOverride(null);
  }, [booksSource, financialYear, frequency, fromDate, grouping, month, quarter, toDate]);

  const assessmentYear = assessmentYearFromFinancialYear(financialYear);
  const periodSelection: ReconHubPeriodSelection = useMemo(() => {
    if (frequency === 'quarterly') return { frequency, quarter };
    if (frequency === 'monthly') return { frequency, month };
    if (frequency === 'custom') return { frequency, fromDate, toDate };
    return { frequency };
  }, [frequency, fromDate, month, quarter, toDate]);
  const periodRange = useMemo(() => buildReconHubPeriodRange(financialYear, periodSelection), [financialYear, periodSelection]);
  const sectionDescriptionLookup = useMemo(() => buildSectionDescriptionLookup(financialYear), [financialYear]);
  const periodForm26asRows = useMemo(
    () => filterRowsByPeriod(snapshot.preview.form26as || [], 'form26as', periodRange, frequency),
    [frequency, periodRange, snapshot.preview.form26as],
  );
  const periodBooksRows = useMemo(
    () => filterRowsByPeriod(snapshot.preview.books || [], 'books', periodRange, frequency),
    [frequency, periodRange, snapshot.preview.books],
  );
  const run = latestRun(snapshot.runs);
  const form26asRows = periodForm26asRows.length || (snapshot.preview.form26as?.length ? 0 : snapshot.reconciliation.total26Rows || 0);
  const booksRows = periodBooksRows.length || (snapshot.preview.books?.length ? 0 : snapshot.reconciliation.totalBooksRows || 0);
  const matchedRows = snapshot.reconciliation.matchedCount || 0;
  const reviewRows =
    Number(snapshot.reconciliation.partialCount || 0) +
    Number(snapshot.reconciliation.missingIn26Count || 0) +
    Number(snapshot.reconciliation.missingInBooksCount || 0);
  const period26asTaxTotal = useMemo(
    () => periodForm26asRows.reduce((sum, row) => sum + amountFromKeys(row, FORM26AS_TDS_AMOUNT_KEYS), 0),
    [periodForm26asRows],
  );
  const periodBooksTaxTotal = useMemo(
    () => periodBooksRows.reduce((sum, row) => sum + amountFromKeys(row, BOOKS_TDS_AMOUNT_KEYS), 0),
    [periodBooksRows],
  );
  const has26asPreviewRows = Boolean(snapshot.preview.form26as?.length);
  const hasBooksPreviewRows = Boolean(snapshot.preview.books?.length);
  const progressElapsedMs = reconcileProgress ? (reconcileProgress.completedAt || Date.now()) - reconcileProgress.startedAt : 0;
  const progressRemainingMs = reconcileProgress ? Math.max(reconcileProgress.estimatedMs - progressElapsedMs, 0) : 0;
  const progressPercent = reconcileProgress ? clampNumber(Math.round(reconcileProgress.percent), 0, 100) : 0;
  const progressStatusText =
    reconcileProgress?.status === 'completed'
      ? 'Reconciliation completed'
      : reconcileProgress?.status === 'failed'
        ? 'Reconciliation stopped'
        : 'Reconciling 26AS and Books';
  const progressEstimatedText =
    reconcileProgress?.status === 'running'
      ? `${formatProgressDuration(progressRemainingMs)} left`
      : reconcileProgress
        ? formatProgressDuration(progressElapsedMs)
        : '-';

  const sourceRows = [
    { Source: '26AS', Rows: fmtCount(form26asRows), Amount: fmtAmount(has26asPreviewRows ? period26asTaxTotal : snapshot.dashboard.total26AS), Status: form26asRows ? 'Available' : 'Pending' },
    { Source: 'Books', Rows: fmtCount(booksRows), Amount: fmtAmount(hasBooksPreviewRows ? periodBooksTaxTotal : snapshot.dashboard.totalBooks), Status: booksRows ? 'Available' : 'Pending' },
    { Source: 'Mismatch', Rows: fmtCount(reviewRows), Amount: fmtAmount(has26asPreviewRows || hasBooksPreviewRows ? Math.abs(period26asTaxTotal - periodBooksTaxTotal) : snapshot.dashboard.totalMismatch || snapshot.reconciliation.totalMismatchAmount || snapshot.reconciliation.totalMismatchValue), Status: reviewRows ? 'Review' : 'Clear' },
  ];

  const runRows = snapshot.runs.slice(0, 8).map((item) => ({
    Run: shortId(item.id),
    Status: item.status || '-',
    Created: fmtDate(item.createdAt),
    Completed: fmtDate(item.completedAt),
  }));

  const readinessRows = [
    { Check: '26AS Data', Status: form26asRows ? 'Ready' : 'Pending', Count: fmtCount(form26asRows) },
    { Check: 'Books Data', Status: booksRows ? 'Ready' : 'Pending', Count: fmtCount(booksRows) },
    { Check: 'Latest Run', Status: run?.status || 'Not Started', Count: run ? shortId(run.id) : '-' },
    { Check: 'Risk Level', Status: snapshot.reconciliation.riskLevel || 'Low', Count: fmtCount(snapshot.reconciliation.riskScore) },
  ];

  const computedReconTableRows = useMemo(
    () => buildReconHubTableRows(periodForm26asRows, periodBooksRows, grouping),
    [grouping, periodBooksRows, periodForm26asRows],
  );
  const reconTableRows = savedTableRowsOverride || computedReconTableRows;
  const isLoadedSavedTable = Boolean(savedTableRowsOverride);
  const visibleColumns = useMemo(() => visibleReconTableColumns(grouping), [grouping]);

  const isColumnFiltered = useCallback(
    (columnKey: ReconHubTableColumnKey) => Object.prototype.hasOwnProperty.call(tableFilters, columnKey),
    [tableFilters],
  );

  const sortDirForColumn = useCallback(
    (columnKey: ReconHubTableColumnKey) => (tableSort?.col === columnKey ? tableSort.dir : null),
    [tableSort],
  );

  const getFilterOptionsForColumn = useCallback(
    (columnKey: ReconHubTableColumnKey) => {
      const column = RECON_TABLE_COLUMNS.find((item) => item.key === columnKey);
      if (!column) return [];

      const values = new Set<string>();
      const optionRows = filterReconTableRows(reconTableRows, visibleColumns, tableFilters, columnKey);
      optionRows.forEach((row) => values.add(getReconFilterValue(row, column)));

      return Array.from(values).sort(compareText);
    },
    [reconTableRows, tableFilters, visibleColumns],
  );

  const closeFilterPopup = useCallback(() => {
    setFilterPopup(DEFAULT_FILTER_POPUP_STATE);
    setFilterSearch('');
    setFilterTempSelection([]);
  }, []);

  const openFilterPopup = useCallback(
    (columnKey: ReconHubTableColumnKey, anchorEl?: HTMLElement | null) => {
      const options = getFilterOptionsForColumn(columnKey);
      const optionSet = new Set(options);
      const selected = isColumnFiltered(columnKey)
        ? (tableFilters[columnKey] || []).filter((value) => optionSet.has(value))
        : options;
      const width = 280;
      const maxHeight = typeof window === 'undefined' ? 420 : Math.min(420, window.innerHeight - 24);
      let top = 80;
      let left = 16;

      if (anchorEl && typeof window !== 'undefined') {
        const rect = anchorEl.getBoundingClientRect();
        top = Math.min(window.innerHeight - maxHeight - 12, rect.bottom + 6);
        left = Math.min(window.innerWidth - width - 12, rect.left);
        top = Math.max(12, top);
        left = Math.max(12, left);
      }

      setFilterSearch('');
      setFilterTempSelection(selected);
      setFilterPopup({ open: true, col: columnKey, top, left, width, maxHeight });
      window.setTimeout(() => filterSearchInputRef.current?.focus(), 0);
    },
    [getFilterOptionsForColumn, isColumnFiltered, tableFilters],
  );

  const allPopupOptions = useMemo(
    () => (filterPopup.col ? getFilterOptionsForColumn(filterPopup.col) : []),
    [filterPopup.col, getFilterOptionsForColumn],
  );

  const popupOptions = useMemo(() => {
    const search = filterSearch.trim().toLowerCase();
    if (!search) return allPopupOptions;
    return allPopupOptions.filter((option) => option.toLowerCase().includes(search));
  }, [allPopupOptions, filterSearch]);

  const popupSelection = useMemo(() => new Set(filterTempSelection), [filterTempSelection]);
  const visiblePopupOptionsSelected = popupOptions.length > 0 && popupOptions.every((option) => popupSelection.has(option));
  const activeFilterCount = Object.keys(tableFilters).length;
  const selectedGroupingLabels = GROUP_BY_OPTIONS.filter((option) => grouping[option.key]).map((option) => option.label);
  const groupingLabel = selectedGroupingLabels.length ? selectedGroupingLabels.join(' + ') : 'Grand Total';
  const statusCounts = useMemo(() => {
    return RECON_STATUS_OPTIONS.reduce((acc, status) => {
      acc[status] = reconTableRows.filter((row) => row.status === status).length;
      return acc;
    }, {} as Record<ReconHubRowStatus, number>);
  }, [reconTableRows]);
  const activeStatusFilter = tableFilters.status?.length === 1 ? tableFilters.status[0] : 'All';

  const toggleGrouping = useCallback((key: ReconHubGroupByKey) => {
    setGrouping((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  const applyStatusQuickFilter = useCallback((status: ReconHubRowStatus | 'All') => {
    setTableFilters((previous) => {
      const next = { ...previous };
      if (status === 'All') delete next.status;
      else next.status = [status];
      return next;
    });
    closeFilterPopup();
  }, [closeFilterPopup]);

  const filteredReconTableRows = useMemo(() => {
    const nextRows = filterReconTableRows(reconTableRows, visibleColumns, tableFilters);

    if (!tableSort) return nextRows;

    return [...nextRows].sort((a, b) => {
      const left = getReconSortValue(a, tableSort.col);
      const right = getReconSortValue(b, tableSort.col);
      const result =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : compareText(String(left), String(right));
      return tableSort.dir === 'asc' ? result : -result;
    });
  }, [reconTableRows, tableFilters, tableSort, visibleColumns]);

  const tableDashboard = useMemo(() => {
    const totalRows = reconTableRows.length;
    const matched = reconTableRows.filter((row) => row.status === 'Matched').length;
    const difference = reconTableRows.filter((row) => row.status === 'Difference').length;
    const missing26as = reconTableRows.filter((row) => row.status === 'Not in 26AS').length;
    const missingBooks = reconTableRows.filter((row) => row.status === 'Missing in Books').length;
    const taxableVariance = reconTableRows.reduce((sum, row) => sum + Math.abs(Number(row.taxableDifference || 0)), 0);
    const taxVariance = reconTableRows.reduce((sum, row) => sum + Math.abs(Number(row.tdsDifference || 0)), 0);
    const matchRate = totalRows ? Math.round((matched / totalRows) * 100) : 0;
    const claimableTds = Number(snapshot.reconciliation.claimableTDS || 0);
    const blockedTds = Number(snapshot.reconciliation.blockedTDS || 0);
    return {
      totalRows,
      matched,
      difference,
      missing26as,
      missingBooks,
      taxableVariance,
      taxVariance,
      matchRate,
      claimableTds,
      blockedTds,
    };
  }, [reconTableRows, snapshot.reconciliation.blockedTDS, snapshot.reconciliation.claimableTDS]);

  const dashboardTiles = [
    { label: 'Match Rate', value: `${tableDashboard.matchRate}%`, detail: `${fmtCount(tableDashboard.matched)} matched of ${fmtCount(tableDashboard.totalRows)}`, tone: 'good' },
    { label: 'Tax Difference', value: fmtAmount(tableDashboard.taxVariance), detail: `${fmtCount(tableDashboard.difference)} difference rows`, tone: tableDashboard.taxVariance ? 'warn' : 'good' },
    { label: 'Missing in Books', value: fmtCount(tableDashboard.missingBooks), detail: '26AS rows without books match', tone: tableDashboard.missingBooks ? 'risk' : 'good' },
    { label: 'Not in 26AS', value: fmtCount(tableDashboard.missing26as), detail: 'Books rows without 26AS match', tone: tableDashboard.missing26as ? 'risk' : 'good' },
    { label: 'Claimable TDS', value: fmtAmount(tableDashboard.claimableTds || Math.min(period26asTaxTotal, periodBooksTaxTotal)), detail: 'Aligned or partially aligned tax', tone: 'info' },
    { label: 'Blocked TDS', value: fmtAmount(tableDashboard.blockedTds || Math.max(0, period26asTaxTotal - periodBooksTaxTotal)), detail: 'Pending review or missing support', tone: tableDashboard.blockedTds ? 'warn' : 'good' },
  ];

  const resetTableView = useCallback(() => {
    setTableFilters({});
    setTableSort(null);
    closeFilterPopup();
  }, [closeFilterPopup]);

  useEffect(() => {
    if (restoringSavedTableRef.current) {
      restoringSavedTableRef.current = false;
      closeFilterPopup();
      return;
    }
    setTableFilters({});
    setTableSort(null);
    closeFilterPopup();
  }, [closeFilterPopup, grouping, periodRange?.from, periodRange?.to]);

  useEffect(() => {
    if (reconcileProgress?.status !== 'running') return undefined;

    const updateProgress = () => {
      setReconcileProgress((current) => {
        if (!current || current.status !== 'running') return current;

        const updatedAt = Date.now();
        const elapsed = updatedAt - current.startedAt;
        const nextPercent = clampNumber(Math.round((elapsed / current.estimatedMs) * 92) + 5, 5, 94);
        return { ...current, updatedAt, percent: Math.max(current.percent, nextPercent) };
      });
    };

    updateProgress();
    const intervalId = window.setInterval(updateProgress, 450);
    return () => window.clearInterval(intervalId);
  }, [reconcileProgress?.status]);

  useEffect(() => {
    if (reconcileProgress?.status !== 'completed') return undefined;

    const timeoutId = window.setTimeout(() => {
      setReconcileProgress((current) => (current?.status === 'completed' ? null : current));
    }, 10000);

    return () => window.clearTimeout(timeoutId);
  }, [reconcileProgress?.completedAt, reconcileProgress?.status]);

  const applyPopupFilter = useCallback(() => {
    if (!filterPopup.col) return;
    const columnKey = filterPopup.col;
    const allOptions = getFilterOptionsForColumn(columnKey);

    setTableFilters((previous) => {
      const next = { ...previous };
      if (filterTempSelection.length === allOptions.length) {
        delete next[columnKey];
      } else {
        next[columnKey] = filterTempSelection;
      }
      return next;
    });
    closeFilterPopup();
  }, [closeFilterPopup, filterPopup.col, filterTempSelection, getFilterOptionsForColumn]);

  const clearPopupFilter = useCallback(() => {
    if (!filterPopup.col) return;
    const columnKey = filterPopup.col;

    setTableFilters((previous) => {
      const next = { ...previous };
      delete next[columnKey];
      return next;
    });
    closeFilterPopup();
  }, [closeFilterPopup, filterPopup.col]);

  const buildExportName = useCallback((extension: string) => {
    return `ReconHub_${safeFileToken(entity.name || entity.id)}_${safeFileToken(financialYear)}.${extension}`;
  }, [entity.id, entity.name, financialYear]);

  const handleExport = useCallback((format: 'excel' | 'pdf') => {
    if (!filteredReconTableRows.length) {
      setMessage('No ReconHub rows available to export.');
      return;
    }

    if (format === 'excel') {
      exportReconRowsAsExcel(buildExportName('xlsx'), visibleColumns, filteredReconTableRows);
      setMessage(`Exported ${fmtCount(filteredReconTableRows.length)} ReconHub row(s) to Excel.`);
      return;
    }

    const printed = printReconRowsAsPdf(`ReconHub - ${entity.name || 'Entity'} - FY ${financialYear}`, visibleColumns, filteredReconTableRows);
    setMessage(printed ? 'PDF export view opened.' : 'Pop-up blocked. Enable pop-ups to export PDF.');
  }, [buildExportName, entity.name, filteredReconTableRows, financialYear, visibleColumns]);

  const buildSavedTablePayload = useCallback(() => ({
    entity_id: String(entity.id || ''),
    entity_name: entity.name || '',
    entity_pan: entity.pan || '',
    client_id: String(entity.id || ''),
    client_year_id: entity.activeClientYearId || '',
    financial_year: financialYear,
    assessment_year: assessmentYear,
    books_source: booksSource,
    period: periodSelection,
    grouping,
    filters: tableFilters,
    sort: tableSort,
    visible_columns: visibleColumns,
    table: {
      rows: reconTableRows,
      filtered_rows: filteredReconTableRows,
      row_count: reconTableRows.length,
      filtered_row_count: filteredReconTableRows.length,
    },
    dashboard: tableDashboard,
    snapshot,
  }), [
    assessmentYear,
    booksSource,
    entity.activeClientYearId,
    entity.id,
    entity.name,
    entity.pan,
    filteredReconTableRows,
    financialYear,
    grouping,
    periodSelection,
    reconTableRows,
    snapshot,
    tableDashboard,
    tableFilters,
    tableSort,
    visibleColumns,
  ]);

  const handleSaveTable = useCallback(async () => {
    if (!entity.id) {
      setMessage('Select an entity before saving ReconHub.');
      return;
    }
    setSavingTable(true);
    try {
      const result = await saveReconHubSavedTable(buildSavedTablePayload());
      const savedAt = String(result.record?.saved_at || result.record?.updatedAt || new Date().toISOString());
      setLastSavedAt(savedAt);
      setMessage(result.persisted ? `ReconHub table saved to database at ${fmtSavedDate(savedAt)}.` : `ReconHub table saved for this session at ${fmtSavedDate(savedAt)}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save ReconHub table.');
    } finally {
      setSavingTable(false);
    }
  }, [buildSavedTablePayload, entity.id]);

  const applySavedRecord = useCallback((record: ReconHubSavedTableRecord) => {
    const savedRows = normalizeSavedReconTableRows(record.table?.rows || []);
    restoringSavedTableRef.current = true;
    if (record.snapshot) setSnapshot(record.snapshot);
    if (record.books_source) setBooksSource(record.books_source as ReconHubBooksSource);
    if (record.financial_year) setFinancialYear(record.financial_year);
    if (record.period?.frequency) {
      setFrequency(record.period.frequency);
      if (record.period.quarter) setQuarter(record.period.quarter);
      if (record.period.month) setMonth(record.period.month);
      setFromDate(record.period.fromDate || '');
      setToDate(record.period.toDate || '');
    }
    if (record.grouping) setGrouping({ ...DEFAULT_GROUPING, ...(record.grouping as ReconHubGroupingState) });
    setTableFilters((record.filters || {}) as ReconHubTableFilters);
    setTableSort((record.sort || null) as ReconHubTableSort);
    setSavedTableRowsOverride(savedRows);
    setLastSavedAt(String(record.saved_at || record.updatedAt || ''));
    window.setTimeout(() => {
      restoringSavedTableRef.current = false;
    }, 100);
  }, []);

  const handleLoadSavedTable = useCallback(async () => {
    if (!entity.id) {
      setMessage('Select an entity before loading saved ReconHub data.');
      return;
    }
    setLoadingSavedTable(true);
    try {
      const result = await loadReconHubSavedTable({
        entityId: String(entity.id),
        clientId: String(entity.id),
        clientYearId: entity.activeClientYearId,
        financialYear,
      });
      if (!result.found || !result.record) {
        setMessage('No saved ReconHub table found for this entity and FY.');
        return;
      }
      applySavedRecord(result.record);
      const savedAt = String(result.record.saved_at || result.record.updatedAt || '');
      setMessage(`Loaded last saved ReconHub table from ${fmtSavedDate(savedAt)}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to load saved ReconHub table.');
    } finally {
      setLoadingSavedTable(false);
    }
  }, [applySavedRecord, entity.activeClientYearId, entity.id, financialYear]);

  useEffect(() => {
    if (!filterPopup.open) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFilterPopup();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeFilterPopup, filterPopup.open]);

  async function handleReconcile() {
    if (busy) {
      setMessage('ReconHub is still refreshing data. Please wait for Ready before reconciling.');
      return;
    }
    if (!entity.id) {
      setMessage('Select an entity before running reconciliation.');
      return;
    }
    if (frequency === 'custom' && (!fromDate || !toDate)) {
      setMessage('Select both from date and to date for custom reconciliation.');
      return;
    }

    setReconciling(true);
    setMessage('');
    setReconcileProgress({
      status: 'running',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      estimatedMs: estimateReconHubReconciliationMs(form26asRows, booksRows),
      percent: 5,
    });
    try {
      const nextRun = await startReconHubReconciliation({
        clientId: String(entity.id),
        clientYearId: entity.activeClientYearId,
        financialYear,
        assessmentYear,
        booksSource,
        period: periodSelection,
        booksRows: periodBooksRows,
      });
      setSnapshot((current) => ({
        ...current,
        runs: [nextRun, ...(current.runs || [])],
        reconciliation: {
          ...current.reconciliation,
          run: nextRun,
          total26Rows: nextRun.total26Rows ?? current.reconciliation?.total26Rows,
          totalBooksRows: nextRun.totalBooksRows ?? current.reconciliation?.totalBooksRows,
          matchedCount: nextRun.matchedCount ?? current.reconciliation?.matchedCount,
          partialCount: nextRun.partialCount ?? current.reconciliation?.partialCount,
          missingIn26Count: nextRun.missing26ASCount ?? current.reconciliation?.missingIn26Count,
          missingInBooksCount: nextRun.missingBooksCount ?? current.reconciliation?.missingInBooksCount,
          totalMismatchAmount: nextRun.totalMismatchValue ?? current.reconciliation?.totalMismatchAmount,
        },
      }));
      setMessage(`Reconciliation started successfully. Run ${shortId(nextRun.id)} is ${nextRun.status || 'created'}.`);
      setReconcileProgress((current) => ({
        status: 'completed',
        startedAt: current?.startedAt || Date.now(),
        updatedAt: Date.now(),
        estimatedMs: current?.estimatedMs || estimateReconHubReconciliationMs(form26asRows, booksRows),
        completedAt: Date.now(),
        percent: 100,
      }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to start reconciliation.');
      setReconcileProgress((current) => (current ? { ...current, status: 'failed', completedAt: Date.now() } : null));
    } finally {
      setReconciling(false);
    }
  }

  return (
    <div className="recon-hub-screen">
      <section className="recon-hub-header">
        <div>
          <div className="recon-hub-kicker">26AS</div>
          <h1>ReconHub</h1>
          <div className="recon-hub-badges">
            <Badge label={entity.name || 'No entity selected'} kind={entity.name ? 'ok' : 'warn'} />
            <Badge label={`PAN: ${entity.pan || '-'}`} kind="info" />
            <Badge label={busy ? 'Refreshing' : 'Ready'} kind={busy ? 'warn' : 'ok'} />
          </div>
        </div>
        <div className="recon-hub-actions">
          <span className="recon-hub-last-saved">Last saved: {fmtSavedDate(lastSavedAt)}</span>
          <button type="button" disabled={savingTable || !entity.id} onClick={() => void handleSaveTable()}>
            {savingTable ? 'Saving' : 'Save'}
          </button>
          <button type="button" disabled={loadingSavedTable || !entity.id} onClick={() => void handleLoadSavedTable()}>
            {loadingSavedTable ? 'Loading' : 'Load'}
          </button>
          <button type="button" disabled={busy} onClick={() => void load()}>
            Refresh
          </button>
          <details className="recon-hub-export-menu">
            <summary>Export</summary>
            <div>
              <button type="button" onClick={() => handleExport('excel')}>Excel</button>
              <button type="button" onClick={() => handleExport('pdf')}>PDF</button>
            </div>
          </details>
        </div>
      </section>

      {message && <p className="recon-hub-muted">{message}</p>}

      <Card title="Reconciliation Controls">
        <div className="recon-hub-controls">
          <div className="recon-hub-control-grid">
            <div className="recon-hub-control-field">
              <label>Books Source</label>
              <select value={booksSource} onChange={(event) => setBooksSource(event.target.value as ReconHubBooksSource)}>
                {BOOKS_SOURCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            <div className="recon-hub-control-field">
              <label>FY/Tax Year</label>
              <select value={financialYear} onChange={(event) => setFinancialYear(event.target.value)}>
                {fyOptions.map((fy) => (
                  <option key={fy} value={fy}>{fy}</option>
                ))}
              </select>
            </div>

            <div className="recon-hub-control-field">
              <label>Frequency</label>
              <select value={frequency} onChange={(event) => setFrequency(event.target.value as ReconHubFrequency)}>
                {FREQUENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            {frequency === 'quarterly' && (
              <div className="recon-hub-control-field">
                <label>Quarter</label>
                <select value={quarter} onChange={(event) => setQuarter(event.target.value as ReconHubQuarter)}>
                  {QUARTER_OPTIONS.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </div>
            )}

            {frequency === 'monthly' && (
              <div className="recon-hub-control-field">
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
                <div className="recon-hub-control-field">
                  <label>From Date</label>
                  <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
                </div>
                <div className="recon-hub-control-field">
                  <label>To Date</label>
                  <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
                </div>
              </>
            )}

            <button className="recon-hub-reconcile-button" type="button" disabled={busy || reconciling} onClick={() => void handleReconcile()}>
              {reconciling ? 'Reconciling' : 'Reconcile'}
            </button>
          </div>
          <div className="recon-hub-badges">
            <Badge label={`AY: ${assessmentYear || '-'}`} kind="info" />
            <Badge label={`Period: ${periodRange?.label || 'Select custom range'}`} kind="info" />
          </div>
          {reconcileProgress && (
            <div className={`recon-hub-progress-panel ${reconcileProgress.status}`}>
              <div className="recon-hub-progress-header">
                <div>
                  <strong>{progressStatusText}</strong>
                  <span>{reconcileProgress.status === 'running' ? 'Matching current period rows' : 'Latest reconcile run'}</span>
                </div>
                <span className="recon-hub-progress-percent">{progressPercent}%</span>
              </div>
              <div
                className="recon-hub-progress-track"
                role="progressbar"
                aria-label="Reconciliation progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progressPercent}
              >
                <div className="recon-hub-progress-fill" style={{ width: `${progressPercent}%` }} />
              </div>
              <div className="recon-hub-progress-meta">
                <span>Elapsed: {formatProgressDuration(progressElapsedMs)}</span>
                <span>Estimated: {progressEstimatedText}</span>
              </div>
            </div>
          )}
        </div>
      </Card>

      <div className="recon-hub-stat-grid">
        <Card title="26AS Rows" value={fmtCount(form26asRows)} tone="sky" />
        <Card title="Books Rows" value={fmtCount(booksRows)} tone="mint" />
        <Card title="Matched" value={fmtCount(matchedRows)} tone="mint" />
        <Card title="Needs Review" value={fmtCount(reviewRows)} tone={reviewRows ? 'amber' : 'sky'} />
      </div>

      <section className="recon-hub-dashboard-panel" aria-label="ReconHub dashboard">
        {dashboardTiles.map((tile) => (
          <div key={tile.label} className={`recon-hub-dashboard-tile ${tile.tone}`}>
            <span>{tile.label}</span>
            <strong>{tile.value}</strong>
            <small>{tile.detail}</small>
          </div>
        ))}
      </section>

      <Card title="Reconciliation Table">
        <div className="recon-hub-table-toolbar">
          <div className="recon-hub-grouping-controls" aria-label="Reconcile table by selected fields">
            <span>Reconcile by</span>
            {GROUP_BY_OPTIONS.map((option) => (
              <label key={option.key}>
                <input
                  type="checkbox"
                  checked={grouping[option.key]}
                  onChange={() => toggleGrouping(option.key)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
          <div className="recon-hub-status-filter" aria-label="Filter table by status">
            <span>Status</span>
            <button
              type="button"
              className={activeStatusFilter === 'All' ? 'active' : ''}
              onClick={() => applyStatusQuickFilter('All')}
            >
              All <strong>{fmtCount(reconTableRows.length)}</strong>
            </button>
            {RECON_STATUS_OPTIONS.map((status) => (
              <button
                key={status}
                type="button"
                className={activeStatusFilter === status ? `active ${statusClassName(status)}` : statusClassName(status)}
                onClick={() => applyStatusQuickFilter(status)}
              >
                {status} <strong>{fmtCount(statusCounts[status])}</strong>
              </button>
            ))}
          </div>
          <span>
            Showing {fmtCount(filteredReconTableRows.length)} of {fmtCount(reconTableRows.length)} rows | {groupingLabel}{isLoadedSavedTable ? ' | Loaded saved table' : ''}
          </span>
          <button type="button" onClick={resetTableView} disabled={activeFilterCount === 0 && !tableSort}>
            Clear all filters
          </button>
        </div>

        <div className="recon-hub-table-shell">
          <table className="recon-hub-data-table">
            <thead>
              <tr>
                {visibleColumns.map((column) => (
                  <th
                    key={column.key}
                    className={[
                      column.align === 'right' ? 'is-number' : '',
                      columnBlockClassName(column.key),
                    ].filter(Boolean).join(' ')}
                  >
                    <button
                      type="button"
                      className="recon-hub-th-button"
                      onClick={(event) => openFilterPopup(column.key, event.currentTarget)}
                    >
                      <span>{column.label}</span>
                      <FilterHeaderIcon active={isColumnFiltered(column.key)} sortDir={sortDirForColumn(column.key)} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredReconTableRows.length ? (
                filteredReconTableRows.map((row) => (
                  <tr key={`${row.partyTan}-${row.partyName}-${row.sectionNo}-${row.transactionDate}-${row.slNo}`}>
                    {visibleColumns.map((column) => (
                      <td key={column.key} className={cellClassName(row, column)}>
                        {column.key === 'status' ? (
                          <span className={`recon-hub-status-pill ${statusClassName(row.status)}`}>{row.status}</span>
                        ) : column.key === 'sectionNo' ? (
                          <span className="recon-hub-section-value" title={resolveSectionDescription(row.sectionNo, sectionDescriptionLookup)}>
                            {formatReconTableCell(row, column)}
                          </span>
                        ) : (
                          formatReconTableCell(row, column)
                        )}
                      </td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="recon-hub-empty-table-cell" colSpan={visibleColumns.length}>
                    No reconciliation records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="recon-hub-two-column">
        <Card title="Source Snapshot">
          <GridTable columns={['Source', 'Rows', 'Amount', 'Status']} rows={sourceRows} />
        </Card>
        <Card title="Readiness">
          <GridTable columns={['Check', 'Status', 'Count']} rows={readinessRows} />
        </Card>
      </div>

      <Card title="Recent Runs">
        {runRows.length ? (
          <GridTable columns={['Run', 'Status', 'Created', 'Completed']} rows={runRows} />
        ) : (
          <p className="recon-hub-empty">No reconciliation runs found.</p>
        )}
      </Card>

      {filterPopup.open && typeof document !== 'undefined'
        ? createPortal(
            <>
              <button className="recon-hub-filter-backdrop" type="button" aria-label="Close filter" onClick={closeFilterPopup} />
              <div
                className="recon-hub-filter-popup"
                style={{ top: filterPopup.top, left: filterPopup.left, width: filterPopup.width, maxHeight: filterPopup.maxHeight }}
              >
                <div className="recon-hub-filter-popup-title">
                  {filterPopup.col ? RECON_TABLE_COLUMN_LABELS[filterPopup.col] : 'Filter'}
                </div>
                <div className="recon-hub-filter-sort-row">
                  <button type="button" onClick={() => filterPopup.col && setTableSort({ col: filterPopup.col, dir: 'asc' })}>
                    Sort A to Z
                  </button>
                  <button type="button" onClick={() => filterPopup.col && setTableSort({ col: filterPopup.col, dir: 'desc' })}>
                    Sort Z to A
                  </button>
                </div>
                <input
                  ref={filterSearchInputRef}
                  className="recon-hub-filter-search"
                  type="search"
                  value={filterSearch}
                  onChange={(event) => setFilterSearch(event.target.value)}
                  placeholder="Search"
                />
                <label className="recon-hub-filter-option select-all">
                  <input
                    type="checkbox"
                    checked={visiblePopupOptionsSelected}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setFilterTempSelection((previous) => {
                        const next = new Set(previous);
                        popupOptions.forEach((option) => {
                          if (checked) next.add(option);
                          else next.delete(option);
                        });
                        return Array.from(next);
                      });
                    }}
                  />
                  <span>(Select All)</span>
                </label>
                <div className="recon-hub-filter-option-list">
                  {popupOptions.length ? (
                    popupOptions.map((option) => (
                      <label key={option} className="recon-hub-filter-option">
                        <input
                          type="checkbox"
                          checked={popupSelection.has(option)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setFilterTempSelection((previous) => {
                              const next = new Set(previous);
                              if (checked) next.add(option);
                              else next.delete(option);
                              return Array.from(next);
                            });
                          }}
                        />
                        <span>{option}</span>
                      </label>
                    ))
                  ) : (
                    <div className="recon-hub-filter-empty">No values found.</div>
                  )}
                </div>
                <div className="recon-hub-filter-actions">
                  <button type="button" onClick={clearPopupFilter}>
                    Clear Filter
                  </button>
                  <button type="button" onClick={closeFilterPopup}>
                    Cancel
                  </button>
                  <button className="primary" type="button" onClick={applyPopupFilter}>
                    Apply
                  </button>
                </div>
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
