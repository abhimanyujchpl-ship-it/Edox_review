import express from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import path from 'path';
import { db, createEntity, flushDbToDatabase, pushAudit } from '../store/db.js';
import { service } from '../services/coreService.js';
import { form26asZipService } from '../services/form26asZipService.js';
import { tracesTdsService } from '../services/tracesTdsService.js';
import { tdsReceivablesRouter } from './tdsReceivablesRoutes.js';
import { tdsReceivablesService } from '../services/tdsReceivablesService.js';
import { createRuleConfig, normalize26ASForMatch, normalizeBooksForMatch } from '../utils/matching.js';

const upload = multer({ storage: multer.memoryStorage() });
export const router = express.Router();
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const BOOKS_COLUMNS = [
  'Accounting date', 'Vch type', 'vch no', 'Invoice date', 'Invoice no', 'Party name', 'Party PAN', 'Party TAN',
  'Party A/cs Classification', 'Party - Head Classification', 'Books Ledger Name', 'Expense A/cs Classification',
  'Expense - Head Classification', 'taxable value', 'gst amount', 'other', 'Total invoice amount',
  'TDS Payable amount', 'TDS Receivable amount', 'narration'
];
const CUSTOMER_PROFILE_COLUMNS = ['Customer Name', 'PAN', 'TAN', 'Ledgers'];

function parseCsvLine(line) {
  const out = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

function parseBooksCsv(buffer) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) return [];
  const headers = parseCsvLine(lines[0]).map((x) => x.trim().toLowerCase());
  const headerIndex = Object.fromEntries(headers.map((h, idx) => [h, idx]));
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    const get = (name) => cells[headerIndex[String(name).toLowerCase()]] || '';
    return {
      accounting_date: get('Accounting date'),
      voucher_type: get('Vch type'),
      voucher_no: get('vch no'),
      invoice_date: get('Invoice date'),
      invoice_no: get('Invoice no'),
      party_name: get('Party name'),
      party_pan: get('Party PAN'),
      party_tan: get('Party TAN'),
      party_accounts_classification: get('Party A/cs Classification'),
      party_head_classification: get('Party - Head Classification'),
      books_ledger_name: get('Books Ledger Name'),
      expense_accounts_classification: get('Expense A/cs Classification'),
      expense_head_classification: get('Expense - Head Classification'),
      taxable_value: get('taxable value'),
      gst_amount: get('gst amount'),
      other: get('other'),
      total_invoice_amount: get('Total invoice amount'),
      tds_payable_amount: get('TDS Payable amount'),
      tds_receivable_amount: get('TDS Receivable amount'),
      narration: get('narration')
    };
  });
}

function normalizeBooksHeaders(rawHeaders) {
  return rawHeaders.map((h) => String(h || '').trim().toLowerCase());
}

function mapBooksRowFromValues(get) {
  return {
    accounting_date: get('Accounting date'),
    voucher_type: get('Vch type'),
    voucher_no: get('vch no'),
    invoice_date: get('Invoice date'),
    invoice_no: get('Invoice no'),
    party_name: get('Party name'),
    party_pan: get('Party PAN'),
    party_tan: get('Party TAN'),
    party_accounts_classification: get('Party A/cs Classification'),
    party_head_classification: get('Party - Head Classification'),
    books_ledger_name: get('Books Ledger Name'),
    expense_accounts_classification: get('Expense A/cs Classification'),
    expense_head_classification: get('Expense - Head Classification'),
    taxable_value: get('taxable value'),
    gst_amount: get('gst amount'),
    other: get('other'),
    total_invoice_amount: get('Total invoice amount'),
    tds_payable_amount: get('TDS Payable amount'),
    tds_receivable_amount: get('TDS Receivable amount'),
    narration: get('narration')
  };
}

function parseBooksXlsx(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  if (!firstSheet) return [];
  const matrix = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
  if (!Array.isArray(matrix) || matrix.length === 0) return [];
  const headers = normalizeBooksHeaders(matrix[0]);
  const headerIndex = Object.fromEntries(headers.map((h, idx) => [h, idx]));
  return matrix.slice(1)
    .filter((row) => Array.isArray(row) && row.some((cell) => String(cell || '').trim()))
    .map((row) => {
      const get = (name) => String(row[headerIndex[String(name).toLowerCase()]] ?? '').trim();
      return mapBooksRowFromValues(get);
    });
}

function parseBooksFile(file) {
  const name = String(file?.originalname || '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) return parseBooksXlsx(file.buffer);
  return parseBooksCsv(file.buffer);
}

function isValidDateLike(value) {
  if (!value) return false;
  const d = new Date(value);
  return !Number.isNaN(d.getTime());
}

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function validateBooksRows(rows) {
  const duplicateCount = new Map();
  rows.forEach((row) => {
    const key = String(row.invoice_no || '').trim().toUpperCase();
    if (!key) return;
    duplicateCount.set(key, (duplicateCount.get(key) || 0) + 1);
  });
  return rows.map((row, index) => {
    const errors = [];
    const required = ['accounting_date', 'voucher_type', 'voucher_no', 'invoice_date', 'invoice_no', 'party_name', 'party_pan'];
    required.forEach((field) => {
      if (!String(row[field] || '').trim()) errors.push(`${field.replace(/_/g, ' ')} is required`);
    });
    if (row.accounting_date && !isValidDateLike(row.accounting_date)) errors.push('Invalid accounting date');
    if (row.invoice_date && !isValidDateLike(row.invoice_date)) errors.push('Invalid invoice date');
    const pan = String(row.party_pan || '').trim().toUpperCase();
    const tan = String(row.party_tan || '').trim().toUpperCase();
    if (pan && !PAN_RE.test(pan)) errors.push('Invalid Party PAN format');
    if (tan && !TAN_RE.test(tan)) errors.push('Invalid Party TAN format');
    const numericFields = ['taxable_value', 'gst_amount', 'other', 'total_invoice_amount', 'tds_payable_amount', 'tds_receivable_amount'];
    numericFields.forEach((f) => {
      if (String(row[f] || '').trim() && Number.isNaN(toNum(row[f]))) errors.push(`${f.replace(/_/g, ' ')} must be numeric`);
    });
    const taxable = toNum(row.taxable_value || 0);
    const gst = toNum(row.gst_amount || 0);
    const other = toNum(row.other || 0);
    const total = toNum(row.total_invoice_amount || 0);
    if ([taxable, gst, other, total].every((n) => !Number.isNaN(n))) {
      const expected = taxable + gst + other;
      if (Math.abs(expected - total) > 0.01) errors.push('Total invoice amount must equal taxable value + gst amount + other');
    }
    const invKey = String(row.invoice_no || '').trim().toUpperCase();
    if (invKey && (duplicateCount.get(invKey) || 0) > 1) errors.push('Duplicate invoice number in upload');
    return { ...row, party_pan: pan, party_tan: tan, _row_no: index + 2, _errors: errors, _is_valid: errors.length === 0 };
  });
}

const BOOKS_MUTABLE_FIELDS = [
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
  'narration',
  'data_source'
];

function normalizeBooksRowInput(row = {}) {
  const normalized = {};
  BOOKS_MUTABLE_FIELDS.forEach((field) => {
    normalized[field] = row[field] ?? '';
  });
  return normalized;
}

function normalizeBooksNumber(value) {
  const parsed = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
}

function normalizeBooksString(value) {
  return String(value ?? '').trim();
}

function normalizeBooksSourceValue(value) {
  const text = normalizeBooksString(value).toLowerCase().replace(/[_\s]+/g, '-');
  if (!text) return '';
  if (text.includes('connector')) return 'edox_connector';
  if (text.includes('edox-books') || text === 'edoxbooks' || text === 'edox') return 'edox_books';
  if (text.includes('tally') && text.includes('ledger')) return 'tally_ledger';
  if (text.includes('tally') && text.includes('transaction')) return 'tally_transaction';
  if (text.includes('zoho') && text.includes('ledger')) return 'zoho_ledger';
  if (text.includes('zoho') && text.includes('transaction')) return 'zoho_transaction';
  if (text.includes('tally')) return 'tally';
  if (text.includes('zoho')) return 'zoho';
  if (text === 'edox_connector' || text === 'edox-connector') return 'edox_connector';
  if (text === 'edox_books' || text === 'edox-books') return 'edox_books';
  return text.replace(/-/g, '_');
}

function booksRowMatchesSource(row = {}, requestedSource = '') {
  const source = normalizeBooksSourceValue(requestedSource);
  if (!source) return true;
  const rowSource = normalizeBooksSourceValue(row.data_source || row.source || row.books_source);
  if (!rowSource && source === 'edox_books') return true;
  if (rowSource === source) return true;
  if (source.startsWith('tally_') && rowSource === 'tally') return true;
  if (source.startsWith('zoho_') && rowSource === 'zoho') return true;
  if (source === 'tally' && rowSource.startsWith('tally_')) return true;
  if (source === 'zoho' && rowSource.startsWith('zoho_')) return true;
  return rowSource === source;
}

function isTdsReceivablesBooksSource(source) {
  return normalizeBooksSourceValue(source) === 'edox_connector';
}

function buildBooksRecordKey(row = {}) {
  const accountingDate = normalizeBooksString(row.accounting_date);
  const voucherType = normalizeBooksString(row.voucher_type).toUpperCase();
  const voucherNo = normalizeBooksString(row.voucher_no).toUpperCase();
  const invoiceNo = normalizeBooksString(row.invoice_no).toUpperCase();
  const partyPan = normalizeBooksString(row.party_pan).toUpperCase();
  return [accountingDate, voucherType, voucherNo, invoiceNo, partyPan].join('|');
}

function compareBooksRowFields(nextRow = {}, existingRow = {}) {
  const changed = [];
  BOOKS_MUTABLE_FIELDS.forEach((field) => {
    const currentValue = nextRow[field];
    const previousValue = existingRow[field];
    const isNumeric = ['taxable_value', 'gst_amount', 'other', 'total_invoice_amount', 'tds_payable_amount', 'tds_receivable_amount'].includes(field);
    if (isNumeric) {
      if (Math.abs(normalizeBooksNumber(currentValue) - normalizeBooksNumber(previousValue)) > 0.01) changed.push(field);
      return;
    }
    if (normalizeBooksString(currentValue) !== normalizeBooksString(previousValue)) changed.push(field);
  });
  return changed;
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

function normalizeProfileText(value) {
  return String(value ?? '').trim();
}

function normalizeProfilePan(value) {
  return normalizeProfileText(value).toUpperCase();
}

function normalizeProfileEntityIdentity(input = {}) {
  return {
    entity_name: normalizeProfileText(input.entity_name || input.entityName || input.company_name || input.companyName),
    entity_pan: normalizeProfilePan(input.entity_pan || input.entityPan || input.company_pan || input.companyPan || input.pan)
  };
}

function applyProfileEntityIdentity(target = {}, identity = {}) {
  if (identity.entity_name) target.entity_name = identity.entity_name;
  if (identity.entity_pan) target.entity_pan = identity.entity_pan;
  return target;
}

function profileEntityIdentityMatches(row = {}, identity = {}) {
  const rowPan = normalizeProfilePan(row.entity_pan || row.entityPan || row.company_pan || row.companyPan);
  const rowName = normalizeProfileText(row.entity_name || row.entityName || row.company_name || row.companyName).toLowerCase();
  const identityPan = normalizeProfilePan(identity.entity_pan);
  const identityName = normalizeProfileText(identity.entity_name).toLowerCase();
  return Boolean((identityPan && rowPan === identityPan) || (identityName && rowName === identityName));
}

function recoverProfileRowsForEntity(collectionKey, entityId, identity = {}, isDeleted = () => false) {
  const rows = Array.isArray(db[collectionKey]) ? db[collectionKey] : [];
  const targetEntityId = String(entityId || '');
  if (!targetEntityId || (!identity.entity_name && !identity.entity_pan)) return false;
  const hasCurrentRows = rows.some((row) => String(row.entity_id || '') === targetEntityId && !isDeleted(row));
  if (hasCurrentRows) return false;

  const candidates = rows.filter((row) => {
    const rowEntityId = String(row.entity_id || '');
    return rowEntityId && rowEntityId !== targetEntityId && !isDeleted(row);
  });
  const matchingIds = new Set(
    candidates
      .filter((row) => profileEntityIdentityMatches(row, identity))
      .map((row) => String(row.entity_id || ''))
  );
  let recoverFromEntityId = matchingIds.size === 1 ? [...matchingIds][0] : '';

  if (!recoverFromEntityId) {
    const legacyIds = new Set(
      candidates
        .filter((row) => !normalizeProfileText(row.entity_name || row.entityName) && !normalizeProfilePan(row.entity_pan || row.entityPan))
        .map((row) => String(row.entity_id || ''))
    );
    if (legacyIds.size === 1) recoverFromEntityId = [...legacyIds][0];
  }

  if (!recoverFromEntityId) return false;
  rows.forEach((row) => {
    if (String(row.entity_id || '') !== recoverFromEntityId) return;
    row.entity_id = targetEntityId;
    applyProfileEntityIdentity(row, identity);
    row.updatedAt = new Date().toISOString();
  });
  return true;
}

function getProfileCell(row = {}, candidates = []) {
  for (const key of candidates) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') return row[key];
  }
  const normalizedMap = new Map(
    Object.entries(row).map(([key, value]) => [String(key).trim().toLowerCase().replace(/[^a-z0-9]/g, ''), value])
  );
  for (const key of candidates) {
    const normalizedKey = String(key).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalizedMap.has(normalizedKey)) return normalizedMap.get(normalizedKey);
  }
  return '';
}

