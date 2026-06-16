import { Pool } from 'pg';
import { db, createEntity, flushDbToDatabase, now, pushAudit } from '../store/db.js';

const DEFAULT_UPSTREAM_BASE_URL = 'http://127.0.0.1:8116/api/compliance/tds';
const DEFAULT_TIMEOUT_MS = 300_000;
const SECTION_MAP_STORE_KEY = 'tdsReceivablesSectionMaps';
const FINAL_ROWS_STORE_KEY = 'tdsReceivablesFinalRows';
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const RECEIVABLES_CACHE_TTL_MS = 10 * 60 * 1000;
const receivableTransactionsCache = new Map();

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  'accept-encoding'
]);

const FORWARDED_RESPONSE_HEADERS = new Set([
  'content-type',
  'content-disposition',
  'cache-control'
]);

function normalizeBaseUrl(rawValue) {
  const raw = String(rawValue || '').trim().replace(/\/+$/, '');
  if (!raw) return DEFAULT_UPSTREAM_BASE_URL;
  if (raw.endsWith('/api/compliance/tds')) return raw;
  if (raw.endsWith('/compliance/tds')) return raw;
  if (raw.endsWith('/api')) return `${raw}/compliance/tds`;
  return `${raw}/api/compliance/tds`;
}

function getUpstreamBaseUrl() {
  return normalizeBaseUrl(
    process.env.COMPLIANCE_26AS_TDS_RECEIVABLES_BASE_URL
      || process.env.PLATFORM_API_BASE_URL
      || process.env.EDOX_API_BASE_URL
      || process.env.VITE_EDOX_API_BASE_URL
      || process.env.VITE_API_BASE_URL
      || DEFAULT_UPSTREAM_BASE_URL
  );
}

function getTimeoutMs() {
  const configured = Number(process.env.COMPLIANCE_26AS_TDS_RECEIVABLES_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_TIMEOUT_MS;
}

function appendQueryValue(url, key, value) {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((entry) => appendQueryValue(url, key, entry));
    return;
  }
  if (typeof value === 'object') {
    url.searchParams.append(key, JSON.stringify(value));
    return;
  }
  url.searchParams.append(key, String(value));
}

function buildUpstreamUrl(pathname, query = {}, queryOverrides = {}) {
  const base = getUpstreamBaseUrl();
  const url = new URL(`${base}/${String(pathname || '').replace(/^\/+/, '')}`);
  Object.entries({ ...query, ...queryOverrides }).forEach(([key, value]) => appendQueryValue(url, key, value));
  return url;
}

function buildForwardHeaders(req, hasJsonBody) {
  const headers = {};
  Object.entries(req.headers || {}).forEach(([key, value]) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) return;
    if (value === undefined || value === null) return;
    headers[key] = Array.isArray(value) ? value.join(',') : String(value);
  });
  if (hasJsonBody) {
    headers['content-type'] = 'application/json';
  }
  headers['x-26as-submodule'] = 'tds-receivables';
  return headers;
}

async function fetchUpstream(req, pathname, { method = 'GET', body, queryOverrides = {}, timeoutMs } = {}) {
  const controller = new AbortController();
  const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : getTimeoutMs();
  const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);
  const hasJsonBody = body !== undefined;
  try {
    return await fetch(buildUpstreamUrl(pathname, req.query, queryOverrides), {
      method,
      headers: buildForwardHeaders(req, hasJsonBody),
      body: hasJsonBody ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function parseJsonOrText(response) {
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const text = await response.text();
  if (!text) return {};
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      return { detail: text };
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text };
  }
}

function collectResponseHeaders(response) {
  const headers = {};
  response.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (!FORWARDED_RESPONSE_HEADERS.has(lower)) return;
    headers[key] = lower === 'content-disposition'
      ? String(value).replace(/tds_accounted/gi, 'tds_receivables')
      : value;
  });
  return headers;
}

function ensureSectionMapStore() {
  if (!Array.isArray(db[SECTION_MAP_STORE_KEY])) db[SECTION_MAP_STORE_KEY] = [];
  return db[SECTION_MAP_STORE_KEY];
}

function ensureFinalRowsStore() {
  if (!Array.isArray(db[FINAL_ROWS_STORE_KEY])) db[FINAL_ROWS_STORE_KEY] = [];
  return db[FINAL_ROWS_STORE_KEY];
}

function normalizeText(value) {
  return String(value ?? '').trim();
}

function normalizeLookupKey(value) {
  return normalizeText(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function pickRowValue(row = {}, keys = []) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== undefined && value !== null && normalizeText(value) !== '') return value;
  }
  const lookup = new Map(
    Object.entries(row || {}).map(([key, value]) => [normalizeLookupKey(key), value])
  );
  for (const key of keys) {
    const normalizedKey = normalizeLookupKey(key);
    if (!normalizedKey || !lookup.has(normalizedKey)) continue;
    const value = lookup.get(normalizedKey);
    if (value !== undefined && value !== null && normalizeText(value) !== '') return value;
  }
  return '';
}

function normalizeAmount(value) {
  const parsed = Number(String(value ?? '').replace(/\b(?:rs\.?|inr)\b/gi, '').replace(/[,\u20b9]/g, '').trim());
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
}

function normalizeTan(value) {
  const text = normalizeText(value).toUpperCase();
  return TAN_RE.test(text) ? text : '';
}

function normalizeFinancialYear(value) {
  const text = normalizeText(value)
    .toUpperCase()
    .replace(/^F\.?\s*Y\.?\s*:?/, '')
    .replace(/\s+/g, '');
  const fullMatch = text.match(/(20\d{2})[-/:](20\d{2})/);
  if (fullMatch) return `${fullMatch[1]}-${fullMatch[2].slice(-2)}`;
  const shortMatch = text.match(/(20\d{2})[-/:](\d{2})/);
  if (shortMatch) return `${shortMatch[1]}-${shortMatch[2]}`;
  return '';
}

function parseDateOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const text = normalizeText(value);
  if (!text || text === '-') return null;
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const parsed = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmy) {
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    const parsed = new Date(year, Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toIsoDate(value) {
  const parsed = parseDateOnly(value);
  if (!parsed) return normalizeText(value);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

function financialYearFromDate(value) {
  const parsed = parseDateOnly(value);
  if (!parsed) return '';
  const year = parsed.getFullYear();
  const start = parsed.getMonth() + 1 >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

function assessmentYearFromFinancialYear(financialYear) {
  const start = Number(String(financialYear || '').split('-')[0]);
  if (!Number.isFinite(start)) return '';
  const ayStart = start + 1;
  return `${ayStart}-${String((ayStart + 1) % 100).padStart(2, '0')}`;
}

function receivableFinancialYear(row = {}) {
  return financialYearFromDate(receivableAccountingDate(row)) || normalizeFinancialYear(pickRowValue(row, [
    'financial_year',
    'financialYear',
    'Financial Year',
    'FINANCIAL YEAR',
    'tax_year',
    'taxYear'
  ]));
}

function buildTan26ASLookup(form26asRows = []) {
  const map = new Map();
  form26asRows.forEach((row) => {
    const tan = normalizeTan(row?.tan || row?.party_tan || row?.tan_of_deductor || row?.tan_of_collector);
    if (!tan || map.has(tan)) return;
    const name = normalizeText(
      row?.deductor_name
        || row?.collector_name
        || row?.deductorName
        || row?.collectorName
        || row?.name_of_deductor
        || row?.name_of_collector
        || row?.party_name
        || row?.name
    );
    const pan = normalizeText(row?.pan || row?.party_pan).toUpperCase();
    if ((name && name !== '-') || pan) map.set(tan, { name: name && name !== '-' ? name : '', pan });
  });
  return map;
}

function receivableMatchesReconScope(
  row = {},
  { clientId = '', entityId = '', financialYear = '' } = {},
  { assumeScopedByQuery = false } = {}
) {
  const scopedIds = new Set([clientId, entityId].map(normalizeText).filter(Boolean));
  if (scopedIds.size) {
    const rowIds = [
      row.company_id,
      row.entity_id,
      row.clientId,
      row.client_id
    ].map(normalizeText).filter(Boolean);
    if (rowIds.length) {
      if (!rowIds.some((id) => scopedIds.has(id))) return false;
    } else if (!assumeScopedByQuery) {
      return false;
    }
  }

  const requestedFinancialYear = normalizeFinancialYear(financialYear);
  if (!requestedFinancialYear) return true;
  const rowFinancialYear = receivableFinancialYear(row);
  if (!rowFinancialYear && assumeScopedByQuery) return true;
  return rowFinancialYear === requestedFinancialYear;
}

function receivableAccountedAmount(row = {}) {
  return normalizeAmount(
    pickRowValue(row, [
      'tds_accounted',
      'tds_tcs_accounted',
      'tdsTcsAccounted',
      'TDS/TCS Accounted',
      'TDS/TCS ACCOUNTED',
      'tds/tcs accounted',
      'tds_deducted',
      'tdsDeducted',
      'TDS Deducted',
      'tds_amount',
      'tdsAmount',
      'tax_deducted',
      'taxDeducted',
      'deducted_amount',
      'deductedAmount',
      'amountOfTaxDeducted',
      'total_tds_deducted',
      'totalTdsDeducted',
      'Books Tax',
      'books_tax'
    ])
  );
}

function receivableTaxableAmount(row = {}) {
  return normalizeAmount(
    pickRowValue(row, [
      'taxable_value',
      'taxableValue',
      'Taxable Value',
      'TAXABLE VALUE',
      'transaction_section_taxable_value',
      'mapped_taxable_value',
      'taxable_amount',
      'taxableAmount',
      'taxable',
      'transaction_amount',
      'transactionAmount',
      'Books Taxable',
      'books_taxable',
      'amount_paid_or_credited',
      'amountPaidCredited'
    ])
  );
}

function receivableAccountingDate(row = {}) {
  return pickRowValue(row, [
    'accounting_date',
    'accountingDate',
    'Accounting Date',
    'ACCOUNTING DATE',
    'transaction_date',
    'transactionDate',
    'Transaction Date',
    'voucher_date',
    'Voucher Date',
    'date',
    'Date'
  ]);
}

function receivablePartyTan(row = {}) {
  return normalizeTan(pickRowValue(row, [
    'party_tan',
    'partyTan',
    'Party TAN',
    'PARTY TAN',
    'tan',
    'TAN',
    'tan_of_deductor',
    'tan_of_collector',
    'party_pan',
    'partyPan',
    'pan',
    'PAN'
  ]));
}

function receivablePartyName(row = {}, form26asMatch = null) {
  return form26asMatch?.name
    || normalizeText(pickRowValue(row, [
      'party_name',
      'partyName',
      'Party Name',
      'PARTY NAME',
      'deductee_name',
      'deducteeName',
      'vendor_name',
      'vendorName',
      'customer_name',
      'customerName',
      'name',
      'Name'
    ]))
    || '-';
}

function receivablePartyPan(row = {}, form26asMatch = null) {
  return normalizeText(pickRowValue(row, [
    'party_pan',
    'partyPan',
    'Party PAN',
    'PARTY PAN',
    'pan',
    'PAN'
  ])).toUpperCase() || form26asMatch?.pan || '';
}

function receivableLedgerNames(row = {}) {
  const rawValues = [
    pickRowValue(row, [
      'transaction_section_ledger_name',
      'transactionSectionLedgerName',
      'ledger_transaction_ledger_name',
      'ledgerTransactionLedgerName'
    ]),
    pickRowValue(row, [
      'nature_of_transaction_ledger_name',
      'natureOfTransactionLedgerName',
      'Nature / Ledger Name',
      'NATURE / LEDGER NAME',
      'mapped_nature_of_expense',
      'nature_of_expense',
      'expense_ledger_name',
      'expenseLedgerName',
      'sales_ledger_name',
      'income_ledger_name',
      'against_ledger',
      'againstLedger',
      'Against Ledger',
      'expense_tag'
    ])
  ];
  const seen = new Set();
  const names = [];
  rawValues.forEach((value) => {
    normalizeText(value)
      .split(',')
      .map((entry) => normalizeText(entry))
      .filter(Boolean)
      .forEach((entry) => {
        const key = normalizeLookupKey(entry);
        if (!key || seen.has(key)) return;
        seen.add(key);
        names.push(entry);
      });
  });
  return names;
}

function normalizeSectionValue(value) {
  const raw = normalizeText(value);
  if (!raw || raw === '-') return '';
  const firstToken = raw.split(/\s[-–—]\s/)[0] || raw;
  return firstToken.trim().toUpperCase().replace(/\s+/g, '').replace(/[()]/g, '');
}

function buildReceivableSectionLookup(sectionRows = []) {
  const byBranchLedger = new Map();
  const byLedger = new Map();
  const priorityByKey = new Map();

  const assign = (target, key, section, priority) => {
    if (!key || !section) return;
    const currentPriority = priorityByKey.get(key) ?? -1;
    if (target.has(key) && currentPriority > priority) return;
    target.set(key, section);
    priorityByKey.set(key, priority);
  };

  (Array.isArray(sectionRows) ? sectionRows : []).forEach((row) => {
    const section = normalizeSectionValue(pickRowValue(row, [
      'section',
      'manual_section',
      'section_no',
      'sectionNo',
      'section number',
      'section_number',
      'section_code',
      'Section',
      'Section No',
      'tds_section',
      'tds_section_code',
      'tds_tcs_section',
      'applicable_section',
      'applicability_rule_section_no',
      'rule_section_no',
      'tds_rule_section_no',
      'applicable_rule_section_no',
      'mapped_section'
    ]));
    if (!section) return;
    const priority = normalizeText(pickRowValue(row, ['mapping_update', 'section_map_status', 'status'])).toLowerCase() === 'manual' ? 2 : 1;
    const branch = pickRowValue(row, ['branch', 'Branch', 'branch_name', 'Branch Name']);
    const ledgerNames = [
      pickRowValue(row, ['ledger_name', 'ledgerName', 'Ledger Name', 'books_ledger_name', 'Books Ledger Name']),
      pickRowValue(row, ['nature_of_transaction_ledger_name', 'Nature / Ledger Name'])
    ];
    ledgerNames.forEach((rawLedgerName) => {
      normalizeText(rawLedgerName)
        .split(',')
        .map((entry) => normalizeText(entry))
        .filter(Boolean)
        .forEach((ledgerName) => {
          const ledgerKey = normalizeLookupKey(ledgerName);
          if (!ledgerKey) return;
          const branchKey = `${normalizeLookupKey(branch)}||${ledgerKey}`;
          assign(byBranchLedger, branchKey, section, priority);
          assign(byLedger, ledgerKey, section, priority);
        });
    });
  });

  return { byBranchLedger, byLedger };
}

function lookupReceivableSection(row = {}, sectionLookup = { byBranchLedger: new Map(), byLedger: new Map() }) {
  const direct = normalizeSectionValue(pickRowValue(row, [
    'section_map',
    'sectionMap',
    'Section Map',
    'SECTION MAP',
    'manual_section',
    'section',
    'section_code',
    'sectionNo',
    'section_no',
    'section_number',
    'mapped_section',
    'applicable_section',
    'applicability_rule_section_no',
    'rule_section_no',
    'tds_rule_section_no',
    'applicable_rule_section_no',
    'tds_section',
    'tds_section_code',
    'tds_tcs_section'
  ]));
  if (direct) return direct;

  const branchKey = normalizeLookupKey(pickRowValue(row, ['branch', 'Branch']));
  for (const ledgerName of receivableLedgerNames(row)) {
    const ledgerKey = normalizeLookupKey(ledgerName);
    if (!ledgerKey) continue;
    const scopedKey = `${branchKey}||${ledgerKey}`;
    if (sectionLookup.byBranchLedger?.has(scopedKey)) return sectionLookup.byBranchLedger.get(scopedKey);
    if (sectionLookup.byLedger?.has(ledgerKey)) return sectionLookup.byLedger.get(ledgerKey);
  }
  return '';
}

function normalizeReceivableBooksSource(value) {
  const text = normalizeText(value).toLowerCase().replace(/[_\s]+/g, '-');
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

function receivableBooksSourceLabel(value) {
  const source = normalizeReceivableBooksSource(value);
  if (source === 'edox_connector') return 'Edox Connector';
  if (source === 'edox_books') return 'Edox Books';
  if (source === 'tally_ledger') return 'Tally-Ledger';
  if (source === 'tally_transaction') return 'Tally-Transaction';
  if (source === 'zoho_ledger') return 'Zoho-Ledger';
  if (source === 'zoho_transaction') return 'Zoho-Transaction';
  if (source === 'tally') return 'Tally';
  if (source === 'zoho') return 'Zoho';
  return normalizeText(value);
}

function receivableRowBooksSource(row = {}) {
  return normalizeText(pickRowValue(row, [
    'books_source',
    'booksSource',
    'data_source',
    'dataSource',
    'source',
    'Source',
    'SOURCE',
    'transaction_section_source',
    'transactionSectionSource',
    'ledger_transaction_source',
    'ledgerTransactionSource',
    'Data Source',
    'data source'
  ]));
}

function receivableMatchesBooksSource(row = {}, booksSource = '') {
  const source = normalizeReceivableBooksSource(booksSource);
  if (!source) return true;
  const rowSource = normalizeReceivableBooksSource(receivableRowBooksSource(row));
  if (!rowSource) return false;
  if (rowSource === source) return true;
  if (source.startsWith('tally_') && rowSource === 'tally') return true;
  if (source.startsWith('zoho_') && rowSource === 'zoho') return true;
  if (source === 'tally' && rowSource.startsWith('tally_')) return true;
  if (source === 'zoho' && rowSource.startsWith('zoho_')) return true;
  return false;
}

function normalizeCompanyId(req) {
  return normalizeText(
    req?.body?.company_id
      || req?.body?.entity_id
      || req?.query?.company_id
      || req?.query?.entity_id
      || ''
  );
}

function getActorId(req) {
  return normalizeText(
    req?.user?.id
      || req?.headers?.['x-user-id']
      || req?.headers?.['x-actor-id']
      || 'system'
  );
}

function buildRecordKey(row) {
  const explicit = normalizeText(pickRowValue(row, [
    'record_key',
    'receivable_record_key',
    'voucher_key',
    'edox_id',
    'edoxId',
    'EDOX ID',
    'Edox ID'
  ]));
  if (explicit) return explicit.startsWith('RCV|') ? explicit : `RCV|${explicit}`;
  const stableParts = [
    pickRowValue(row, ['branch', 'Branch']),
    receivableAccountingDate(row),
    pickRowValue(row, ['voucher_type', 'voucherType', 'Voucher Type', 'VOUCHER TYPE']),
    pickRowValue(row, ['voucher_no', 'voucherNo', 'Voucher Number', 'VOUCHER NUMBER']),
    pickRowValue(row, ['ref_type', 'refType', 'Reference Type', 'REFERENCE TYPE']),
    pickRowValue(row, ['ref_no', 'refNo', 'Reference Number', 'REFERENCE NUMBER']),
    pickRowValue(row, ['party_name', 'partyName', 'Party Name', 'PARTY NAME']),
    pickRowValue(row, ['party_tan', 'partyTan', 'Party TAN', 'PARTY TAN', 'party_pan', 'partyPan', 'Party PAN', 'PARTY PAN']),
    pickRowValue(row, ['tds_ledger_name', 'tdsLedgerName', 'TDS/TCS Ledger Name'])
  ].map(normalizeText);
  return stableParts.some(Boolean) ? `RCV|${stableParts.join('|')}` : '';
}

function normalizeSectionStatus(value) {
  return normalizeText(value).toLowerCase() === 'manual' ? 'Manual' : 'Auto';
}

function makeSectionMapPayload(row, companyId, recordKey) {
  return {
    company_id: companyId,
    entity_id: companyId,
    record_key: recordKey,
    edox_id: normalizeText(pickRowValue(row, ['edox_id', 'edoxId', 'EDOX ID', 'Edox ID'])),
    branch: normalizeText(pickRowValue(row, ['branch', 'Branch'])),
    accounting_date: normalizeText(receivableAccountingDate(row)),
    voucher_type: normalizeText(pickRowValue(row, ['voucher_type', 'voucherType', 'Voucher Type'])),
    voucher_no: normalizeText(pickRowValue(row, ['voucher_no', 'voucherNo', 'Voucher Number'])),
    ref_type: normalizeText(pickRowValue(row, ['ref_type', 'refType', 'Reference Type'])),
    ref_no: normalizeText(pickRowValue(row, ['ref_no', 'refNo', 'Reference Number'])),
    party_name: normalizeText(pickRowValue(row, ['party_name', 'partyName', 'Party Name', 'PARTY NAME'])),
    party_tan: normalizeText(pickRowValue(row, ['party_tan', 'partyTan', 'Party TAN', 'PARTY TAN', 'party_pan', 'partyPan', 'Party PAN'])),
    tds_ledger_name: normalizeText(pickRowValue(row, ['tds_ledger_name', 'tdsLedgerName', 'TDS/TCS Ledger Name'])),
    source: receivableRowBooksSource(row),
    books_source: receivableRowBooksSource(row),
    data_source: receivableRowBooksSource(row),
    transaction_section_source: normalizeText(pickRowValue(row, ['transaction_section_source', 'transactionSectionSource'])),
    ledger_transaction_source: normalizeText(pickRowValue(row, ['ledger_transaction_source', 'ledgerTransactionSource'])),
    taxable_value: receivableTaxableAmount(row),
    tds_accounted: receivableAccountedAmount(row),
    section_map: normalizeSectionValue(pickRowValue(row, [
      'section_map',
      'sectionMap',
      'Section Map',
      'SECTION MAP',
      'manual_section',
      'section',
      'section_code',
      'section_no',
      'sectionNo',
      'section_number',
      'mapped_section',
      'applicable_section',
      'applicability_rule_section_no',
      'rule_section_no',
      'tds_rule_section_no',
      'applicable_rule_section_no',
      'tds_section',
      'tds_section_code',
      'tds_tcs_section'
    ])),
    section_map_status: normalizeSectionStatus(pickRowValue(row, ['section_map_status', 'status']) || 'Manual'),
    remarks: normalizeText(pickRowValue(row, ['remarks', 'Remarks'])),
    financial_year: normalizeText(pickRowValue(row, ['financial_year', 'financialYear', 'Financial Year'])),
    month_bucket: normalizeText(pickRowValue(row, ['month_bucket', 'monthBucket'])),
    month_label: normalizeText(pickRowValue(row, ['month_label', 'monthLabel'])),
    source_module: '26as_tds_receivables'
  };
}

function getSectionMapRowsForCompany(companyId) {
  migrateIsolatedSectionMapsToSelectedCompany(companyId);
  const store = ensureSectionMapStore();
  return store
    .filter((row) => normalizeText(row.company_id || row.entity_id) === companyId)
    .sort((a, b) => normalizeText(a.updatedAt || a.createdAt).localeCompare(normalizeText(b.updatedAt || b.createdAt)));
}

function migrateIsolatedSectionMapsToSelectedCompany(companyId) {
  const normalizedCompanyId = normalizeText(companyId);
  const numericCompanyId = Number(normalizedCompanyId);
  if (!Number.isFinite(numericCompanyId) || numericCompanyId <= 0 || numericCompanyId >= 260000000) return false;

  const isolatedCompanyId = buildIsolatedTdsCompanyId(numericCompanyId);
  const store = ensureSectionMapStore();
  const isolatedRows = store.filter((row) => normalizeText(row.company_id || row.entity_id) === isolatedCompanyId);
  if (!isolatedRows.length) return false;

  let changed = false;
  isolatedRows.forEach((row) => {
    const recordKey = normalizeText(row.record_key);
    const existingIndex = store.findIndex((entry) => (
      normalizeText(entry.company_id || entry.entity_id) === normalizedCompanyId
      && normalizeText(entry.record_key) === recordKey
    ));
    if (existingIndex < 0) {
      store.push({
        ...row,
        id: row.id,
        company_id: normalizedCompanyId,
        entity_id: normalizedCompanyId,
        updatedAt: now()
      });
      changed = true;
    }
  });

  db[SECTION_MAP_STORE_KEY] = store.filter((row) => normalizeText(row.company_id || row.entity_id) !== isolatedCompanyId);
  changed = true;
  void flushDbToDatabase(false);
  return changed;
}

function cleanQuery(query = {}) {
  return Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
  );
}

function getPayloadRows(payload = {}) {
  return extractReceivableRows(payload);
}

function cacheScopeValue(value) {
  return normalizeText(value).toLowerCase();
}

function cacheFinancialYearFromQuery(query = {}) {
  return normalizeFinancialYear(query.financial_year || query.tax_year || query.fy || '');
}

function cacheCompanyIdFromQuery(query = {}) {
  return normalizeText(query.company_id || query.entity_id || query.client_id || '');
}

function addUniqueText(target, value) {
  const text = normalizeText(value);
  if (text && !target.includes(text)) target.push(text);
}

function stableNumericScopeId(seed) {
  let hash = 0;
  const text = String(seed || '');
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function buildIsolatedTdsCompanyId(entityId, clientId = '') {
  const parsedEntityId = Number(entityId || 0);
  if (Number.isFinite(parsedEntityId) && parsedEntityId > 0) {
    return String(260000000 + parsedEntityId);
  }
  const seed = clientId || '26as-default';
  return String(260000000 + (stableNumericScopeId(seed) % 100000000));
}

function resolveReceivableCompanyIds({ clientId = '', entityId = '', req } = {}) {
  const candidates = [];
  [
    entityId,
    req?.query?.entity_id,
    req?.query?.company_id,
    req?.query?.client_id,
    clientId
  ].forEach((value) => addUniqueText(candidates, value));

  const directIds = new Set(candidates);
  const matchedClients = (Array.isArray(db.clients) ? db.clients : []).filter((client) => (
    directIds.has(normalizeText(client.id))
    || directIds.has(normalizeText(client.externalEntityId))
  ));

  matchedClients.forEach((client) => {
    addUniqueText(candidates, client.id);
    addUniqueText(candidates, client.externalEntityId);
    if (client.externalEntityId) addUniqueText(candidates, buildIsolatedTdsCompanyId(client.externalEntityId, client.id));
  });

  [...candidates].forEach((value) => {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0 && parsed < 260000000) {
      addUniqueText(candidates, buildIsolatedTdsCompanyId(parsed, clientId));
    }
  });

  if (!candidates.some((value) => Number(value) >= 260000000)) {
    addUniqueText(candidates, buildIsolatedTdsCompanyId(entityId || req?.query?.entity_id, clientId));
  }

  return candidates;
}

function payloadFilters(payload = {}) {
  return payload?.filters || payload?.data?.filters || payload?.meta?.filters || {};
}

function cacheFinancialYearFromRows(rows = []) {
  for (const row of rows) {
    const financialYear = receivableFinancialYear(row);
    if (financialYear) return financialYear;
  }
  return '';
}

function cacheFinancialYearFromPayload(payload = {}, rows = []) {
  const filters = payloadFilters(payload);
  return normalizeFinancialYear(
    filters.financial_year
      || filters.tax_year
      || payload.financial_year
      || payload.tax_year
      || payload?.data?.financial_year
      || payload?.data?.tax_year
      || ''
  ) || cacheFinancialYearFromRows(rows);
}

function cacheCompanyIdFromPayload(payload = {}) {
  const filters = payloadFilters(payload);
  return normalizeText(
    filters.company_id
      || filters.entity_id
      || filters.client_id
      || payload.company_id
      || payload.entity_id
      || payload.client_id
      || payload?.data?.company_id
      || payload?.data?.entity_id
      || payload?.data?.client_id
      || ''
  );
}

function cacheBooksSourceFromPayload(payload = {}) {
  const filters = payloadFilters(payload);
  return normalizeReceivableBooksSource(
    filters.books_source
      || filters.booksSource
      || payload.books_source
      || payload.booksSource
      || payload?.data?.books_source
      || payload?.data?.booksSource
      || ''
  );
}

function receivableRowCacheKey(row = {}) {
  const explicit = buildRecordKey(row);
  if (explicit) return explicit;
  const fallbackParts = [
    receivableAccountingDate(row),
    receivablePartyTan(row),
    pickRowValue(row, ['party_name', 'partyName', 'Party Name', 'PARTY NAME']),
    pickRowValue(row, ['section_map', 'sectionMap', 'Section Map', 'SECTION MAP', 'section', 'section_code']),
    receivableRowBooksSource(row),
    receivableTaxableAmount(row),
    receivableAccountedAmount(row)
  ].map(normalizeText);
  const fallback = fallbackParts.join('|');
  if (fallbackParts.some(Boolean)) return fallback;
  try {
    return JSON.stringify(row);
  } catch {
    return '';
  }
}

function dedupeReceivableRows(rows = []) {
  const seen = new Set();
  const deduped = [];
  rows.forEach((row, index) => {
    const key = receivableRowCacheKey(row) || `row-${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    deduped.push(row);
  });
  return deduped;
}

function materializeCachedReceivableRows(rows = [], {
  companyId = '',
  financialYear = '',
  booksSource = ''
} = {}) {
  const normalizedCompanyId = normalizeText(companyId);
  const normalizedFinancialYear = normalizeFinancialYear(financialYear);
  const normalizedBooksSource = normalizeReceivableBooksSource(booksSource);
  return rows.map((sourceRow = {}) => {
    const { source_company_id: _sourceCompanyId, sourceCompanyId: _sourceCompanyIdCamel, ...row } = sourceRow;
    const rowFinancialYear = receivableFinancialYear(row) || normalizedFinancialYear;
    const rowBooksSource = receivableRowBooksSource(row) || receivableBooksSourceLabel(normalizedBooksSource);
    const resolvedCompanyId = normalizedCompanyId || normalizeText(row.company_id || row.entity_id || row.client_id);
    return {
      ...row,
      company_id: resolvedCompanyId,
      entity_id: resolvedCompanyId,
      financial_year: rowFinancialYear,
      books_source: row.books_source || rowBooksSource,
      data_source: row.data_source || row.dataSource || rowBooksSource,
      source_module: row.source_module || '26as_tds_receivables'
    };
  });
}

function hasPersistableFinalReceivableTaxableValue(row = {}) {
  return Math.abs(normalizeAmount(pickRowValue(row, [
    'taxable_value',
    'taxableValue',
    'booksTaxable',
    'taxableAmount',
    'transaction_section_taxable_value',
    'TAXABLE VALUE',
    'Books Taxable',
    'amount_paid_or_credited',
    'total_invoice_amount'
  ]))) > 1e-9;
}

function filterPersistableFinalReceivableRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).filter(hasPersistableFinalReceivableTaxableValue);
}

function scopeReceivableRowsToCompany(rows = [], companyId = '') {
  const normalizedCompanyId = normalizeText(companyId);
  return (Array.isArray(rows) ? rows : []).map((row = {}) => {
    const { source_company_id: _sourceCompanyId, sourceCompanyId: _sourceCompanyIdCamel, ...rest } = row;
    return {
      ...rest,
      company_id: normalizedCompanyId,
      entity_id: normalizedCompanyId
    };
  });
}

function removeCachedReceivableTransactionRows({ companyId = '', financialYear = '', booksSource } = {}) {
  const normalizedCompanyId = normalizeText(companyId);
  if (!normalizedCompanyId) return false;

  const normalizedFinancialYear = normalizeFinancialYear(financialYear);
  const shouldMatchBooksSource = booksSource !== undefined && booksSource !== null;
  const normalizedBooksSource = shouldMatchBooksSource ? normalizeReceivableBooksSource(booksSource) : '';
  let removed = false;

  for (const [key, entry] of receivableTransactionsCache.entries()) {
    if (!entry || normalizeText(entry.companyId || entry.company_id) !== normalizedCompanyId) continue;
    const entryFinancialYear = normalizeFinancialYear(entry.financialYear || entry.financial_year);
    if (normalizedFinancialYear && entryFinancialYear && entryFinancialYear !== normalizedFinancialYear) continue;
    const entryBooksSource = normalizeReceivableBooksSource(entry.booksSource || entry.books_source);
    if (shouldMatchBooksSource && entryBooksSource !== normalizedBooksSource) continue;
    receivableTransactionsCache.delete(key);
    removed = true;
  }

  return removed;
}

function removePersistedReceivableTransactionRows({ companyId = '', financialYear = '', booksSource } = {}) {
  const normalizedCompanyId = normalizeText(companyId);
  if (!normalizedCompanyId) return false;

  const normalizedFinancialYear = normalizeFinancialYear(financialYear);
  const shouldMatchBooksSource = booksSource !== undefined && booksSource !== null;
  const normalizedBooksSource = shouldMatchBooksSource ? normalizeReceivableBooksSource(booksSource) : '';
  const store = ensureFinalRowsStore();
  const keptRows = store.filter((entry) => {
    const entryCompanyId = normalizeText(entry.company_id || entry.entity_id);
    if (entryCompanyId !== normalizedCompanyId) return true;
    const entryFinancialYear = normalizeFinancialYear(entry.financial_year);
    if (normalizedFinancialYear && entryFinancialYear && entryFinancialYear !== normalizedFinancialYear) return true;
    const entryBooksSource = normalizeReceivableBooksSource(entry.books_source);
    if (shouldMatchBooksSource && entryBooksSource !== normalizedBooksSource) return true;
    return false;
  });

  const changed = keptRows.length !== store.length;
  if (changed) {
    db[FINAL_ROWS_STORE_KEY] = keptRows;
    void flushDbToDatabase(false);
  }
  removeCachedReceivableTransactionRows({ companyId: normalizedCompanyId, financialYear, booksSource });
  return changed;
}

function removeIsolatedFinalRowsForSelectedCompany({ companyId = '', financialYear = '' } = {}) {
  const numericCompanyId = Number(companyId);
  if (!Number.isFinite(numericCompanyId) || numericCompanyId <= 0 || numericCompanyId >= 260000000) return false;
  return removePersistedReceivableTransactionRows({
    companyId: buildIsolatedTdsCompanyId(numericCompanyId),
    financialYear,
    booksSource: undefined
  });
}

function sanitizePersistedFinalRowsForCompany({ companyId = '', financialYear = '' } = {}) {
  const normalizedCompanyId = normalizeText(companyId);
  if (!normalizedCompanyId) return false;

  const normalizedFinancialYear = normalizeFinancialYear(financialYear);
  const store = ensureFinalRowsStore();
  let changed = false;

  store.forEach((entry) => {
    const entryCompanyId = normalizeText(entry.company_id || entry.entity_id);
    if (entryCompanyId !== normalizedCompanyId) return;
    const entryFinancialYear = normalizeFinancialYear(entry.financial_year);
    if (normalizedFinancialYear && entryFinancialYear && entryFinancialYear !== normalizedFinancialYear) return;

    const scopedRows = scopeReceivableRowsToCompany(filterPersistableFinalReceivableRows(entry.rows || []), normalizedCompanyId);
    if (
      entry.company_id !== normalizedCompanyId
      || entry.entity_id !== normalizedCompanyId
      || JSON.stringify(entry.rows || []) !== JSON.stringify(scopedRows)
    ) {
      entry.company_id = normalizedCompanyId;
      entry.entity_id = normalizedCompanyId;
      entry.rows = scopedRows;
      entry.row_count = scopedRows.length;
      entry.updatedAt = now();
      changed = true;
    }
  });

  if (changed) void flushDbToDatabase(false);
  return changed;
}

function rememberReceivableTransactionRows({
  companyId = '',
  financialYear = '',
  booksSource = '',
  rows = [],
  persist = true
} = {}) {
  const normalizedCompanyId = normalizeText(companyId);
  if (!normalizedCompanyId || !Array.isArray(rows) || !rows.length) return false;

  const persistableRows = filterPersistableFinalReceivableRows(rows);
  if (!persistableRows.length) return false;

  const normalizedFinancialYear = normalizeFinancialYear(financialYear) || cacheFinancialYearFromRows(persistableRows);
  const normalizedBooksSource = normalizeReceivableBooksSource(booksSource);
  const scopedRows = scopeReceivableRowsToCompany(persistableRows, normalizedCompanyId);
  const cachedRows = materializeCachedReceivableRows(scopedRows, {
    companyId: normalizedCompanyId,
    financialYear: normalizedFinancialYear,
    booksSource: normalizedBooksSource
  });
  const key = [
    normalizedCompanyId,
    normalizedFinancialYear || '*',
    normalizedBooksSource || '*'
  ].join('|');

  receivableTransactionsCache.set(key, {
    companyId: normalizedCompanyId,
    financialYear: normalizedFinancialYear,
    booksSource: normalizedBooksSource,
    rows: cachedRows,
    cachedAt: Date.now()
  });

  if (!persist) return true;

  const store = ensureFinalRowsStore();
  const existingIndex = store.findIndex((entry) => (
    normalizeText(entry.company_id || entry.entity_id) === normalizedCompanyId
    && normalizeFinancialYear(entry.financial_year) === normalizedFinancialYear
    && normalizeReceivableBooksSource(entry.books_source) === normalizedBooksSource
  ));
  const payload = {
    company_id: normalizedCompanyId,
    entity_id: normalizedCompanyId,
    financial_year: normalizedFinancialYear,
    books_source: normalizedBooksSource,
    books_source_label: normalizedBooksSource ? receivableBooksSourceLabel(normalizedBooksSource) : 'All Sources',
    source_module: '26as_tds_receivables',
    rows: cachedRows,
    row_count: cachedRows.length,
    cachedAt: Date.now()
  };

  if (existingIndex >= 0) {
    store[existingIndex] = {
      ...store[existingIndex],
      ...payload,
      updatedAt: now()
    };
  } else {
    store.push(createEntity(payload));
  }
  void flushDbToDatabase(false);
  return true;
}

function rememberReceivableTransactionsPayload(req, pathname, options, payload) {
  if (String(pathname || '') !== '/accounted/transactions') return;
  const query = { ...(req?.query || {}), ...(options?.queryOverrides || {}) };
  const table = cacheScopeValue(query.table || 'deducted');
  const subview = cacheScopeValue(query.deducted_subview || '');
  if (table && table !== 'deducted' && table !== 'all') return;
  if (subview && subview !== 'final' && subview !== 'all') return;

  const rows = getPayloadRows(payload);
  if (!rows.length) return;

  const companyId = cacheCompanyIdFromQuery(query) || cacheCompanyIdFromPayload(payload);
  if (!companyId) return;

  const financialYear = cacheFinancialYearFromQuery(query) || cacheFinancialYearFromPayload(payload, rows);
  const booksSource = normalizeReceivableBooksSource(query.books_source || query.booksSource || '') || cacheBooksSourceFromPayload(payload);
  rememberReceivableTransactionRows({
    companyId,
    financialYear,
    booksSource,
    rows,
    persist: false
  });
}

function selectReceivableTransactionRowsFromEntries(entries = [], {
  companyId = '',
  financialYear = '',
  booksSource = '',
  source = ''
} = {}) {
  const requestedCompanyId = normalizeText(companyId);
  const requestedFinancialYear = normalizeFinancialYear(financialYear);
  const requestedBooksSource = normalizeReceivableBooksSource(booksSource);
  const exact = [];
  const fallback = [];

  entries.forEach((entry) => {
    if (!entry) return;
    if (entry.companyId !== requestedCompanyId) return;
    const entryFinancialYear = normalizeFinancialYear(entry.financialYear || entry.financial_year);
    if (requestedFinancialYear && entryFinancialYear && entryFinancialYear !== requestedFinancialYear) return;
    const rows = materializeCachedReceivableRows(filterPersistableFinalReceivableRows(entry.rows || []), {
      companyId: requestedCompanyId,
      financialYear: entryFinancialYear || requestedFinancialYear,
      booksSource: entry.booksSource || entry.books_source
    }).filter((row) => {
      if (!requestedFinancialYear) return true;
      const rowFinancialYear = receivableFinancialYear(row);
      return !rowFinancialYear || rowFinancialYear === requestedFinancialYear;
    });
    if (!rows.length) return;
    const rowSourceMatches = requestedBooksSource
      ? rows.filter((row) => receivableMatchesBooksSource(row, requestedBooksSource))
      : [];
    const entryBooksSource = normalizeReceivableBooksSource(entry.booksSource || entry.books_source);
    if (requestedBooksSource && (entryBooksSource === requestedBooksSource || rowSourceMatches.length)) {
      exact.push(...(rowSourceMatches.length ? rowSourceMatches : rows));
    }
    fallback.push(...rows);
  });

  const exactRows = dedupeReceivableRows(exact);
  if (exactRows.length) return { rows: exactRows, source: `${source}_exact` };

  const fallbackRows = dedupeReceivableRows(fallback);
  return {
    rows: fallbackRows,
    source: fallbackRows.length ? source : ''
  };
}

function getCachedReceivableTransactionRows({ companyId = '', financialYear = '', booksSource = '' } = {}) {
  const nowMs = Date.now();
  const entries = [];

  for (const [key, entry] of receivableTransactionsCache.entries()) {
    if (!entry || nowMs - Number(entry.cachedAt || 0) > RECEIVABLES_CACHE_TTL_MS) {
      receivableTransactionsCache.delete(key);
      continue;
    }
    entries.push(entry);
  }

  return selectReceivableTransactionRowsFromEntries(entries, {
    companyId,
    financialYear,
    booksSource,
    source: 'tds_receivables_proxy_cache'
  });
}

function getPersistedReceivableTransactionRows({ companyId = '', financialYear = '', booksSource = '' } = {}) {
  const requestedCompanyId = normalizeText(companyId);
  if (!requestedCompanyId) return { rows: [], source: '' };
  const requestedFinancialYear = normalizeFinancialYear(financialYear);
  const entries = ensureFinalRowsStore()
    .filter((entry) => {
      const entryCompanyId = normalizeText(entry.company_id || entry.entity_id);
      if (entryCompanyId !== requestedCompanyId) return false;
      const entryFinancialYear = normalizeFinancialYear(entry.financial_year);
      return !requestedFinancialYear || !entryFinancialYear || entryFinancialYear === requestedFinancialYear;
    })
    .sort((left, right) => normalizeText(right.updatedAt || right.createdAt).localeCompare(normalizeText(left.updatedAt || left.createdAt)))
    .map((entry) => ({
      ...entry,
      companyId: normalizeText(entry.company_id || entry.entity_id),
      financialYear: normalizeFinancialYear(entry.financial_year),
      booksSource: normalizeReceivableBooksSource(entry.books_source)
    }));

  return selectReceivableTransactionRowsFromEntries(entries, {
    companyId,
    financialYear,
    booksSource,
    source: 'tds_receivables_db_cache'
  });
}

function extractReceivableRows(payload = {}) {
  const candidates = [
    payload?.deducted_rows,
    payload?.deducted_final_rows,
    payload?.data?.deducted_rows,
    payload?.data?.deducted_final_rows,
    payload?.rows,
    payload?.data?.rows
  ];
  const firstArray = candidates.find(Array.isArray);
  return candidates.find((value) => Array.isArray(value) && value.length) || firstArray || [];
}

function receivablePayloadDetail(payload = {}) {
  const detail = normalizeText(payload?.detail || payload?.error || payload?.message || payload?.data?.detail);
  const meta = payload?.meta && typeof payload.meta === 'object' ? payload.meta : {};
  return {
    detail,
    mappingMissing: Boolean(meta.tds_receivable_mapping_missing || meta.tds_mapping_missing),
    mappingMessage: normalizeText(meta.tds_receivable_mapping_message || meta.tds_mapping_message)
  };
}

async function fetchReceivableRows(req, pathname, queryOverrides, { timeoutMs } = {}) {
  const response = await fetchUpstream({ headers: req?.headers || {}, query: {} }, pathname, { queryOverrides, timeoutMs });
  return {
    status: response.status,
    ok: response.ok,
    payload: await parseJsonOrText(response)
  };
}

async function fetchReceivableRowsCandidate(req, pathname, queryOverrides, source, { timeoutMs } = {}) {
  try {
    const { status, ok, payload } = await fetchReceivableRows(req, pathname, queryOverrides, { timeoutMs });
    const rows = extractReceivableRows(payload);
    const detail = receivablePayloadDetail(payload);
    return {
      source,
      status,
      ok,
      upstreamRowCount: rows.length,
      rows,
      ...detail
    };
  } catch (error) {
    return {
      source,
      status: 0,
      ok: false,
      upstreamRowCount: 0,
      rows: [],
      detail: error?.message || 'Unable to fetch TDS Receivables rows.'
    };
  }
}

function getTdsRecordsConnectionString() {
  return process.env.COMPLIANCE_26AS_DATABASE_URL || process.env.DATABASE_URL || '';
}

function tdsRecordPayload(payload) {
  if (!payload) return {};
  if (typeof payload === 'string') {
    try {
      const parsed = JSON.parse(payload);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof payload === 'object' ? payload : {};
}

function materializeTdsRecordSectionMapRow(record = {}) {
  const payload = tdsRecordPayload(record.payload);
  const companyId = normalizeText(record.company_id || payload.company_id || payload.entity_id);
  return {
    ...payload,
    company_id: companyId,
    entity_id: normalizeText(payload.entity_id || companyId),
    record_type: normalizeText(record.record_type || payload.record_type),
    record_key: normalizeText(record.record_key || payload.record_key),
    status: normalizeText(payload.status || record.status),
    createdAt: record.created_at || payload.createdAt || payload.created_at,
    updatedAt: record.updated_at || payload.updatedAt || payload.updated_at
  };
}

async function fetchPersistedReceivableSectionMapRowsForCompanies(companyIds = []) {
  const connectionString = getTdsRecordsConnectionString();
  if (!connectionString) return [];

  const uniqueCompanyIds = [];
  companyIds.forEach((companyId) => addUniqueText(uniqueCompanyIds, companyId));
  if (!uniqueCompanyIds.length) return [];
  const numericCompanyIds = uniqueCompanyIds
    .map((companyId) => Number(companyId))
    .filter((companyId) => Number.isFinite(companyId) && companyId > 0);
  if (!numericCompanyIds.length) return [];

  const pool = new Pool({ connectionString, max: 1 });
  try {
    const result = await pool.query(
      `
        SELECT company_id::text AS company_id,
               record_type,
               record_key,
               status,
               payload,
               created_at,
               updated_at
        FROM compliance_tds_records
        WHERE company_id = ANY($1::integer[])
          AND record_type IN (
            'tds_payable_ledger_mapping',
            'tds_receivable_ledger_mapping',
            'tds_receivable_section_map',
            'chart_of_accounts'
          )
          AND LOWER(COALESCE(status, 'active')) <> 'deleted'
        ORDER BY updated_at DESC NULLS LAST,
                 created_at DESC NULLS LAST,
                 id DESC
      `,
      [numericCompanyIds]
    );
    return result.rows.map(materializeTdsRecordSectionMapRow);
  } catch (error) {
    console.warn('[26AS TDS Receivables] Unable to read persisted TDS section maps:', error.message);
    return [];
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function fetchReceivableSectionMapRows(req, companyId, { timeoutMs } = {}) {
  if (!companyId) return [];
  const enrichmentTimeoutMs = Math.min(
    Number(timeoutMs) > 0 ? Number(timeoutMs) : 5000,
    Number(process.env.COMPLIANCE_26AS_RECON_SECTION_MAP_TIMEOUT_MS || 5000)
  );
  const attempts = [
    {
      pathname: '/ingestion/chart_of_accounts/tds-ledger-mappings',
      query: { company_id: companyId }
    },
    {
      pathname: '/ingestion/chart_of_accounts/saved',
      query: { company_id: companyId, view: 'preview' }
    }
  ];
  const results = await Promise.allSettled(
    attempts.map((attempt) => fetchReceivableRows(req, attempt.pathname, attempt.query, { timeoutMs: enrichmentTimeoutMs }))
  );
  return results.flatMap((result) => {
    if (result.status !== 'fulfilled' || !result.value.ok) return [];
    const payloadRows = Array.isArray(result.value.payload?.rows)
      ? result.value.payload.rows
      : (Array.isArray(result.value.payload?.data?.rows) ? result.value.payload.data.rows : []);
    return payloadRows;
  });
}

function receivableSectionMapRowKey(row = {}, index = 0) {
  const section = normalizeSectionValue(pickRowValue(row, [
    'section',
    'manual_section',
    'section_no',
    'sectionNo',
    'section_number',
    'section_code',
    'mapped_section',
    'applicable_section',
    'applicability_rule_section_no',
    'rule_section_no',
    'tds_rule_section_no',
    'applicable_rule_section_no',
    'tds_section',
    'tds_section_code',
    'tds_tcs_section'
  ]));
  const branch = normalizeLookupKey(pickRowValue(row, ['branch', 'Branch', 'branch_name', 'Branch Name']));
  const ledger = normalizeLookupKey(pickRowValue(row, [
    'ledger_name',
    'ledgerName',
    'Ledger Name',
    'books_ledger_name',
    'Books Ledger Name',
    'nature_of_transaction_ledger_name',
    'Nature / Ledger Name'
  ]));
  const recordKey = normalizeText(pickRowValue(row, ['record_key', 'recordKey']));
  return [branch, ledger, section, recordKey || `row-${index}`].join('|');
}

function dedupeReceivableSectionMapRows(rows = []) {
  const seen = new Set();
  const deduped = [];
  rows.forEach((row, index) => {
    const key = receivableSectionMapRowKey(row, index);
    if (seen.has(key)) return;
    seen.add(key);
    deduped.push(row);
  });
  return deduped;
}

async function fetchReceivableSectionMapRowsForCompanies(req, companyIds = [], { timeoutMs } = {}) {
  const uniqueCompanyIds = [];
  companyIds.forEach((companyId) => addUniqueText(uniqueCompanyIds, companyId));
  if (!uniqueCompanyIds.length) return [];
  const [upstreamResults, persistedRows] = await Promise.all([
    Promise.allSettled(
      uniqueCompanyIds.map((companyId) => fetchReceivableSectionMapRows(req, companyId, { timeoutMs }))
    ),
    fetchPersistedReceivableSectionMapRowsForCompanies(uniqueCompanyIds)
  ]);
  return dedupeReceivableSectionMapRows([
    ...upstreamResults.flatMap((result) => (
      result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : []
    )),
    ...persistedRows
  ]);
}

function receivableRowHasDirectSection(row = {}) {
  return Boolean(normalizeSectionValue(pickRowValue(row, [
    'section_map',
    'sectionMap',
    'Section Map',
    'SECTION MAP',
    'manual_section',
    'section',
    'section_code',
    'sectionNo',
    'section_no',
    'section_number',
    'mapped_section',
    'applicable_section',
    'applicability_rule_section_no',
    'rule_section_no',
    'tds_rule_section_no',
    'applicable_rule_section_no',
    'tds_section',
    'tds_section_code',
    'tds_tcs_section'
  ])));
}

function rowsNeedReceivableSectionLookup(rows = []) {
  return (Array.isArray(rows) ? rows : []).some((row) => (
    !receivableRowHasDirectSection(row) && receivableLedgerNames(row).length > 0
  ));
}

function getSavedSectionMapRowsForScope(scope = {}) {
  return ensureSectionMapStore()
    .filter((row) => receivableMatchesReconScope(row, scope))
    .filter((row) => receivableMatchesBooksSource(row, scope.booksSource));
}

function mergeSectionMapOverrides(sourceRows = [], scope = {}) {
  const savedRows = getSavedSectionMapRowsForScope(scope);
  const filteredSourceRows = Array.isArray(sourceRows)
    ? sourceRows.filter((row) => receivableMatchesBooksSource(row, scope.booksSource))
    : [];
  if (!filteredSourceRows.length) return savedRows;

  const savedByKey = new Map();
  savedRows.forEach((row) => {
    const key = buildRecordKey(row);
    if (key) savedByKey.set(key, row);
  });

  const sourceKeys = new Set();
  const mergedRows = filteredSourceRows.map((row) => {
    const recordKey = buildRecordKey(row);
    if (recordKey) sourceKeys.add(recordKey);
    const saved = recordKey ? savedByKey.get(recordKey) : null;
    if (!saved) return row;
    return {
      ...row,
      id: row?.id || saved.id,
      record_key: recordKey,
      receivable_record_key: recordKey,
      section_map: normalizeText(saved.section_map) || row?.section_map,
      section_map_status: normalizeText(saved.section_map_status) || row?.section_map_status,
      remarks: normalizeText(saved.remarks) || row?.remarks
    };
  });

  savedRows.forEach((row) => {
    const recordKey = buildRecordKey(row);
    if (recordKey && !sourceKeys.has(recordKey)) mergedRows.push(row);
  });

  return mergedRows;
}

function materializeReconBooksRows(
  sourceRows = [],
  {
    clientId = '',
    clientYearId = '',
    entityId = '',
    financialYear = '',
    assessmentYear = '',
    form26asRows = [],
    assumeScopedByQuery = false,
    booksSource = '',
    sectionMapRows = []
  } = {}
) {
  const lookupByTan = buildTan26ASLookup(form26asRows);
  const sectionLookup = buildReceivableSectionLookup(sectionMapRows);
  return sourceRows
    .filter((row) => receivableMatchesReconScope(row, { clientId, entityId, financialYear }, { assumeScopedByQuery }))
    .filter((row) => receivableMatchesBooksSource(row, booksSource))
    .map((row, index) => {
      const accountingDate = toIsoDate(receivableAccountingDate(row));
      const rowFinancialYear = receivableFinancialYear(row) || normalizeFinancialYear(financialYear);
      const partyTan = receivablePartyTan(row);
      const form26asMatch = partyTan ? lookupByTan.get(partyTan) : null;
      const partyName = receivablePartyName(row, form26asMatch);
      const partyPan = receivablePartyPan(row, form26asMatch);
      const section = lookupReceivableSection(row, sectionLookup);
      const taxableAmount = receivableTaxableAmount(row);
      const tdsAmount = receivableAccountedAmount(row);
      const recordKey = buildRecordKey(row) || `tds-receivable-${index + 1}`;
      const resolvedEntityId = normalizeText(row.entity_id || row.company_id || entityId || clientId);
      const booksSourceValue = receivableRowBooksSource(row);
      const branch = normalizeText(pickRowValue(row, ['branch', 'Branch']));
      const edoxId = normalizeText(pickRowValue(row, ['edox_id', 'edoxId', 'EDOX ID', 'Edox ID']));
      const voucherType = normalizeText(pickRowValue(row, ['voucher_type', 'voucherType', 'Voucher Type']));
      const voucherNo = normalizeText(pickRowValue(row, ['voucher_no', 'voucherNo', 'Voucher Number']));
      const refType = normalizeText(pickRowValue(row, ['ref_type', 'refType', 'Reference Type']));
      const refNo = normalizeText(pickRowValue(row, ['ref_no', 'refNo', 'Reference Number']));
      const tdsLedgerName = normalizeText(pickRowValue(row, ['tds_ledger_name', 'tdsLedgerName', 'TDS/TCS Ledger Name']));
      const transactionSectionLedgerName = normalizeText(pickRowValue(row, [
        'transaction_section_ledger_name',
        'transactionSectionLedgerName'
      ]));
      const ledgerTransactionLedgerName = normalizeText(pickRowValue(row, [
        'ledger_transaction_ledger_name',
        'ledgerTransactionLedgerName'
      ]));
      const natureLedgerName = normalizeText(pickRowValue(row, [
        'nature_of_transaction_ledger_name',
        'natureOfTransactionLedgerName',
        'Nature / Ledger Name',
        'mapped_nature_of_expense',
        'nature_of_expense',
        'expense_ledger_name',
        'expenseLedgerName',
        'sales_ledger_name',
        'income_ledger_name',
        'against_ledger',
        'againstLedger',
        'Against Ledger'
      ])) || transactionSectionLedgerName || ledgerTransactionLedgerName || receivableLedgerNames(row)[0] || '';

      return {
        id: row.id || recordKey,
        source: 'TDS Receivables',
        source_tag: 'TDS_RECEIVABLES',
        books_source: booksSourceValue,
        data_source: booksSourceValue,
        transaction_section_source: normalizeText(pickRowValue(row, ['transaction_section_source', 'transactionSectionSource'])),
        ledger_transaction_source: normalizeText(pickRowValue(row, ['ledger_transaction_source', 'ledgerTransactionSource'])),
        record_key: recordKey,
        receivable_record_key: recordKey,
        clientId,
        client_id: clientId,
        clientYearId,
        client_year_id: clientYearId,
        entity_id: resolvedEntityId,
        company_id: normalizeText(row.company_id || resolvedEntityId),
        financial_year: rowFinancialYear,
        assessment_year: normalizeText(row.assessment_year || assessmentYear) || assessmentYearFromFinancialYear(rowFinancialYear),
        pan: partyPan,
        party_pan: partyPan,
        tan: partyTan,
        party_tan: partyTan,
        party_name: partyName,
        deductorName: partyName,
        section: section || '-',
        section_code: section || '-',
        section_map: section,
        taxable_value: taxableAmount,
        taxableAmount,
        booksTaxable: taxableAmount,
        amount_paid_or_credited: taxableAmount,
        total_invoice_amount: taxableAmount,
        tds_accounted: tdsAmount,
        tds_tcs_accounted: tdsAmount,
        tds_receivable_amount: tdsAmount,
        tds_payable_amount: 0,
        booksTdsAmount: tdsAmount,
        tdsDeducted: tdsAmount,
        tds_deducted: tdsAmount,
        transaction_date: accountingDate || '-',
        accounting_date: accountingDate || '-',
        invoice_date: accountingDate || '',
        quarter: accountingDate || '-',
        branch,
        edox_id: edoxId,
        edoxId,
        voucher_type: voucherType,
        voucher_no: voucherNo,
        ref_type: refType,
        ref_no: refNo,
        tds_ledger_name: tdsLedgerName,
        nature_of_transaction_ledger_name: natureLedgerName,
        transaction_section_ledger_name: transactionSectionLedgerName,
        ledger_transaction_ledger_name: ledgerTransactionLedgerName,
        against_ledger: normalizeText(pickRowValue(row, ['against_ledger', 'againstLedger', 'Against Ledger'])),
        remarks: normalizeText(pickRowValue(row, ['remarks', 'Remarks']))
      };
    });
}

export const tdsReceivablesService = {
  async forwardJson(req, pathname, options = {}) {
    const response = await fetchUpstream(req, pathname, options);
    const payload = await parseJsonOrText(response);
    rememberReceivableTransactionsPayload(req, pathname, options, payload);
    return {
      status: response.status,
      payload
    };
  },

  async forwardDownload(req, pathname, options = {}) {
    const response = await fetchUpstream(req, pathname, options);
    return {
      status: response.status,
      headers: collectResponseHeaders(response),
      body: Buffer.from(await response.arrayBuffer())
    };
  },

  getSectionMapRows(req) {
    const companyId = normalizeCompanyId(req);
    if (!companyId) return { rows: [] };
    return { rows: getSectionMapRowsForCompany(companyId) };
  },

  async saveSectionMapRows(req) {
    const companyId = normalizeCompanyId(req);
    if (!companyId) {
      const error = new Error('Company/entity id is required to save TDS Receivables section maps.');
      error.statusCode = 400;
      throw error;
    }

    const inputRows = Array.isArray(req?.body?.rows) ? req.body.rows : [];
    const store = ensureSectionMapStore();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const changedRows = [];

    inputRows.forEach((row) => {
      const recordKey = buildRecordKey(row);
      if (!recordKey) {
        skipped += 1;
        return;
      }
      const payload = makeSectionMapPayload(row, companyId, recordKey);
      const existingIndex = store.findIndex(
        (entry) => normalizeText(entry.company_id || entry.entity_id) === companyId && normalizeText(entry.record_key) === recordKey
      );
      if (existingIndex >= 0) {
        const before = { ...store[existingIndex] };
        store[existingIndex] = {
          ...store[existingIndex],
          ...payload,
          updatedAt: now()
        };
        updated += 1;
        changedRows.push(store[existingIndex]);
        pushAudit(getActorId(req), 'update', 'tdsReceivablesSectionMap', store[existingIndex].id, before, store[existingIndex], { clientId: companyId });
        return;
      }
      const created = createEntity(payload);
      store.push(created);
      inserted += 1;
      changedRows.push(created);
      pushAudit(getActorId(req), 'create', 'tdsReceivablesSectionMap', created.id, null, created, { clientId: companyId });
    });

    await flushDbToDatabase(false);

    return {
      received: inputRows.length,
      inserted,
      updated,
      skipped,
      rows: getSectionMapRowsForCompany(companyId),
      changed_rows: changedRows
    };
  },

  async saveFinalRows(req) {
    const companyId = normalizeCompanyId(req);
    if (!companyId) {
      const error = new Error('Company/entity id is required to save final TDS Receivable rows.');
      error.statusCode = 400;
      throw error;
    }

    const rows = Array.isArray(req?.body?.rows) ? req.body.rows : [];
    const financialYear = normalizeFinancialYear(
      req?.body?.financial_year
        || req?.body?.financialYear
        || req?.body?.tax_year
        || req?.query?.financial_year
        || req?.query?.tax_year
        || ''
    ) || cacheFinancialYearFromRows(rows);
    const booksSource = normalizeReceivableBooksSource(
      req?.body?.books_source
        || req?.body?.booksSource
        || req?.query?.books_source
        || req?.query?.booksSource
        || ''
    );

    if (!rows.length) {
      return {
        received: 0,
        saved: 0,
        company_id: companyId,
        financial_year: financialYear,
        books_source: booksSource,
        rows: []
      };
    }

    const scopedRows = scopeReceivableRowsToCompany(filterPersistableFinalReceivableRows(rows), companyId);

    const saved = rememberReceivableTransactionRows({
      companyId,
      financialYear,
      booksSource,
      rows: scopedRows
    });
    removeIsolatedFinalRowsForSelectedCompany({ companyId, financialYear });
    await flushDbToDatabase(false);

    const persisted = getPersistedReceivableTransactionRows({ companyId, financialYear, booksSource });
    return {
      received: rows.length,
      skipped: saved ? Math.max(rows.length - persisted.rows.length, 0) : rows.length,
      saved: persisted.rows.length,
      company_id: companyId,
      financial_year: financialYear,
      books_source: booksSource,
      rows: persisted.rows
    };
  },

  buildReconBooksRowsFromRows(sourceRows = [], {
    clientId = '',
    clientYearId = '',
    entityId = '',
    financialYear = '',
    assessmentYear = '',
    form26asRows = [],
    assumeScopedByQuery = false,
    booksSource = '',
    sectionMapRows = []
  } = {}) {
    const scope = { clientId, entityId, financialYear, booksSource };
    return materializeReconBooksRows(mergeSectionMapOverrides(sourceRows, scope), {
      clientId,
      clientYearId,
      entityId,
      financialYear,
      assessmentYear,
      form26asRows,
      assumeScopedByQuery,
      booksSource,
      sectionMapRows
    });
  },

  buildReconBooksRows({
    clientId = '',
    clientYearId = '',
    entityId = '',
    financialYear = '',
    assessmentYear = '',
    form26asRows = [],
    booksSource = '',
    sectionMapRows = []
  } = {}) {
    return materializeReconBooksRows(getSavedSectionMapRowsForScope({ clientId, entityId, financialYear, booksSource }), {
      clientId,
      clientYearId,
      entityId,
      financialYear,
      assessmentYear,
      form26asRows,
      booksSource,
      sectionMapRows
    });
  },

  async fetchReconBooksResult(req, {
    clientId = '',
    clientYearId = '',
    entityId = '',
    financialYear = '',
    assessmentYear = '',
    form26asRows = [],
    booksSource = ''
  } = {}) {
    const companyId = normalizeText(entityId || req?.query?.entity_id || req?.query?.company_id || clientId || req?.query?.client_id);
    if (!companyId) {
      return {
        rows: [],
        meta: { source: 'none', reason: 'company_id_missing', attempts: [] }
      };
    }

    const requestedFinancialYear = normalizeFinancialYear(financialYear || req?.query?.financial_year || req?.query?.tax_year);
    const candidateCompanyIds = resolveReceivableCompanyIds({ clientId, entityId: companyId, req });
    const sectionMapRowsByCandidate = new Map();
    const sectionMapRowsForCandidate = async (candidateCompanyId, rows = []) => {
      if (!rowsNeedReceivableSectionLookup(rows)) return [];
      const sectionCompanyIds = [];
      [
        candidateCompanyId,
        companyId,
        ...resolveReceivableCompanyIds({ clientId, entityId: candidateCompanyId || companyId, req }),
        ...resolveReceivableCompanyIds({ clientId, entityId: companyId, req })
      ].forEach((value) => addUniqueText(sectionCompanyIds, value));
      const cacheKey = sectionCompanyIds.map(normalizeText).filter(Boolean).join('|');
      if (!sectionMapRowsByCandidate.has(cacheKey)) {
        sectionMapRowsByCandidate.set(
          cacheKey,
          fetchReceivableSectionMapRowsForCompanies(req, sectionCompanyIds, { timeoutMs: 5000 })
        );
      }
      return sectionMapRowsByCandidate.get(cacheKey);
    };

    for (const candidateCompanyId of candidateCompanyIds) {
      const persisted = getPersistedReceivableTransactionRows({
        companyId: candidateCompanyId,
        financialYear: requestedFinancialYear || financialYear,
        booksSource
      });
      if (persisted.rows.length) {
        const shouldPromoteToRequestedCompany = (
          candidateCompanyId !== companyId
          && Number.isFinite(Number(companyId))
          && Number(companyId) > 0
          && Number(companyId) < 260000000
        );
        const sourceRows = scopeReceivableRowsToCompany(
          persisted.rows,
          shouldPromoteToRequestedCompany ? companyId : candidateCompanyId
        );
        if (shouldPromoteToRequestedCompany) {
          rememberReceivableTransactionRows({
            companyId,
            financialYear: requestedFinancialYear || financialYear,
            booksSource,
            rows: sourceRows
          });
          removePersistedReceivableTransactionRows({
            companyId: candidateCompanyId,
            financialYear: requestedFinancialYear || financialYear,
            booksSource: undefined
          });
        } else if (candidateCompanyId === companyId) {
          sanitizePersistedFinalRowsForCompany({
            companyId,
            financialYear: requestedFinancialYear || financialYear
          });
          removeIsolatedFinalRowsForSelectedCompany({
            companyId,
            financialYear: requestedFinancialYear || financialYear
          });
        }
        const sectionMapRows = await sectionMapRowsForCandidate(candidateCompanyId, sourceRows);
        const persistedRows = this.buildReconBooksRowsFromRows(sourceRows, {
          clientId,
          clientYearId,
          entityId: shouldPromoteToRequestedCompany ? companyId : candidateCompanyId,
          financialYear: requestedFinancialYear || financialYear,
          assessmentYear,
          form26asRows,
          assumeScopedByQuery: true,
          booksSource: persisted.source.endsWith('_exact') ? booksSource : '',
          sectionMapRows
        });
        if (persistedRows.length) {
          return {
            rows: persistedRows,
            meta: {
              source: persisted.source,
              company_id: shouldPromoteToRequestedCompany ? companyId : candidateCompanyId,
              requested_company_id: companyId,
              financial_year: requestedFinancialYear || financialYear,
              books_source: receivableBooksSourceLabel(booksSource),
              applied_books_source_filter: persisted.source.endsWith('_exact') ? receivableBooksSourceLabel(booksSource) : 'All Sources',
              cache_hit: true,
              persisted: true,
              attempts: []
            }
          };
        }
      }
    }

    for (const candidateCompanyId of candidateCompanyIds) {
      const cached = getCachedReceivableTransactionRows({
        companyId: candidateCompanyId,
        financialYear: requestedFinancialYear || financialYear,
        booksSource
      });
      if (cached.rows.length) {
        const sectionMapRows = await sectionMapRowsForCandidate(candidateCompanyId, cached.rows);
        const cachedRows = this.buildReconBooksRowsFromRows(cached.rows, {
          clientId,
          clientYearId,
          entityId: candidateCompanyId,
          financialYear: requestedFinancialYear || financialYear,
          assessmentYear,
          form26asRows,
          assumeScopedByQuery: true,
          booksSource: cached.source.endsWith('_exact') ? booksSource : '',
          sectionMapRows
        });
        if (cachedRows.length) {
          return {
            rows: cachedRows,
            meta: {
              source: cached.source,
              company_id: candidateCompanyId,
              requested_company_id: companyId,
              financial_year: requestedFinancialYear || financialYear,
              books_source: receivableBooksSourceLabel(booksSource),
              applied_books_source_filter: cached.source.endsWith('_exact') ? receivableBooksSourceLabel(booksSource) : 'All Sources',
              cache_hit: true,
              attempts: []
            }
          };
        }
      }
    }

    return {
      rows: [],
      meta: {
        source: 'none',
        company_id: companyId,
        financial_year: requestedFinancialYear || financialYear,
        books_source: receivableBooksSourceLabel(booksSource),
        reason: 'saved_26as_tds_receivable_rows_missing',
        attempts: []
      }
    };
  },

  async fetchReconBooksRows(req, options = {}) {
    const result = await this.fetchReconBooksResult(req, options);
    return result.rows;
  }
};
