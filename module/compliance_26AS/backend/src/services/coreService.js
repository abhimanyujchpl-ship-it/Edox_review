import { db, createEntity, pushAudit } from '../store/db.js';
import { tdsReceivablesService } from './tdsReceivablesService.js';
import {
  blockCandidates,
  buildGapRecord,
  buildMatchExplanation,
  classifyStatus,
  compareCandidates,
  createRuleConfig,
  normalize26ASForMatch,
  normalizeBooksForMatch,
  riskFromStatus,
  scoreGroupedRecords,
  scoreMatch,
  summarizeRun
} from '../utils/matching.js';
import { standardizeRecord, validateRecord } from '../utils/validation.js';

const FORM26AS_STATUSES = [
  'Not Started',
  'Login Required',
  'OTP Required',
  'CAPTCHA Required',
  'Downloading',
  'Parsing',
  'Preview Ready',
  'Saved',
  'Failed',
  'Retry Required'
];
const FORM26AS_TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const FORM26AS_SECTION_RE = /^[0-9]{3}[A-Z]{0,2}$/i;
const FORM26AS_DATE_RE = /^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$|^\d{4}-\d{2}-\d{2}$/i;

function normalizeReconciliationBooksSource(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!text) return '';
  if (text.includes('connector')) return 'edox_connector';
  if (text.includes('edox-books') || text === 'edoxbooks' || text === 'edox') return 'edox_books';
  if (text.includes('tally') && text.includes('ledger')) return 'tally_ledger';
  if (text.includes('tally') && text.includes('transaction')) return 'tally_transaction';
  if (text.includes('zoho') && text.includes('ledger')) return 'zoho_ledger';
  if (text.includes('zoho') && text.includes('transaction')) return 'zoho_transaction';
  if (text.includes('tally')) return 'tally';
  if (text.includes('zoho')) return 'zoho';
  return text.replace(/-/g, '_');
}

function booksRowMatchesReconciliationSource(row = {}, requestedSource = '') {
  const source = normalizeReconciliationBooksSource(requestedSource);
  const rowSource = normalizeReconciliationBooksSource(row.data_source || row.source || row.books_source || '');
  if (!row.data_source && !row.source && !row.books_source && source === 'edox_books') return true;
  if (rowSource === source) return true;
  if (source.startsWith('tally_') && rowSource === 'tally') return true;
  if (source.startsWith('zoho_') && rowSource === 'zoho') return true;
  if (source === 'tally' && rowSource.startsWith('tally_')) return true;
  if (source === 'zoho' && rowSource.startsWith('zoho_')) return true;
  return rowSource === source;
}

function isTdsReceivablesReconciliationSource(source) {
  return normalizeReconciliationBooksSource(source) === 'edox_connector';
}

const FORM26AS_MONTHS = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12'
};

function assessmentYearFromFY(financialYear) {
  const start = Number(String(financialYear || '').split('-')[0]);
  if (!Number.isFinite(start)) return '';
  const ayStart = start + 1;
  return `${ayStart}-${String((ayStart + 1) % 100).padStart(2, '0')}`;
}

function normalizeFinancialYear(value) {
  const text = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/^F\.?\s*Y\.?\s*:?/, '')
    .replace(/\s+/g, '');
  const fullMatch = text.match(/(20\d{2})[-/:](20\d{2})/);
  if (fullMatch) return `${fullMatch[1]}-${fullMatch[2].slice(-2)}`;
  const shortMatch = text.match(/(20\d{2})[-/:](\d{2})/);
  if (shortMatch) return `${shortMatch[1]}-${shortMatch[2]}`;
  return '';
}

function resolveClientYearScope(clientId, clientYearId, financialYear = '') {
  const rawClientId = String(clientId || '');
  const requestedFinancialYear = normalizeFinancialYear(financialYear);
  let selectedYear = db.clientYears.find((row) => String(row.id || '') === String(clientYearId || ''));
  const matchedClient = db.clients.find((row) => (
    String(row.id || '') === rawClientId
    || String(row.externalEntityId || '') === rawClientId
    || String(row.id || '') === String(selectedYear?.clientId || '')
  ));
  const scopedClientId = String(matchedClient?.id || selectedYear?.clientId || rawClientId);
  const scopedFinancialYear = requestedFinancialYear || normalizeFinancialYear(selectedYear?.financialYear || '');

  if (scopedClientId && requestedFinancialYear) {
    const yearForRequestedFy = db.clientYears.find((row) => (
      String(row.clientId || '') === scopedClientId
      && normalizeFinancialYear(row.financialYear) === requestedFinancialYear
    ));
    if (yearForRequestedFy) selectedYear = yearForRequestedFy;
  }

  const yearIds = new Set();
  if (selectedYear?.id && (!scopedFinancialYear || normalizeFinancialYear(selectedYear.financialYear) === scopedFinancialYear)) {
    yearIds.add(String(selectedYear.id));
  }
  if (scopedClientId && scopedFinancialYear) {
    db.clientYears.forEach((row) => {
      if (String(row.clientId || '') !== scopedClientId) return;
      if (normalizeFinancialYear(row.financialYear) !== scopedFinancialYear) return;
      yearIds.add(String(row.id || ''));
    });
  }
  const clientIdAliases = new Set([rawClientId, scopedClientId, String(selectedYear?.clientId || ''), String(matchedClient?.externalEntityId || '')].filter(Boolean));
  return {
    scopedClientId,
    scopedFinancialYear,
    yearIds,
    clientIdAliases,
    hasClientYearFilter: Boolean(clientYearId || scopedFinancialYear)
  };
}

function inClientYearScope(scope, row) {
  const rowClientId = String(row.clientId || row.client_id || '');
  if (scope.scopedClientId && rowClientId !== scope.scopedClientId) return false;
  if (!scope.hasClientYearFilter) return true;

  const rowClientYearId = String(row.clientYearId || row.client_year_id || '');
  if (rowClientYearId && scope.yearIds.has(rowClientYearId)) return true;

  const rowFinancialYear = normalizeFinancialYear(row.financialYear || row.financial_year || '');
  if (scope.scopedFinancialYear && rowFinancialYear && rowFinancialYear === scope.scopedFinancialYear) return true;
  return false;
}