function normalizeCustomerProfileInput(row = {}) {
  const customerName = normalizeProfileText(getProfileCell(row, [
    'customer_name', 'customerName', 'Customer Name', 'name', 'Name', 'Customer'
  ]));
  const pan = normalizeProfilePan(getProfileCell(row, ['pan', 'PAN', 'Party PAN', 'Customer PAN']));
  const tan = normalizeProfilePan(getProfileCell(row, ['tan', 'TAN', 'Party TAN', 'Customer TAN']));
  const ledgers = normalizeProfileText(getProfileCell(row, [
    'ledgers', 'Ledgers', 'ledger', 'Ledger', 'ledger_name', 'Ledger Name'
  ]));
  return {
    customer_name: customerName,
    pan,
    tan,
    ledgers
  };
}

function buildCustomerProfileKey(row = {}) {
  const pan = normalizeProfilePan(row.pan);
  if (pan) return `PAN:${pan}`;
  return `NAME:${normalizeProfileText(row.customer_name).toLowerCase()}`;
}

function validateCustomerProfile(row = {}) {
  const errors = [];
  if (!normalizeProfileText(row.customer_name)) errors.push('Customer Name is required');
  if (!normalizeProfilePan(row.pan)) errors.push('PAN is required');
  else if (!PAN_RE.test(normalizeProfilePan(row.pan))) errors.push('PAN must be in valid format');
  if (!normalizeProfilePan(row.tan)) errors.push('TAN is required');
  else if (!TAN_RE.test(normalizeProfilePan(row.tan))) errors.push('TAN must be in valid format');
  return errors;
}

function isActiveCustomerProfile(row = {}) {
  return String(row.status || 'active').toLowerCase() !== 'deleted';
}

function findExistingCustomerProfile(entityId, rowId, recordKey) {
  const rows = Array.isArray(db.customerProfiles) ? db.customerProfiles : [];
  return rows.find((candidate) =>
    String(candidate.entity_id || '') === String(entityId || '')
      && (
        (rowId && String(candidate.id || '') === String(rowId))
        || (recordKey && String(candidate.record_key || '') === String(recordKey))
      )
  );
}

function getCustomerProfileDuplicateErrors(row = {}, rows = [], currentId = '') {
  const errors = [];
  const pan = normalizeProfilePan(row.pan);
  const tan = normalizeProfilePan(row.tan);
  const duplicatePan = pan && rows.find((candidate) =>
    isActiveCustomerProfile(candidate)
      && String(candidate.id || '') !== String(currentId || '')
      && normalizeProfilePan(candidate.pan) === pan
  );
  if (duplicatePan) errors.push(`PAN ${pan} already exists for another customer`);
  const duplicateTan = tan && rows.find((candidate) =>
    isActiveCustomerProfile(candidate)
      && String(candidate.id || '') !== String(currentId || '')
      && normalizeProfilePan(candidate.tan) === tan
  );
  if (duplicateTan) errors.push(`TAN ${tan} already exists for another customer`);
  return errors;
}

function normalizeProfileBoolean(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return ['true', 'yes', 'y', '1'].includes(raw);
}

function normalizeProfileUploadConfigStatus(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'deleted') return 'deleted';
  if (raw === 'inactive') return 'inactive';
  return 'active';
}

function normalizeProfileUploadConfigPayload(row = {}) {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : row;
  const source = normalizeProfileText(getProfileCell(payload, ['source', 'data_source'])) || 'tally';
  const uploadMode = normalizeProfileText(getProfileCell(payload, ['upload_mode', 'upload_type', 'books_template_or_ledger_upload'])) || 'books_template';
  const hasMultipleBranches = normalizeProfileBoolean(
    getProfileCell(payload, ['has_multiple_branches', 'multiple_branches', 'is_multiple_branch'])
  );
  return {
    upload_mode: uploadMode,
    upload_type: uploadMode,
    source,
    data_source: source,
    has_multiple_branches: hasMultipleBranches,
    tally_branch_mode: normalizeProfileText(getProfileCell(payload, ['tally_branch_mode', 'branch_mode', 'tally_mode'])),
    branch_name: normalizeProfileText(getProfileCell(payload, ['branch_name', 'branch', 'Branch Name'])),
    tally_name: normalizeProfileText(getProfileCell(payload, ['tally_name', 'tally', 'Tally Name']))
  };
}

function slugifyProfileKey(value) {
  return normalizeProfileText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

function buildProfileUploadConfigKey(payload = {}, index = 0) {
  const seed = [
    payload.upload_mode,
    payload.source,
    payload.branch_name,
    payload.tally_name,
    payload.has_multiple_branches ? 'multi' : 'single',
    payload.tally_branch_mode
  ].join('-');
  return `profile-upload-config-${slugifyProfileKey(seed) || `row_${index + 1}`}`;
}

function listProfileUploadConfigsForEntity(entityId, includeDeleted = false) {
  const rows = Array.isArray(db.profileUploadConfigs) ? db.profileUploadConfigs : [];
  return rows
    .filter((row) => String(row.entity_id || '') === String(entityId || ''))
    .filter((row) => includeDeleted || normalizeProfileUploadConfigStatus(row.status) !== 'deleted')
    .sort((left, right) => {
      const leftBranch = normalizeProfileText(left.payload?.branch_name || left.payload?.tally_name || left.record_key);
      const rightBranch = normalizeProfileText(right.payload?.branch_name || right.payload?.tally_name || right.record_key);
      return leftBranch.localeCompare(rightBranch);
    });
}

function parseProfileUploadRows(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext === '.csv' || String(file.mimetype || '').includes('csv')) {
    const text = file.buffer.toString('utf8');
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    if (!lines.length) return [];
    const headers = parseCsvLine(lines[0]);
    return lines.slice(1).map((line) => {
      const values = parseCsvLine(line);
      const row = {};
      headers.forEach((header, index) => {
        row[header] = values[index] ?? '';
      });
      return row;
    });
  }
  const workbook = XLSX.read(file.buffer, { type: 'buffer', cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
}

function listCustomerProfilesForEntity(entityId, includeDeleted = false) {
  const rows = Array.isArray(db.customerProfiles) ? db.customerProfiles : [];
  return rows
    .filter((row) => String(row.entity_id || '') === String(entityId || ''))
    .filter((row) => includeDeleted || String(row.status || 'active').toLowerCase() !== 'deleted')
    .sort((left, right) => normalizeProfileText(left.customer_name).localeCompare(normalizeProfileText(right.customer_name)));
}

async function persistProfileStoreOrThrow() {
  let persisted = await flushDbToDatabase(true);
  if (!persisted) persisted = await flushDbToDatabase(true);
  if (!persisted) {
    const error = new Error('26AS profile data was not persisted. Please check database connection and save again.');
    error.statusCode = 503;
    throw error;
  }
  return persisted;
}

function resolveClientYearScope({ clientId = '', clientYearId = '', financialYear = '' }) {
  const selectedYear = db.clientYears.find((row) => String(row.id || '') === String(clientYearId || ''));
  const scopedClientId = String(clientId || selectedYear?.clientId || '');
  const scopedFinancialYear = normalizeFinancialYear(financialYear || selectedYear?.financialYear || '');
  const clientYearIds = new Set();
  if (clientYearId) clientYearIds.add(String(clientYearId));
  if (scopedClientId && scopedFinancialYear) {
    db.clientYears.forEach((row) => {
      if (String(row.clientId || '') !== scopedClientId) return;
      if (normalizeFinancialYear(row.financialYear) !== scopedFinancialYear) return;
      clientYearIds.add(String(row.id || ''));
    });
  }
  return {
    clientId: scopedClientId,
    financialYear: scopedFinancialYear,
    clientYearIds,
    hasYearFilter: Boolean(clientYearId || scopedFinancialYear)
  };
}

function matchesScope(row, scope, entityId = '') {
  const rowClientId = String(row.clientId || row.client_id || '');
  const rowClientYearId = String(row.clientYearId || row.client_year_id || '');
  const rowFinancialYear = normalizeFinancialYear(row.financialYear || row.financial_year || '');
  const rowEntityId = String(row.entity_id || '');
  const scopedEntityId = String(entityId || '');

  if (scope.clientId && scopedEntityId) {
    const clientMatches = rowClientId === scope.clientId;
    const entityMatches = rowEntityId === scopedEntityId;
    if (!clientMatches && !entityMatches) return false;
  } else if (scope.clientId) {
    if (rowClientId !== scope.clientId) return false;
  } else if (scopedEntityId) {
    if (rowEntityId !== scopedEntityId) return false;
  }
  if (!scope.hasYearFilter) return true;
  if (rowClientYearId && scope.clientYearIds.has(rowClientYearId)) return true;
  if (scope.financialYear && rowFinancialYear && rowFinancialYear === scope.financialYear) return true;
  return false;
}

function resolveReconHubSavedScope(input = {}) {
  const entityId = String(input.entity_id || input.entityId || input.client_id || input.clientId || '').trim();
  const clientYearId = String(input.client_year_id || input.clientYearId || '').trim();
  const financialYear = normalizeFinancialYear(input.financial_year || input.financialYear || '');
  return { entityId, clientYearId, financialYear };
}

function matchesReconHubSavedScope(row, scope) {
  if (!row || typeof row !== 'object') return false;
  if (scope.entityId && String(row.entity_id || row.entityId || '') !== scope.entityId) return false;
  if (scope.clientYearId && String(row.client_year_id || row.clientYearId || '') !== scope.clientYearId) return false;
  if (scope.financialYear && normalizeFinancialYear(row.financial_year || row.financialYear || '') !== scope.financialYear) return false;
  return true;
}

function latestReconHubSavedSnapshot(scope) {
  const rows = Array.isArray(db.reconHubSavedSnapshots) ? db.reconHubSavedSnapshots : [];
  return rows
    .filter((row) => matchesReconHubSavedScope(row, scope))
    .sort((left, right) => String(right.saved_at || right.updatedAt || '').localeCompare(String(left.saved_at || left.updatedAt || '')))[0] || null;
}

function sumReconciliationTaxTotals(metric) {
  const run = metric?.run;
  if (!run) return { total26AS: 0, totalBooks: 0 };
  const impact = metric.reconciliationImpact || {};
  if (Number.isFinite(Number(impact.total26AS)) || Number.isFinite(Number(impact.totalBooks))) {
    return {
      total26AS: Number(impact.total26AS || 0),
      totalBooks: Number(impact.totalBooks || 0)
    };
  }
  const matches = db.matchResults.filter((item) => item.runId === run.id);
  const mismatches = db.mismatches.filter((item) => item.runId === run.id);
  const total26AS = [...matches, ...mismatches].reduce((sum, item) => sum + Number(item.row26Tds || item.tdsDelta || 0), 0);
  const totalBooks = matches.reduce((sum, item) => sum + Number(item.rowBooksTds || 0), 0);
  return { total26AS, totalBooks };
}

router.get('/health', (_req, res) => res.json({ module: 'TaxLens 26AS', ok: true }));
router.use('/tds-receivables', tdsReceivablesRouter);

router.get('/dashboard', (_req, res) => {
  const readConfig = createRuleConfig();
  const totalClients = db.clients.filter((x) => !x.archived).length;
  const inProgress = db.clientYears.filter((y) => y.status === 'Matching').length;
  const completed = db.clientYears.filter((y) => y.status === 'Completed').length;
  const highRisk = db.mismatches.filter((m) => m.riskLevel === 'High' || m.riskLevel === 'Critical').length;
  const total26AS = db.form26ASData.reduce((sum, row) => sum + Number(normalize26ASForMatch(row, readConfig).tdsAmount || 0), 0);
  const reconBooksRows = tdsReceivablesService.buildReconBooksRows();
  const dashboardBooksRows = reconBooksRows.length ? reconBooksRows : db.booksDataEntries;
  const totalBooks = dashboardBooksRows.reduce((sum, row) => sum + Number(normalizeBooksForMatch(row, readConfig).tdsAmount || 0), 0);
  res.json({
    totalClients,
    clientsPending26AS: db.clientYears.filter((y) => y.status === 'Portal Pending').length,
    clientsPendingBooks: db.clientYears.filter((y) => y.status === 'Data Pending').length,
    reconciliationInProgress: inProgress,
    completed,
    highRiskMismatches: highRisk,
    total26AS,
    totalBooks,
    totalMismatch: Math.abs(total26AS - totalBooks),
    blockedTDS: Math.max(0, total26AS - totalBooks),
    pendingClientQueries: db.clientQueries.filter((q) => q.status === 'Open').length,
    pendingReviewerApprovals: db.clientYears.filter((y) => y.status === 'Under Review').length,
    recentActivity: db.auditLogs.slice(-10).reverse()
  });
});

router.get('/recon-hub/saved-table', (req, res) => {
  try {
    const scope = resolveReconHubSavedScope(req.query || {});
    if (!scope.entityId) return res.status(400).json({ error: 'entity_id is required' });
    const record = latestReconHubSavedSnapshot(scope);
    return res.json({
      found: Boolean(record),
      record
    });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to load ReconHub saved table' });
  }
});

router.post('/recon-hub/saved-table', async (req, res) => {
  try {
    const scope = resolveReconHubSavedScope(req.body || {});
    if (!scope.entityId) return res.status(400).json({ error: 'entity_id is required' });
    if (!Array.isArray(req.body?.table?.rows)) return res.status(400).json({ error: 'table.rows is required' });

    if (!Array.isArray(db.reconHubSavedSnapshots)) db.reconHubSavedSnapshots = [];
    const actorId = req.headers['x-user-id'] || 'recon-hub';
    const nowIso = new Date().toISOString();
    const payload = {
      entity_id: scope.entityId,
      entity_name: String(req.body.entity_name || req.body.entityName || ''),
      entity_pan: String(req.body.entity_pan || req.body.entityPan || ''),
      client_id: String(req.body.client_id || req.body.clientId || scope.entityId),
      client_year_id: scope.clientYearId,
      financial_year: scope.financialYear,
      assessment_year: String(req.body.assessment_year || req.body.assessmentYear || ''),
      books_source: String(req.body.books_source || req.body.booksSource || ''),
      period: req.body.period && typeof req.body.period === 'object' ? req.body.period : {},
      grouping: req.body.grouping && typeof req.body.grouping === 'object' ? req.body.grouping : {},
      filters: req.body.filters && typeof req.body.filters === 'object' ? req.body.filters : {},
      sort: req.body.sort && typeof req.body.sort === 'object' ? req.body.sort : null,
      visible_columns: Array.isArray(req.body.visible_columns) ? req.body.visible_columns : [],
      table: req.body.table,
      dashboard: req.body.dashboard && typeof req.body.dashboard === 'object' ? req.body.dashboard : {},
      snapshot: req.body.snapshot && typeof req.body.snapshot === 'object' ? req.body.snapshot : {},
      saved_at: nowIso,
      saved_by: actorId
    };

    const existingIndex = db.reconHubSavedSnapshots.findIndex((row) => matchesReconHubSavedScope(row, scope));
    let record;
    if (existingIndex >= 0) {
      const before = db.reconHubSavedSnapshots[existingIndex];
      record = {
        ...before,
        ...payload,
        id: before.id,
        createdAt: before.createdAt,
        updatedAt: nowIso
      };
      db.reconHubSavedSnapshots[existingIndex] = record;
      pushAudit(actorId, 'RECONHUB_TABLE_SAVE', 'ReconHubSavedSnapshot', record.id, before, record, {
        clientId: scope.entityId,
        clientYearId: scope.clientYearId
      });
    } else {
      record = createEntity(payload);
      db.reconHubSavedSnapshots.push(record);
      pushAudit(actorId, 'RECONHUB_TABLE_SAVE', 'ReconHubSavedSnapshot', record.id, null, record, {
        clientId: scope.entityId,
        clientYearId: scope.clientYearId
      });
    }

    const persisted = await flushDbToDatabase(true);
    return res.status(201).json({
      saved: true,
      persisted: Boolean(persisted),
      record
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message || 'Unable to save ReconHub table' });
  }
});

router.get('/clients', (_req, res) => res.json(service.listClients()));
router.get('/years', (_req, res) => res.json(db.clientYears));
router.post('/clients', (req, res) => res.status(201).json(service.addClient(req.body, req.headers['x-user-id'])));
router.patch('/clients/:id', (req, res) => {
  const result = service.updateClient(req.params.id, req.body, req.headers['x-user-id']);
  if (!result) return res.status(404).json({ error: 'Client not found' });
  return res.json(result);
});
router.post('/years', (req, res) => res.status(201).json(service.addYear(req.body, req.headers['x-user-id'])));

router.get('/profile/upload-config', async (req, res) => {
  try {
    const entityId = String(req.query.entity_id || req.query.entityId || '');
    if (!entityId) return res.status(400).json({ error: 'entity_id is required' });
    const includeDeleted = String(req.query.include_deleted || '').toLowerCase() === 'true';
    const identity = normalizeProfileEntityIdentity(req.query);
    const recovered = recoverProfileRowsForEntity(
      'profileUploadConfigs',
      entityId,
      identity,
      (row) => normalizeProfileUploadConfigStatus(row.status) === 'deleted'
    );
    if (recovered) await persistProfileStoreOrThrow();
    return res.json({
      entity_id: entityId,
      rows: listProfileUploadConfigsForEntity(entityId, includeDeleted)
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message || 'Unable to load 26AS profile upload config' });
  }
});

router.post('/profile/upload-config/commit', async (req, res) => {
  try {
    const entityId = String(req.body.entity_id || req.body.entityId || '');
    if (!entityId) return res.status(400).json({ error: 'entity_id is required' });
    const identity = normalizeProfileEntityIdentity(req.body);
    if (!Array.isArray(db.profileUploadConfigs)) db.profileUploadConfigs = [];
    const inputRows = Array.isArray(req.body.rows) ? req.body.rows : [];
    const actorId = req.headers['x-user-id'] || 'system';
    const counts = { created: 0, updated: 0, deleted: 0, skipped: 0 };
    const existingRows = db.profileUploadConfigs.filter((row) => String(row.entity_id || '') === entityId);
    const existingByKey = new Map(existingRows.map((row) => [String(row.record_key || ''), row]));
    const nextRows = [];
    const usedKeys = new Set();

    inputRows.forEach((item, index) => {
      const rowInput = item && typeof item === 'object' ? item : {};
      const payload = normalizeProfileUploadConfigPayload(rowInput);
      const status = normalizeProfileUploadConfigStatus(rowInput.status);
      const requestedKey = normalizeProfileText(rowInput.record_key || rowInput.recordKey);
      const baseKey = requestedKey || buildProfileUploadConfigKey(payload, index);
      let recordKey = baseKey;
      let suffix = 1;
      while (usedKeys.has(recordKey)) {
        suffix += 1;
        recordKey = `${baseKey}-${suffix}`;
      }
      usedKeys.add(recordKey);
      const existing = existingByKey.get(recordKey);

      if (status === 'deleted') {
        if (existing) {
          pushAudit(actorId, 'PROFILE_UPLOAD_CONFIG_DELETE', 'ProfileUploadConfig', existing.id, existing, null, { entityId });
          counts.deleted += 1;
        } else {
          counts.skipped += 1;
        }
        return;
      }

      if (existing) {
        const before = { ...existing, payload: { ...(existing.payload || {}) } };
        Object.assign(existing, {
          entity_id: entityId,
          record_key: recordKey,
          payload,
          status,
          updatedAt: new Date().toISOString()
        });
        applyProfileEntityIdentity(existing, identity);
        nextRows.push(existing);
        pushAudit(actorId, 'PROFILE_UPLOAD_CONFIG_UPDATE', 'ProfileUploadConfig', existing.id, before, existing, { entityId });
        counts.updated += 1;
        return;
      }

      const created = createEntity({
        entity_id: entityId,
        ...identity,
        record_key: recordKey,
        payload,
        status
      });
      nextRows.push(created);
      pushAudit(actorId, 'PROFILE_UPLOAD_CONFIG_CREATE', 'ProfileUploadConfig', created.id, null, created, { entityId });
      counts.created += 1;
    });

    db.profileUploadConfigs = db.profileUploadConfigs
      .filter((row) => String(row.entity_id || '') !== entityId)
      .concat(nextRows);
    const persisted = await persistProfileStoreOrThrow();
    const rows = listProfileUploadConfigsForEntity(entityId, false);
    const savedAt = new Date().toISOString();
    console.info(`[26AS Profile] Upload config saved entity_id=${entityId} rows=${rows.length} persisted=${persisted}`);

    return res.json({
      ...counts,
      entity_id: entityId,
      persisted,
      database_rows: rows.length,
      saved_at: savedAt,
      rows
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message || 'Unable to save 26AS profile upload config' });
  }
});

router.get('/profile/customers', async (req, res) => {
  try {
    const entityId = String(req.query.entity_id || req.query.entityId || '');
    if (!entityId) return res.status(400).json({ error: 'entity_id is required' });
    const includeDeleted = String(req.query.include_deleted || '').toLowerCase() === 'true';
    const identity = normalizeProfileEntityIdentity(req.query);
    const recovered = recoverProfileRowsForEntity(
      'customerProfiles',
      entityId,
      identity,
      (row) => !isActiveCustomerProfile(row)
    );
    if (recovered) await persistProfileStoreOrThrow();
    return res.json({
      entity_id: entityId,
      rows: listCustomerProfilesForEntity(entityId, includeDeleted)
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message || 'Unable to load customer profiles' });
  }
});

router.get('/profile/customers/template', (req, res) => {
  const rows = [
    CUSTOMER_PROFILE_COLUMNS,
    ['Example Customer', 'ABCDE1234F', 'ABCD12345E', 'Sales Ledger; TDS Receivable']
  ];
  const asCsv = String(req.query.format || '').toLowerCase() === 'csv';
  if (asCsv) {
    const csv = rows.map((line) => line.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="26as_customer_profile_template.csv"');
    return res.send(Buffer.from(`${csv}\n`, 'utf8'));
  }
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Customer Profile');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="26as_customer_profile_template.xlsx"');
  return res.send(buffer);
});

router.post('/profile/customers/upload-preview', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Upload file is required' });
    const parsedRows = parseProfileUploadRows(req.file);
    const entityId = String(req.body.entity_id || req.body.entityId || '');
    const savedRows = entityId ? listCustomerProfilesForEntity(entityId, false) : [];
    const seenPan = new Map();
    const seenTan = new Map();
    const previewRows = parsedRows.map((raw, index) => {
      const payload = normalizeCustomerProfileInput(raw);
      const validationErrors = validateCustomerProfile(payload);
      const key = buildCustomerProfileKey(payload);
      const pan = normalizeProfilePan(payload.pan);
      const tan = normalizeProfilePan(payload.tan);
      if (pan && seenPan.has(pan)) validationErrors.push(`Duplicate PAN ${pan} in upload file`);
      if (tan && seenTan.has(tan)) validationErrors.push(`Duplicate TAN ${tan} in upload file`);
      if (pan) seenPan.set(pan, (seenPan.get(pan) || 0) + 1);
      if (tan) seenTan.set(tan, (seenTan.get(tan) || 0) + 1);
      const savedByPan = pan ? savedRows.find((row) => normalizeProfilePan(row.pan) === pan) : null;
      const duplicateSavedTan = tan ? savedRows.find((row) =>
        normalizeProfilePan(row.tan) === tan
          && (!savedByPan || String(row.id || '') !== String(savedByPan.id || ''))
      ) : null;
      if (duplicateSavedTan) validationErrors.push(`TAN ${tan} already exists for another saved customer`);
      return {
        row_number: index + 2,
        status: validationErrors.length ? 'invalid' : 'valid',
        record_key: key,
        payload,
        errors: validationErrors
      };
    });
    return res.json({
      file_name: req.file.originalname,
      total_rows: previewRows.length,
      valid_rows: previewRows.filter((row) => row.status === 'valid').length,
      invalid_rows: previewRows.filter((row) => row.status !== 'valid').length,
      preview_rows: previewRows,
      errors: previewRows
        .filter((row) => row.errors.length)
        .map((row) => ({ row_number: row.row_number, message: row.errors.join(', ') }))
    });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to preview customer profile upload' });
  }
});