function parseDateOnly(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmy) {
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    return Date.UTC(year, Number(dmy[2]) - 1, Number(dmy[1]));
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

function padDatePart(value) {
  return String(value).padStart(2, '0');
}

function dateKey(year, month, day) {
  return `${year}-${padDatePart(month)}-${padDatePart(day)}`;
}

function monthEndDay(year, month) {
  return new Date(year, month, 0).getDate();
}

function buildPeriodRangeFromConfig(config = {}) {
  const period = config.period || {};
  const frequency = period.frequency || 'yearly';
  const startYear = Number(String(config.financialYear || '').split('-')[0]);
  if (!Number.isFinite(startYear)) return null;

  let from = dateKey(startYear, 4, 1);
  let to = dateKey(startYear + 1, 3, 31);

  if (frequency === 'quarterly') {
    const ranges = {
      Q1: [dateKey(startYear, 4, 1), dateKey(startYear, 6, 30)],
      Q2: [dateKey(startYear, 7, 1), dateKey(startYear, 9, 30)],
      Q3: [dateKey(startYear, 10, 1), dateKey(startYear, 12, 31)],
      Q4: [dateKey(startYear + 1, 1, 1), dateKey(startYear + 1, 3, 31)]
    };
    [from, to] = ranges[period.quarter || 'Q1'] || ranges.Q1;
  } else if (frequency === 'monthly') {
    const months = ['April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March'];
    const index = Math.max(0, months.indexOf(period.month || 'April'));
    const fiscalMonth = index + 4;
    const year = fiscalMonth <= 12 ? startYear : startYear + 1;
    const month = fiscalMonth <= 12 ? fiscalMonth : fiscalMonth - 12;
    from = dateKey(year, month, 1);
    to = dateKey(year, month, monthEndDay(year, month));
  } else if (frequency === 'custom') {
    if (!period.fromDate || !period.toDate) return null;
    from = period.fromDate;
    to = period.toDate;
  }

  const fromTime = parseDateOnly(from);
  const toTime = parseDateOnly(to);
  if (fromTime === null || toTime === null) return null;
  return { frequency, fromTime, toTime };
}

function isInConfiguredPeriod(row, range) {
  if (!range) return true;
  const rowTime = parseDateOnly(row.date || row.transaction_date || row.accounting_date || row.invoice_date);
  if (rowTime === null) return range.frequency === 'yearly';
  return rowTime >= range.fromTime && rowTime <= range.toTime;
}

function pickForm26ASValue(row, keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return '';
}

function form26ASAmount(value) {
  const num = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
}

function normalizeForm26ASRowJson(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function normalizeForm26ASDate(value) {
  const raw = String(value || '').trim();
  if (!raw || raw === '-') return '';
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return raw;
  const match = raw.match(/^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$/i);
  if (!match) return raw;
  const monthToken = String(match[2]).toLowerCase();
  const month = FORM26AS_MONTHS[monthToken] || (/^\d{1,2}$/.test(monthToken) ? monthToken.padStart(2, '0') : '');
  if (!month) return '';
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  return `${year}-${month}-${String(match[1]).padStart(2, '0')}`;
}

function normalizeForm26ASPartyName(value) {
  const text = String(value || '').trim();
  if (!text || text === '-') return '';
  if (FORM26AS_DATE_RE.test(text)) return '';
  if (FORM26AS_TAN_RE.test(text.toUpperCase())) return '';
  if (FORM26AS_SECTION_RE.test(text)) return '';
  return text;
}

function normalizeForm26ASTan(value) {
  const text = String(value || '').trim().toUpperCase();
  return FORM26AS_TAN_RE.test(text) ? text : '';
}

function normalizeForm26ASSection(value) {
  const text = String(value || '').trim().toUpperCase();
  if (!text || text === '-') return '';
  return FORM26AS_DATE_RE.test(text) ? '' : text;
}

function createForm26ASSourceRowReader() {
  const partNameById = new Map(db.form26ASPart.map((part) => [part.id, part.part_name]));
  const buckets = new Map();
  db.form26ASRow.forEach((sourceRow) => {
    const rowData = normalizeForm26ASRowJson(sourceRow.row_data_json);
    const rawRow = String(sourceRow.raw_row || rowData.raw_row || '');
    if (!sourceRow.import_batch_id || !rawRow) return;
    const partName = partNameById.get(sourceRow.part_id) || '';
    if (partName !== 'PART-I' && partName !== 'PART-VI') return;
    const key = `${String(sourceRow.import_batch_id)}|${partName}|${rawRow}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(rowData);
  });
  const cursors = new Map();
  return (row, part) => {
    const key = `${String(row.import_batch_id || '')}|${part}|${String(row.raw_row || '')}`;
    const bucket = buckets.get(key);
    if (!bucket?.length) return null;
    const cursor = cursors.get(key) || 0;
    cursors.set(key, cursor + 1);
    return bucket[Math.min(cursor, bucket.length - 1)] || null;
  };
}

function enrichModern26ASRow(row, part, readSourceRow) {
  const sourceRow = readSourceRow(row, part) || {};
  const isTcs = part === 'PART-VI';
  const name = normalizeForm26ASPartyName(pickForm26ASValue(sourceRow, isTcs
    ? ['name_of_collector', 'collector_name', 'collectorName', 'Name Of Collector']
    : ['name_of_deductor', 'deductor_name', 'deductorName', 'Name Of Deductor']))
    || normalizeForm26ASPartyName(isTcs ? row.collector_name : row.deductor_name);
  const tan = normalizeForm26ASTan(pickForm26ASValue(sourceRow, isTcs
    ? ['tan_of_collector', 'collector_tan', 'collectorTan', 'Tan Of Collector', 'tan']
    : ['tan_of_deductor', 'deductor_tan', 'deductorTan', 'Tan Of Deductor', 'tan']))
    || normalizeForm26ASTan(row.tan);
  const section = normalizeForm26ASSection(pickForm26ASValue(sourceRow, ['section', 'section_code', 'Section', 'Section No']))
    || normalizeForm26ASSection(row.section_code);
  const transactionDate = normalizeForm26ASDate(pickForm26ASValue(sourceRow, ['transaction_date', 'transactionDate', 'Transaction Date']) || row.transaction_date);
  const amount = form26ASAmount(pickForm26ASValue(sourceRow, isTcs
    ? ['amount_paid_debited_rs', 'amount_paid_debited', 'amount_paid_or_debited', 'Amount Paid Debited Rs']
    : ['amount_paid_credited_rs', 'amount_paid_credited', 'amount_paid_or_credited', 'Amount Paid Credited Rs']));
  const tax = form26ASAmount(pickForm26ASValue(sourceRow, isTcs
    ? ['tax_collected_rs', 'tax_collected', 'Tax Collected Rs']
    : ['tax_deducted_rs', 'tax_deducted', 'tds_deducted', 'Tax Deducted Rs']));
  const deposited = form26ASAmount(pickForm26ASValue(sourceRow, isTcs
    ? ['tcs_deposited_rs', 'tcs_deposited']
    : ['tds_deposited_rs', 'tds_deposited']));

  if (isTcs) {
    return {
      ...row,
      collector_name: name,
      tan,
      section_code: section,
      transaction_date: transactionDate,
      amount_paid_or_debited: amount || row.amount_paid_or_debited,
      tax_collected: tax || row.tax_collected,
      tcs_deposited: deposited || row.tcs_deposited
    };
  }

  return {
    ...row,
    deductor_name: name,
    tan,
    section_code: section,
    transaction_date: transactionDate,
    amount_paid_or_credited: amount || row.amount_paid_or_credited,
    tds_deducted: tax || row.tds_deducted,
    tds_deposited: deposited || row.tds_deposited
  };
}

function parseForm26ASRawText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (!lines.length) return [];
  const maybeHeader = lines[0].toUpperCase();
  const hasHeader = maybeHeader.includes('TAN') && maybeHeader.includes('DEDUCTOR');
  const body = hasHeader ? lines.slice(1) : lines;
  return body.map((line, index) => {
    const parts = line.split('|').map((x) => x.trim());
    return {
      tan: parts[0] || `TAN00000${index}`,
      deductor_name: parts[1] || `Deductor ${index + 1}`,
      section_code: parts[2] || '194C',
      transaction_date: parts[3] || new Date().toISOString().slice(0, 10),
      booking_date: parts[4] || new Date().toISOString().slice(0, 10),
      amount_paid_or_credited: Number(parts[5] || 0),
      tds_deducted: Number(parts[6] || 0),
      tds_deposited: Number(parts[7] || 0),
      quarter: parts[8] || 'Q1',
      status: 'Preview Ready',
      remarks: parts[9] || ''
    };
  });
}

function getReconciliationSets(clientId, clientYearId, config) {
  const scope = resolveClientYearScope(clientId, clientYearId, config.financialYear || config.financial_year);
  const periodRange = buildPeriodRangeFromConfig(config);
  const readForm26ASSourceRow = createForm26ASSourceRowReader();
  const hasExplicitBooksSource = Boolean(config.booksSource || config.books_source);
  const booksSource = normalizeReconciliationBooksSource(config.booksSource || config.books_source || '');
  const injectedBooksRows = Array.isArray(config.booksRows) ? config.booksRows : [];
  const excludeDefault26ASRows = config.excludeDefault26ASRows === true;

  const modern26Rows = [
    ...db.form26ASData.map((row) => enrichModern26ASRow(row, 'PART-I', readForm26ASSourceRow)),
    ...db.form26ASTCSData.map((row) => enrichModern26ASRow(row, 'PART-VI', readForm26ASSourceRow)),
    ...(excludeDefault26ASRows ? [] : db.form26ASDefaultData.map((row) => ({
      ...row,
      amount_paid_or_credited: row.short_payment,
      tds_deducted: row.short_deduction_or_collection
    })))
  ];

  const set26Modern = modern26Rows.filter((x) => {
    return inClientYearScope(scope, {
      clientId: x.client_id || x.clientId,
      clientYearId: x.client_year_id || x.clientYearId,
      financialYear: x.financial_year || x.financialYear
    });
  }).map((row) => normalize26ASForMatch(row, config)).filter((row) => isInConfiguredPeriod(row, periodRange));

  const setBooksInjected = injectedBooksRows
    .map((row) => normalizeBooksForMatch(row, config))
    .filter((row) => isInConfiguredPeriod(row, periodRange));

  const receivableBooksRows = hasExplicitBooksSource && !setBooksInjected.length ? tdsReceivablesService.buildReconBooksRows({
    clientId: scope.scopedClientId || clientId,
    clientYearId,
    entityId: clientId,
    financialYear: config.financialYear || scope.scopedFinancialYear,
    assessmentYear: config.assessmentYear,
    form26asRows: set26Modern,
    booksSource
  }) : [];
  const setBooksReceivable = receivableBooksRows
    .map((row) => normalizeBooksForMatch(row, config))
    .filter((row) => isInConfiguredPeriod(row, periodRange));

  const setBooksModern = hasExplicitBooksSource ? [] : db.booksDataEntries
    .filter((x) => inClientYearScope(scope, {
      clientId: x.clientId,
      clientYearId: x.clientYearId,
      financialYear: x.financial_year || x.financialYear
    }))
    .map((row) => normalizeBooksForMatch(row, config))
    .filter((row) => isInConfiguredPeriod(row, periodRange));

  const set26Legacy = db.form26asRecords
    .filter((x) => inClientYearScope(scope, {
      clientId: x.clientId,
      clientYearId: x.clientYearId,
      financialYear: x.financialYear || x.financial_year
    }))
    .map((row) => normalize26ASForMatch(row, config))
    .filter((row) => isInConfiguredPeriod(row, periodRange));
  const setBooksLegacy = hasExplicitBooksSource ? [] : db.booksRecords
    .filter((x) => inClientYearScope(scope, {
      clientId: x.clientId,
      clientYearId: x.clientYearId,
      financialYear: x.financialYear || x.financial_year
    }))
    .map((row) => normalizeBooksForMatch(row, config))
    .filter((row) => isInConfiguredPeriod(row, periodRange));

  const set26 = set26Modern.length ? set26Modern : set26Legacy;
  const setBooks = setBooksInjected.length ? setBooksInjected : (setBooksReceivable.length ? setBooksReceivable : (setBooksModern.length ? setBooksModern : setBooksLegacy));
  return { set26, setBooks };
}

function resolveRuleConfig(clientId, clientYearId, inputConfig) {
  const explicitPreset = inputConfig?.preset && ['Strict', 'Balanced', 'Flexible'].includes(inputConfig.preset) ? inputConfig.preset : null;
  const scoped = db.reconciliationRuleConfigs.find((item) =>
    String(item.clientId || '') === String(clientId || '')
      && String(item.clientYearId || '') === String(clientYearId || '')
      && item.active !== false
  );
  const base = scoped?.config || {};
  const merged = createRuleConfig({
    ...(explicitPreset ? { preset: explicitPreset } : {}),
    ...base,
    ...(inputConfig || {})
  });
  return merged;
}

function tieBreakReason(best, secondBest) {
  if (!best || !secondBest) return 'Single best candidate';
  const delta = Number((best.scoreResult.confidence - secondBest.scoreResult.confidence).toFixed(2));
  if (delta > 0.5) return `Higher confidence by ${delta}%`;
  if (best.breakdown.tanScore > secondBest.breakdown.tanScore) return 'Exact TAN match preferred';
  if (best.breakdown.panScore > secondBest.breakdown.panScore) return 'Exact PAN match preferred';
  if (best.breakdown.tdsDelta < secondBest.breakdown.tdsDelta) return 'Closer TDS amount preferred';
  if (best.breakdown.amountDelta < secondBest.breakdown.amountDelta) return 'Closer gross amount preferred';
  return 'Deterministic tie-break applied';
}

function detectPossibleDuplicate(rows) {
  const seen = new Set();
  const duplicates = new Set();
  rows.forEach((row) => {
    const key = `${row.pan}|${row.tan}|${row.section}|${row.date}|${row.grossAmount}|${row.tdsAmount}`;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  });
  return duplicates;
}

const DEMO_SCENARIOS = [
  'exact_match',
  'books_less_than_26as',
  'books_more_than_26as',
  'tds_receivable_gap',
  'pan_gap',
  'tan_gap',
  'name_gap',
  'section_gap',
  'duplicate_books',
  'one_to_many',
  'many_to_one',
  'missing_in_books'
];

const DEMO_PROFILE_PRESETS = {
  showcase: {
    profile: 'showcase',
    coverageRatio: 0.82,
    minBaseRows: 220,
    maxBaseRows: 620,
    missingIn26Ratio: 0.07,
    missingIn26Min: 8,
    missingIn26Max: 42,
    scenarioPool: [
      'exact_match', 'exact_match', 'exact_match', 'exact_match',
      'books_less_than_26as', 'books_more_than_26as',
      'tds_receivable_gap', 'pan_gap', 'tan_gap', 'section_gap', 'name_gap',
      'one_to_many', 'many_to_one', 'duplicate_books',
      'missing_in_books', 'exact_match', 'books_less_than_26as'
    ]
  },
  high_match: {
    profile: 'high_match',
    coverageRatio: 0.92,
    minBaseRows: 260,
    maxBaseRows: 700,
    missingIn26Ratio: 0.03,
    missingIn26Min: 4,
    missingIn26Max: 20,
    scenarioPool: [
      'exact_match', 'exact_match', 'exact_match', 'exact_match', 'exact_match',
      'one_to_many', 'many_to_one',
      'books_less_than_26as', 'books_more_than_26as', 'tds_receivable_gap',
      'pan_gap', 'section_gap'
    ]
  },
  high_variance: {
    profile: 'high_variance',
    coverageRatio: 0.62,
    minBaseRows: 160,
    maxBaseRows: 520,
    missingIn26Ratio: 0.14,
    missingIn26Min: 12,
    missingIn26Max: 56,
    scenarioPool: [
      'books_less_than_26as', 'books_more_than_26as', 'tds_receivable_gap',
      'pan_gap', 'tan_gap', 'section_gap', 'name_gap',
      'duplicate_books', 'one_to_many', 'many_to_one', 'missing_in_books'
    ]
  }
};

const VOUCHER_TYPES = ['Journal', 'Purchase', 'Credit Note', 'Debit Note', 'Payment', 'Receipt'];
const PARTY_ACCOUNT_CLASSES = ['Sundry Creditors', 'Sundry Debtors', 'Trade Payables', 'Trade Receivables', 'Vendors'];
const PARTY_HEAD_CLASSES = ['Revenue', 'Expenses', 'Operations', 'Admin', 'Logistics'];
const EXPENSE_ACCOUNT_CLASSES = ['Direct Expense', 'Professional Fees', 'Sales Promotion', 'Commission Expense', 'Interest Expense'];

function parseNumber(value) {
  const clean = String(value ?? '').replace(/,/g, '').trim();
  const parsed = Number(clean);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIsoDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  const ddMmYyyy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (ddMmYyyy) {
    const day = Number(ddMmYyyy[1]);
    const month = Number(ddMmYyyy[2]);
    const year = Number(ddMmYyyy[3]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return '';
}

function createSeededRandom(seedInput = Date.now()) {
  let seed = Math.abs(Math.floor(Number(seedInput))) % 2147483647;
  if (!Number.isFinite(seed) || seed <= 0) seed = 1357911;
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
}

function pickFrom(random, list, fallback = '') {
  if (!Array.isArray(list) || list.length === 0) return fallback;
  const index = Math.floor(random() * list.length);
  return list[Math.max(0, Math.min(list.length - 1, index))];
}

function randomDateInFinancialYear(financialYear, random) {
  const normalized = normalizeFinancialYear(financialYear);
  const startYear = Number(String(normalized || '').slice(0, 4));
  if (!Number.isFinite(startYear)) return new Date().toISOString().slice(0, 10);
  const start = new Date(Date.UTC(startYear, 3, 1));
  const end = new Date(Date.UTC(startYear + 1, 2, 31));
  const spanDays = Math.max(1, Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
  const offset = Math.floor(random() * spanDays);
  const d = new Date(start.getTime() + offset * 1000 * 60 * 60 * 24);
  return d.toISOString().slice(0, 10);
}

function mutatePan(basePan, random) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const safe = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(basePan || '').trim().toUpperCase())
    ? String(basePan || '').trim().toUpperCase()
    : 'AAAAA0000A';
  const replaceIndex = Math.min(4, Math.floor(random() * 5));
  let nextChar = letters[Math.floor(random() * letters.length)];
  if (nextChar === safe[replaceIndex]) {
    nextChar = letters[(letters.indexOf(nextChar) + 5) % letters.length];
  }
  return `${safe.slice(0, replaceIndex)}${nextChar}${safe.slice(replaceIndex + 1)}`;
}

function generateTan(index, random) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const prefix = Array.from({ length: 4 }, () => letters[Math.floor(random() * letters.length)]).join('');
  const digits = String(10000 + ((index + Math.floor(random() * 70000)) % 90000));
  const suffix = letters[Math.floor(random() * letters.length)];
  return `${prefix}${digits}${suffix}`;
}

function resolveDemoProfile(profileInput) {
  const key = String(profileInput || '').trim().toLowerCase();
  if (key && DEMO_PROFILE_PRESETS[key]) return DEMO_PROFILE_PRESETS[key];
  return DEMO_PROFILE_PRESETS.showcase;
}

function inScopeForDemo(scope, row) {
  const rowClientId = String(row.clientId || row.client_id || '');
  const rowClientYearId = String(row.clientYearId || row.client_year_id || '');
  const rowEntityId = String(row.entity_id || '');
  const rowFinancialYear = normalizeFinancialYear(row.financialYear || row.financial_year || '');

  if (scope.clientId && scope.entityId) {
    if (rowClientId !== scope.clientId && rowEntityId !== scope.entityId) return false;
  } else if (scope.clientId) {
    if (rowClientId !== scope.clientId) return false;
  } else if (scope.entityId) {
    if (rowEntityId !== scope.entityId) return false;
  }

  if (scope.clientYearId && rowClientYearId && rowClientYearId !== scope.clientYearId) {
    if (!(scope.financialYear && rowFinancialYear && rowFinancialYear === scope.financialYear)) return false;
  }
  if (scope.financialYear && rowFinancialYear && rowFinancialYear !== scope.financialYear) return false;
  return true;
}

function resolveDemoScope(input = {}) {
  const selectedYear = db.clientYears.find((row) => String(row.id || '') === String(input.clientYearId || input.client_year_id || ''));
  const normalizedInputFY = normalizeFinancialYear(input.financialYear || input.financial_year || '');
  let clientId = String(input.clientId || input.client_id || selectedYear?.clientId || '');
  let clientYearId = String(input.clientYearId || input.client_year_id || selectedYear?.id || '');
  let financialYear = normalizeFinancialYear(input.financialYear || input.financial_year || selectedYear?.financialYear || '');
  let assessmentYear = String(input.assessmentYear || input.assessment_year || selectedYear?.assessmentYear || assessmentYearFromFY(financialYear));
  let entityId = String(input.entityId || input.entity_id || '').trim();
  let entityName = String(input.entityName || input.entity_name || '').trim();
  let pan = String(input.pan || '').trim().toUpperCase();

  if (!financialYear && normalizedInputFY) financialYear = normalizedInputFY;

  const scoped26Rows = db.form26ASData.filter((row) => {
    if (entityId && String(row.entity_id || '') !== entityId) return false;
    if (clientId && String(row.client_id || row.clientId || '') !== clientId) return false;
    if (financialYear && normalizeFinancialYear(row.financial_year || row.financialYear || '') !== financialYear) return false;
    return true;
  });
  const sampleRow = scoped26Rows[0] || null;

  if (!clientId && sampleRow) clientId = String(sampleRow.client_id || sampleRow.clientId || '');
  if (!clientYearId && sampleRow) clientYearId = String(sampleRow.client_year_id || sampleRow.clientYearId || '');
  if (!financialYear && sampleRow) financialYear = normalizeFinancialYear(sampleRow.financial_year || sampleRow.financialYear || '');
  if (!assessmentYear && sampleRow) assessmentYear = String(sampleRow.assessment_year || sampleRow.assessmentYear || assessmentYearFromFY(financialYear));
  if (!entityId && sampleRow) entityId = String(sampleRow.entity_id || '');
  if (!entityName && sampleRow) entityName = String(sampleRow.entity_name || '').trim();
  if (!pan && sampleRow) pan = String(sampleRow.pan || '').trim().toUpperCase();

  if (!clientId && entityId) {
    const byEntity = db.clients.find((row) => String(row.externalEntityId || '') === entityId);
    if (byEntity) {
      clientId = String(byEntity.id || '');
      if (!entityName) entityName = String(byEntity.name || '').trim();
      if (!pan) pan = String(byEntity.pan || '').trim().toUpperCase();
    }
  }

  if (clientId && !clientYearId && financialYear) {
    const mappedYear = db.clientYears.find((row) =>
      String(row.clientId || '') === clientId && normalizeFinancialYear(row.financialYear) === financialYear);
    if (mappedYear) {
      clientYearId = String(mappedYear.id || '');
      if (!assessmentYear) assessmentYear = String(mappedYear.assessmentYear || '');
    }
  }

  if (!assessmentYear && financialYear) assessmentYear = assessmentYearFromFY(financialYear);
  return { clientId, clientYearId, entityId, entityName, financialYear, assessmentYear, pan };
}

function buildBooksDemoRow(base26, options) {
  const { random, scenario, index, financialYear, fallbackPan } = options;
  const date = toIsoDate(base26.date) || randomDateInFinancialYear(financialYear, random);
  const dateShift = Math.floor((random() - 0.5) * 12);
  const shiftedDate = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isNaN(shiftedDate.getTime())) shiftedDate.setUTCDate(shiftedDate.getUTCDate() + dateShift);
  const accountingDate = !Number.isNaN(shiftedDate.getTime()) ? shiftedDate.toISOString().slice(0, 10) : date;

  const baseGross = Math.max(2000, Math.abs(parseNumber(base26.grossAmount || 0)));
  const baselineTds = Math.abs(parseNumber(base26.tdsAmount || base26.depositedAmount || 0));
  const guessedRate = base26.section && String(base26.section).startsWith('206') ? 0.01 : 0.02;
  const baseTds = baselineTds > 0 ? baselineTds : Math.max(100, Number((baseGross * guessedRate).toFixed(2)));

  let gross = baseGross;
  let tdsPayable = baseTds;
  let tdsReceivable = baseTds;
  const sourceTan = String(base26.tan || '').trim().toUpperCase();
  let partyPan = String(base26.pan || '').toUpperCase();
  let partyName = String(base26.name || '').trim() || `Deductor ${index + 1}`;
  let section = String(base26.section || '').trim() || '194C';
  let narration = 'Auto generated from uploaded 26AS data';

  if (scenario === 'books_less_than_26as') {
    gross = Number((baseGross * (0.74 + random() * 0.16)).toFixed(2));
    tdsPayable = Number((baseTds * (0.7 + random() * 0.2)).toFixed(2));
    tdsReceivable = tdsPayable;
    narration = 'Scenario: 26AS amount/TDS higher than books';
  } else if (scenario === 'books_more_than_26as') {
    gross = Number((baseGross * (1.1 + random() * 0.24)).toFixed(2));
    tdsPayable = Number((baseTds * (1.08 + random() * 0.18)).toFixed(2));
    tdsReceivable = tdsPayable;
    narration = 'Scenario: Books amount/TDS higher than 26AS';
  } else if (scenario === 'tds_receivable_gap') {
    const grossDrift = (random() - 0.5) * 12;
    gross = Number(Math.max(500, baseGross + grossDrift).toFixed(2));
    const tdsDirectionMultiplier = random() < 0.5
      ? (0.55 + random() * 0.22)
      : (1.22 + random() * 0.26);
    tdsPayable = Number((baseTds * tdsDirectionMultiplier).toFixed(2));
    tdsReceivable = Number((tdsPayable * (0.35 + random() * 0.45)).toFixed(2));
    narration = 'Scenario: TDS payable/receivable mismatch in books vs 26AS';
  } else if (scenario === 'pan_gap') {
    partyPan = mutatePan(partyPan || fallbackPan || 'AAAAA0000A', random);
    narration = 'Scenario: PAN present in books but not matching 26AS';
  } else if (scenario === 'tan_gap') {
    const generated = generateTan(index + 2000, random);
    partyName = `${partyName} PARTNER`;
    narration = 'Scenario: TAN mismatch between books and 26AS';
    return {
      accounting_date: accountingDate,
      voucher_type: pickFrom(random, VOUCHER_TYPES, 'Journal'),
      voucher_no: `JV-${String(index + 1).padStart(4, '0')}`,
      invoice_date: accountingDate,
      invoice_no: `INV-${String(index + 1).padStart(5, '0')}`,
      party_name: partyName,
      party_pan: partyPan,
      party_tan: generated === sourceTan ? generateTan(index + 3000, random) : generated,
      party_accounts_classification: pickFrom(random, PARTY_ACCOUNT_CLASSES, 'Trade Payables'),
      party_head_classification: pickFrom(random, PARTY_HEAD_CLASSES, 'Operations'),
      books_ledger_name: `${partyName} Ledger`,
      expense_accounts_classification: pickFrom(random, EXPENSE_ACCOUNT_CLASSES, 'Direct Expense'),
      expense_head_classification: section,
      taxable_value: Number((gross * 0.82).toFixed(2)),
      gst_amount: Number((gross * 0.08).toFixed(2)),
      other: Number((gross - Number((gross * 0.82).toFixed(2)) - Number((gross * 0.08).toFixed(2))).toFixed(2)),
      total_invoice_amount: Number(gross.toFixed(2)),
      tds_payable_amount: Number(tdsPayable.toFixed(2)),
      tds_receivable_amount: Number(tdsReceivable.toFixed(2)),
      narration,
      section,
      demo_scenario: scenario
    };
  } else if (scenario === 'name_gap') {
    partyName = `${partyName} DISTRIBUTORS`;
    narration = 'Scenario: Party name variant in books';
  } else if (scenario === 'section_gap') {
    section = `${section}X`;
    narration = 'Scenario: Section mismatch between books and 26AS';
  } else {
    narration = 'Scenario: Exact/near exact books entry';
  }

  const taxableValue = Number((gross * (0.77 + random() * 0.12)).toFixed(2));
  const gstAmount = Number((gross * (0.05 + random() * 0.11)).toFixed(2));
  const other = Number((gross - taxableValue - gstAmount).toFixed(2));
  const safeOther = Number.isFinite(other) ? other : 0;

  return {
    accounting_date: accountingDate,
    voucher_type: pickFrom(random, VOUCHER_TYPES, 'Journal'),
    voucher_no: `JV-${String(index + 1).padStart(4, '0')}`,
    invoice_date: accountingDate,
    invoice_no: `INV-${String(index + 1).padStart(5, '0')}`,
    party_name: partyName,
    party_pan: partyPan,
    party_tan: sourceTan,
    party_accounts_classification: pickFrom(random, PARTY_ACCOUNT_CLASSES, 'Trade Payables'),
    party_head_classification: pickFrom(random, PARTY_HEAD_CLASSES, 'Operations'),
    books_ledger_name: `${partyName} Ledger`,
    expense_accounts_classification: pickFrom(random, EXPENSE_ACCOUNT_CLASSES, 'Direct Expense'),
    expense_head_classification: section,
    taxable_value: taxableValue,
    gst_amount: gstAmount,
    other: safeOther,
    total_invoice_amount: Number(gross.toFixed(2)),
    tds_payable_amount: Number(tdsPayable.toFixed(2)),
    tds_receivable_amount: Number(tdsReceivable.toFixed(2)),
    narration,
    section,
    demo_scenario: scenario
  };
}

export const service = {
  listClients: () => db.clients,
  addClient: (input, actorId = 'system') => {
    const client = createEntity({ archived: false, ...input });
    db.clients.push(client);
    pushAudit(actorId, 'ADD_CLIENT', 'Client', client.id, null, client);
    return client;
  },
  updateClient: (id, patch, actorId = 'system') => {
    const found = db.clients.find((x) => x.id === id);
    if (!found) return null;
    const before = { ...found };
    Object.assign(found, patch, { updatedAt: new Date().toISOString() });
    pushAudit(actorId, 'UPDATE_CLIENT', 'Client', id, before, found);
    return found;
  },
  addYear: (input, actorId = 'system') => {
    const clientId = String(input.clientId || '');
    const financialYear = normalizeFinancialYear(input.financialYear || input.financial_year) || String(input.financialYear || input.financial_year || '');
    const assessmentYear = String(input.assessmentYear || input.assessment_year || assessmentYearFromFY(financialYear) || '');
    const existing = db.clientYears.find((row) =>
      String(row.clientId || '') === clientId
        && normalizeFinancialYear(row.financialYear) === normalizeFinancialYear(financialYear)
    );
    if (existing) {
      return existing;
    }
    const year = createEntity({
      locked: false,
      ...input,
      clientId,
      financialYear,
      assessmentYear
    });
    db.clientYears.push(year);
    pushAudit(actorId, 'ADD_YEAR', 'ClientYear', year.id, null, year);
    return year;
  },
  upsertPortalConnection: (input, actorId = 'system') => {
    const found = db.portalConnections.find((x) => x.clientId === input.clientId && x.clientYearId === input.clientYearId);
    if (found) {
      const before = { ...found };
      Object.assign(found, input, { updatedAt: new Date().toISOString() });
      pushAudit(actorId, 'PORTAL_CONNECT_UPDATE', 'PortalConnection', found.id, before, found);
      return found;
    }
    const conn = createEntity(input);
    db.portalConnections.push(conn);
    pushAudit(actorId, 'PORTAL_CONNECT_CREATE', 'PortalConnection', conn.id, null, conn);
    return conn;
  },
  recordConsent: (input, actorId = 'system') => {
    const consent = createEntity(input);
    db.portalConsents.push(consent);
    pushAudit(actorId, 'PORTAL_CONSENT', 'PortalConsent', consent.id, null, consent);
    return consent;
  },
  startPortalJob: (connectionId, initiatedBy) => {
    const job = createEntity({ connectionId, initiatedBy, status: 'Downloading', progress: 15 });
    db.portalDownloadJobs.push(job);
    db.portalSyncLogs.push(createEntity({ connectionId, action: 'Login', status: 'Login Pending', message: 'Login initialized' }));
    db.portalSyncLogs.push(createEntity({ connectionId, action: 'Download', status: 'Downloading', message: 'Download in progress' }));
    job.progress = 100;
    job.status = 'Synced';
    db.portalSyncLogs.push(createEntity({ connectionId, action: 'Sync', status: 'Synced', message: '26AS synced successfully' }));
    return job;
  },
  addDocuments: (docs, actorId = 'system') => {
    const made = docs.map((d) => createEntity(d));
    db.uploadedDocuments.push(...made);
    made.forEach((doc) => pushAudit(actorId, 'UPLOAD_DOC', 'UploadedDocument', doc.id, null, doc));
    return made;
  },
  importRecords: ({ form26asRecords = [], booksRecords = [] }, actorId = 'system') => {
    const standardized26AS = form26asRecords.map(standardizeRecord);
    const standardizedBooks = booksRecords.map(standardizeRecord);

    const errors = [];
    standardized26AS.forEach((r, i) => {
      const e = validateRecord(r);
      if (e.length) errors.push({ index: i, source: '26AS', errors: e });
    });
    standardizedBooks.forEach((r, i) => {
      const e = validateRecord(r);
      if (e.length) errors.push({ index: i, source: 'Books', errors: e });
    });

    const made26 = standardized26AS.map((x) => createEntity(x));
    const madeBooks = standardizedBooks.map((x) => createEntity(x));
    db.form26asRecords.push(...made26);
    db.booksRecords.push(...madeBooks);

    const batch = createEntity({
      clientId: made26[0]?.clientId || madeBooks[0]?.clientId || 'unknown',
      clientYearId: made26[0]?.clientYearId || madeBooks[0]?.clientYearId || 'unknown',
      documentId: 'import-batch',
      status: errors.length ? 'Error' : 'Validated',
      errorCount: errors.length,
      duplicateCount: 0
    });
    db.importBatches.push(batch);

    pushAudit(actorId, 'IMPORT_DATA', 'ImportBatch', 'bulk', null, { count26AS: made26.length, countBooks: madeBooks.length, errors });
    return { made26, madeBooks, errors, batch };
  },
  generateDemoBooksData: ({
    clientId,
    clientYearId,
    entityId,
    entityName,
    financialYear,
    assessmentYear,
    seed,
    maxRows,
    overwrite = true,
    autoRunReconciliation = true,
    initiatedBy = 'system',
    preset = 'Balanced',
    demoProfile
  } = {}) => {
    const actorId = initiatedBy || 'system';
    const profile = resolveDemoProfile(demoProfile);
    const resolved = resolveDemoScope({
      clientId,
      clientYearId,
      entityId,
      entityName,
      financialYear,
      assessmentYear
    });
    let scope = { ...resolved };

    if (!scope.clientId) throw new Error('Unable to resolve client scope for demo generation');
    if (!scope.financialYear) throw new Error('Unable to resolve financial year for demo generation');

    if (!scope.clientYearId) {
      const year = service.addYear({
        clientId: scope.clientId,
        financialYear: scope.financialYear,
        assessmentYear: scope.assessmentYear || assessmentYearFromFY(scope.financialYear),
        status: 'Not Started'
      }, actorId);
      scope = {
        ...scope,
        clientYearId: String(year.id || ''),
        assessmentYear: String(year.assessmentYear || scope.assessmentYear || assessmentYearFromFY(scope.financialYear))
      };
    }

    const ruleConfig = resolveRuleConfig(scope.clientId, scope.clientYearId, { preset });
    const source26 = db.form26ASData.filter((row) => inScopeForDemo(scope, row));
    if (!source26.length) throw new Error('No saved 26AS rows found for selected scope');

    const normalizedRows = source26
      .map((row) => normalize26ASForMatch(row, ruleConfig))
      .filter((row) => Math.abs(Number(row.grossAmount || 0)) > 0 || Math.abs(Number(row.tdsAmount || 0)) > 0);

    if (!normalizedRows.length) throw new Error('No usable 26AS amount rows found for selected scope');

    const seen = new Set();
    const deduped = [];
    normalizedRows.forEach((row) => {
      const key = [
        String(row.section || ''),
        String(row.date || ''),
        Number(Math.abs(Number(row.grossAmount || 0)).toFixed(2)),
        Number(Math.abs(Number(row.tdsAmount || 0)).toFixed(2))
      ].join('|');
      if (seen.has(key)) return;
      seen.add(key);
      deduped.push(row);
    });

    const parsedMaxRows = Number(maxRows);
    const hasUserMaxRows = Number.isFinite(parsedMaxRows) && parsedMaxRows > 0;
    const inferredMaxRows = Math.max(profile.minBaseRows, Math.round(deduped.length * profile.coverageRatio));
    const targetBaseRows = hasUserMaxRows ? parsedMaxRows : inferredMaxRows;
    const cappedMaxRows = Math.max(24, Math.min(profile.maxBaseRows, targetBaseRows));
    const baseRows = deduped.slice(0, Math.max(1, Math.min(cappedMaxRows, deduped.length)));
    const random = createSeededRandom(seed || Date.now());
    const fallbackPan = scope.pan || normalizedRows.find((row) => row.pan)?.pan || 'AAAAA0000A';
    const scenarioPool = Array.isArray(profile.scenarioPool) && profile.scenarioPool.length
      ? profile.scenarioPool
      : DEMO_SCENARIOS;
    const scenarioCounts = {};
    const booksDraftRows = [];

    const addScenarioCount = (scenario, count = 1) => {
      scenarioCounts[scenario] = Number(scenarioCounts[scenario] || 0) + Number(count || 0);
    };

    const recalcBreakup = (gross) => {
      const taxableValue = Number((gross * (0.78 + random() * 0.11)).toFixed(2));
      const gstAmount = Number((gross * (0.06 + random() * 0.1)).toFixed(2));
      const other = Number((gross - taxableValue - gstAmount).toFixed(2));
      return {
        taxable_value: taxableValue,
        gst_amount: gstAmount,
        other: Number.isFinite(other) ? other : 0
      };
    };

    for (let index = 0; index < baseRows.length; index += 1) {
      const source = baseRows[index];
      const scenario = scenarioPool[index % scenarioPool.length];

      if (scenario === 'missing_in_books') {
        addScenarioCount('missing_in_books', 1);
        continue;
      }

      if (scenario === 'many_to_one' && index + 1 < baseRows.length) {
        const next = baseRows[index + 1];
        const combined = {
          ...source,
          grossAmount: Number((Math.abs(Number(source.grossAmount || 0)) + Math.abs(Number(next.grossAmount || 0))).toFixed(2)),
          tdsAmount: Number((Math.abs(Number(source.tdsAmount || 0)) + Math.abs(Number(next.tdsAmount || 0))).toFixed(2)),
          depositedAmount: Number((Math.abs(Number(source.depositedAmount || 0)) + Math.abs(Number(next.depositedAmount || 0))).toFixed(2)),
          date: source.date || next.date,
          section: source.section || next.section,
          name: source.name || next.name
        };
        const row = buildBooksDemoRow(combined, {
          random,
          scenario: 'exact_match',
          index,
          financialYear: scope.financialYear,
          fallbackPan
        });
        row.demo_scenario = 'many_to_one';
        row.narration = 'Scenario: multiple 26AS rows combined into single books row';
        booksDraftRows.push(row);
        addScenarioCount('many_to_one', 1);
        index += 1;
        continue;
      }

      if (scenario === 'one_to_many') {
        const base = buildBooksDemoRow(source, {
          random,
          scenario: 'exact_match',
          index,
          financialYear: scope.financialYear,
          fallbackPan
        });
        const share = 0.56 + random() * 0.2;
        const grossA = Number((base.total_invoice_amount * share).toFixed(2));
        const grossB = Number((base.total_invoice_amount - grossA).toFixed(2));
        const tdsA = Number((base.tds_payable_amount * share).toFixed(2));
        const tdsB = Number((base.tds_payable_amount - tdsA).toFixed(2));
        const recA = Number((base.tds_receivable_amount * share).toFixed(2));
        const recB = Number((base.tds_receivable_amount - recA).toFixed(2));

        const rowA = {
          ...base,
          voucher_no: `${base.voucher_no}-A`,
          invoice_no: `${base.invoice_no}-A`,
          total_invoice_amount: grossA,
          tds_payable_amount: tdsA,
          tds_receivable_amount: recA,
          demo_scenario: 'one_to_many',
          narration: 'Scenario: one 26AS entry split across multiple books invoices',
          ...recalcBreakup(grossA)
        };
        const rowB = {
          ...base,
          voucher_no: `${base.voucher_no}-B`,
          invoice_no: `${base.invoice_no}-B`,
          total_invoice_amount: grossB,
          tds_payable_amount: tdsB,
          tds_receivable_amount: recB,
          demo_scenario: 'one_to_many',
          narration: 'Scenario: one 26AS entry split across multiple books invoices',
          ...recalcBreakup(grossB)
        };
        booksDraftRows.push(rowA, rowB);
        addScenarioCount('one_to_many', 2);
        continue;
      }

      if (scenario === 'duplicate_books') {
        const base = buildBooksDemoRow(source, {
          random,
          scenario: 'exact_match',
          index,
          financialYear: scope.financialYear,
          fallbackPan
        });
        const duplicateA = {
          ...base,
          demo_scenario: 'duplicate_books',
          narration: 'Scenario: duplicate books entry candidate'
        };
        const duplicateB = {
          ...base,
          voucher_no: `${base.voucher_no}-D`,
          invoice_no: `${base.invoice_no}-D`,
          demo_scenario: 'duplicate_books',
          narration: 'Scenario: duplicate books entry candidate'
        };
        booksDraftRows.push(duplicateA, duplicateB);
        addScenarioCount('duplicate_books', 2);
        continue;
      }

      const row = buildBooksDemoRow(source, {
        random,
        scenario,
        index,
        financialYear: scope.financialYear,
        fallbackPan
      });
      booksDraftRows.push(row);
      addScenarioCount(scenario, 1);
    }

    if (!scenarioCounts.duplicate_books && baseRows.length) {
      const source = baseRows[0];
      const base = buildBooksDemoRow(source, {
        random,
        scenario: 'exact_match',
        index: 8100,
        financialYear: scope.financialYear,
        fallbackPan
      });
      const duplicateA = {
        ...base,
        demo_scenario: 'duplicate_books',
        narration: 'Scenario: forced duplicate books entry candidate'
      };
      const duplicateB = {
        ...base,
        voucher_no: `${base.voucher_no}-FORCE`,
        invoice_no: `${base.invoice_no}-FORCE`,
        demo_scenario: 'duplicate_books',
        narration: 'Scenario: forced duplicate books entry candidate'
      };
      booksDraftRows.push(duplicateA, duplicateB);
      addScenarioCount('duplicate_books', 2);
    }

    const missingIn26Count = Math.max(
      profile.missingIn26Min,
      Math.min(profile.missingIn26Max, Math.floor(baseRows.length * profile.missingIn26Ratio))
    );
    for (let i = 0; i < missingIn26Count; i += 1) {
      const base = baseRows[i % baseRows.length] || normalizedRows[i % normalizedRows.length];
      const row = buildBooksDemoRow(base, {
        random,
        scenario: 'books_more_than_26as',
        index: 9000 + i,
        financialYear: scope.financialYear,
        fallbackPan
      });
      row.party_pan = mutatePan(row.party_pan || fallbackPan, random);
      row.party_tan = generateTan(6000 + i, random);
      row.section = `${String(base?.section || '194C')}M${(i % 3) + 1}`;
      row.expense_head_classification = row.section;
      row.voucher_no = `XJV-${String(i + 1).padStart(4, '0')}`;
      row.invoice_no = `XINV-${String(i + 1).padStart(4, '0')}`;
      row.demo_scenario = 'missing_in_26as';
      row.narration = 'Scenario: present in books but not present in 26AS';
      booksDraftRows.push(row);
    }
    addScenarioCount('missing_in_26as', missingIn26Count);

    let removedExisting = 0;
    if (overwrite) {
      const before = db.booksDataEntries.length;
      db.booksDataEntries = db.booksDataEntries.filter((row) => !inScopeForDemo(scope, row));
      removedExisting = before - db.booksDataEntries.length;
    }

    const createdRows = booksDraftRows.map((row, index) => createEntity({
      clientId: scope.clientId,
      clientYearId: scope.clientYearId,
      entity_id: scope.entityId,
      entity_name: scope.entityName,
      financial_year: scope.financialYear,
      assessment_year: scope.assessmentYear || assessmentYearFromFY(scope.financialYear),
      source_tag: 'AUTO_DEMO_GENERATOR',
      scenario_index: index + 1,
      ...row
    }));
    db.booksDataEntries.push(...createdRows);

    const selectedYear = db.clientYears.find((row) => String(row.id || '') === String(scope.clientYearId || ''));
    if (selectedYear) {
      selectedYear.status = 'Matching';
      selectedYear.updatedAt = new Date().toISOString();
    }

    const outcome = {
      demoProfile: profile.profile,
      scope,
      source26Rows: source26.length,
      normalized26Rows: normalizedRows.length,
      targetBaseRows: Math.min(cappedMaxRows, deduped.length),
      usedBaseRows: baseRows.length,
      createdBooksRows: createdRows.length,
      removedExistingBooksRows: removedExisting,
      scenarioCounts
    };

    pushAudit(actorId, 'BOOKS_DEMO_DATA_GENERATED', 'BooksData', `${scope.clientId}::${scope.clientYearId}`, null, outcome, {
      clientId: scope.clientId,
      clientYearId: scope.clientYearId
    });

    if (!autoRunReconciliation) {
      return {
        ...outcome,
        reconciliationRun: null
      };
    }

    const reconciliationRun = service.runReconciliation({
      clientId: scope.clientId,
      clientYearId: scope.clientYearId,
      initiatedBy: actorId,
      preset
    });

    return {
      ...outcome,
      reconciliationRun
    };
  },
  runReconciliation: ({ clientId, clientYearId, initiatedBy, config = {}, preset }) => {
    const transientBooksRows = Array.isArray(config.booksRows) ? config.booksRows : [];
    const transientBooksRowsMeta = config.booksRowsMeta && typeof config.booksRowsMeta === 'object' ? config.booksRowsMeta : null;
    const persistedConfig = { ...(config || {}) };
    delete persistedConfig.booksRows;
    delete persistedConfig.booksRowsMeta;
    const ruleConfig = resolveRuleConfig(clientId, clientYearId, { ...persistedConfig, ...(preset ? { preset } : {}) });
    const reconciliationDataConfig = transientBooksRows.length
      ? { ...ruleConfig, booksRows: transientBooksRows }
      : ruleConfig;
    const run = createEntity({
      clientId,
      clientYearId,
      initiatedBy,
      status: 'Running',
      stage: 'Normalizing',
      progress: 5,
      matchedCount: 0,
      mismatchCount: 0,
      partialCount: 0,
      needsReviewCount: 0,
      ruleConfig
    });
    if (transientBooksRowsMeta) run.books_meta = transientBooksRowsMeta;
    db.reconciliationRuns.push(run);
    pushAudit(initiatedBy, 'RECONCILIATION_RUN_CREATED', 'ReconciliationRun', run.id, null, run, {
      reconciliationRunId: run.id, clientId, clientYearId
    });

    const { set26, setBooks } = getReconciliationSets(clientId, clientYearId, reconciliationDataConfig);
    run.total26Rows = set26.length;
    run.totalBooksRows = setBooks.length;
    run.stage = 'Blocking';
    run.progress = 20;

    const used26 = new Set();
    const usedBooks = new Set();
    const matches = [];
    const gaps = [];

    const duplicates26 = detectPossibleDuplicate(set26);
    const duplicatesBooks = detectPossibleDuplicate(setBooks);

    run.stage = 'Scoring';
    run.progress = 35;

    function makeCombination(rows, size) {
      const out = [];
      function walk(start, path) {
        if (path.length === size) {
          out.push([...path]);
          return;
        }
        for (let i = start; i < rows.length; i += 1) {
          path.push(rows[i]);
          walk(i + 1, path);
          path.pop();
        }
      }
      walk(0, []);
      return out;
    }

    for (const a of set26) {
      if (used26.has(a.id)) continue;
      const candidateRows = blockCandidates(a, setBooks.filter((b) => !usedBooks.has(b.id)), ruleConfig);
      const scored = candidateRows.map((b) => {
        const scoreResult = scoreMatch(a, b, ruleConfig);
        return {
          book: b,
          scoreResult,
          breakdown: scoreResult.breakdown,
          ambiguity: candidateRows.length
        };
      });
      scored.sort((left, right) => {
        if (right.scoreResult.confidence !== left.scoreResult.confidence) return right.scoreResult.confidence - left.scoreResult.confidence;
        return compareCandidates(left, right);
      });

      let best = scored[0] || null;
      let groupedSelection = null;

      if (ruleConfig.enableGroupedMatching && (!best || best.scoreResult.confidence < ruleConfig.partialThreshold)) {
        const groupedCandidates = candidateRows.slice(0, 6);
        const comboSizes = [2, 3];
        for (const size of comboSizes) {
          if (groupedCandidates.length < size) continue;
          const combos = makeCombination(groupedCandidates, size);
          for (const combo of combos) {
            const grouped = scoreGroupedRecords([a], combo, ruleConfig);
            if (!groupedSelection || grouped.score.confidence > groupedSelection.score.score.confidence) {
              groupedSelection = { combo, score: grouped };
            }
          }
        }
      }

      const useGrouped = !!(groupedSelection && groupedSelection.score.score.confidence >= ruleConfig.partialThreshold && (!best || groupedSelection.score.score.confidence > best.scoreResult.confidence));
      if (useGrouped) {
        const groupedStatus = groupedSelection.score.score.confidence >= ruleConfig.matchThreshold ? 'Matched' : 'Partial';
        groupedSelection.combo.forEach((book) => usedBooks.add(book.id));
        used26.add(a.id);
        const tieReason = 'Grouped amount/TDS alignment';
        const match = createEntity({
          runId: run.id,
          form26asRecordId: a.id,
          booksRecordId: groupedSelection.combo[0].id,
          form26asRecordIds: [a.id],
          booksRecordIds: groupedSelection.combo.map((x) => x.id),
          matchType: 'One-to-Many',
          status: groupedStatus,
          confidence: groupedSelection.score.score.confidence,
          finalScore: groupedSelection.score.score.finalScore,
          scoreBreakdown: groupedSelection.score.score.breakdown,
          matchReasonCodes: groupedSelection.score.score.reasonCodes,
          explanation: buildMatchExplanation('One-to-Many', groupedSelection.score.score, tieReason),
          tieBreakReason: tieReason,
          amountDelta: Number(Math.abs(groupedSelection.score.sum26Gross - groupedSelection.score.sumBooksGross).toFixed(2)),
          tdsDelta: Number(Math.abs(groupedSelection.score.sum26Tds - groupedSelection.score.sumBooksTds).toFixed(2)),
          dateDeltaDays: groupedSelection.score.score.breakdown.dateDeltaDays
        });
        matches.push(match);
        db.matchResults.push(match);
        pushAudit(initiatedBy, 'MATCH_CREATED', 'MatchResult', match.id, null, match, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        pushAudit(initiatedBy, 'MATCH_SCORE_CALCULATED', 'MatchResult', match.id, null, match.scoreBreakdown, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        continue;
      }

      if (best) {
        const status = classifyStatus(best.scoreResult, a, best.book, ruleConfig);
        const secondBest = scored[1] || null;
        const tieReason = tieBreakReason(best, secondBest);
        const match = createEntity({
          runId: run.id,
          form26asRecordId: a.id,
          booksRecordId: best.book.id,
          form26asRecordIds: [a.id],
          booksRecordIds: [best.book.id],
          matchType: 'One-to-One',
          status,
          confidence: best.scoreResult.confidence,
          finalScore: best.scoreResult.finalScore,
          scoreBreakdown: best.scoreResult.breakdown,
          matchReasonCodes: best.scoreResult.reasonCodes,
          explanation: buildMatchExplanation('One-to-One', best.scoreResult, tieReason),
          tieBreakReason: tieReason,
          amountDelta: best.scoreResult.breakdown.amountDelta,
          tdsDelta: best.scoreResult.breakdown.tdsDelta,
          dateDeltaDays: best.scoreResult.breakdown.dateDeltaDays
        });
        matches.push(match);
        db.matchResults.push(match);
        if (status === 'Matched' || status === 'Partial') {
          used26.add(a.id);
          usedBooks.add(best.book.id);
        }
        pushAudit(initiatedBy, 'MATCH_CREATED', 'MatchResult', match.id, null, match, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        pushAudit(initiatedBy, 'MATCH_SCORE_CALCULATED', 'MatchResult', match.id, null, match.scoreBreakdown, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
      }
    }

    run.stage = 'Group Matching';
    run.progress = 55;

    if (ruleConfig.enableGroupedMatching) {
      const remainingBooks = setBooks.filter((b) => !usedBooks.has(b.id));
      for (const book of remainingBooks) {
        const remaining26 = set26.filter((row) => !used26.has(row.id));
        const compatible = remaining26
          .map((row) => ({ row, score: scoreMatch(row, book, ruleConfig) }))
          .filter((item) => item.score.confidence >= ruleConfig.partialThreshold * 0.6)
          .sort((a, b) => b.score.confidence - a.score.confidence)
          .slice(0, 5)
          .map((x) => x.row);
        if (compatible.length < 2) continue;
        const combos = [...makeCombination(compatible, 2), ...makeCombination(compatible, 3)];
        let bestGroup = null;
        for (const combo of combos) {
          const grouped = scoreGroupedRecords(combo, [book], ruleConfig);
          if (!bestGroup || grouped.score.confidence > bestGroup.score.score.confidence) {
            bestGroup = { combo, score: grouped };
          }
        }
        if (!bestGroup || bestGroup.score.score.confidence < ruleConfig.partialThreshold) continue;
        const status = bestGroup.score.score.confidence >= ruleConfig.matchThreshold ? 'Matched' : 'Partial';
        bestGroup.combo.forEach((row) => used26.add(row.id));
        usedBooks.add(book.id);
        const match = createEntity({
          runId: run.id,
          form26asRecordId: bestGroup.combo[0].id,
          booksRecordId: book.id,
          form26asRecordIds: bestGroup.combo.map((x) => x.id),
          booksRecordIds: [book.id],
          matchType: 'Many-to-One',
          status,
          confidence: bestGroup.score.score.confidence,
          finalScore: bestGroup.score.score.finalScore,
          scoreBreakdown: bestGroup.score.score.breakdown,
          matchReasonCodes: bestGroup.score.score.reasonCodes,
          explanation: buildMatchExplanation('Many-to-One', bestGroup.score.score, 'Grouped amount/TDS alignment'),
          tieBreakReason: 'Grouped amount/TDS alignment',
          amountDelta: Number(Math.abs(bestGroup.score.sum26Gross - bestGroup.score.sumBooksGross).toFixed(2)),
          tdsDelta: Number(Math.abs(bestGroup.score.sum26Tds - bestGroup.score.sumBooksTds).toFixed(2)),
          dateDeltaDays: bestGroup.score.score.breakdown.dateDeltaDays
        });
        matches.push(match);
        db.matchResults.push(match);
        pushAudit(initiatedBy, 'MATCH_CREATED', 'MatchResult', match.id, null, match, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        pushAudit(initiatedBy, 'MATCH_SCORE_CALCULATED', 'MatchResult', match.id, null, match.scoreBreakdown, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
      }
    }

    run.stage = 'Gap Classification';
    run.progress = 75;

    const unmatched26 = set26.filter((a) => !used26.has(a.id));
    const unmatchedBooks = setBooks.filter((b) => !usedBooks.has(b.id));
    const matchesNeedingReview = matches.filter((m) => !['Matched', 'Partial'].includes(m.status));

    for (const match of matchesNeedingReview) {
      const aRows = set26.filter((row) => (match.form26asRecordIds || []).includes(row.id));
      const bRows = setBooks.filter((row) => (match.booksRecordIds || []).includes(row.id));
      const risk = riskFromStatus(match.status, Math.abs(match.tdsDelta || 0));
      gaps.push(createEntity(buildGapRecord({
        runId: run.id,
        status: match.status === 'Needs Review' && match.confidence < 35 ? 'Low Confidence Match' : match.status,
        riskLevel: risk,
        description: match.explanation,
        aRows,
        bRows,
        scoreResult: {
          breakdown: match.scoreBreakdown,
          confidence: match.confidence,
          reasonCodes: match.matchReasonCodes
        },
        suggestedAction: 'Review score breakdown and either confirm or override match'
      })));
    }

    unmatched26.forEach((row) => {
      const gapType = duplicates26.has(`${row.pan}|${row.tan}|${row.section}|${row.date}|${row.grossAmount}|${row.tdsAmount}`) ? 'Duplicate Entry' : 'Missing Books';
      gaps.push(createEntity(buildGapRecord({
        runId: run.id,
        status: gapType,
        riskLevel: riskFromStatus(gapType, Math.abs(row.tdsAmount || 0)),
        description: `${gapType} for ${row.name || row.id}`,
        aRows: [row],
        bRows: [],
        scoreResult: null,
        suggestedAction: gapType === 'Duplicate Entry' ? 'Verify duplicate and keep only valid entry' : 'Upload or map missing Books entry'
      })));
    });

    unmatchedBooks.forEach((row) => {
      const gapType = duplicatesBooks.has(`${row.pan}|${row.tan}|${row.section}|${row.date}|${row.grossAmount}|${row.tdsAmount}`) ? 'Duplicate Entry' : 'Missing 26AS';
      gaps.push(createEntity(buildGapRecord({
        runId: run.id,
        status: gapType,
        riskLevel: riskFromStatus(gapType, Math.abs(row.tdsAmount || 0)),
        description: `${gapType} for ${row.name || row.id}`,
        aRows: [],
        bRows: [row],
        scoreResult: null,
        suggestedAction: gapType === 'Duplicate Entry' ? 'Verify duplicate and keep only valid entry' : 'Validate 26AS import/source sync for missing counterpart'
      })));
    });

    db.mismatches.push(...gaps);
    gaps.forEach((gap) => {
      pushAudit(initiatedBy, 'MISMATCH_CREATED', 'Mismatch', gap.id, null, gap, {
        reconciliationRunId: run.id, clientId, clientYearId
      });
    });

    const summary = summarizeRun({
      matches,
      mismatches: gaps,
      total26: set26.length,
      totalBooks: setBooks.length
    });
    run.matchedCount = summary.matchedCount;
    run.partialCount = summary.partialCount;
    run.needsReviewCount = summary.needsReviewCount;
    run.mismatchCount = gaps.length;
    run.missingBooksCount = summary.missingBooksCount;
    run.missing26ASCount = summary.missing26ASCount;
    run.groupedMatchCount = summary.groupedMatchCount;
    run.totalMismatchValue = summary.totalMismatchValue;
    run.matchPercentage = summary.matchPercentage;

    run.stage = 'Reconciliation Impact';
    run.progress = 90;
    const reconciliationImpact = service.computeReconciliationImpact({
      clientId,
      clientYearId,
      runId: run.id,
      initiatedBy,
      config: reconciliationDataConfig
    });
    run.reconciliationImpactSummaryId = reconciliationImpact.id;

    run.stage = 'Report Ready';
    run.progress = 100;
    run.status = 'Completed';
    run.updatedAt = new Date().toISOString();
    pushAudit(initiatedBy, 'RUN_RECON', 'ReconciliationRun', run.id, null, run, {
      reconciliationRunId: run.id, clientId, clientYearId
    });
    return run;
  },
  computeReconciliationImpact: ({ clientId, clientYearId, runId, initiatedBy = 'system', config = null }) => {
    const run = runId
      ? db.reconciliationRuns.find((item) => item.id === runId)
      : [...db.reconciliationRuns].reverse().find((item) =>
        String(item.clientId || '') === String(clientId || '')
          && String(item.clientYearId || '') === String(clientYearId || '')
      );
    const ruleConfig = config || run?.ruleConfig || resolveRuleConfig(clientId, clientYearId, {});
    const { set26, setBooks } = getReconciliationSets(clientId, clientYearId, ruleConfig);
    const scopedMatches = run ? db.matchResults.filter((item) => item.runId === run.id) : [];
    const scopedGaps = run ? db.mismatches.filter((item) => item.runId === run.id) : [];
    const by26Id = new Map(set26.map((row) => [row.id, row]));
    const byBooksId = new Map(setBooks.map((row) => [row.id, row]));

    const total26AS = set26.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
    const totalBooks = setBooks.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);

    const rowLevel = [];
    let claimableTds = 0;
    let blockedTds = 0;

    scopedMatches.forEach((match) => {
      const aRows = (match.form26asRecordIds || (match.form26asRecordId ? [match.form26asRecordId] : [])).map((id) => by26Id.get(id)).filter(Boolean);
      const bRows = (match.booksRecordIds || (match.booksRecordId ? [match.booksRecordId] : [])).map((id) => byBooksId.get(id)).filter(Boolean);
      const aTds = aRows.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
      const bTds = bRows.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
      const claimable = ['Matched', 'Partial'].includes(match.status) ? Math.min(aTds, bTds) : 0;
      const blocked = Math.max(0, aTds - claimable);
      claimableTds += claimable;
      blockedTds += blocked;
      rowLevel.push({
        runId: run?.id || null,
        matchId: match.id,
        status: match.status,
        gapType: ['Matched', 'Partial'].includes(match.status) ? 'Aligned' : match.status,
        linked26ASRows: aRows.map((row) => row.id),
        linkedBooksRows: bRows.map((row) => row.id),
        row26Tds: Number(aTds.toFixed(2)),
        rowBooksTds: Number(bTds.toFixed(2)),
        claimableTds: Number(claimable.toFixed(2)),
        blockedTds: Number(blocked.toFixed(2)),
        blockedReason: blocked > 0 ? `Unmatched/under-matched TDS for status ${match.status}` : 'Fully claimable'
      });
    });

    scopedGaps.forEach((gap) => {
      if (!gap.linked26ASRows?.length) return;
      const aTds = (gap.linked26ASRows || []).map((id) => by26Id.get(id)).filter(Boolean).reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
      if (!aTds) return;
      blockedTds += aTds;
      rowLevel.push({
        runId: run?.id || null,
        matchId: null,
        status: 'Gap',
        gapType: gap.gapType || gap.type || 'Needs Review',
        linked26ASRows: gap.linked26ASRows || [],
        linkedBooksRows: gap.linkedBooksRows || [],
        row26Tds: Number(aTds.toFixed(2)),
        rowBooksTds: 0,
        claimableTds: 0,
        blockedTds: Number(aTds.toFixed(2)),
        blockedReason: gap.rootCause || 'Gap unresolved'
      });
    });

    const gapTypeImpact = {};
    scopedGaps.forEach((gap) => {
      const key = gap.gapType || gap.type || 'Needs Review';
      if (!gapTypeImpact[key]) gapTypeImpact[key] = { gapType: key, financialImpact: 0, tdsImpact: 0, count: 0 };
      gapTypeImpact[key].financialImpact += Number(gap.financialImpact || 0);
      gapTypeImpact[key].tdsImpact += Number(gap.tdsImpact || 0);
      gapTypeImpact[key].count += 1;
    });

    const deductorWise = {};
    const sectionWise = {};
    rowLevel.forEach((item) => {
      if (!item.blockedTds) return;
      const sourceRows = (item.linked26ASRows || []).map((id) => by26Id.get(id)).filter(Boolean);
      sourceRows.forEach((row) => {
        const name = row.name || '-';
        const sec = row.section || '-';
        deductorWise[name] = Number((Number(deductorWise[name] || 0) + (item.blockedTds / Math.max(sourceRows.length, 1))).toFixed(2));
        sectionWise[sec] = Number((Number(sectionWise[sec] || 0) + (item.blockedTds / Math.max(sourceRows.length, 1))).toFixed(2));
      });
    });

    const mismatchValue = Math.abs(total26AS - totalBooks);
    const blockedRatio = total26AS > 0 ? (blockedTds / total26AS) : 0;
    const riskScore = Math.min(100, Number((blockedRatio * 100 * 0.55 + (mismatchValue > 0 ? Math.min(45, mismatchValue / 2500) : 0)).toFixed(2)));
    const riskLevel = riskScore >= 85 ? 'Critical' : riskScore >= 65 ? 'High' : riskScore >= 35 ? 'Medium' : 'Low';
    const riskDrivers = [
      { driver: 'Blocked TDS Ratio', value: Number((blockedRatio * 100).toFixed(2)), weight: 0.55 },
      { driver: 'Mismatch Value', value: Number(mismatchValue.toFixed(2)), weight: 0.45 },
      { driver: 'Open Gap Count', value: scopedGaps.filter((gap) => (gap.workflowStatus || gap.status) !== 'Resolved').length, weight: 0.25 }
    ];

    const item = createEntity({
      clientId,
      clientYearId,
      reconciliationRunId: run?.id || null,
      total26AS: Number(total26AS.toFixed(2)),
      totalBooks: Number(totalBooks.toFixed(2)),
      claimableTds: Number(claimableTds.toFixed(2)),
      blockedTds: Number(blockedTds.toFixed(2)),
      nonClaimableTds: Number(blockedTds.toFixed(2)),
      incomeMismatchValue: Number(mismatchValue.toFixed(2)),
      rowLevelClaimableTDS: rowLevel.map((row) => ({
        matchId: row.matchId,
        claimableTds: row.claimableTds
      })),
      rowLevelBlockedTDS: rowLevel.map((row) => ({
        matchId: row.matchId,
        blockedTds: row.blockedTds,
        blockedReason: row.blockedReason
      })),
      gapTypeImpact: Object.values(gapTypeImpact),
      deductorWiseBlockedTDS: Object.entries(deductorWise).map(([name, value]) => ({ deductor: name, blockedTds: value })),
      sectionWiseBlockedTDS: Object.entries(sectionWise).map(([section, value]) => ({ section, blockedTds: value })),
      riskDrivers,
      riskScoreExplanation: `Risk score ${riskScore} derived from blocked ratio and mismatch value`,
      clientRiskScore: riskScore,
      riskLevel,
      traceRows: rowLevel
    });
    db.reconciliationImpactSummaries.push(item);
    pushAudit(initiatedBy, 'RECONCILIATION_IMPACT_CALCULATED', 'ReconciliationImpactSummary', item.id, null, item, {
      reconciliationRunId: run?.id || null, clientId, clientYearId
    });
    return item;
  },
  listReconciliationRuns: ({ clientId, clientYearId } = {}) => {
    const scope = resolveClientYearScope(clientId, clientYearId);
    const hasYearFilter = Boolean(clientYearId);
    const runYearIdToFinancialYear = new Map();
    if (hasYearFilter) {
      db.clientYears.forEach((row) => {
        runYearIdToFinancialYear.set(String(row.id || ''), normalizeFinancialYear(row.financialYear));
      });
    }
    return [...db.reconciliationRuns]
      .filter((run) => !scope.scopedClientId || scope.clientIdAliases.has(String(run.clientId || '')))
      .filter((run) => {
        if (!hasYearFilter) return true;
        const runClientYearId = String(run.clientYearId || '');
        if (scope.yearIds.has(runClientYearId)) return true;
        const runFinancialYear = runYearIdToFinancialYear.get(runClientYearId) || '';
        return Boolean(scope.scopedFinancialYear && runFinancialYear === scope.scopedFinancialYear);
      })
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  },
  getReconciliationResults: (runId) => {
    const run = db.reconciliationRuns.find((item) => item.id === runId);
    if (!run) throw new Error('Reconciliation run not found');
    const matches = db.matchResults.filter((item) => item.runId === runId);
    const mismatches = db.mismatches.filter((item) => item.runId === runId);
    return { run, matches, mismatches };
  },
  getReconciliationMetrics: (runId) => {
    const run = db.reconciliationRuns.find((item) => item.id === runId);
    if (!run) throw new Error('Reconciliation run not found');
    const matches = db.matchResults.filter((item) => item.runId === runId);
    const mismatches = db.mismatches.filter((item) => item.runId === runId);
    const summary = summarizeRun({
      matches,
      mismatches,
      total26: Number(run.total26Rows || 0),
      totalBooks: Number(run.totalBooksRows || 0)
    });
    const reconciliationImpact = run.reconciliationImpactSummaryId ? db.reconciliationImpactSummaries.find((item) => item.id === run.reconciliationImpactSummaryId) : null;
    return { ...summary, run, reconciliationImpact };
  },
  saveRuleConfig: ({ clientId, clientYearId, config, active = true, actorId = 'system' }) => {
    const normalized = createRuleConfig(config || {});
    const existing = db.reconciliationRuleConfigs.find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    if (existing) {
      const before = { ...existing };
      existing.config = normalized;
      existing.active = active;
      existing.updatedAt = new Date().toISOString();
      pushAudit(actorId, 'RULE_CONFIG_UPDATED', 'ReconciliationRuleConfig', existing.id, before, existing, {
        clientId, clientYearId
      });
      return existing;
    }
    const created = createEntity({ clientId, clientYearId, config: normalized, active });
    db.reconciliationRuleConfigs.push(created);
    pushAudit(actorId, 'RULE_CONFIG_CREATED', 'ReconciliationRuleConfig', created.id, null, created, {
      clientId, clientYearId
    });
    return created;
  },
  listRuleConfigs: () => db.reconciliationRuleConfigs,
  getRuleConfig: ({ clientId, clientYearId }) => {
    return resolveRuleConfig(clientId, clientYearId, {});
  },
  saveFieldMapping: ({ clientId, clientYearId, mapping, actorId = 'system' }) => {
    const defaultMapping = {
      panToPartyPan: 'pan -> party_pan',
      tanToPartyTan: 'tan -> party_tan',
      sectionToBooksSection: 'section_code -> section/classification',
      deductorToParty: 'deductor_name -> party_name',
      grossToInvoiceAmount: 'amount_paid_or_credited -> total_invoice_amount',
      tdsToPayableReceivable: 'tds_deducted -> tds_payable_amount/tds_receivable_amount',
      dateToAccountingInvoiceDate: 'transaction_date -> accounting_date/invoice_date'
    };
    const payload = { ...defaultMapping, ...(mapping || {}) };
    const existing = db.fieldMappings.find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    if (existing) {
      const before = { ...existing };
      existing.mapping = payload;
      existing.updatedAt = new Date().toISOString();
      pushAudit(actorId, 'FIELD_MAPPING_UPDATED', 'FieldMapping', existing.id, before, existing, { clientId, clientYearId });
      return existing;
    }
    const created = createEntity({ clientId, clientYearId, mapping: payload });
    db.fieldMappings.push(created);
    pushAudit(actorId, 'FIELD_MAPPING_CREATED', 'FieldMapping', created.id, null, created, { clientId, clientYearId });
    return created;
  },
  getFieldMapping: ({ clientId, clientYearId }) => {
    const existing = db.fieldMappings.find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    if (existing) return existing.mapping;
    return {
      panToPartyPan: 'pan -> party_pan',
      tanToPartyTan: 'tan -> party_tan',
      sectionToBooksSection: 'section_code -> section/classification',
      deductorToParty: 'deductor_name -> party_name',
      grossToInvoiceAmount: 'amount_paid_or_credited -> total_invoice_amount',
      tdsToPayableReceivable: 'tds_deducted -> tds_payable_amount/tds_receivable_amount',
      dateToAccountingInvoiceDate: 'transaction_date -> accounting_date/invoice_date'
    };
  },
  createForm26ASSyncSession: (input, actorId = 'system') => {
    const sourceType = input.portalType === 'TRACES' ? 'TRACES Portal' : 'Income Tax Portal';
    const session = createEntity({
      entity_id: input.entityId,
      entity_name: input.entityName,
      client_id: input.clientId,
      pan: (input.pan || '').toUpperCase(),
      financial_year: input.financialYear,
      assessment_year: assessmentYearFromFY(input.financialYear),
      portal_type: input.portalType,
      source_type: sourceType,
      sync_batch_id: `SYNC-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      status: 'Login Required',
      sync_date_time: new Date().toISOString(),
      error_message: '',
      source_file_name: '',
      record_count: 0
    });
    db.form26ASSyncSessions.push(session);
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: session.sync_batch_id,
      sync_date_time: session.sync_date_time,
      status: session.status,
      error_message: '',
      file_name: '',
      record_count: 0
    }));
    pushAudit(actorId, 'PORTAL_SYNC_TRIGGER', 'Form26ASSyncSession', session.id, null, { entity_id: session.entity_id, financial_year: session.financial_year, portal_type: session.portal_type });
    return session;
  },
  savePortalCredential: ({ connectionId, panOrLoginId, password, consent }, actorId = 'system') => {
    if (!consent || !password) return null;
    const encrypted_password = Buffer.from(password).toString('base64');
    const item = createEntity({ connectionId, panOrLoginId, encrypted_password });
    db.portalCredentialVault.push(item);
    pushAudit(actorId, 'PORTAL_CREDENTIAL_SAVED', 'PortalCredential', item.id, null, { connectionId, panOrLoginId });
    return item;
  },
  progressForm26ASSync: ({ sessionId, step, otp, captcha, actorId = 'system' }) => {
    const session = db.form26ASSyncSessions.find((x) => x.id === sessionId);
    if (!session) throw new Error('Sync session not found');
    const before = { ...session };
    if (step === 'login') {
      session.status = session.portal_type === 'TRACES' ? 'CAPTCHA Required' : 'OTP Required';
    } else if (step === 'otp') {
      if (!otp || otp.length < 4) {
        session.status = 'Retry Required';
        session.error_message = 'OTP failure';
      } else {
        session.status = 'CAPTCHA Required';
      }
    } else if (step === 'captcha') {
      if (!captcha || captcha.length < 4) {
        session.status = 'Retry Required';
        session.error_message = 'CAPTCHA failure';
      } else {
        session.status = 'Downloading';
      }
    } else if (step === 'download') {
      session.status = 'Parsing';
    }
    session.updatedAt = new Date().toISOString();
    pushAudit(actorId, 'PORTAL_SYNC_STEP', 'Form26ASSyncSession', session.id, before, { step, status: session.status });
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: session.sync_batch_id,
      sync_date_time: new Date().toISOString(),
      status: session.status,
      error_message: session.error_message || '',
      file_name: session.source_file_name || '',
      record_count: session.record_count || 0
    }));
    return session;
  },
  attachAndParse26ASFile: ({ sessionId, fileName, rawText, sourceType }, actorId = 'system') => {
    const session = db.form26ASSyncSessions.find((x) => x.id === sessionId);
    if (!session) throw new Error('Sync session not found');
    const parsed = parseForm26ASRawText(rawText);
    const sourceFile = createEntity({
      sync_batch_id: session.sync_batch_id,
      source_file_name: fileName,
      source_type: sourceType || session.source_type,
      raw_text: String(rawText || ''),
      content_type: fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain'
    });
    db.form26ASSourceFiles.push(sourceFile);
    session.status = parsed.length ? 'Preview Ready' : 'Failed';
    session.source_file_name = fileName;
    session.record_count = parsed.length;
    session.error_message = parsed.length ? '' : 'Download failure or parsing produced no rows';
    const client = db.clients.find((x) => x.id === session.client_id);
    const rows = parsed.map((row) => createEntity({
      entity_id: session.entity_id,
      entity_name: session.entity_name,
      client_id: session.client_id,
      pan: session.pan,
      financial_year: session.financial_year,
      assessment_year: session.assessment_year,
      source_type: sourceType || session.source_type,
      source_file_name: fileName,
      sync_batch_id: session.sync_batch_id,
      tan: row.tan,
      deductor_name: row.deductor_name,
      section_code: row.section_code,
      transaction_date: row.transaction_date,
      booking_date: row.booking_date,
      amount_paid_or_credited: row.amount_paid_or_credited,
      tds_deducted: row.tds_deducted,
      tds_deposited: row.tds_deposited,
      quarter: row.quarter,
      status: row.status,
      remarks: row.remarks,
      save_state: 'Preview',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }));
    db.form26ASData = db.form26ASData.filter((x) => !(x.sync_batch_id === session.sync_batch_id && x.save_state === 'Preview'));
    db.form26ASData.push(...rows);
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: session.sync_batch_id,
      sync_date_time: new Date().toISOString(),
      status: session.status,
      error_message: session.error_message,
      file_name: fileName,
      record_count: rows.length
    }));
    db.uploadedDocuments.push(createEntity({
      clientId: session.client_id,
      clientYearId: db.clientYears.find((y) => y.clientId === session.client_id && y.financialYear === session.financial_year)?.id || '',
      name: fileName,
      type: '26AS',
      sourceTag: sourceType === 'Manual Upload' ? 'Manual Upload' : 'Portal Download',
      version: 1,
      archived: false,
      fileSize: String(rawText || '').length
    }));
    pushAudit(actorId, 'PORTAL_SYNC_PARSED', 'Form26ASSyncSession', session.id, null, { status: session.status, records: rows.length, clientName: client?.name || session.entity_name });
    return { session, parsedRows: rows };
  },
  saveForm26ASBatch: ({ syncBatchId, actorId = 'system' }) => {
    const rows = db.form26ASData.filter((x) => x.sync_batch_id === syncBatchId);
    if (!rows.length) throw new Error('No records found for sync batch');
    const invalid = rows.filter((r) => !r.entity_id || !r.client_id || !r.pan || !r.financial_year || !r.assessment_year);
    if (invalid.length) throw new Error('Validation failed: entity_id, client_id, PAN, FY, AY are required');
    rows.forEach((r) => {
      r.status = 'Saved';
      r.save_state = 'Saved';
      r.updatedAt = new Date().toISOString();
      r.updated_at = r.updatedAt;
    });
    const session = db.form26ASSyncSessions.find((x) => x.sync_batch_id === syncBatchId);
    if (session) {
      session.status = 'Saved';
      session.updatedAt = new Date().toISOString();
    }
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: syncBatchId,
      sync_date_time: new Date().toISOString(),
      status: 'Saved',
      error_message: '',
      file_name: session?.source_file_name || '',
      record_count: rows.length
    }));
    pushAudit(actorId, 'FORM26AS_SAVE', 'Form26ASData', syncBatchId, null, { recordsSaved: rows.length });
    return { syncBatchId, status: 'Saved', recordsSaved: rows.length };
  },
  getForm26ASStatuses: () => FORM26AS_STATUSES
};