router.post('/profile/customers/commit-summary', async (req, res) => {
  try {
    const entityId = String(req.body.entity_id || req.body.entityId || '');
    if (!entityId) return res.status(400).json({ error: 'entity_id is required' });
    const identity = normalizeProfileEntityIdentity(req.body);
    if (!Array.isArray(db.customerProfiles)) db.customerProfiles = [];
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const selected = items.filter((item) => item && item.saveable !== false);
    const actorId = req.headers['x-user-id'] || 'system';
    const counts = { created: 0, updated: 0, deleted: 0, skipped: 0 };
    const operations = selected.map((item, index) => {
      const category = String(item.category || '').toLowerCase();
      const row = normalizeCustomerProfileInput(item.row || item);
      const rowId = String(item.id || item.row?.id || '');
      const recordKey = buildCustomerProfileKey(row);
      const existing = findExistingCustomerProfile(entityId, rowId, recordKey);
      return { item, index, category, row, rowId, recordKey, existing };
    });
    const deleteIds = new Set(
      operations
        .filter((operation) => operation.category === 'deleted' || operation.item.marked_deleted)
        .map((operation) => String(operation.existing?.id || operation.rowId || ''))
        .filter(Boolean)
    );
    const activeRowsAfterDeletes = db.customerProfiles.filter((candidate) =>
      String(candidate.entity_id || '') === entityId
        && isActiveCustomerProfile(candidate)
        && !deleteIds.has(String(candidate.id || ''))
    );
    const validationIssues = [];
    const selectedPanOwners = new Map();
    const selectedTanOwners = new Map();

    operations.forEach((operation) => {
      if (operation.category === 'deleted' || operation.item.marked_deleted) return;
      const rowLabel = operation.row.customer_name || operation.row.pan || `Row ${operation.index + 1}`;
      const currentId = String(operation.existing?.id || operation.rowId || '');
      validateCustomerProfile(operation.row).forEach((message) => validationIssues.push(`${rowLabel}: ${message}`));
      getCustomerProfileDuplicateErrors(operation.row, activeRowsAfterDeletes, currentId)
        .forEach((message) => validationIssues.push(`${rowLabel}: ${message}`));

      const ownerKey = currentId || String(operation.item.local_id || operation.item.row?.local_id || `new-${operation.index}`);
      const pan = normalizeProfilePan(operation.row.pan);
      const tan = normalizeProfilePan(operation.row.tan);
      if (pan) {
        const previousOwner = selectedPanOwners.get(pan);
        if (previousOwner && previousOwner !== ownerKey) validationIssues.push(`${rowLabel}: Duplicate PAN ${pan} in selected rows`);
        selectedPanOwners.set(pan, ownerKey);
      }
      if (tan) {
        const previousOwner = selectedTanOwners.get(tan);
        if (previousOwner && previousOwner !== ownerKey) validationIssues.push(`${rowLabel}: Duplicate TAN ${tan} in selected rows`);
        selectedTanOwners.set(tan, ownerKey);
      }
    });

    if (validationIssues.length) {
      return res.status(400).json({
        error: validationIssues[0],
        details: validationIssues
      });
    }

    operations.forEach((operation) => {
      const { item, category, row, recordKey, existing } = operation;

      if (category === 'deleted' || item.marked_deleted) {
        if (!existing) {
          counts.skipped += 1;
          return;
        }
        const before = { ...existing };
        existing.status = 'deleted';
        existing.updatedAt = new Date().toISOString();
        pushAudit(actorId, 'CUSTOMER_PROFILE_DELETE', 'CustomerProfile', existing.id, before, existing, { entityId });
        counts.deleted += 1;
        return;
      }

      if (existing) {
        const before = { ...existing };
        Object.assign(existing, row, {
          entity_id: entityId,
          record_key: recordKey,
          status: 'active',
          updatedAt: new Date().toISOString()
        });
        applyProfileEntityIdentity(existing, identity);
        pushAudit(actorId, 'CUSTOMER_PROFILE_UPDATE', 'CustomerProfile', existing.id, before, existing, { entityId });
        counts.updated += 1;
        return;
      }

      const created = createEntity({
        entity_id: entityId,
        ...identity,
        record_key: recordKey,
        status: 'active',
        ...row
      });
      db.customerProfiles.push(created);
      pushAudit(actorId, 'CUSTOMER_PROFILE_CREATE', 'CustomerProfile', created.id, null, created, { entityId });
      counts.created += 1;
    });

    const persisted = await persistProfileStoreOrThrow();
    const rows = listCustomerProfilesForEntity(entityId, false);
    const savedAt = new Date().toISOString();
    console.info(`[26AS Profile] Customer profile saved entity_id=${entityId} rows=${rows.length} persisted=${persisted}`);

    return res.json({
      ...counts,
      entity_id: entityId,
      persisted,
      database_rows: rows.length,
      saved_at: savedAt,
      rows
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message || 'Unable to save customer profile summary' });
  }
});


router.post('/data/upload', upload.array('files'), (req, res) => {
  const docs = (req.files || []).map((f, i) => ({
    clientId: req.body.clientId,
    clientYearId: req.body.clientYearId,
    name: f.originalname,
    type: req.body.type || 'Support',
    sourceTag: req.body.sourceTag || 'Manual Upload',
    version: Number(req.body.version || 1),
    archived: false,
    linkedMismatchId: req.body.linkedMismatchId || undefined,
    fileSize: f.size,
    ordinal: i + 1
  }));
  res.status(201).json(service.addDocuments(docs, req.headers['x-user-id']));
});

router.get('/data-dock/books/template', (req, res) => {
  const header = BOOKS_COLUMNS.join(',');
  const sample = ['2026-04-01', 'Journal', 'JV-001', '2026-04-01', 'INV-001', 'ABC Traders', 'ABCDE1234F', 'ABCD12345E', 'Sundry Creditors', 'Trade Payables', 'Expenses Ledger', 'Direct Expense', 'Professional Fees', '10000', '1800', '200', '12000', '1000', '0', 'Sample narration']
    .map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',');
  const csv = `${header}\n${sample}\n`;
  const asXlsx = String(req.query.format || 'csv').toLowerCase() === 'xlsx';
  const fileName = asXlsx ? 'books_data_template.xlsx' : 'books_data_template.csv';
  res.setHeader('Content-Type', asXlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.send(Buffer.from(csv, 'utf8'));
});

router.post('/data-dock/books/upload-preview', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Books file is required' });
    const uploadDataSource = normalizeBooksSourceValue(req.body.data_source || req.body.books_source || 'edox_books');
    const rows = parseBooksFile(req.file).map((row) => ({
      ...row,
      data_source: row.data_source || row.source || uploadDataSource
    }));
    const validatedRows = validateBooksRows(rows);
    const previewSessionId = String(req.body.preview_session_id || `BOOKS-PREVIEW-${Date.now()}-${Math.floor(Math.random() * 1000)}`);
    const draft = createEntity({
      clientId: req.body.clientId || '',
      clientYearId: req.body.clientYearId || '',
      entity_id: req.body.entity_id || '',
      entity_name: req.body.entity_name || '',
      financial_year: req.body.financial_year || '',
      assessment_year: req.body.assessment_year || '',
      preview_session_id: previewSessionId,
      fileName: req.file.originalname,
      rows: validatedRows
    });
    db.booksUploadDrafts.push(draft);
    const errors = validatedRows.flatMap((row) => row._errors.map((message) => ({ row: row._row_no, message })));
    return res.status(201).json({
      draft_id: draft.id,
      preview_session_id: previewSessionId,
      rows: validatedRows,
      total_rows: validatedRows.length,
      error_count: errors.length,
      errors
    });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to parse Books upload' });
  }
});

router.get('/data-dock/books/preview', (req, res) => {
  const q = req.query || {};
  const clientId = String(q.client_id || '');
  const clientYearId = String(q.client_year_id || '');
  const entityId = String(q.entity_id || '');
  const financialYear = String(q.financial_year || '');
  const requestedSessionId = String(q.preview_session_id || '');
  const scope = resolveClientYearScope({ clientId, clientYearId, financialYear });

  const scopedDrafts = db.booksUploadDrafts
    .filter((draft) => {
      return matchesScope({
        clientId: draft.clientId,
        clientYearId: draft.clientYearId,
        financialYear: draft.financial_year,
        entity_id: draft.entity_id
      }, scope, entityId);
    })
    .sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || '')));

  if (!scopedDrafts.length) {
    const scopedSavedRows = db.booksDataEntries.filter((row) => {
      return matchesScope({
        clientId: row.clientId,
        clientYearId: row.clientYearId,
        financialYear: row.financial_year,
        entity_id: row.entity_id
      }, scope, entityId);
    }).sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || '')));

    if (!scopedSavedRows.length) return res.status(404).json({ error: 'Books preview not found for selected scope' });

    const rows = scopedSavedRows.map((row, index) => ({
      accounting_date: row.accounting_date || '',
      voucher_type: row.voucher_type || '',
      voucher_no: row.voucher_no || '',
      invoice_date: row.invoice_date || '',
      invoice_no: row.invoice_no || '',
      party_name: row.party_name || '',
      party_pan: row.party_pan || '',
      party_tan: row.party_tan || '',
      party_accounts_classification: row.party_accounts_classification || '',
      party_head_classification: row.party_head_classification || '',
      books_ledger_name: row.books_ledger_name || '',
      expense_accounts_classification: row.expense_accounts_classification || '',
      expense_head_classification: row.expense_head_classification || '',
      taxable_value: Number(row.taxable_value || 0),
      gst_amount: Number(row.gst_amount || 0),
      other: Number(row.other || 0),
      total_invoice_amount: Number(row.total_invoice_amount || 0),
      tds_payable_amount: Number(row.tds_payable_amount || 0),
      tds_receivable_amount: Number(row.tds_receivable_amount || 0),
      narration: row.narration || '',
      _row_no: index + 1,
      _errors: [],
      _is_valid: true,
      _source: 'saved_db'
    }));
    return res.json({
      preview_session_id: 'SAVED_DB',
      draft_ids: [],
      draft_count: 0,
      rows,
      total_rows: rows.length,
      valid_rows: rows.length,
      invalid_rows: 0,
      updated_at: String(scopedSavedRows[0]?.updatedAt || scopedSavedRows[0]?.createdAt || ''),
      preview_source: 'saved_db'
    });
  }

  const resolvedSessionId = requestedSessionId || String(scopedDrafts[0].preview_session_id || '');
  const selectedDrafts = resolvedSessionId
    ? scopedDrafts.filter((draft) => String(draft.preview_session_id || '') === resolvedSessionId)
    : [scopedDrafts[0]];

  if (!selectedDrafts.length) return res.status(404).json({ error: 'Books preview session not found for selected scope' });

  const rows = selectedDrafts.flatMap((draft) => Array.isArray(draft.rows) ? draft.rows : []);
  const invalidRows = rows.filter((row) => !row._is_valid).length;
  const latestUpdatedAt = selectedDrafts
    .map((draft) => String(draft.updatedAt || draft.createdAt || ''))
    .sort((left, right) => right.localeCompare(left))[0] || '';

  return res.json({
    preview_session_id: resolvedSessionId || '',
    draft_ids: selectedDrafts.map((draft) => draft.id),
    draft_count: selectedDrafts.length,
    rows,
    total_rows: rows.length,
    valid_rows: rows.length - invalidRows,
    invalid_rows: invalidRows,
    updated_at: latestUpdatedAt,
    preview_source: 'draft'
  });
});

router.post('/data-dock/books/save-summary', (req, res) => {
  try {
    const rawRows = Array.isArray(req.body.rows) ? req.body.rows : [];
    const requestBooksSource = normalizeBooksSourceValue(req.body.data_source || req.body.books_source || 'edox_books');
    const clientId = String(req.body.clientId || req.body.client_id || '');
    const clientYearId = String(req.body.clientYearId || req.body.client_year_id || '');
    const entityId = String(req.body.entity_id || '');
    const financialYear = String(req.body.financial_year || '');
    const scope = resolveClientYearScope({ clientId, clientYearId, financialYear });

    const validatedRows = validateBooksRows(rawRows.map((row) => ({
      ...normalizeBooksRowInput(row),
      data_source: normalizeBooksSourceValue(row.data_source || row.source || requestBooksSource)
    }))).map((row, index) => {
      const source = rawRows[index] || {};
      return {
        ...row,
        _local_id: String(source._local_id || `books-row-${index + 1}`),
        _row_deleted: Boolean(source._row_deleted),
        _row_no: Number(source._row_no || row._row_no || index + 1)
      };
    });

    const scopedSavedRows = db.booksDataEntries.filter((row) => (
      matchesScope({
        clientId: row.clientId,
        clientYearId: row.clientYearId,
        financialYear: row.financial_year,
        entity_id: row.entity_id
      }, scope, entityId)
    ));

    const savedByKey = new Map();
    scopedSavedRows.forEach((row) => {
      const key = buildBooksRecordKey(row);
      if (!key) return;
      const list = savedByKey.get(key) || [];
      list.push(row);
      savedByKey.set(key, list);
    });

    const summaryRows = validatedRows.map((row) => {
      const key = buildBooksRecordKey(row);
      const matches = savedByKey.get(key) || [];
      const existing = matches[0] || null;
      const changedFields = existing ? compareBooksRowFields(row, existing) : [];
      const errors = Array.isArray(row._errors) ? [...row._errors] : [];
      const existingData = existing ? normalizeBooksRowInput(existing) : {};
      const newData = normalizeBooksRowInput(row);
      let category = 'new';
      let saveable = true;
      let rowStatus = 'New';

      if (row._row_deleted) {
        if (existing) {
          category = 'deleted';
          rowStatus = 'Deleted';
        } else {
          category = 'invalid';
          saveable = false;
          rowStatus = 'Delete Skipped';
          errors.push('Deleted row has no matching saved record in current scope.');
        }
      } else if (!row._is_valid) {
        category = 'invalid';
        saveable = false;
        rowStatus = 'Invalid';
      } else if (existing) {
        category = changedFields.length ? 'modified' : 'duplicate';
        rowStatus = changedFields.length ? 'Modified' : 'Duplicate';
      }

      return {
        local_id: row._local_id,
        row_no: Number(row._row_no || 0),
        category,
        row_status: rowStatus,
        saveable,
        record_key: key,
        changed_fields: changedFields,
        validation_errors: errors,
        existing_id: existing?.id || null,
        existing_data: existingData,
        new_data: newData,
        row_payload: newData
      };
    });

    const counts = summaryRows.reduce((acc, row) => {
      acc.total += 1;
      acc[row.category] = Number(acc[row.category] || 0) + 1;
      if (row.saveable) acc.saveable += 1;
      return acc;
    }, { total: 0, new: 0, modified: 0, deleted: 0, duplicate: 0, invalid: 0, saveable: 0 });

    return res.json({
      summary_rows: summaryRows,
      counts
    });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to build Books save summary' });
  }
});

router.post('/data-dock/books/commit-summary', (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const selectedLocalIds = new Set((Array.isArray(req.body.selected_local_ids) ? req.body.selected_local_ids : []).map((x) => String(x)));
    const duplicateMode = String(req.body.duplicate_mode || 'overwrite').toLowerCase() === 'append' ? 'append' : 'overwrite';
    const clientId = String(req.body.clientId || req.body.client_id || '');
    const clientYearId = String(req.body.clientYearId || req.body.client_year_id || '');
    const entityId = String(req.body.entity_id || '');
    const entityName = String(req.body.entity_name || '');
    const financialYear = String(req.body.financial_year || '');
    const assessmentYear = String(req.body.assessment_year || '');
    const requestBooksSource = normalizeBooksSourceValue(req.body.data_source || req.body.books_source || 'edox_books');
    const scope = resolveClientYearScope({ clientId, clientYearId, financialYear });
    const selectedYear = db.clientYears.find((row) => String(row.id || '') === clientYearId);
    const resolvedClientId = clientId || String(selectedYear?.clientId || '');
    const resolvedClientYearId = clientYearId || String(selectedYear?.id || '');
    const actorId = req.headers['x-user-id'] || 'system';

    const inScope = (row) => matchesScope({
      clientId: row.clientId,
      clientYearId: row.clientYearId,
      financialYear: row.financial_year,
      entity_id: row.entity_id
    }, scope, entityId);

    const selectedItems = selectedLocalIds.size
      ? items.filter((item) => selectedLocalIds.has(String(item.local_id || '')))
      : items.filter((item) => Boolean(item.selected));

    const result = {
      inserted: 0,
      updated: 0,
      deleted: 0,
      skipped: 0,
      failed: 0,
      errors: []
    };

    const removeRows = (predicate) => {
      const before = db.booksDataEntries.length;
      db.booksDataEntries = db.booksDataEntries.filter((row) => !predicate(row));
      return before - db.booksDataEntries.length;
    };

    for (const item of selectedItems) {
      const localId = String(item.local_id || '');
      const category = String(item.category || 'new').toLowerCase();
      const saveable = item.saveable !== false;
      if (!saveable || category === 'invalid') {
        result.skipped += 1;
        continue;
      }

      const payloadRow = normalizeBooksRowInput(item.row_payload || item.row || {});
      payloadRow.data_source = normalizeBooksSourceValue(payloadRow.data_source || requestBooksSource);
      const validated = validateBooksRows([payloadRow])[0];
      const key = buildBooksRecordKey(validated);
      const matchingRows = db.booksDataEntries.filter((row) => inScope(row) && buildBooksRecordKey(row) === key);

      if (category === 'deleted') {
        if (!matchingRows.length) {
          result.skipped += 1;
          continue;
        }
        const deletedCount = removeRows((row) => matchingRows.some((match) => match.id === row.id));
        result.deleted += deletedCount;
        continue;
      }

      if (!validated._is_valid) {
        result.failed += 1;
        result.errors.push({ local_id: localId, message: 'Row is invalid and cannot be saved.' });
        continue;
      }

      const normalizedPayload = {
        accounting_date: normalizeBooksString(validated.accounting_date),
        voucher_type: normalizeBooksString(validated.voucher_type),
        voucher_no: normalizeBooksString(validated.voucher_no),
        invoice_date: normalizeBooksString(validated.invoice_date),
        invoice_no: normalizeBooksString(validated.invoice_no),
        party_name: normalizeBooksString(validated.party_name),
        party_pan: normalizeBooksString(validated.party_pan).toUpperCase(),
        party_tan: normalizeBooksString(validated.party_tan).toUpperCase(),
        party_accounts_classification: normalizeBooksString(validated.party_accounts_classification),
        party_head_classification: normalizeBooksString(validated.party_head_classification),
        books_ledger_name: normalizeBooksString(validated.books_ledger_name),
        expense_accounts_classification: normalizeBooksString(validated.expense_accounts_classification),
        expense_head_classification: normalizeBooksString(validated.expense_head_classification),
        taxable_value: normalizeBooksNumber(validated.taxable_value),
        gst_amount: normalizeBooksNumber(validated.gst_amount),
        other: normalizeBooksNumber(validated.other),
        total_invoice_amount: normalizeBooksNumber(validated.total_invoice_amount),
        tds_payable_amount: normalizeBooksNumber(validated.tds_payable_amount),
        tds_receivable_amount: normalizeBooksNumber(validated.tds_receivable_amount),
        narration: normalizeBooksString(validated.narration),
        data_source: normalizeBooksSourceValue(validated.data_source || requestBooksSource)
      };

      if (category === 'modified' && matchingRows.length && duplicateMode === 'overwrite') {
        const target = matchingRows[0];
        Object.assign(target, normalizedPayload, { updatedAt: new Date().toISOString() });
        if (matchingRows.length > 1) {
          const extraIds = new Set(matchingRows.slice(1).map((row) => row.id));
          const deletedCount = removeRows((row) => extraIds.has(row.id));
          result.deleted += deletedCount;
        }
        result.updated += 1;
        continue;
      }

      if (matchingRows.length && duplicateMode === 'overwrite') {
        const deletedCount = removeRows((row) => matchingRows.some((match) => match.id === row.id));
        result.deleted += deletedCount;
      }

      db.booksDataEntries.push(createEntity({
        clientId: resolvedClientId,
        clientYearId: resolvedClientYearId,
        entity_id: entityId,
        entity_name: entityName,
        financial_year: financialYear,
        assessment_year: assessmentYear,
        ...normalizedPayload
      }));
      result.inserted += 1;
    }

    pushAudit(actorId, 'BOOKS_DATA_COMMIT_SUMMARY', 'BooksData', `${resolvedClientId || 'NA'}::${resolvedClientYearId || 'NA'}`, null, {
      duplicate_mode: duplicateMode,
      selected_count: selectedItems.length,
      ...result
    });

    return res.status(201).json({
      detail: 'Books summary committed',
      duplicate_mode: duplicateMode,
      ...result
    });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to commit Books summary' });
  }
});

router.post('/data-dock/books/save', (req, res) => {
  const draft = db.booksUploadDrafts.find((x) => x.id === req.body.draft_id);
  if (!draft) return res.status(404).json({ error: 'Upload draft not found' });
  const invalid = (draft.rows || []).filter((row) => !row._is_valid);
  if (invalid.length) return res.status(400).json({ error: 'Resolve validation errors before saving', invalid_rows: invalid.length });
  const scopeClientId = String(req.body.clientId || draft.clientId || '');
  const scopeClientYearId = String(req.body.clientYearId || draft.clientYearId || '');
  const scopeFinancialYear = String(req.body.financial_year || '');
  const scopeAssessmentYear = String(req.body.assessment_year || '');
  const scopeEntityId = String(req.body.entity_id || '');
  const scopeEntityName = String(req.body.entity_name || '');
  const requestBooksSource = normalizeBooksSourceValue(req.body.data_source || req.body.books_source || 'edox_books');
  let savedCount = 0;
  for (const row of draft.rows) {
    db.booksDataEntries.push(createEntity({
      clientId: scopeClientId,
      clientYearId: scopeClientYearId,
      entity_id: scopeEntityId,
      entity_name: scopeEntityName,
      financial_year: scopeFinancialYear,
      assessment_year: scopeAssessmentYear,
      accounting_date: row.accounting_date,
      voucher_type: row.voucher_type,
      voucher_no: row.voucher_no,
      invoice_date: row.invoice_date,
      invoice_no: row.invoice_no,
      party_name: row.party_name,
      party_pan: row.party_pan,
      party_tan: row.party_tan,
      party_accounts_classification: row.party_accounts_classification,
      party_head_classification: row.party_head_classification,
      books_ledger_name: row.books_ledger_name,
      expense_accounts_classification: row.expense_accounts_classification,
      expense_head_classification: row.expense_head_classification,
      taxable_value: Number(row.taxable_value || 0),
      gst_amount: Number(row.gst_amount || 0),
      other: Number(row.other || 0),
      total_invoice_amount: Number(row.total_invoice_amount || 0),
      tds_payable_amount: Number(row.tds_payable_amount || 0),
      tds_receivable_amount: Number(row.tds_receivable_amount || 0),
      narration: row.narration,
      data_source: normalizeBooksSourceValue(row.data_source || requestBooksSource)
    }));
    savedCount += 1;
  }
  pushAudit(req.headers['x-user-id'] || 'system', 'BOOKS_DATA_SAVE', 'BooksData', draft.id, null, {
    saved: savedCount,
    clientId: scopeClientId,
    clientYearId: scopeClientYearId
  });
  return res.status(201).json({ saved_count: savedCount, clientId: scopeClientId, clientYearId: scopeClientYearId });
});

router.get('/data-dock/books/saved', (req, res) => {
  const q = req.query || {};
  const clientId = String(q.client_id || '');
  const clientYearId = String(q.client_year_id || '');
  const financialYear = String(q.financial_year || '');
  const fromDate = String(q.from_date || '');
  const toDate = String(q.to_date || '');
  const partyName = String(q.party_name || '').toLowerCase();
  const pan = String(q.pan || '').toLowerCase();
  const invoiceNo = String(q.invoice_no || '').toLowerCase();
  const voucherType = String(q.voucher_type || '').toLowerCase();
  const scope = resolveClientYearScope({ clientId, clientYearId, financialYear });
  const rows = [];
  const totals = {
    taxable_value: 0,
    gst_amount: 0,
    total_invoice_amount: 0,
    tds_payable_amount: 0,
    tds_receivable_amount: 0
  };
  for (const row of db.booksDataEntries) {
    if (!matchesScope({
      clientId: row.clientId,
      clientYearId: row.clientYearId,
      financialYear: row.financial_year
    }, scope)) continue;
    if (fromDate && String(row.accounting_date || '') < fromDate) continue;
    if (toDate && String(row.accounting_date || '') > toDate) continue;
    if (partyName && !String(row.party_name || '').toLowerCase().includes(partyName)) continue;
    if (pan && !String(row.party_pan || '').toLowerCase().includes(pan)) continue;
    if (invoiceNo && !String(row.invoice_no || '').toLowerCase().includes(invoiceNo)) continue;
    if (voucherType && !String(row.voucher_type || '').toLowerCase().includes(voucherType)) continue;
    rows.push(row);
    totals.taxable_value += Number(row.taxable_value || 0);
    totals.gst_amount += Number(row.gst_amount || 0);
    totals.total_invoice_amount += Number(row.total_invoice_amount || 0);
    totals.tds_payable_amount += Number(row.tds_payable_amount || 0);
    totals.tds_receivable_amount += Number(row.tds_receivable_amount || 0);
  }
  return res.json({ rows, totals, total_rows: rows.length });
});

router.patch('/data-dock/books/saved/:id', (req, res) => {
  const row = db.booksDataEntries.find((x) => x.id === req.params.id);
  if (!row) return res.status(404).json({ error: 'Books row not found' });
  Object.assign(row, req.body, { updatedAt: new Date().toISOString() });
  return res.json(row);
});

router.delete('/data-dock/books/saved/:id', (req, res) => {
  const before = db.booksDataEntries.length;
  db.booksDataEntries = db.booksDataEntries.filter((x) => x.id !== req.params.id);
  return res.json({ deleted: before - db.booksDataEntries.length });
});

router.get('/data-dock/books/export/:format', (req, res) => {
  const q = req.query || {};
  const scope = resolveClientYearScope({
    clientId: String(q.client_id || ''),
    clientYearId: String(q.client_year_id || ''),
    financialYear: String(q.financial_year || '')
  });
  const rows = db.booksDataEntries.filter((row) => {
    return matchesScope({
      clientId: row.clientId,
      clientYearId: row.clientYearId,
      financialYear: row.financial_year
    }, scope);
  });
  const header = BOOKS_COLUMNS;
  const csvRows = rows.map((row) => ([
    row.accounting_date, row.voucher_type, row.voucher_no, row.invoice_date, row.invoice_no, row.party_name, row.party_pan, row.party_tan,
    row.party_accounts_classification, row.party_head_classification, row.books_ledger_name, row.expense_accounts_classification,
    row.expense_head_classification, row.taxable_value, row.gst_amount, row.other, row.total_invoice_amount, row.tds_payable_amount,
    row.tds_receivable_amount, row.narration
  ].map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')));
  const csv = [header.join(','), ...csvRows].join('\n');
  const format = String(req.params.format || 'csv').toLowerCase();
  const fileName = format === 'xlsx' ? 'books_saved_data.xlsx' : 'books_saved_data.csv';
  res.setHeader('Content-Type', format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.send(Buffer.from(csv, 'utf8'));
});

router.post('/data-dock/26as/upload-zip', upload.single('file'), async (req, res) => {
  try {
    const result = await form26asZipService.uploadAndParse({
      file: req.file,
      payload: req.body || {},
      actorId: req.headers['x-user-id'] || 'system'
    });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/data-dock/26as/preview', (req, res) => {
  try {
    const q = req.query || {};
    const importBatchId = String(q.import_batch_id || '');
    if (importBatchId) {
      const parsed = form26asZipService.listPreview({ import_batch_id: importBatchId });
      return res.json({ import_batch_id: importBatchId, ...parsed });
    }

    const clientId = String(q.client_id || '');
    const clientYearId = String(q.client_year_id || '');
    const entityId = String(q.entity_id || '');
    const financialYear = String(q.financial_year || '');
    const pan = String(q.pan || '').trim().toUpperCase();
    const scope = resolveClientYearScope({ clientId, clientYearId, financialYear });
    const matchesPanYearFallback = (rowPan, rowFinancialYear) => {
      if (!scope.financialYear || !PAN_RE.test(pan)) return false;
      return normalizeFinancialYear(rowFinancialYear) === scope.financialYear
        && String(rowPan || '').trim().toUpperCase() === pan;
    };
    const matchingBatches = db.form26ASImportBatch
      .filter((batch) => {
        return matchesScope({
          clientId: batch.client_id,
          clientYearId: batch.client_year_id,
          financialYear: batch.financial_year,
          entity_id: batch.entity_id
        }, scope, entityId) || matchesPanYearFallback(batch.pan, batch.financial_year);
      })
      .sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || '')));

    const latestBatch = matchingBatches.find((batch) => db.form26ASDocument.some((doc) => doc.import_batch_id === batch.import_batch_id));
    if (latestBatch) {
      const parsed = form26asZipService.listPreview({ import_batch_id: latestBatch.import_batch_id });
      return res.json({ import_batch_id: latestBatch.import_batch_id, preview_source: 'parsed_batch', ...parsed });
    }

    const inScope26 = (row) => (
      matchesScope({
        clientId: row.client_id,
        clientYearId: row.client_year_id,
        financialYear: row.financial_year,
        entity_id: row.entity_id
      }, scope, entityId)
      || matchesPanYearFallback(row.pan, row.financial_year)
    );
    const tdsRows = db.form26ASData.filter(inScope26);
    const tcsRows = db.form26ASTCSData.filter(inScope26);
    const defaultRows = db.form26ASDefaultData.filter(inScope26);
    if (!tdsRows.length && !tcsRows.length && !defaultRows.length) {
      return res.status(404).json({ error: '26AS preview not found for selected scope' });
    }

    const sortedSavedRows = [...tdsRows, ...tcsRows, ...defaultRows]
      .sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || '')));
    const latest = sortedSavedRows[0] || {};
    const latestBatchId = String(latest.import_batch_id || '');
    const scopedTds = latestBatchId ? tdsRows.filter((row) => String(row.import_batch_id || '') === latestBatchId) : tdsRows;
    const scopedTcs = latestBatchId ? tcsRows.filter((row) => String(row.import_batch_id || '') === latestBatchId) : tcsRows;
    const scopedDefaults = latestBatchId ? defaultRows.filter((row) => String(row.import_batch_id || '') === latestBatchId) : defaultRows;

    const normalized = {
      tds: scopedTds.map((row) => ({
        deductor_name: row.deductor_name || '',
        tan: row.tan || '',
        section_code: row.section_code || '',
        transaction_date: row.transaction_date || '',
        booking_status: row.booking_status || '',
        booking_date: row.booking_date || '',
        remarks: row.remarks || '',
        amount_paid_or_credited: Number(row.amount_paid_or_credited || 0),
        tds_deducted: Number(row.tds_deducted || 0),
        tds_deposited: Number(row.tds_deposited || 0),
        raw_row: row.raw_row || ''
      })),
      tcs: scopedTcs.map((row) => ({
        collector_name: row.collector_name || '',
        tan: row.tan || '',
        section_code: row.section_code || '',
        transaction_date: row.transaction_date || '',
        booking_status: row.booking_status || '',
        booking_date: row.booking_date || '',
        remarks: row.remarks || '',
        amount_paid_or_debited: Number(row.amount_paid_or_debited || 0),
        tax_collected: Number(row.tax_collected || 0),
        tcs_deposited: Number(row.tcs_deposited || 0),
        raw_row: row.raw_row || ''
      })),
      defaults: scopedDefaults.map((row) => ({
        financial_year: row.financial_year || '',
        tan: row.tan || '',
        short_payment: Number(row.short_payment || 0),
        short_deduction_or_collection: Number(row.short_deduction_or_collection || 0),
        interest_payment_default: Number(row.interest_payment_default || 0),
        interest_deduction_collection_default: Number(row.interest_deduction_collection_default || 0),
        late_filing_fee_234e: Number(row.late_filing_fee_234e || 0),
        interest_220_2: Number(row.interest_220_2 || 0),
        total_default: Number(row.total_default || 0),
        raw_row: row.raw_row || ''
      }))
    };

    const parts = [
      {
        part_name: 'PART-I',
        part_title: 'TDS Details',
        status: normalized.tds.length ? 'HAS_DATA' : 'NO_TRANSACTIONS',
        order_no: 1,
        tables: normalized.tds.length ? [{
          table_name: 'Saved Preview',
          columns: ['deductor_name', 'tan', 'section_code', 'transaction_date', 'booking_status', 'booking_date', 'remarks', 'amount_paid_or_credited', 'tds_deducted', 'tds_deposited'],
          rows: normalized.tds
        }] : []
      },
      {
        part_name: 'PART-VI',
        part_title: 'TCS Details',
        status: normalized.tcs.length ? 'HAS_DATA' : 'NO_TRANSACTIONS',
        order_no: 2,
        tables: normalized.tcs.length ? [{
          table_name: 'Saved Preview',
          columns: ['collector_name', 'tan', 'section_code', 'transaction_date', 'booking_status', 'booking_date', 'remarks', 'amount_paid_or_debited', 'tax_collected', 'tcs_deposited'],
          rows: normalized.tcs
        }] : []
      },
      {
        part_name: 'PART-X',
        part_title: 'Defaults',
        status: normalized.defaults.length ? 'HAS_DATA' : 'NO_TRANSACTIONS',
        order_no: 3,
        tables: normalized.defaults.length ? [{
          table_name: 'Saved Preview',
          columns: ['financial_year', 'tan', 'short_payment', 'short_deduction_or_collection', 'interest_payment_default', 'interest_deduction_collection_default', 'late_filing_fee_234e', 'interest_220_2', 'total_default'],
          rows: normalized.defaults
        }] : []
      }
    ];
    const summary = parts.map((part) => ({
      part_name: part.part_name,
      part_title: part.part_title,
      status: part.status,
      table_count: part.tables.length,
      record_count: part.tables.reduce((count, table) => count + (table.rows || []).length, 0)
    }));
    const header = {
      pan: String(latest.pan || ''),
      financial_year: String(latest.financial_year || financialYear || ''),
      assessment_year: String(latest.assessment_year || ''),
      name_of_assessee: String(latest.entity_name || ''),
      file_creation_date: '',
      address: ''
    };
    return res.json({
      import_batch_id: '',
      preview_source: 'saved_db',
      header,
      parts,
      summary,
      normalized
    });
  } catch (error) {
    if (String(error?.message || '').toLowerCase().includes('not found')) {
      return res.status(404).json({ error: error.message });
    }
    return res.status(400).json({ error: error.message });
  }
});
router.get('/data-dock/26as/preview/:importBatchId', (req, res) => {
  try {
    const parsed = form26asZipService.listPreview({ import_batch_id: req.params.importBatchId });
    return res.json({ import_batch_id: req.params.importBatchId, ...parsed });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/data-dock/26as/save', (req, res) => {
  try {
    return res.status(201).json(form26asZipService.savePreview({
      import_batch_id: req.body.import_batch_id,
      duplicate_action: req.body.duplicate_action,
      entity_id: req.body.entity_id,
      entity_name: req.body.entity_name,
      client_id: req.body.client_id,
      client_year_id: req.body.client_year_id,
      financial_year: req.body.financial_year,
      assessment_year: req.body.assessment_year
    }, req.headers['x-user-id'] || 'system'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/data-dock/26as/import-batches', (_req, res) => res.json(db.form26ASImportBatch));
router.get('/data-dock/26as/download/:importBatchId/excel', (req, res) => {
  try {
    const batch = db.form26ASImportBatch.find((x) => x.import_batch_id === req.params.importBatchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found' });
    const partI = db.form26ASData.filter((x) => x.import_batch_id === batch.import_batch_id);
    const partVI = db.form26ASTCSData.filter((x) => x.import_batch_id === batch.import_batch_id);
    const rows = [
      ...partI.map((x) => ({ part: 'PART-I', name: x.deductor_name, tan: x.tan, section: x.section_code, transaction_date: x.transaction_date, booking_date: x.booking_date, booking_status: x.booking_status, remarks: x.remarks, amount: x.amount_paid_or_credited, tax: x.tds_deducted, deposited: x.tds_deposited, status: x.status })),
      ...partVI.map((x) => ({ part: 'PART-VI', name: x.collector_name, tan: x.tan, section: x.section_code, transaction_date: x.transaction_date, booking_date: x.booking_date, booking_status: x.booking_status, remarks: x.remarks, amount: x.amount_paid_or_debited, tax: x.tax_collected, deposited: x.tcs_deposited, status: x.status }))
    ];
    const csv = [
      'Entity Name,PAN,Financial Year,Assessment Year,Part,Deductor/Collector Name,TAN,Section,Transaction Date,Booking Date,Booking Status,Remarks,Amount,TDS/TCS,Deposited,Source File,Status',
      ...rows.map((row) => [batch.entity_name, batch.pan, batch.financial_year, batch.assessment_year, row.part, row.name, row.tan, row.section, row.transaction_date, row.booking_date, row.booking_status, row.remarks, row.amount, row.tax, row.deposited, batch.uploaded_file_name, row.status].map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const fileName = `26AS_${batch.financial_year}_${String(batch.entity_name || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
    pushAudit('system', 'FORM26AS_DOWNLOAD_EXCEL', 'Form26ASImportBatch', batch.import_batch_id, null, { fileName });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(Buffer.from(csv, 'utf8'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/data-dock/traces/parse', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required' });
    const parsed = tracesTdsService.parseFileBuffer(req.file.buffer);
    return res.status(201).json(parsed);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/data-dock/traces/export/xlsx', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required' });
    const parsed = tracesTdsService.parseFileBuffer(req.file.buffer);
    const xlsxLike = tracesTdsService.toXlsxLikeBuffer(parsed);
    const baseName = String(req.file.originalname || 'traces').replace(/\.[^.]+$/, '');
    const fileName = `${baseName}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(xlsxLike);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/data/import', (req, res) => res.status(201).json(service.importRecords(req.body, req.headers['x-user-id'])));
router.get('/data/import-history', (_req, res) => res.json({ batches: db.importBatches, documents: db.uploadedDocuments }));
router.get('/data/preview', async (req, res) => {
  const q = req.query || {};
  const clientId = String(q.client_id || '');
  const clientYearId = String(q.client_year_id || '');
  const entityId = String(q.entity_id || '');
  const financialYear = String(q.financial_year || '');
  const booksSource = normalizeBooksSourceValue(q.books_source || q.booksSource || 'edox_connector');
  const scope = resolveClientYearScope({ clientId, clientYearId, financialYear });

  const inScope = (row) => matchesScope({
    clientId: row.client_id || row.clientId,
    clientYearId: row.client_year_id || row.clientYearId,
    financialYear: row.financial_year || row.financialYear,
    entity_id: row.entity_id
  }, scope, entityId);

  const readConfig = createRuleConfig();
  const dateLikeTextRe = /^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$|^\d{4}-\d{2}-\d{2}$/i;
  const sectionLikeRe = /^[0-9]{3}[A-Z]{0,2}$/i;
  const partNameById = new Map(db.form26ASPart.map((part) => [part.id, part.part_name]));
  const sourceRowBuckets = new Map();

  const pickDataDockValue = (row, keys) => {
    for (const key of keys) {
      const value = row?.[key];
      if (value !== null && value !== undefined && String(value).trim() !== '') return value;
    }
    return '';
  };
  const amountFromDataDockValue = (value) => {
    const num = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
    return Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
  };
  const normalizeDataDockRowJson = (value) => {
    if (value && typeof value === 'object') return value;
    if (typeof value !== 'string' || !value.trim()) return {};
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_error) {
      return {};
    }
  };
  const normalizeDisplayDate = (value) => {
    const raw = String(value || '').trim();
    if (!raw || raw === '-') return '';
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return raw;
    const dateMatch = raw.match(/^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$/i);
    if (!dateMatch) return raw;
    const months = {
      jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03', apr: '04', april: '04',
      may: '05', jun: '06', june: '06', jul: '07', july: '07', aug: '08', august: '08', sep: '09', sept: '09',
      september: '09', oct: '10', october: '10', nov: '11', november: '11', dec: '12', december: '12'
    };
    const monthToken = String(dateMatch[2]).toLowerCase();
    const month = months[monthToken] || (/^\d{1,2}$/.test(monthToken) ? monthToken.padStart(2, '0') : '');
    if (!month) return '';
    const year = dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3];
    return `${year}-${month}-${dateMatch[1].padStart(2, '0')}`;
  };
  const normalizePartyName = (value) => {
    const text = String(value || '').trim();
    if (!text || text === '-') return '';
    if (dateLikeTextRe.test(text)) return '';
    if (TAN_RE.test(text.toUpperCase())) return '';
    if (sectionLikeRe.test(text)) return '';
    return text;
  };
  const normalizeTan = (value) => {
    const text = String(value || '').trim().toUpperCase();
    return TAN_RE.test(text) ? text : '';
  };
  const normalizeSection = (value) => {
    const text = String(value || '').trim().toUpperCase();
    if (!text || text === '-') return '';
    return dateLikeTextRe.test(text) ? '' : text;
  };
  const sourceRowKey = (importBatchId, part, rawRow) => `${String(importBatchId || '')}|${String(part || '')}|${String(rawRow || '')}`;

  db.form26ASRow.forEach((sourceRow) => {
    const rowData = normalizeDataDockRowJson(sourceRow.row_data_json);
    const rawRow = String(sourceRow.raw_row || rowData.raw_row || '');
    if (!sourceRow.import_batch_id || !rawRow) return;
    const partName = partNameById.get(sourceRow.part_id) || '';
    if (partName !== 'PART-I' && partName !== 'PART-VI') return;
    const key = sourceRowKey(sourceRow.import_batch_id, partName, rawRow);
    if (!sourceRowBuckets.has(key)) sourceRowBuckets.set(key, []);
    sourceRowBuckets.get(key).push(rowData);
  });

  const sourceRowCursor = new Map();
  const consumeSourceRow = (row, part) => {
    const key = sourceRowKey(row.import_batch_id, part, row.raw_row);
    const bucket = sourceRowBuckets.get(key);
    if (!bucket?.length) return null;
    const cursor = sourceRowCursor.get(key) || 0;
    sourceRowCursor.set(key, cursor + 1);
    return bucket[Math.min(cursor, bucket.length - 1)] || null;
  };

  const toForm26asPreviewRow = (row, part) => {
      const normalized = normalize26ASForMatch(row, readConfig);
      const dataDockRow = consumeSourceRow(row, part) || {};
      const isTcs = part === 'PART-VI';
      const partyName = normalizePartyName(pickDataDockValue(dataDockRow, isTcs
        ? ['name_of_collector', 'collector_name', 'collectorName', 'Name Of Collector']
        : ['name_of_deductor', 'deductor_name', 'deductorName', 'Name Of Deductor']))
        || normalizePartyName(isTcs ? row.collector_name : row.deductor_name)
        || '-';
      const partyTan = normalizeTan(pickDataDockValue(dataDockRow, isTcs
        ? ['tan_of_collector', 'collector_tan', 'collectorTan', 'Tan Of Collector', 'tan']
        : ['tan_of_deductor', 'deductor_tan', 'deductorTan', 'Tan Of Deductor', 'tan']))
        || normalizeTan(row.tan)
        || normalizeTan(normalized.tan);
      const section = normalizeSection(pickDataDockValue(dataDockRow, ['section', 'section_code', 'Section', 'Section No']))
        || normalizeSection(row.section_code)
        || normalizeSection(normalized.section);
      const transactionDate = normalizeDisplayDate(pickDataDockValue(dataDockRow, ['transaction_date', 'transactionDate', 'Transaction Date'])
        || row.transaction_date
        || normalized.date);
      const taxableAmount = amountFromDataDockValue(pickDataDockValue(dataDockRow, isTcs
        ? ['amount_paid_debited_rs', 'amount_paid_debited', 'amount_paid_or_debited', 'Amount Paid Debited Rs']
        : ['amount_paid_credited_rs', 'amount_paid_credited', 'amount_paid_or_credited', 'Amount Paid Credited Rs']))
        || Number(normalized.grossAmount || row.amount_paid_or_credited || row.amount_paid_or_debited || row.amount || 0);
      const tdsAmount = amountFromDataDockValue(pickDataDockValue(dataDockRow, isTcs
        ? ['tax_collected_rs', 'tax_collected', 'Tax Collected Rs']
        : ['tax_deducted_rs', 'tax_deducted', 'tds_deducted', 'Tax Deducted Rs']))
        || Number(normalized.tdsAmount || row.tds_deducted || row.tax_collected || row.tax || 0);
      const depositedAmount = amountFromDataDockValue(pickDataDockValue(dataDockRow, isTcs
        ? ['tcs_deposited_rs', 'tcs_deposited']
        : ['tds_deposited_rs', 'tds_deposited']))
        || Number(normalized.depositedAmount || row.tds_deposited || row.tcs_deposited || row.deposited || 0);
      return {
        id: row.id,
        source: 'Data Dock 26AS',
        part,
        clientId: row.clientId || row.client_id,
        clientYearId: row.clientYearId || row.client_year_id,
        entity_id: row.entity_id,
        financial_year: row.financial_year || row.financialYear,
        assessment_year: row.assessment_year || row.assessmentYear,
        pan: normalized.pan || row.pan,
        tan: partyTan,
        tan_of_deductor: part === 'PART-I' ? partyTan : '',
        tan_of_collector: part === 'PART-VI' ? partyTan : '',
        deductor_name: partyName,
        collector_name: partyName,
        deductorName: partyName,
        name_of_deductor: part === 'PART-I' ? partyName : '',
        name_of_collector: part === 'PART-VI' ? partyName : '',
        section: section || '-',
        section_code: section || '-',
        amount_paid_or_credited: taxableAmount,
        amount_paid_or_debited: taxableAmount,
        taxableAmount,
        amountPaidCredited: taxableAmount,
        tds_deducted: tdsAmount,
        tax_collected: tdsAmount,
        tdsDeducted: tdsAmount,
        tds_deposited: depositedAmount,
        tcs_deposited: depositedAmount,
        transaction_date: transactionDate || '-',
        quarter: transactionDate || '-'
      };
  };
  const form26as = [
    ...db.form26ASData.filter(inScope).map((row) => toForm26asPreviewRow(row, 'PART-I')),
    ...db.form26ASTCSData.filter(inScope).map((row) => toForm26asPreviewRow(row, 'PART-VI'))
  ].sort((left, right) => String(right.transaction_date || '').localeCompare(String(left.transaction_date || '')));
  const savedReceivableBooks = tdsReceivablesService.buildReconBooksRows({
    clientId,
    clientYearId,
    entityId,
    financialYear: scope.financialYear || financialYear,
    form26asRows: form26as,
    booksSource
  });
  const liveReceivableResult = savedReceivableBooks.length
    ? {
      rows: [],
      meta: {
        source: 'tds_receivables_saved',
        attempts: [],
        skipped_live_fetch: true,
        reason: 'saved_tds_receivables_rows_found'
      }
    }
    : await tdsReceivablesService.fetchReconBooksResult(req, {
      clientId,
      clientYearId,
      entityId,
      financialYear: scope.financialYear || financialYear,
      form26asRows: form26as,
      booksSource,
      timeoutMs: Number(process.env.COMPLIANCE_26AS_RECON_PREVIEW_TDS_TIMEOUT_MS || 15000)
    });
  const receivableBooks = savedReceivableBooks.length ? savedReceivableBooks : liveReceivableResult.rows;
  const books = receivableBooks;

  return res.json({
    form26as,
    books,
    books_meta: {
      ...(liveReceivableResult.meta || {}),
      requested_source: booksSource,
      resolved_source: savedReceivableBooks.length
        ? 'tds_receivables_saved'
        : (liveReceivableResult.rows.length ? (liveReceivableResult.meta?.source || 'tds_receivables_saved_final_rows') : 'tds_receivables_none'),
      books_count: books.length
    }
  });
});

router.post('/demo/books/generate', (req, res) => {
  try {
    const result = service.generateDemoBooksData({
      clientId: req.body.clientId || req.body.client_id,
      clientYearId: req.body.clientYearId || req.body.client_year_id,
      entityId: req.body.entityId || req.body.entity_id,
      entityName: req.body.entityName || req.body.entity_name,
      financialYear: req.body.financialYear || req.body.financial_year,
      assessmentYear: req.body.assessmentYear || req.body.assessment_year,
      seed: req.body.seed,
      maxRows: req.body.maxRows || req.body.max_rows,
      overwrite: req.body.overwrite !== false,
      autoRunReconciliation: req.body.auto_run_reconciliation !== false,
      initiatedBy: req.body.initiatedBy || req.headers['x-user-id'] || 'system',
      preset: req.body.preset || 'Balanced',
      demoProfile: req.body.demo_profile || req.body.demoProfile
    });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to generate demo books data' });
  }
});

router.post('/reconciliation/run', async (req, res) => {
  try {
    const baseConfig = req.body.config || {};
    let runConfig = baseConfig;
    const booksSource = baseConfig.booksSource || baseConfig.books_source || '';
    const hasClientBooksRows = Array.isArray(baseConfig.booksRows) && baseConfig.booksRows.length > 0;
    if (booksSource && !hasClientBooksRows) {
      const entityId = req.body.entityId || req.body.entity_id || baseConfig.entityId || baseConfig.entity_id || req.body.clientId;
      const requestedFinancialYear = normalizeFinancialYear(baseConfig.financialYear || req.body.financialYear || '');
      const scopedIds = new Set([req.body.clientId, entityId].map((value) => String(value || '').trim()).filter(Boolean));
      const form26asRows = [
        ...db.form26ASData,
        ...db.form26ASTCSData,
      ].filter((row) => {
        const rowIds = [row.client_id, row.clientId, row.entity_id].map((value) => String(value || '').trim()).filter(Boolean);
        if (scopedIds.size && rowIds.length && !rowIds.some((id) => scopedIds.has(id))) return false;
        const rowFinancialYear = normalizeFinancialYear(row.financial_year || row.financialYear || '');
        return !requestedFinancialYear || !rowFinancialYear || rowFinancialYear === requestedFinancialYear;
      });
      const liveReceivableResult = await tdsReceivablesService.fetchReconBooksResult(req, {
        clientId: req.body.clientId,
        clientYearId: req.body.clientYearId,
        entityId,
        financialYear: baseConfig.financialYear || req.body.financialYear,
        assessmentYear: baseConfig.assessmentYear || req.body.assessmentYear,
        form26asRows,
        booksSource,
        timeoutMs: Number(process.env.COMPLIANCE_26AS_RECON_RUN_TDS_TIMEOUT_MS || 15000)
      });
      if (liveReceivableResult.rows.length) {
        runConfig = {
          ...baseConfig,
          booksRows: liveReceivableResult.rows,
          booksRowsMeta: liveReceivableResult.meta
        };
      }
    }

    const run = service.runReconciliation({
      clientId: req.body.clientId,
      clientYearId: req.body.clientYearId,
      initiatedBy: req.body.initiatedBy || req.headers['x-user-id'] || 'system',
      config: runConfig,
      preset: req.body.preset
    });
    if (runConfig.booksRowsMeta) run.books_meta = runConfig.booksRowsMeta;
    return res.status(201).json(run);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/reconciliation/runs', (req, res) => {
  res.json(service.listReconciliationRuns({ clientId: req.query.clientId, clientYearId: req.query.clientYearId }));
});
router.get('/reconciliation/metrics/:runId', (req, res) => {
  try {
    return res.json(service.getReconciliationMetrics(req.params.runId));
  } catch (error) {
    return res.status(404).json({ error: error.message });
  }
});
router.get('/reconciliation/dashboard', (req, res) => {
  const runs = service.listReconciliationRuns({ clientId: req.query.clientId, clientYearId: req.query.clientYearId });
  const run = runs[0];
  if (!run) {
    return res.json({
      total26Rows: 0,
      totalBooksRows: 0,
      matchedCount: 0,
      partialCount: 0,
      needsReviewCount: 0,
      missingBooksCount: 0,
      missing26ASCount: 0,
      duplicateCount: 0,
      groupedMatchCount: 0,
      totalMismatchValue: 0,
      total26ASTDS: 0,
      totalBooksTDS: 0,
      claimableTDS: 0,
      blockedTDS: 0,
      matchPercentage: 0,
      riskScore: 0,
      riskLevel: 'Low'
    });
  }
  const metric = service.getReconciliationMetrics(run.id);
  const impact = metric.reconciliationImpact || {};
  const tax = sumReconciliationTaxTotals(metric);
  return res.json({
    total26Rows: metric.total26Rows,
    totalBooksRows: metric.totalBooksRows,
    matchedCount: metric.matchedCount,
    partialCount: metric.partialCount,
    needsReviewCount: metric.needsReviewCount,
    missingBooksCount: metric.missingBooksCount,
    missing26ASCount: metric.missing26ASCount,
    duplicateCount: metric.duplicateCount,
    groupedMatchCount: metric.groupedMatchCount,
    totalMismatchValue: metric.totalMismatchValue,
    total26ASTDS: tax.total26AS || 0,
    totalBooksTDS: tax.totalBooks || 0,
    claimableTDS: impact.claimableTds || 0,
    blockedTDS: impact.blockedTds || 0,
    matchPercentage: metric.matchPercentage || 0,
    riskScore: impact.clientRiskScore || 0,
    riskLevel: impact.riskLevel || 'Low',
    run
  });
});
router.get('/reconciliation/results/:runId', (req, res) => {
  try {
    return res.json(service.getReconciliationResults(req.params.runId));
  } catch (error) {
    return res.status(404).json({ error: error.message });
  }
});
router.get('/reconciliation/match/:id', (req, res) => {
  const match = db.matchResults.find((item) => item.id === req.params.id);
  if (!match) return res.status(404).json({ error: 'Match result not found' });
  return res.json(match);
});
router.patch('/reconciliation/match/:id/confirm', (req, res) => {
  const match = db.matchResults.find((item) => item.id === req.params.id);
  if (!match) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...match };
  match.status = 'Matched';
  match.manualOverride = true;
  match.confirmedBy = req.headers['x-user-id'] || 'system';
  match.confirmedAt = new Date().toISOString();
  match.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_MATCH_OVERRIDE', 'MatchResult', match.id, before, match, {
    reconciliationRunId: match.runId,
    clientId: req.body.clientId || null,
    clientYearId: req.body.clientYearId || null
  });
  return res.json(match);
});
router.patch('/reconciliation/match/:id/reject', (req, res) => {
  const match = db.matchResults.find((item) => item.id === req.params.id);
  if (!match) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...match };
  match.status = 'Needs Review';
  match.manualOverride = true;
  match.rejectedBy = req.headers['x-user-id'] || 'system';
  match.rejectedAt = new Date().toISOString();
  match.rejectionReason = req.body.reason || 'Rejected by reviewer';
  match.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_MATCH_REJECT', 'MatchResult', match.id, before, match, {
    reconciliationRunId: match.runId
  });
  return res.json(match);
});
router.post('/reconciliation/manual-match', (req, res) => {
  const m = createEntity({
    ...req.body,
    matchType: req.body.matchType || 'Manual',
    matchingType: 'Manual match',
    status: 'Matched',
    confidence: 100,
    finalScore: 100,
    explanation: req.body.explanation || 'Manual override',
    matchReasonCodes: ['MANUAL_OVERRIDE'],
    trace: 'Manual override'
  });
  db.matchResults.push(m);
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_MATCH', 'MatchResult', m.id, null, m, {
    reconciliationRunId: m.runId || null
  });
  res.status(201).json(m);
});
router.post('/reconciliation/manual-unmatch', (req, res) => {
  const x = db.matchResults.find((m) => m.id === req.body.matchResultId);
  if (!x) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...x };
  x.status = 'Needs Review';
  x.matchingType = 'Manual unmatch';
  x.manualOverride = true;
  x.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_UNMATCH', 'MatchResult', x.id, before, x, {
    reconciliationRunId: x.runId || null
  });
  return res.json(x);
});

router.get('/gaps', (req, res) => {
  let rows = [...db.mismatches];
  if (req.query.runId) rows = rows.filter((r) => String(r.runId || '') === String(req.query.runId));
  if (req.query.risk) rows = rows.filter((r) => String(r.riskLevel || '') === String(req.query.risk));
  if (req.query.type) rows = rows.filter((r) => String(r.type || r.gapType || '') === String(req.query.type));
  if (req.query.status) rows = rows.filter((r) => String(r.workflowStatus || r.status || '') === String(req.query.status));
  if (req.query.owner) rows = rows.filter((r) => String(r.assignedTo || '').toLowerCase().includes(String(req.query.owner).toLowerCase()));
  if (req.query.priority) rows = rows.filter((r) => String(r.priority || '') === String(req.query.priority));
  if (req.query.section) rows = rows.filter((r) => String(r.sectionGroup || '').toLowerCase().includes(String(req.query.section).toLowerCase()));
  if (req.query.deductor) rows = rows.filter((r) => String(r.deductorGroup || '').toLowerCase().includes(String(req.query.deductor).toLowerCase()));
  if (req.query.minImpact) rows = rows.filter((r) => Number(r.financialImpact || 0) >= Number(req.query.minImpact || 0));
  if (req.query.maxImpact) rows = rows.filter((r) => Number(r.financialImpact || 0) <= Number(req.query.maxImpact || Number.MAX_SAFE_INTEGER));
  res.json(rows);
});
router.patch('/gaps/:id/review', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  const before = { ...m };
  m.workflowStatus = 'In Review';
  m.status = 'In Review';
  m.reviewed = true;
  m.reviewedBy = req.headers['x-user-id'] || 'system';
  m.reviewedAt = new Date().toISOString();
  m.reviewerComments = [...(m.reviewerComments || []), req.body.comment || 'Marked as In Review'];
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/:id/ignore', (req, res) => {
  if (!req.body.reason) return res.status(400).json({ error: 'Ignore reason required' });
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  const before = { ...m };
  m.ignored = true;
  m.ignoreReason = req.body.reason;
  m.workflowStatus = 'Ignored';
  m.status = 'Ignored';
  m.reviewedBy = req.headers['x-user-id'] || 'system';
  m.reviewedAt = new Date().toISOString();
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/:id/resolve', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  if (!req.body.reason) return res.status(400).json({ error: 'Resolution reason required' });
  const before = { ...m };
  m.workflowStatus = 'Resolved';
  m.status = 'Resolved';
  m.resolutionReason = req.body.reason;
  m.reviewed = true;
  m.reviewedBy = req.headers['x-user-id'] || 'system';
  m.reviewedAt = new Date().toISOString();
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/:id/assign', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  const before = { ...m };
  m.assignedTo = req.body.assignedTo || null;
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.post('/gaps/:id/comment', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  if (!String(req.body.comment || '').trim()) return res.status(400).json({ error: 'Comment is required' });
  const before = { ...m };
  m.reviewerComments = [...(m.reviewerComments || []), String(req.body.comment).trim()];
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'REVIEWER_COMMENT_ADDED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/bulk', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  if (!ids.length) return res.status(400).json({ error: 'ids are required' });
  const action = String(req.body.action || '');
  const updated = [];
  ids.forEach((id) => {
    const gap = db.mismatches.find((x) => x.id === id);
    if (!gap) return;
    const before = { ...gap };
    if (action === 'assign') {
      gap.assignedTo = req.body.assignedTo || null;
    } else if (action === 'resolve') {
      gap.workflowStatus = 'Resolved';
      gap.status = 'Resolved';
      gap.resolutionReason = req.body.reason || 'Bulk resolved';
      gap.reviewed = true;
    } else if (action === 'ignore') {
      gap.workflowStatus = 'Ignored';
      gap.status = 'Ignored';
      gap.ignoreReason = req.body.reason || 'Bulk ignored';
      gap.ignored = true;
    } else if (action === 'review') {
      gap.workflowStatus = 'In Review';
      gap.status = 'In Review';
      gap.reviewed = true;
    }
    gap.reviewedBy = req.headers['x-user-id'] || 'system';
    gap.reviewedAt = new Date().toISOString();
    gap.updatedAt = new Date().toISOString();
    updated.push(gap);
    pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', gap.id, before, gap, {
      reconciliationRunId: gap.runId || null
    });
  });
  return res.json({ updatedCount: updated.length, rows: updated });
});
router.post('/gaps/export', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  const rows = ids.length ? db.mismatches.filter((item) => ids.includes(item.id)) : db.mismatches;
  const csv = [
    'Gap ID,Run ID,Gap Type,Root Cause,Risk,Priority,Financial Impact,TDS Impact,Status,Owner',
    ...rows.map((row) => [
      row.id,
      row.runId || '',
      row.gapType || row.type || '',
      row.rootCause || '',
      row.riskLevel || '',
      row.priority || '',
      row.financialImpact || 0,
      row.tdsImpact || 0,
      row.workflowStatus || row.status || '',
      row.assignedTo || ''
    ].map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="gaps_export.csv"');
  return res.send(Buffer.from(csv, 'utf8'));
});

router.get('/client-room/:clientId', (req, res) => {
  const client = db.clients.find((c) => c.id === req.params.clientId);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  res.json({
    client,
    pendingDocuments: db.uploadedDocuments.filter((d) => d.clientId === client.id && !d.archived),
    queries: db.clientQueries.filter((q) => q.clientId === client.id),
    years: db.clientYears.filter((y) => y.clientId === client.id)
  });
});
router.post('/client-room/query', (req, res) => {
  const q = createEntity({ ...req.body, status: req.body.status || 'Open', replies: req.body.replies || [] });
  db.clientQueries.push(q);
  db.notifications.push(createEntity({
    userId: req.body.assignedTo || 'manager',
    title: 'New Client Query',
    message: `Client query raised for client ${req.body.clientId}`,
    read: false
  }));
  res.status(201).json(q);
});
router.patch('/client-room/query/:id/reply', (req, res) => {
  const q = db.clientQueries.find((x) => x.id === req.params.id);
  if (!q) return res.status(404).json({ error: 'Query not found' });
  q.replies = [...(q.replies || []), req.body.reply];
  if (req.body.status) q.status = req.body.status;
  q.updatedAt = new Date().toISOString();
  return res.json(q);
});
router.get('/client-room/queries', (_req, res) => res.json(db.clientQueries));

router.get('/documents', (_req, res) => res.json(db.uploadedDocuments));
router.patch('/documents/:id/archive', (req, res) => {
  const d = db.uploadedDocuments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: 'Document not found' });
  d.archived = true;
  d.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'], 'ARCHIVE_DOCUMENT', 'UploadedDocument', d.id, null, d);
  return res.json(d);
});
router.patch('/documents/:id/link-mismatch', (req, res) => {
  const d = db.uploadedDocuments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: 'Document not found' });
  d.linkedMismatchId = req.body.linkedMismatchId;
  d.updatedAt = new Date().toISOString();
  return res.json(d);
});
router.post('/documents/:id/tags', (req, res) => {
  const tag = createEntity({ documentId: req.params.id, tag: req.body.tag });
  db.documentTags.push(tag);
  return res.status(201).json(tag);
});
router.get('/documents/:id/tags', (req, res) => res.json(db.documentTags.filter((t) => t.documentId === req.params.id)));

router.get('/users', (_req, res) => res.json(db.users));
router.post('/users', (req, res) => {
  const user = createEntity(req.body);
  db.users.push(user);
  return res.status(201).json(user);
});
router.patch('/users/:id', (req, res) => {
  const user = db.users.find((x) => x.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  Object.assign(user, req.body, { updatedAt: new Date().toISOString() });
  return res.json(user);
});

router.get('/notifications', (_req, res) => res.json(db.notifications));
router.patch('/notifications/:id/read', (req, res) => {
  const n = db.notifications.find((x) => x.id === req.params.id);
  if (!n) return res.status(404).json({ error: 'Notification not found' });
  n.read = true;
  n.updatedAt = new Date().toISOString();
  return res.json(n);
});
