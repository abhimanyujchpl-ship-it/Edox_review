const express = require('express');
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const XLSX = require('xlsx');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const { getComplianceSettings } = require('../utils/complianceSettings');
const { createFingerprint } = require('../utils/importUtils');
const {
  createGstPortalCaptchaSession,
  fetchPortalImsRowsViaPlaywright,
  fetchImsInteractiveBrowser,
  pushImsActionsInteractiveBrowser,
  buildGstPortalImsErrorMessage,
  getRecentImsPortalLogs,
} = require('../utils/gstPortalImsPlaywright');
const { buildFinancialYearReturnPeriods } = require('../utils/financialYearPeriod');
const {
  appendGstinIdScope,
  resolveGstinScope,
} = require('../utils/gstinScope');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

const ACTION_STATUSES = new Set(['ACCEPTED', 'REJECTED', 'PENDING', 'NO_ACTION']);
const STATUS_FILTERS = new Set(['ALL', 'ACCEPTED', 'REJECTED', 'PENDING', 'NO_ACTION', 'DEEMED_ACCEPTED']);
const APPROVAL_STATUS_FILTERS = new Set(['ALL', 'PENDING', 'APPROVED', 'REJECTED']);
const GSTR3B_FILED_EXPR = `(LOWER(COALESCE(g3.filing_status, '')) = 'filed' OR g3.filing_date IS NOT NULL OR g3.arn IS NOT NULL)`;
const PORTAL_MAX_RETRY_ATTEMPTS = toPositiveInt(process.env.GST_PORTAL_PLAYWRIGHT_MAX_RETRIES) || 2;
const PORTAL_PLAYWRIGHT_TIMEOUT_MS = toPositiveInt(process.env.GST_PORTAL_PLAYWRIGHT_TIMEOUT_MS) || 60000;
const PORTAL_USER_LOGIN_WAIT_MS = toPositiveInt(process.env.GST_PORTAL_USER_LOGIN_WAIT_MS) || 600000;
const IMS_PORTAL_DOWNLOAD_MODES = new Set(['download_available', 'generate_latest']);
const IMS_PORTAL_FILE_TYPES = new Set(['json', 'excel']);
const UPLOADS_ROOT = path.resolve(path.join(__dirname, '../uploads'));
const PORTAL_FETCH_DOWNLOAD_ROOT = path.resolve(path.join(UPLOADS_ROOT, 'portal-fetch', 'ims'));

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizePortalDownloadMode(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!normalized) return 'download_available';
  if (IMS_PORTAL_DOWNLOAD_MODES.has(normalized)) return normalized;
  if (['available', 'download', 'download_existing', 'existing', 'existing_file'].includes(normalized)) {
    return 'download_available';
  }
  if (['generate', 'latest', 'generate_latest_file', 'fresh', 'new_file'].includes(normalized)) {
    return 'generate_latest';
  }
  return 'download_available';
}

function normalizePortalFileType(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!normalized) return 'json';
  if (IMS_PORTAL_FILE_TYPES.has(normalized)) return normalized;
  if (['xlsx', 'xls', 'excel_report', 'ims_report', 'report'].includes(normalized)) return 'excel';
  if (['zip', 'json_zip', 'offline_json', 'json_file'].includes(normalized)) return 'json';
  return 'json';
}

function buildPortalFetchSuccessMessage(selectedGstin, updated, portalResult = {}) {
  const source = String(portalResult?.downloadSource || '').trim();
  const generatedAt = String(portalResult?.generatedAtText || '').trim();
  const filename = String(portalResult?.filename || '').trim();
  const portalFileType = normalizePortalFileType(portalResult?.portalFileType || portalResult?.fileType || '');
  const imported = toPositiveInt(portalResult?.importedRecords || portalResult?.portalImported) || 0;
  const sourceText =
    portalFileType === 'excel'
      ? 'Downloaded GST IMS Excel report'
      : source === 'available_file'
      ? 'Downloaded available GST IMS file'
      : source === 'available_after_generate'
        ? 'Downloaded GST IMS file after generation'
        : source === 'generated_latest' || source === 'generated_latest_link'
          ? 'Downloaded latest generated GST IMS file'
          : 'Fetched IMS data from GST portal';
  const details = [];
  if (generatedAt) details.push(`file generated at ${generatedAt}`);
  if (filename) details.push(`file ${filename}`);
  const suffix = details.length ? ` (${details.join(', ')}).` : '.';
  const importText = imported > 0 ? ` Imported/upserted ${imported} IMS record(s).` : '';
  return `${sourceText} for ${selectedGstin}. Updated ${updated} record(s)${suffix}${importText}`;
}

function isIsoDate(value) {
  if (!value) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
}

function normalizeStatusFilter(value) {
  const normalized = String(value || 'ALL')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return STATUS_FILTERS.has(normalized) ? normalized : 'ALL';
}

function normalizeActionStatus(value) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return ACTION_STATUSES.has(normalized) ? normalized : null;
}

function normalizeApprovalStatus(value) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return APPROVAL_STATUS_FILTERS.has(normalized) ? normalized : 'PENDING';
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseIsoDate(value) {
  const raw = String(value || '').trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function validateDateFilters(filters) {
  if (!isIsoDate(filters.startDate) || !isIsoDate(filters.endDate)) {
    return 'Invalid date format. Use YYYY-MM-DD.';
  }
  if (filters.startDate && filters.endDate) {
    const start = parseIsoDate(filters.startDate);
    const end = parseIsoDate(filters.endDate);
    if (start && end && start.getTime() > end.getTime()) {
      return 'Start date cannot be after end date.';
    }
  }
  return null;
}

function normalizeGstin(value) {
  const token = String(value || '').trim().toUpperCase();
  if (!token || !/^[0-9A-Z]{15}$/.test(token)) return null;
  return token;
}

async function resolveSelectedGstin(db, clientId, ...candidates) {
  for (const candidate of candidates) {
    const normalized = normalizeGstin(candidate);
    if (normalized) return normalized;
  }

  const clientResult = await db.query(
    `SELECT gstin
     FROM clients
     WHERE id = $1
     LIMIT 1`,
    [clientId]
  );
  const clientGstin = normalizeGstin(clientResult.rows[0]?.gstin);
  if (clientGstin) return clientGstin;

  const gstinResult = await db.query(
    `SELECT gstin
     FROM client_gstins
     WHERE client_id = $1
       AND COALESCE(is_active, true) = true
     ORDER BY is_primary DESC, id ASC
     LIMIT 1`,
    [clientId]
  );
  return normalizeGstin(gstinResult.rows[0]?.gstin);
}

async function resolveGstPortalCredentials(db, req, clientId, selectedGstin) {
  let username = String(req.headers['x-gstn-username'] || '').trim();
  let password = String(req.headers['x-gstn-password'] || '').trim();

  if ((!username || !password) && selectedGstin) {
    const credentialResult = await db.query(
      `SELECT gstn_username
       FROM client_gstins
       WHERE client_id = $1
         AND gstin = $2
       LIMIT 1`,
      [clientId, selectedGstin]
    );
    if (!username) {
      username = String(credentialResult.rows[0]?.gstn_username || '').trim();
    }
  }

  return { username, password };
}

function resolveClientIdFromRequest(req) {
  return (
    toPositiveInt(req?.params?.clientId) ||
    toPositiveInt(req?.query?.clientId) ||
    toPositiveInt(req?.query?.client_id) ||
    toPositiveInt(req?.body?.clientId) ||
    toPositiveInt(req?.body?.client_id) ||
    null
  );
}

function normalizeDocType(value) {
  const compact = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!compact) return null;
  const aliases = {
    B2B: 'B2B',
    B2BA: 'B2BA',
    CDNR: 'CDNR',
    CDNRA: 'CDNRA',
    ECO: 'ECO',
    ECOA: 'ECOA',
    ISD: 'ISD',
    ISDA: 'ISDA',
    IMPG: 'IMPG',
    IMPGA: 'IMPGA',
    IMPGSEZ: 'IMPGSEZ',
    IMPGSEZA: 'IMPGSEZA',
    B2BITCR: 'B2B-ITCR',
    B2BAITCR: 'B2BA-ITCR',
  };
  return aliases[compact] || null;
}

function normalizeInvoiceToken(value) {
  const token = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  return token || null;
}

function normalizeDateToken(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmySlash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (dmySlash) {
    const [, d, m, y] = dmySlash;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const dmyDash = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(raw);
  if (dmyDash) {
    const [, d, m, y] = dmyDash;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

function normalizeReturnPeriodToken(value) {
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return null;
  const compact = raw.replace(/[^A-Z0-9]/g, '');
  if (/^\d{6}$/.test(compact)) {
    const monthFirst = compact.slice(0, 2);
    const yearFirst = compact.slice(0, 4);
    const yearMonth = compact.slice(4, 6);
    if (Number(monthFirst) >= 1 && Number(monthFirst) <= 12) return compact;
    if (/^20\d{2}$/.test(yearFirst) && Number(yearMonth) >= 1 && Number(yearMonth) <= 12) {
      return `${yearMonth}${yearFirst}`;
    }
  }
  const monthMap = {
    JAN: '01',
    FEB: '02',
    MAR: '03',
    APR: '04',
    MAY: '05',
    JUN: '06',
    JUL: '07',
    AUG: '08',
    SEP: '09',
    SEPT: '09',
    OCT: '10',
    NOV: '11',
    DEC: '12',
  };
  const monthYear = /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)(\d{2}|\d{4})$/.exec(compact);
  if (monthYear) {
    const [, mon, yy] = monthYear;
    const year = yy.length === 2 ? `20${yy}` : yy;
    return `${monthMap[mon]}${year}`;
  }
  const yearMonthName = /^(\d{2}|\d{4})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)$/.exec(compact);
  if (yearMonthName) {
    const [, yy, mon] = yearMonthName;
    const year = yy.length === 2 ? `20${yy}` : yy;
    return `${monthMap[mon]}${year}`;
  }
  return null;
}

function returnPeriodFromDateToken(value) {
  const isoDate = normalizeDateToken(value);
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!match) return null;
  const [, year, month] = match;
  return `${month}${year}`;
}

function textOrNull(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text || null;
}

function firstNonBlankValue(...values) {
  for (const value of values) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    return value;
  }
  return null;
}

function numberOrZero(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function booleanOrFalse(value) {
  if (typeof value === 'boolean') return value;
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return false;
  if (['true', '1', 'yes', 'y'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n'].includes(normalized)) return false;
  return Boolean(value);
}

async function resolveScopedReturnPeriods({ clientId, financialYearId, filters, db = pool }) {
  const params = [clientId, financialYearId];
  const clauses = ['g.client_id = $1', 'g.financial_year_id = $2'];
  const periodDateExpr = `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`;

  if (filters.returnPeriod) {
    params.push(filters.returnPeriod);
    clauses.push(`g.return_period = $${params.length}`);
  }
  if (filters.startDate) {
    params.push(filters.startDate);
    clauses.push(`${periodDateExpr} >= $${params.length}::date`);
  }
  if (filters.endDate) {
    params.push(filters.endDate);
    clauses.push(`${periodDateExpr} <= $${params.length}::date`);
  }

  const result = await db.query(
    `SELECT g.return_period
     FROM gstr2b_data g
     WHERE ${clauses.join(' AND ')}
       AND g.return_period IS NOT NULL
     GROUP BY g.return_period
     ORDER BY MIN(to_date(g.return_period, 'MMYYYY')) ASC`,
    params
  );
  return result.rows.map((row) => String(row.return_period || '').trim()).filter((period) => /^\d{6}$/.test(period));
}

function parseDateOnly(value) {
  const text = String(value || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

function returnPeriodMonthRange(returnPeriod) {
  const period = normalizeReturnPeriodToken(returnPeriod);
  if (!period) return null;
  const month = Number(period.slice(0, 2));
  const year = Number(period.slice(2));
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return { start, end };
}

async function resolveFinancialYearReturnPeriods({ clientId, financialYearId, filters, db = pool }) {
  if (!clientId || !financialYearId) return [];
  const result = await db.query(
    `SELECT id, year_start, year_end
     FROM financial_years
     WHERE id = $1
       AND client_id = $2
     LIMIT 1`,
    [financialYearId, clientId]
  );
  const financialYear = result.rows[0] || null;
  if (!financialYear) return [];

  let periods = Array.from(buildFinancialYearReturnPeriods(financialYear));
  if (filters?.returnPeriod) {
    const requestedPeriod = normalizeReturnPeriodToken(filters.returnPeriod);
    periods = requestedPeriod && periods.includes(requestedPeriod) ? [requestedPeriod] : [];
  }

  const startDate = parseDateOnly(filters?.startDate);
  const endDate = parseDateOnly(filters?.endDate);
  if (startDate || endDate) {
    periods = periods.filter((period) => {
      const range = returnPeriodMonthRange(period);
      if (!range) return false;
      if (startDate && range.end < startDate) return false;
      if (endDate && range.start > endDate) return false;
      return true;
    });
  }

  return periods;
}

function buildRecordLookupMaps(rows) {
  const byExact = new Map();
  const byDocInvoice = new Map();
  const byPeriodInvoice = new Map();

  const addKey = (map, key, id) => {
    if (!key) return;
    const current = map.get(key);
    if (current) {
      current.push(id);
    } else {
      map.set(key, [id]);
    }
  };

  rows.forEach((row) => {
    const id = toPositiveInt(row.id);
    if (!id) return;
    const period = String(row.return_period || '').trim();
    if (!period) return;
    const docType = normalizeDocType(row.document_type) || null;
    const supplierGstin = normalizeGstin(row.supplier_gstin) || null;
    const invoiceCandidates = [
      normalizeInvoiceToken(row.invoice_number),
      normalizeInvoiceToken(row.note_number),
      normalizeInvoiceToken(row.boe_number),
    ].filter(Boolean);
    invoiceCandidates.forEach((invoice) => {
      addKey(byPeriodInvoice, `${period}|${invoice}`, id);
      if (docType) {
        addKey(byDocInvoice, `${period}|${docType}|${invoice}`, id);
      }
      if (docType && supplierGstin) {
        addKey(byExact, `${period}|${docType}|${supplierGstin}|${invoice}`, id);
      }
    });
  });

  return { byExact, byDocInvoice, byPeriodInvoice };
}

function mapPortalRowsToRecordIds(portalRows, lookupMaps) {
  const updates = new Map();
  const usedIds = new Set();
  let matched = 0;
  let ambiguous = 0;

  const pickCandidate = (candidateIds, invoiceDate) => {
    if (!Array.isArray(candidateIds) || candidateIds.length === 0) return null;
    if (candidateIds.length === 1) return candidateIds[0];
    const free = candidateIds.find((id) => !usedIds.has(id));
    if (free) return free;
    if (invoiceDate) {
      // Keep deterministic behavior when dates are present but all ids are already used.
      return candidateIds[0];
    }
    return null;
  };

  for (const raw of Array.isArray(portalRows) ? portalRows : []) {
    const period = String(firstNonBlankValue(raw.returnPeriod, raw.return_period, raw.rtnprd) || '').trim();
    const invoice = normalizeInvoiceToken(firstNonBlankValue(raw.invoiceNumber, raw.invoice_number, raw.inum, raw.noteNumber, raw.note_number));
    const status = String(firstNonBlankValue(raw.imsStatus, raw.ims_status, raw.action, raw.status) || '').trim();
    if (!period || !invoice || !status) continue;

    const docType = normalizeDocType(firstNonBlankValue(raw.documentType, raw.document_type, raw.inv_typ)) || null;
    const supplierGstin = normalizeGstin(firstNonBlankValue(raw.supplierGstin, raw.supplier_gstin, raw.stin, raw.ctin)) || null;
    const invoiceDate = normalizeDateToken(firstNonBlankValue(raw.invoiceDate, raw.invoice_date, raw.idt));

    const exactKey = docType && supplierGstin ? `${period}|${docType}|${supplierGstin}|${invoice}` : null;
    const docInvoiceKey = docType ? `${period}|${docType}|${invoice}` : null;
    const periodKey = `${period}|${invoice}`;

    const exactIds = exactKey ? lookupMaps.byExact.get(exactKey) || [] : [];
    const docInvoiceIds = docInvoiceKey ? lookupMaps.byDocInvoice.get(docInvoiceKey) || [] : [];
    const periodIds = lookupMaps.byPeriodInvoice.get(periodKey) || [];

    const candidateId = pickCandidate(exactIds, invoiceDate) || pickCandidate(docInvoiceIds, invoiceDate) || pickCandidate(periodIds, invoiceDate);
    if (!candidateId) {
      if (exactIds.length > 1 || docInvoiceIds.length > 1 || periodIds.length > 1) ambiguous += 1;
      continue;
    }

    usedIds.add(candidateId);
    updates.set(candidateId, status);
    matched += 1;
  }

  return { updates, matched, ambiguous };
}

function buildGstr2bFingerprint(record) {
  return createFingerprint([
    record.document_type,
    record.supplier_gstin,
    record.invoice_number,
    record.invoice_date || '',
    record.taxable_value || 0,
    record.igst || 0,
    record.cgst || 0,
    record.sgst || 0,
    record.cess || 0,
    record.invoice_value || 0,
    record.note_number || '',
  ]);
}

function buildPortalImsGstr2bRecord(row, fallbackReturnPeriod = null) {
  if (!row || typeof row !== 'object') return null;
  const invoiceNumber = normalizeInvoiceToken(
    firstNonBlankValue(
      row.invoiceNumber,
      row.invoice_number,
      row.inum,
      row.noteNumber,
      row.note_number,
      row.boeNumber,
      row.boe_number
    )
  );
  if (!invoiceNumber) return null;

  const documentType = normalizeDocType(firstNonBlankValue(row.documentType, row.document_type, row.inv_typ)) || 'B2B';
  const noteNumber = normalizeInvoiceToken(firstNonBlankValue(row.noteNumber, row.note_number, row.nt_num, row.ntnum));
  const boeNumber = normalizeInvoiceToken(firstNonBlankValue(row.boeNumber, row.boe_number, row.benum));
  const isdDocNumber = normalizeInvoiceToken(firstNonBlankValue(row.isdDocNumber, row.isd_doc_number, row.docnum));
  const invoiceDate = normalizeDateToken(firstNonBlankValue(row.invoiceDate, row.invoice_date, row.idt));
  const noteDate = normalizeDateToken(firstNonBlankValue(row.noteDate, row.note_date, row.nt_dt, row.ntdt));
  const boeDate = normalizeDateToken(firstNonBlankValue(row.boeDate, row.boe_date, row.bedt));
  const isdDocDate = normalizeDateToken(firstNonBlankValue(row.isdDocDate, row.isd_doc_date, row.docdt));
  const supplierFilingPeriod = normalizeReturnPeriodToken(firstNonBlankValue(row.supplierFilingPeriod, row.supplier_filing_period, row.supprd));
  const supplierFilingDate = normalizeDateToken(firstNonBlankValue(row.supplierFilingDate, row.supplier_filing_date, row.supfildt));
  const returnPeriod =
    normalizeReturnPeriodToken(firstNonBlankValue(row.returnPeriod, row.return_period, row.rtnprd)) ||
    supplierFilingPeriod ||
    normalizeReturnPeriodToken(fallbackReturnPeriod) ||
    returnPeriodFromDateToken(invoiceDate || noteDate || boeDate || isdDocDate || supplierFilingDate);
  if (!returnPeriod) return null;
  const rawData = row.rawData && typeof row.rawData === 'object' ? row.rawData : row;

  return {
    return_period: returnPeriod,
    generated_date: normalizeDateToken(row.generatedDate || row.generated_date),
    document_type: documentType,
    is_rejected: booleanOrFalse(row.isRejected ?? row.is_rejected),
    supplier_gstin: normalizeGstin(firstNonBlankValue(row.supplierGstin, row.supplier_gstin, row.stin, row.ctin)),
    supplier_name: textOrNull(firstNonBlankValue(row.supplierName, row.supplier_name, row.tradeName, row.trade_name, row.tradenm, row.trdnm, row.lgnm)),
    trade_name: textOrNull(firstNonBlankValue(row.tradeName, row.trade_name, row.tradenm, row.trdnm, row.supplierName, row.supplier_name, row.lgnm)),
    supplier_filing_period: supplierFilingPeriod,
    supplier_filing_date: supplierFilingDate,
    invoice_number: invoiceNumber,
    invoice_date: invoiceDate,
    invoice_value: numberOrZero(firstNonBlankValue(row.invoiceValue, row.invoice_value, row.val)),
    place_of_supply: textOrNull(firstNonBlankValue(row.placeOfSupply, row.place_of_supply, row.pos)),
    reverse_charge: textOrNull(firstNonBlankValue(row.reverseCharge, row.reverse_charge, row.rev)) || 'N',
    taxable_value: numberOrZero(firstNonBlankValue(row.taxableValue, row.taxable_value, row.txval)),
    igst: numberOrZero(firstNonBlankValue(row.igst, row.iamt)),
    cgst: numberOrZero(firstNonBlankValue(row.cgst, row.camt)),
    sgst: numberOrZero(firstNonBlankValue(row.sgst, row.samt)),
    cess: numberOrZero(firstNonBlankValue(row.cess, row.csamt)),
    itc_availability: textOrNull(firstNonBlankValue(row.itcAvailability, row.itc_availability, row.itcavl)) || 'Y',
    reason: textOrNull(row.reason),
    irn: textOrNull(row.irn),
    irn_date: normalizeDateToken(row.irnDate || row.irn_date),
    source_type: textOrNull(firstNonBlankValue(row.sourceType, row.source_type, row.sourceForm, row.srcform)) || 'IMS Portal',
    ims_status: textOrNull(firstNonBlankValue(row.imsStatus, row.ims_status, row.action, row.status)),
    note_type: textOrNull(firstNonBlankValue(row.noteType, row.note_type, row.ntty, row.typ)),
    note_number: noteNumber,
    note_date: noteDate,
    original_invoice_number: normalizeInvoiceToken(firstNonBlankValue(row.originalInvoiceNumber, row.original_invoice_number, row.oinum, row.orginum)),
    original_invoice_date: normalizeDateToken(firstNonBlankValue(row.originalInvoiceDate, row.original_invoice_date, row.oidt, row.orgidt)),
    port_code: textOrNull(firstNonBlankValue(row.portCode, row.port_code, row.portcd)),
    boe_number: boeNumber,
    boe_date: boeDate,
    isd_doc_number: isdDocNumber,
    isd_doc_date: isdDocDate,
    isd_doc_type: textOrNull(row.isdDocType || row.isd_doc_type),
    raw_data: rawData,
  };
}

async function resolveSelectedGstinId(db, clientId, selectedGstin) {
  const gstin = normalizeGstin(selectedGstin);
  if (!clientId || !gstin) return null;
  const result = await db.query(
    `SELECT id
     FROM client_gstins
     WHERE client_id = $1
       AND gstin = $2
     LIMIT 1`,
    [clientId, gstin]
  );
  return result.rows[0]?.id || null;
}

async function upsertPortalImsRows(db, { clientId, financialYearId, selectedGstin, rows, fallbackReturnPeriod = null }) {
  if (!clientId || !financialYearId || !Array.isArray(rows) || rows.length === 0) {
    return { upserted: 0, skipped: Array.isArray(rows) ? rows.length : 0 };
  }
  const gstinId = await resolveSelectedGstinId(db, clientId, selectedGstin);
  let upserted = 0;
  let skipped = 0;

  for (const row of rows) {
    const record = buildPortalImsGstr2bRecord(row, fallbackReturnPeriod);
    if (!record) {
      skipped += 1;
      continue;
    }
    const fingerprint = buildGstr2bFingerprint(record);
    const result = await db.query(
      `INSERT INTO gstr2b_data (
        client_id, financial_year_id, return_period, generated_date, document_type, is_rejected,
        supplier_gstin, supplier_name, trade_name, supplier_filing_period, supplier_filing_date,
        invoice_number, invoice_date, invoice_value, place_of_supply, reverse_charge,
        taxable_value, igst, cgst, sgst, cess, itc_availability, reason,
        irn, irn_date, source_type, ims_status, note_type, note_number, note_date,
        original_invoice_number, original_invoice_date, port_code, boe_number, boe_date,
        isd_doc_number, isd_doc_date, isd_doc_type, raw_data, gstin_id, fingerprint
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39::jsonb, $40, $41)
      ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
      WHERE fingerprint IS NOT NULL
      DO UPDATE SET
        generated_date = COALESCE(EXCLUDED.generated_date, gstr2b_data.generated_date),
        document_type = COALESCE(EXCLUDED.document_type, gstr2b_data.document_type),
        is_rejected = EXCLUDED.is_rejected,
        supplier_gstin = COALESCE(EXCLUDED.supplier_gstin, gstr2b_data.supplier_gstin),
        supplier_name = COALESCE(EXCLUDED.supplier_name, gstr2b_data.supplier_name),
        trade_name = COALESCE(EXCLUDED.trade_name, gstr2b_data.trade_name),
        supplier_filing_period = COALESCE(EXCLUDED.supplier_filing_period, gstr2b_data.supplier_filing_period),
        supplier_filing_date = COALESCE(EXCLUDED.supplier_filing_date, gstr2b_data.supplier_filing_date),
        invoice_date = COALESCE(EXCLUDED.invoice_date, gstr2b_data.invoice_date),
        invoice_value = CASE WHEN EXCLUDED.invoice_value <> 0 THEN EXCLUDED.invoice_value ELSE gstr2b_data.invoice_value END,
        place_of_supply = COALESCE(EXCLUDED.place_of_supply, gstr2b_data.place_of_supply),
        reverse_charge = COALESCE(EXCLUDED.reverse_charge, gstr2b_data.reverse_charge),
        taxable_value = CASE WHEN EXCLUDED.taxable_value <> 0 THEN EXCLUDED.taxable_value ELSE gstr2b_data.taxable_value END,
        igst = CASE WHEN EXCLUDED.igst <> 0 THEN EXCLUDED.igst ELSE gstr2b_data.igst END,
        cgst = CASE WHEN EXCLUDED.cgst <> 0 THEN EXCLUDED.cgst ELSE gstr2b_data.cgst END,
        sgst = CASE WHEN EXCLUDED.sgst <> 0 THEN EXCLUDED.sgst ELSE gstr2b_data.sgst END,
        cess = CASE WHEN EXCLUDED.cess <> 0 THEN EXCLUDED.cess ELSE gstr2b_data.cess END,
        itc_availability = COALESCE(EXCLUDED.itc_availability, gstr2b_data.itc_availability),
        reason = COALESCE(EXCLUDED.reason, gstr2b_data.reason),
        irn = COALESCE(EXCLUDED.irn, gstr2b_data.irn),
        irn_date = COALESCE(EXCLUDED.irn_date, gstr2b_data.irn_date),
        source_type = COALESCE(EXCLUDED.source_type, gstr2b_data.source_type),
        ims_status = COALESCE(EXCLUDED.ims_status, gstr2b_data.ims_status),
        note_type = COALESCE(EXCLUDED.note_type, gstr2b_data.note_type),
        note_number = COALESCE(EXCLUDED.note_number, gstr2b_data.note_number),
        note_date = COALESCE(EXCLUDED.note_date, gstr2b_data.note_date),
        original_invoice_number = COALESCE(EXCLUDED.original_invoice_number, gstr2b_data.original_invoice_number),
        original_invoice_date = COALESCE(EXCLUDED.original_invoice_date, gstr2b_data.original_invoice_date),
        port_code = COALESCE(EXCLUDED.port_code, gstr2b_data.port_code),
        boe_number = COALESCE(EXCLUDED.boe_number, gstr2b_data.boe_number),
        boe_date = COALESCE(EXCLUDED.boe_date, gstr2b_data.boe_date),
        isd_doc_number = COALESCE(EXCLUDED.isd_doc_number, gstr2b_data.isd_doc_number),
        isd_doc_date = COALESCE(EXCLUDED.isd_doc_date, gstr2b_data.isd_doc_date),
        isd_doc_type = COALESCE(EXCLUDED.isd_doc_type, gstr2b_data.isd_doc_type),
        raw_data = COALESCE(gstr2b_data.raw_data, '{}'::jsonb) || EXCLUDED.raw_data,
        gstin_id = COALESCE(EXCLUDED.gstin_id, gstr2b_data.gstin_id)`,
      [
        clientId,
        financialYearId,
        record.return_period,
        record.generated_date,
        record.document_type,
        record.is_rejected,
        record.supplier_gstin,
        record.supplier_name,
        record.trade_name,
        record.supplier_filing_period,
        record.supplier_filing_date,
        record.invoice_number,
        record.invoice_date,
        record.invoice_value,
        record.place_of_supply,
        record.reverse_charge,
        record.taxable_value,
        record.igst,
        record.cgst,
        record.sgst,
        record.cess,
        record.itc_availability,
        record.reason,
        record.irn,
        record.irn_date,
        record.source_type,
        record.ims_status,
        record.note_type,
        record.note_number,
        record.note_date,
        record.original_invoice_number,
        record.original_invoice_date,
        record.port_code,
        record.boe_number,
        record.boe_date,
        record.isd_doc_number,
        record.isd_doc_date,
        record.isd_doc_type,
        JSON.stringify(record.raw_data || row),
        gstinId,
        fingerprint,
      ]
    );
    upserted += result.rowCount || 0;
  }

  return { upserted, skipped };
}

async function applyImsStatusUpdates(db, updates) {
  const entries = Array.from(updates.entries());
  if (entries.length === 0) return 0;
  const values = [];
  const params = [];
  let paramIndex = 1;
  entries.forEach(([recordId, status]) => {
    values.push(`($${paramIndex++}::int, $${paramIndex++}::text)`);
    params.push(recordId, status);
  });
  const result = await db.query(
    `UPDATE gstr2b_data g
     SET ims_status = src.ims_status
     FROM (VALUES ${values.join(',')}) AS src(id, ims_status)
     WHERE g.id = src.id`,
    params
  );
  return result.rowCount || 0;
}

async function logGstActivity({
  clientId,
  financialYearId = null,
  moduleKey,
  actionType,
  severity = 'info',
  entityType = null,
  entityIds = null,
  details = null,
  createdBy = null,
}) {
  try {
    await pool.query(
      `INSERT INTO gst_activity_log (
         client_id,
         financial_year_id,
         module_key,
         action_type,
         severity,
         entity_type,
         entity_ids,
         details,
         created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`,
      [
        clientId,
        financialYearId,
        moduleKey,
        actionType,
        severity,
        entityType,
        entityIds ? JSON.stringify(entityIds) : null,
        details ? JSON.stringify(details) : null,
        createdBy,
      ]
    );
  } catch (error) {
    console.error('IMS activity log error:', error);
  }
}

function sanitizePortalFetchFilename(value, fallback = 'ims_portal_fetch.json') {
  const raw = String(value || fallback).replace(/\\/g, '/').split(/[?#]/)[0];
  const base = path.basename(raw) || fallback;
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 180);
  return cleaned || fallback;
}

function timestampForFilename() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function inferPortalFetchContentType(filename, buffer, explicitType) {
  const explicit = String(explicitType || '').trim();
  if (explicit) return explicit;
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.zip') || (Buffer.isBuffer(buffer) && buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    return 'application/zip';
  }
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function ensurePortalFetchFileExtension(filename, contentType) {
  const lower = String(filename || '').toLowerCase();
  const type = String(contentType || '').toLowerCase();
  const base = /\.(zip|json|xlsx|xls)$/i.test(String(filename || ''))
    ? String(filename).replace(/\.(zip|json|xlsx|xls)$/i, '')
    : filename;
  if (type.includes('spreadsheet') || type.includes('excel')) return `${base}.xlsx`;
  if (type.includes('zip')) return `${base}.zip`;
  if (type.includes('json')) return `${base}.json`;
  if (lower.endsWith('.zip') || lower.endsWith('.json') || lower.endsWith('.xlsx') || lower.endsWith('.xls')) return filename;
  return filename;
}

async function savePortalFetchDownloadFile({
  clientId,
  financialYearId = null,
  selectedGstin = null,
  returnPeriods = [],
  portalResult = {},
  portalRows = [],
}) {
  const directFile = portalResult?.downloadFile || null;
  let buffer = Buffer.isBuffer(directFile?.buffer) ? directFile.buffer : null;
  if (!buffer || buffer.length === 0) {
    return null;
  }
  let filename = sanitizePortalFetchFilename(directFile?.filename || portalResult?.filename || '');
  let contentType = inferPortalFetchContentType(filename, buffer, directFile?.contentType);
  filename = ensurePortalFetchFileExtension(filename, contentType);
  let storedFrom = 'portal_download';

  const clientDir = `client-${toPositiveInt(clientId) || 'unknown'}`;
  const fyDir = financialYearId ? `fy-${toPositiveInt(financialYearId) || financialYearId}` : 'fy-unknown';
  const targetDir = path.resolve(path.join(PORTAL_FETCH_DOWNLOAD_ROOT, clientDir, fyDir));
  if (!targetDir.startsWith(PORTAL_FETCH_DOWNLOAD_ROOT + path.sep) && targetDir !== PORTAL_FETCH_DOWNLOAD_ROOT) {
    throw new Error('Invalid portal fetch download directory.');
  }

  await fs.promises.mkdir(targetDir, { recursive: true });
  const storedFilename = `${timestampForFilename()}_${filename}`;
  const targetPath = path.resolve(path.join(targetDir, storedFilename));
  if (!targetPath.startsWith(PORTAL_FETCH_DOWNLOAD_ROOT + path.sep)) {
    throw new Error('Invalid portal fetch download path.');
  }
  await fs.promises.writeFile(targetPath, buffer);

  return {
    path: path.relative(UPLOADS_ROOT, targetPath).replace(/\\/g, '/'),
    filename,
    contentType,
    bytes: buffer.length,
    storedFrom,
  };
}

function resolvePortalFetchStoredFilePath(storedPath) {
  const normalized = String(storedPath || '').replace(/\\/g, '/').trim();
  if (!normalized || normalized.includes('\0') || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return null;
  }
  if (!normalized.startsWith('portal-fetch/ims/')) return null;
  const targetPath = path.resolve(path.join(UPLOADS_ROOT, normalized));
  if (!targetPath.startsWith(PORTAL_FETCH_DOWNLOAD_ROOT + path.sep)) return null;
  return targetPath;
}

async function appendImsActionHistory({
  db = pool,
  clientId,
  financialYearId,
  actorId,
  actionSource,
  notes,
  actionStatus,
  recordIds,
  previousStatusMap,
  context = null,
}) {
  if (!Array.isArray(recordIds) || recordIds.length === 0) return;
  const values = [];
  const params = [];
  let index = 1;
  recordIds.forEach((recordId) => {
    values.push(`($${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}::jsonb)`);
    params.push(
      clientId,
      financialYearId,
      recordId,
      previousStatusMap.get(recordId) || null,
      actionStatus,
      actionSource || 'manual',
      notes || null,
      actorId || null,
      context ? JSON.stringify(context) : null
    );
  });
  await db.query(
    `INSERT INTO ims_action_history (
       client_id,
       financial_year_id,
       gstr2b_id,
       previous_action_status,
       new_action_status,
       action_source,
       notes,
       acted_by,
       context
     ) VALUES ${values.join(',')}`,
    params
  );
}

async function applyImsAction({
  clientId,
  financialYearId,
  recordIds,
  actionStatus,
  notes,
  actorId,
  actionSource = 'manual',
  db = pool,
  context = null,
}) {
  const validRecords = await db.query(
    `SELECT id
     FROM gstr2b_data
     WHERE client_id = $1
       AND financial_year_id = $2
       AND id = ANY($3::int[])`,
    [clientId, financialYearId, recordIds]
  );

  const validIds = validRecords.rows.map((row) => row.id);
  if (validIds.length === 0) {
    return { updated: 0, recordIds: [], lockedRecordIds: [] };
  }

  const lockedResult = await db.query(
    `SELECT g.id
     FROM gstr2b_data g
     LEFT JOIN gstr3b_data g3
       ON g3.client_id = g.client_id
      AND g3.financial_year_id = g.financial_year_id
      AND g3.return_period = g.return_period
     WHERE g.client_id = $1
       AND g.financial_year_id = $2
       AND g.id = ANY($3::int[])
       AND ${GSTR3B_FILED_EXPR}`,
    [clientId, financialYearId, validIds]
  );
  const lockedIdSet = new Set(lockedResult.rows.map((row) => row.id));
  const targetIds = validIds.filter((id) => !lockedIdSet.has(id));
  const lockedIds = validIds.filter((id) => lockedIdSet.has(id));

  if (targetIds.length === 0) {
    return { updated: 0, recordIds: [], lockedRecordIds: lockedIds };
  }

  const previousActions = await db.query(
    `SELECT gstr2b_id, action_status
     FROM ims_actions
     WHERE client_id = $1
       AND financial_year_id = $2
       AND gstr2b_id = ANY($3::int[])`,
    [clientId, financialYearId, targetIds]
  );
  const previousStatusMap = new Map(previousActions.rows.map((row) => [row.gstr2b_id, row.action_status]));

  if (actionStatus === 'NO_ACTION') {
    const cleared = await db.query(
      `DELETE FROM ims_actions
       WHERE client_id = $1
          AND financial_year_id = $2
          AND gstr2b_id = ANY($3::int[])`,
      [clientId, financialYearId, targetIds]
    );
    await appendImsActionHistory({
      db,
      clientId,
      financialYearId,
      actorId,
      actionSource,
      notes,
      actionStatus,
      recordIds: targetIds,
      previousStatusMap,
      context,
    });
    return {
      updated: cleared.rowCount || 0,
      recordIds: targetIds,
      lockedRecordIds: lockedIds,
    };
  }

  const updated = await db.query(
    `INSERT INTO ims_actions (
       client_id,
       financial_year_id,
       gstr2b_id,
       action_status,
       action_source,
       notes,
       acted_by,
       acted_at,
       updated_at
     )
     SELECT
       $1,
       $2,
       ids.id,
       $4,
       $5,
       $6,
       $7,
       CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP
     FROM unnest($3::int[]) AS ids(id)
     ON CONFLICT (client_id, financial_year_id, gstr2b_id)
     DO UPDATE SET
       action_status = EXCLUDED.action_status,
       action_source = EXCLUDED.action_source,
       notes = EXCLUDED.notes,
       acted_by = EXCLUDED.acted_by,
       acted_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP
     RETURNING gstr2b_id`,
     [clientId, financialYearId, targetIds, actionStatus, actionSource, notes, actorId]
  );
  await appendImsActionHistory({
    db,
    clientId,
    financialYearId,
    actorId,
    actionSource,
    notes,
    actionStatus,
    recordIds: targetIds,
    previousStatusMap,
    context,
  });

  return {
    updated: updated.rowCount || 0,
    recordIds: targetIds,
    lockedRecordIds: lockedIds,
  };
}

function toCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function rowsToCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set())
  );
  const header = columns.join(',');
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row?.[column])).join(','))
    .join('\n');
  return `${header}\n${body}`;
}

function rowsToXlsxBuffer(rows, sheetName = 'IMS') {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(Array.isArray(rows) ? rows : []);
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

function appendRecordFilters(filters, params) {
  const clauses = [];
  const periodDateExpr = `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`;

  if (filters.returnPeriod) {
    params.push(filters.returnPeriod);
    clauses.push(`g.return_period = $${params.length}`);
  }
  if (filters.startDate) {
    params.push(filters.startDate);
    clauses.push(`${periodDateExpr} >= $${params.length}::date`);
  }
  if (filters.endDate) {
    params.push(filters.endDate);
    clauses.push(`${periodDateExpr} <= $${params.length}::date`);
  }
  if (filters.documentType) {
    params.push(filters.documentType);
    clauses.push(`UPPER(COALESCE(g.document_type, '')) = $${params.length}`);
  }
  if (filters.gstin) {
    params.push(filters.gstin);
    clauses.push(`UPPER(COALESCE(g.supplier_gstin, '')) = UPPER($${params.length})`);
  }
  if (filters.isRejected !== null) {
    params.push(filters.isRejected);
    clauses.push(`g.is_rejected = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    clauses.push(
      `(
        UPPER(COALESCE(g.invoice_number, '')) LIKE UPPER($${params.length})
        OR UPPER(COALESCE(g.supplier_gstin, '')) LIKE UPPER($${params.length})
        OR UPPER(COALESCE(g.supplier_name, '')) LIKE UPPER($${params.length})
        OR UPPER(COALESCE(g.trade_name, '')) LIKE UPPER($${params.length})
      )`
    );
  }

  return clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
}

function buildImsBaseCte(filters, params, gstinScope = null) {
  const recordFilterSql = appendRecordFilters(filters, params);
  let gstinScopeSql = '';
  if (gstinScope?.gstinId) {
    params.push(gstinScope.gstinId);
    gstinScopeSql = ` AND g.gstin_id = $${params.length}`;
  } else if (gstinScope?.requested) {
    gstinScopeSql = ` AND 1 = 0`;
  }
  return `
    WITH raw AS (
      SELECT
        g.id,
        g.client_id,
        g.financial_year_id,
        g.return_period,
        g.generated_date,
        g.document_type,
        g.is_rejected,
        g.supplier_gstin,
        g.supplier_name,
        g.trade_name,
        g.supplier_filing_period,
        g.supplier_filing_date,
        g.invoice_number,
        g.invoice_date,
        g.place_of_supply,
        g.reverse_charge,
        g.taxable_value,
        g.igst,
        g.cgst,
        g.sgst,
        g.cess,
        g.invoice_value,
        g.itc_availability,
        g.reason,
        g.irn,
        g.irn_date,
        g.source_type,
        g.note_type,
        g.note_number,
        g.note_date,
        g.original_invoice_number,
        g.original_invoice_date,
        g.port_code,
        g.boe_number,
        g.boe_date,
        g.isd_doc_number,
        g.isd_doc_date,
        g.isd_doc_type,
        g.raw_data,
        g.gstin_id,
        g.fingerprint,
        g.ims_status AS source_ims_status,
        ia.action_status AS manual_action_status,
        ia.action_source,
        ia.notes AS action_notes,
        ia.acted_at,
        (${GSTR3B_FILED_EXPR}) AS gstr3b_filed,
        CASE
          WHEN ia.action_status IS NOT NULL THEN ia.action_status
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('accepted', 'accept', 'a') THEN 'ACCEPTED'
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('rejected', 'reject', 'r') THEN 'REJECTED'
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('pending', 'p') THEN 'PENDING'
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('noaction', 'none', 'na', 'noresponse') THEN 'NO_ACTION'
          ELSE 'NO_ACTION'
        END AS normalized_status
      FROM gstr2b_data g
      LEFT JOIN ims_actions ia
        ON ia.gstr2b_id = g.id
       AND ia.client_id = g.client_id
       AND ia.financial_year_id = g.financial_year_id
      LEFT JOIN client_gstins cg
        ON cg.id = g.gstin_id
      LEFT JOIN gstr3b_data g3
        ON g3.client_id = g.client_id
       AND g3.financial_year_id = g.financial_year_id
       AND g3.return_period = g.return_period
       AND (
         g.gstin_id IS NULL
         OR g3.gstin_id = g.gstin_id
         OR (
           g3.gstin_id IS NULL
           AND cg.gstin IS NOT NULL
           AND UPPER(COALESCE(g3.gstin, '')) = UPPER(cg.gstin)
         )
       )
      WHERE g.client_id = $1
        AND g.financial_year_id = $2
        ${recordFilterSql}
        ${gstinScopeSql}
    ),
    base AS (
      SELECT
        raw.*,
        CASE
          WHEN raw.normalized_status IN ('NO_ACTION', 'PENDING') AND raw.gstr3b_filed THEN 'DEEMED_ACCEPTED'
          ELSE raw.normalized_status
        END AS effective_status
      FROM raw
    )
  `;
}

function parseBaseFilters(req) {
  const input = isRecord(req?.query) ? req.query : {};
  return parseBaseFiltersInput(input);
}

function parseBaseFiltersInput(input) {
  const source = isRecord(input) ? input : {};
  const returnPeriod = String(source.returnPeriod ?? source.return_period ?? '').trim();
  const startDate = String(source.start_date ?? source.startDate ?? '').trim();
  const endDate = String(source.end_date ?? source.endDate ?? '').trim();
  const documentType = String(source.document_type ?? source.documentType ?? '').trim().toUpperCase();
  const search = String(source.search ?? '').trim();
  const gstin = String(source.gstin ?? source.supplier_gstin ?? source.supplierGstin ?? '').trim().toUpperCase();
  const isRejectedRaw = String(source.is_rejected ?? source.isRejected ?? '').trim().toLowerCase();
  const isRejected = isRejectedRaw === 'true' ? true : isRejectedRaw === 'false' ? false : null;
  return {
    returnPeriod: returnPeriod || null,
    startDate: startDate || null,
    endDate: endDate || null,
    documentType: documentType || null,
    search: search || null,
    gstin: gstin || null,
    isRejected,
  };
}

async function resolveFilteredRecordIds({
  clientId,
  financialYearId,
  filters,
  statusFilter = 'ALL',
  gstinScope = null,
  db = pool,
}) {
  const params = [clientId, financialYearId];
  const baseCte = buildImsBaseCte(filters, params, gstinScope);
  let statusWhere = '';
  if (statusFilter !== 'ALL') {
    params.push(statusFilter);
    statusWhere = ` WHERE effective_status = $${params.length}`;
  }

  const result = await db.query(
    `${baseCte}
     SELECT id
     FROM base${statusWhere}
     ORDER BY COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) DESC, id DESC`,
    params
  );

  return result.rows.map((row) => row.id);
}

function normalizePortalActionComparable(value) {
  const compact = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (compact === 'A' || compact === 'ACCEPT' || compact === 'ACCEPTED') return 'ACCEPTED';
  if (compact === 'R' || compact === 'REJECT' || compact === 'REJECTED') return 'REJECTED';
  if (compact === 'P' || compact === 'PENDING') return 'PENDING';
  if (['NOACTION', 'NONE', 'NA', 'NIL', 'NO'].includes(compact)) return 'NO_ACTION';
  return compact || 'NO_ACTION';
}

function readRawDataFlag(rawData, keys) {
  const source = isRecord(rawData) ? rawData : {};
  const wanted = new Set(keys.map((key) => String(key || '').toLowerCase()));
  for (const [key, value] of Object.entries(source)) {
    if (!wanted.has(String(key || '').toLowerCase())) continue;
    const text = String(value ?? '').trim().toLowerCase();
    return value === true || text === 'true' || text === 'y' || text === 'yes' || text === '1';
  }
  return false;
}

async function resolvePortalPushTargets({
  clientId,
  financialYearId,
  recordIds,
  applyAllFiltered,
  filters,
  statusFilter,
  gstinScope = null,
  db = pool,
}) {
  const params = [clientId, financialYearId];
  const baseCte = buildImsBaseCte(filters, params, gstinScope);
  const whereClauses = [
    `manual_action_status IN ('ACCEPTED', 'REJECTED', 'PENDING')`,
  ];
  if (statusFilter !== 'ALL') {
    params.push(statusFilter);
    whereClauses.push(`effective_status = $${params.length}`);
  }
  if (!applyAllFiltered) {
    params.push(recordIds);
    whereClauses.push(`id = ANY($${params.length}::int[])`);
  }
  const result = await db.query(
    `${baseCte}
     SELECT
       id,
       return_period,
       document_type,
       supplier_gstin,
       invoice_number,
       invoice_date,
       note_number,
       note_date,
       boe_number,
       boe_date,
       source_ims_status,
       manual_action_status,
       action_notes,
       raw_data,
       gstr3b_filed
     FROM base
     WHERE ${whereClauses.join(' AND ')}
     ORDER BY
       manual_action_status,
       COALESCE(invoice_date, note_date, boe_date, to_date(return_period, 'MMYYYY')) DESC,
       id DESC`,
    params
  );

  const skipped = [];
  const targets = [];
  for (const row of result.rows || []) {
    const localStatus = normalizePortalActionComparable(row.manual_action_status);
    const portalStatus = normalizePortalActionComparable(row.source_ims_status);
    if (!['ACCEPTED', 'REJECTED', 'PENDING'].includes(localStatus)) {
      skipped.push({ id: row.id, reason: 'unsupported_local_status', localStatus });
      continue;
    }
    if (row.gstr3b_filed) {
      skipped.push({ id: row.id, reason: 'gstr3b_filed', localStatus });
      continue;
    }
    if (localStatus === portalStatus) {
      skipped.push({ id: row.id, reason: 'already_same_as_portal', localStatus, portalStatus });
      continue;
    }
    if (
      localStatus === 'PENDING' &&
      readRawDataFlag(row.raw_data, ['ispendactblocked', 'isPendingActionBlocked', 'pendingActionBlocked'])
    ) {
      skipped.push({ id: row.id, reason: 'pending_action_blocked', localStatus, portalStatus });
      continue;
    }
    targets.push({
      id: row.id,
      actionStatus: localStatus,
      sourceStatus: portalStatus,
      documentType: row.document_type || null,
      returnPeriod: row.return_period || null,
      supplierGstin: row.supplier_gstin || null,
      invoiceNumber: row.invoice_number || null,
      invoiceDate: row.invoice_date || null,
      noteNumber: row.note_number || null,
      noteDate: row.note_date || null,
      boeNumber: row.boe_number || null,
      boeDate: row.boe_date || null,
      notes: row.action_notes || null,
    });
  }
  return { targets, skipped, selectedCount: result.rows.length };
}

const handlePortalCaptcha = async (req, res) => {
  try {
    const clientId = resolveClientIdFromRequest(req);
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const selectedGstin = await resolveSelectedGstin(
      pool,
      clientId,
      req.headers['x-selected-gstin'],
      req.headers['x-company-gstin'],
      req.query?.gstin
    );
    if (!selectedGstin) {
      return res.status(400).json({
        success: false,
        message: 'No valid GSTIN found for selected entity. Select entity GSTIN and retry.',
      });
    }

    const { username: gstnUsername, password: gstnPassword } = await resolveGstPortalCredentials(
      pool,
      req,
      clientId,
      selectedGstin
    );
    if (!gstnUsername || !gstnPassword) {
      return res.status(400).json({
        success: false,
        message: 'GST portal username/password not configured for selected GSTIN. Update GSTN credentials in Client GSTIN settings.',
      });
    }

    const captchaSession = await createGstPortalCaptchaSession({
      timeoutMs: PORTAL_PLAYWRIGHT_TIMEOUT_MS,
      preferApiContext: false,
      gstin: selectedGstin || undefined,
      username: gstnUsername,
      password: gstnPassword,
    });

    return res.json({
      success: true,
      message: 'Captcha loaded. Enter captcha and fetch IMS from GST portal.',
      data: {
        captchaToken: captchaSession.token,
        captchaImage: captchaSession.imageDataUrl,
        expiresInSeconds: captchaSession.expiresInSeconds,
      },
    });
  } catch (error) {
    const message = buildGstPortalImsErrorMessage(error, {
      maxAttempts: PORTAL_MAX_RETRY_ATTEMPTS,
    });
    console.error('IMS captcha fetch error:', error);
    return res.status(500).json({ success: false, message });
  }
};

router.get('/portal-captcha/:clientId', handlePortalCaptcha);
router.get('/portal-captcha', handlePortalCaptcha);

const handlePortalDebugLogs = async (req, res) => {
  try {
    const clientId = resolveClientIdFromRequest(req);
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    const limit = Math.min(300, Math.max(1, toPositiveInt(req.query.limit) || 80));
    const selectedGstin = normalizeGstin(req.headers['x-selected-gstin'] || req.query?.gstin);
    const logs = getRecentImsPortalLogs({
      limit,
      gstin: selectedGstin || undefined,
    });
    return res.json({
      success: true,
      message: `Fetched ${logs.length} IMS portal debug log(s).`,
      data: {
        clientId,
        gstin: selectedGstin || null,
        generatedAt: new Date().toISOString(),
        logs,
      },
    });
  } catch (error) {
    console.error('IMS portal debug fetch error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load IMS portal debug logs.' });
  }
};

router.get('/portal-debug/:clientId', handlePortalDebugLogs);
router.get('/portal-debug', handlePortalDebugLogs);

const handleFetchPortal = async (req, res) => {
  if (req.socket) req.socket.setTimeout(360000);
  const db = await pool.connect();
  let selectedGstinForLogs = null;
  try {
    const clientId = resolveClientIdFromRequest(req);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query?.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const scopedClient = await db.query(
      `SELECT id
       FROM clients
       WHERE id = $1
       LIMIT 1`,
      [clientId]
    );
    if (!scopedClient.rows.length) {
      return res.status(404).json({ success: false, message: 'Client not found.' });
    }

    const selectedGstin = await resolveSelectedGstin(
      db,
      clientId,
      req.headers['x-selected-gstin'],
      req.headers['x-company-gstin'],
      req.body?.gstin,
      req.query?.gstin
    );
    selectedGstinForLogs = selectedGstin;
    if (!selectedGstin) {
      return res.status(400).json({
        success: false,
        message: 'No valid GSTIN found for selected entity. Select entity GSTIN and retry.',
      });
    }

    const { username: gstnUsername, password: gstnPassword } = await resolveGstPortalCredentials(
      db,
      req,
      clientId,
      selectedGstin
    );
    if (!gstnUsername || !gstnPassword) {
      return res.status(400).json({
        success: false,
        message: 'GST portal username/password not configured for selected GSTIN. Update GSTN credentials in Client GSTIN settings.',
      });
    }

    const captchaToken = String(req.body?.captchaToken || '').trim();
    const captchaValue = String(req.body?.captcha || '').trim();
    if (!captchaToken || !captchaValue) {
      return res.status(400).json({
        success: false,
        message: 'Captcha token and captcha value are required.',
      });
    }

    const filters = parseBaseFiltersInput(req.body || {});
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }
    const downloadMode = normalizePortalDownloadMode(
      req.body?.downloadMode || req.body?.portalDownloadMode || req.body?.portalFileMode || req.query?.downloadMode
    );
    const portalFileType = normalizePortalFileType(
      req.body?.portalFileType || req.body?.fileType || req.body?.downloadFormat || req.query?.portalFileType || req.query?.fileType
    );

    let returnPeriods = await resolveScopedReturnPeriods({
      clientId,
      financialYearId,
      filters,
      db,
    });
    if (returnPeriods.length === 0 && filters.returnPeriod) {
      returnPeriods = [normalizeReturnPeriodToken(filters.returnPeriod)].filter(Boolean);
    }
    if (returnPeriods.length === 0) {
      returnPeriods = await resolveFinancialYearReturnPeriods({
        clientId,
        financialYearId,
        filters,
        db,
      });
    }

    const portalResult = await fetchPortalImsRowsViaPlaywright({
      captchaToken,
      captchaValue,
      gstin: selectedGstin,
      username: gstnUsername,
      password: gstnPassword,
      returnPeriods,
      options: {
        timeoutMs: PORTAL_PLAYWRIGHT_TIMEOUT_MS,
        maxAttempts: PORTAL_MAX_RETRY_ATTEMPTS,
        preferApiContext: false,
        downloadMode,
        portalFileType,
      },
    });
    const portalRows = Array.isArray(portalResult?.rows) ? portalResult.rows : [];

    await db.query('BEGIN');
    const portalImport = await upsertPortalImsRows(db, {
      clientId,
      financialYearId,
      selectedGstin,
      rows: portalRows,
      fallbackReturnPeriod: returnPeriods.length === 1 ? returnPeriods[0] : null,
    });

    let targetResult;
    if (returnPeriods.length > 0) {
      targetResult = await db.query(
        `SELECT id, return_period, document_type, supplier_gstin, invoice_number, note_number, boe_number, invoice_date
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)`,
        [clientId, financialYearId, returnPeriods]
      );
    } else {
      targetResult = await db.query(
        `SELECT id, return_period, document_type, supplier_gstin, invoice_number, note_number, boe_number, invoice_date
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2`,
        [clientId, financialYearId]
      );
    }
    const lookupMaps = buildRecordLookupMaps(targetResult.rows || []);
    const mapping = mapPortalRowsToRecordIds(portalRows, lookupMaps);

    const updated = await applyImsStatusUpdates(db, mapping.updates);
    await db.query('COMMIT');
    portalResult.importedRecords = portalImport.upserted;
    portalResult.skippedRecords = portalImport.skipped;
    const portalDownloadFile = await savePortalFetchDownloadFile({
      clientId,
      financialYearId,
      selectedGstin,
      returnPeriods,
      portalResult,
      portalRows,
    }).catch((error) => {
      console.error('IMS portal fetch file save error:', error);
      return null;
    });

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'ims',
      actionType: 'ims_portal_fetch',
      severity: 'info',
      entityType: 'gstr2b_record',
      entityIds: Array.from(mapping.updates.keys()),
      details: {
        gstin: selectedGstin,
        periods: returnPeriods,
        attempts: toPositiveInt(portalResult?.attemptsUsed) || 1,
        portalBase: portalResult?.basePath || null,
        portalFileType,
        downloadMode,
        downloadSource: portalResult?.downloadSource || null,
        portalFilename: portalResult?.filename || null,
        portalFileGeneratedAt: portalResult?.generatedAtText || null,
        portalDownloadFile,
        portalRows: portalRows.length,
        portalImported: portalImport.upserted,
        portalImportSkipped: portalImport.skipped,
        matched: mapping.matched,
        ambiguous: mapping.ambiguous,
        updated,
      },
      createdBy: toPositiveInt(req.user?.id),
    });

    return res.json({
      success: true,
      message: buildPortalFetchSuccessMessage(selectedGstin, updated, portalResult),
      data: {
        gstin: selectedGstin,
        periods: returnPeriods.length,
        periodList: returnPeriods,
        portalRows: portalRows.length,
        portalImported: portalImport.upserted,
        portalImportSkipped: portalImport.skipped,
        matched: mapping.matched,
        ambiguous: mapping.ambiguous,
        updated,
        attempts: toPositiveInt(portalResult?.attemptsUsed) || 1,
        portalFileType,
        downloadMode,
        downloadSource: portalResult?.downloadSource || null,
        portalFilename: portalResult?.filename || null,
        portalFileGeneratedAt: portalResult?.generatedAtText || null,
        availableFileText: portalResult?.availableFileText || null,
        portalDownloadAvailable: Boolean(portalDownloadFile?.path),
      },
    });
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch (_rollbackError) {
      // ignore rollback errors if transaction wasn't started
    }
    const message = buildGstPortalImsErrorMessage(error, {
      maxAttempts: PORTAL_MAX_RETRY_ATTEMPTS,
    });
    if (['IMS_ENDPOINT_UNAVAILABLE', 'SERVICES_SESSION_UNAVAILABLE', 'RETURNS_SESSION_UNAVAILABLE'].includes(String(error?.code || '').toUpperCase())) {
      console.error('IMS portal fetch diagnostics:', JSON.stringify(error?.portalDetails || {}, null, 2));
    }
    console.error('IMS portal fetch error:', error);
    const logs = getRecentImsPortalLogs({
      limit: 80,
      gstin: selectedGstinForLogs || undefined,
    });
    const errorCode = String(error?.code || '').toUpperCase();
    if (errorCode === 'IMS_OFFLINE_GENERATION_PENDING' || errorCode === 'IMS_REPORT_GENERATION_PENDING') {
      return res.status(202).json({
        success: true,
        message,
        data: {
          code: errorCode,
          portalFileType: normalizePortalFileType(
            error?.portalDetails?.portalFileType ||
              req.body?.portalFileType ||
              req.body?.fileType ||
              req.body?.downloadFormat ||
              req.query?.portalFileType ||
              req.query?.fileType
          ),
          downloadMode: error?.portalDetails?.downloadMode || null,
          portalDetails: error?.portalDetails || null,
          periods: 0,
          updated: 0,
          matched: 0,
          portalRows: 0,
          logs,
        },
      });
    }
    return res.status(500).json({
      success: false,
      message,
      data: {
        code: String(error?.code || 'GST_PORTAL_IMS_ERROR'),
        portalDetails: error?.portalDetails || null,
        logs,
      },
    });
  } finally {
    db.release();
  }
};

router.post('/fetch-portal/:clientId', handleFetchPortal);
router.post('/fetch-portal', handleFetchPortal);

const handleFetchPortalInteractive = async (req, res) => {
  if (req.socket) req.socket.setTimeout(360000);
  const db = await pool.connect();
  let selectedGstinForLogs = null;
  try {
    const clientId = resolveClientIdFromRequest(req);
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required.' });
    }

    const scopedClient = await db.query(`SELECT id FROM clients WHERE id = $1 LIMIT 1`, [clientId]);
    if (!scopedClient.rows.length) {
      return res.status(404).json({ success: false, message: 'Client not found.' });
    }

    const selectedGstin = await resolveSelectedGstin(
      db,
      clientId,
      req.headers['x-selected-gstin'],
      req.headers['x-company-gstin'],
      req.body?.gstin,
      req.query?.gstin
    );
    selectedGstinForLogs = selectedGstin;
    if (!selectedGstin) {
      return res.status(400).json({
        success: false,
        message: 'No valid GSTIN found for selected entity. Select entity GSTIN and retry.',
      });
    }

    const { username: gstnUsername, password: gstnPassword } = await resolveGstPortalCredentials(
      db,
      req,
      clientId,
      selectedGstin
    );
    if (!gstnUsername || !gstnPassword) {
      return res.status(400).json({
        success: false,
        message: 'GST portal username/password not configured for selected GSTIN. Update GSTN credentials in Client GSTIN settings.',
      });
    }

    // financialYearId is optional — if absent or no GSTR-2B data exists yet, fetch all IMS rows unfiltered
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query?.financialYearId);
    const filters = parseBaseFiltersInput(req.body || {});
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }
    const downloadMode = normalizePortalDownloadMode(
      req.body?.downloadMode || req.body?.portalDownloadMode || req.body?.portalFileMode || req.query?.downloadMode
    );
    const portalFileType = normalizePortalFileType(
      req.body?.portalFileType || req.body?.fileType || req.body?.downloadFormat || req.query?.portalFileType || req.query?.fileType
    );

    // Resolve periods from existing GSTR-2B data; if none exists yet, use the selected FY scope.
    let returnPeriods = [];
    if (financialYearId) {
      returnPeriods = await resolveScopedReturnPeriods({ clientId, financialYearId, filters, db });
      if (returnPeriods.length === 0 && filters.returnPeriod) {
        returnPeriods = [normalizeReturnPeriodToken(filters.returnPeriod)].filter(Boolean);
      }
      if (returnPeriods.length === 0) {
        returnPeriods = await resolveFinancialYearReturnPeriods({
          clientId,
          financialYearId,
          filters,
          db,
        });
      }
    }

    const portalResult = await fetchImsInteractiveBrowser({
      gstin: selectedGstin,
      username: gstnUsername,
      password: gstnPassword,
      returnPeriods,
      options: {
        timeoutMs: PORTAL_PLAYWRIGHT_TIMEOUT_MS,
        userLoginWaitMs: PORTAL_USER_LOGIN_WAIT_MS,
        downloadMode,
        portalFileType,
      },
    });
    const portalRows = Array.isArray(portalResult?.rows) ? portalResult.rows : [];

    await db.query('BEGIN');
    const portalImport = await upsertPortalImsRows(db, {
      clientId,
      financialYearId,
      selectedGstin,
      rows: portalRows,
      fallbackReturnPeriod: returnPeriods.length === 1 ? returnPeriods[0] : null,
    });

    // Match portal rows against GSTR-2B records; scope by FY+periods when available
    let targetQuery;
    if (financialYearId && returnPeriods.length > 0) {
      targetQuery = await db.query(
        `SELECT id, return_period, document_type, supplier_gstin, invoice_number, note_number, boe_number, invoice_date
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)`,
        [clientId, financialYearId, returnPeriods]
      );
    } else if (financialYearId) {
      targetQuery = await db.query(
        `SELECT id, return_period, document_type, supplier_gstin, invoice_number, note_number, boe_number, invoice_date
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2`,
        [clientId, financialYearId]
      );
    } else {
      targetQuery = await db.query(
        `SELECT id, return_period, document_type, supplier_gstin, invoice_number, note_number, boe_number, invoice_date
         FROM gstr2b_data
         WHERE client_id = $1`,
        [clientId]
      );
    }

    const lookupMaps = buildRecordLookupMaps(targetQuery.rows || []);
    const mapping = mapPortalRowsToRecordIds(portalRows, lookupMaps);

    const updated = await applyImsStatusUpdates(db, mapping.updates);
    await db.query('COMMIT');
    portalResult.importedRecords = portalImport.upserted;
    portalResult.skippedRecords = portalImport.skipped;
    const portalDownloadFile = await savePortalFetchDownloadFile({
      clientId,
      financialYearId: financialYearId || null,
      selectedGstin,
      returnPeriods,
      portalResult,
      portalRows,
    }).catch((error) => {
      console.error('IMS interactive portal fetch file save error:', error);
      return null;
    });

    await logGstActivity({
      clientId,
      financialYearId: financialYearId || null,
      moduleKey: 'ims',
      actionType: 'ims_portal_fetch_interactive',
      severity: 'info',
      entityType: 'gstr2b_record',
      entityIds: Array.from(mapping.updates.keys()),
      details: {
        gstin: selectedGstin,
        periods: returnPeriods,
        portalRows: portalRows.length,
        portalImported: portalImport.upserted,
        portalImportSkipped: portalImport.skipped,
        matched: mapping.matched,
        ambiguous: mapping.ambiguous,
        updated,
        interactive: true,
        portalFileType,
        downloadMode,
        downloadSource: portalResult?.downloadSource || null,
        portalFilename: portalResult?.filename || null,
        portalFileGeneratedAt: portalResult?.generatedAtText || null,
        portalDownloadFile,
      },
      createdBy: toPositiveInt(req.user?.id),
    });

    return res.json({
      success: true,
      message: buildPortalFetchSuccessMessage(selectedGstin, updated, portalResult),
      data: {
        gstin: selectedGstin,
        periods: returnPeriods.length,
        periodList: returnPeriods,
        portalRows: portalRows.length,
        portalImported: portalImport.upserted,
        portalImportSkipped: portalImport.skipped,
        matched: mapping.matched,
        ambiguous: mapping.ambiguous,
        updated,
        interactive: true,
        portalFileType,
        downloadMode,
        downloadSource: portalResult?.downloadSource || null,
        portalFilename: portalResult?.filename || null,
        portalFileGeneratedAt: portalResult?.generatedAtText || null,
        availableFileText: portalResult?.availableFileText || null,
        portalDownloadAvailable: Boolean(portalDownloadFile?.path),
      },
    });
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch (_rollback) {}
    const message = buildGstPortalImsErrorMessage(error, { maxAttempts: 1 });
    console.error('IMS interactive portal fetch error:', error);
    const logs = getRecentImsPortalLogs({ limit: 80, gstin: selectedGstinForLogs || undefined });
    const errorCode = String(error?.code || '').toUpperCase();
    if (errorCode === 'IMS_OFFLINE_GENERATION_PENDING' || errorCode === 'IMS_REPORT_GENERATION_PENDING') {
      return res.status(202).json({
        success: true,
        message,
        data: {
          code: errorCode,
          portalFileType: normalizePortalFileType(
            error?.portalDetails?.portalFileType ||
              req.body?.portalFileType ||
              req.body?.fileType ||
              req.body?.downloadFormat ||
              req.query?.portalFileType ||
              req.query?.fileType
          ),
          downloadMode: error?.portalDetails?.downloadMode || null,
          portalDetails: error?.portalDetails || null,
          periods: 0,
          updated: 0,
          matched: 0,
          portalRows: 0,
          logs,
        },
      });
    }
    return res.status(500).json({
      success: false,
      message,
      data: {
        code: String(error?.code || 'GST_PORTAL_IMS_ERROR'),
        portalDetails: error?.portalDetails || null,
        logs,
      },
    });
  } finally {
    db.release();
  }
};

router.post('/fetch-portal-interactive/:clientId', handleFetchPortalInteractive);
router.post('/fetch-portal-interactive', handleFetchPortalInteractive);

router.get('/portal-fetch-requests/:clientId/:requestId/download', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const requestId = toPositiveInt(req.params.requestId);
    if (!clientId || !requestId) {
      return res.status(400).json({ success: false, message: 'clientId and requestId are required.' });
    }

    const result = await pool.query(
      `SELECT id, client_id, financial_year_id, action_type, entity_ids, details, created_at
       FROM gst_activity_log
       WHERE id = $1
         AND client_id = $2
         AND module_key = 'ims'
         AND action_type IN ('ims_portal_fetch', 'ims_portal_fetch_interactive')
       LIMIT 1`,
      [requestId, clientId]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'GST portal fetch request not found.' });
    }

    const details = result.rows[0]?.details || {};
    const fileInfo = details?.portalDownloadFile || null;
    const filePath = resolvePortalFetchStoredFilePath(fileInfo?.path);
    if (!fileInfo?.path || !filePath) {
      return res.status(404).json({ success: false, message: 'GST portal fetch file is not available for this request.' });
    }
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'GST portal fetch file not found on server.' });
    }

    const rawDownloadName = sanitizePortalFetchFilename(
      fileInfo?.filename || details?.portalFilename || path.basename(filePath),
      path.basename(filePath)
    );
    const contentType = inferPortalFetchContentType(rawDownloadName, null, fileInfo?.contentType);
    const downloadName = ensurePortalFetchFileExtension(rawDownloadName, contentType);
    res.setHeader('Content-Type', contentType);
    return res.download(filePath, downloadName);
  } catch (error) {
    console.error('IMS portal fetch file download error:', error);
    return res.status(500).json({ success: false, message: 'Failed to download IMS portal fetch file.' });
  }
});

router.get('/portal-fetch-requests/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required.' });
    }

    const financialYearId = toPositiveInt(req.query.financialYearId);
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(req.query.pageSize || '50'), 10) || 50));
    const offset = (page - 1) * pageSize;

    const params = [clientId];
    const filters = [
      'a.client_id = $1',
      "a.module_key = 'ims'",
      "a.action_type IN ('ims_portal_fetch', 'ims_portal_fetch_interactive')",
    ];
    if (financialYearId) {
      params.push(financialYearId);
      filters.push(`a.financial_year_id = $${params.length}`);
    }
    const whereSql = `WHERE ${filters.join(' AND ')}`;

    const summaryResult = await pool.query(
       `SELECT
         COUNT(*)::int AS total,
         COALESCE(SUM(CASE WHEN a.severity = 'info' THEN 1 ELSE 0 END), 0)::int AS completed,
         COALESCE(SUM(CASE WHEN a.severity IN ('warning', 'error') THEN 1 ELSE 0 END), 0)::int AS warnings
       FROM gst_activity_log a
       ${whereSql}`,
      params
    );

    const dataParams = [...params, pageSize, offset];
    const rowsResult = await pool.query(
      `SELECT
         a.id,
         a.client_id,
         a.financial_year_id,
         fy.name AS financial_year_name,
         a.action_type,
         a.severity,
         a.details,
         a.created_by,
         COALESCE(u.name, u.email, CONCAT('User #', a.created_by::text)) AS actor_name,
         a.created_at
       FROM gst_activity_log a
       LEFT JOIN users u ON u.id = a.created_by
       LEFT JOIN financial_years fy ON fy.id = a.financial_year_id
       ${whereSql}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    const summary = summaryResult.rows[0] || { total: 0, completed: 0, warnings: 0 };
    return res.json({
      success: true,
      data: {
        rows: rowsResult.rows || [],
        summary,
        pagination: {
          page,
          pageSize,
          total: summary.total || 0,
          totalPages: pageSize > 0 ? Math.max(1, Math.ceil((summary.total || 0) / pageSize)) : 1,
        },
      },
    });
  } catch (error) {
    console.error('IMS portal fetch request list error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load IMS portal fetch requests.' });
  }
});

router.get('/summary/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const filters = parseBaseFilters(req);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }

    const statusFilter = normalizeStatusFilter(req.query.status);
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });
    const params = [clientId, financialYearId];
    const baseCte = buildImsBaseCte(filters, params, gstinScope);

    let statusWhere = '';
    if (statusFilter !== 'ALL') {
      params.push(statusFilter);
      statusWhere = ` WHERE effective_status = $${params.length}`;
    }

    const [summaryResult, statusResult, docTypeResult] = await Promise.all([
      pool.query(
        `${baseCte}
         SELECT
           COUNT(*)::int AS total_records,
           COALESCE(SUM(taxable_value), 0)::numeric AS total_taxable_value,
           COALESCE(SUM(COALESCE(igst, 0) + COALESCE(cgst, 0) + COALESCE(sgst, 0) + COALESCE(cess, 0)), 0)::numeric AS total_tax
         FROM base${statusWhere}`,
        params
      ),
      pool.query(
        `${baseCte}
         SELECT effective_status AS status, COUNT(*)::int AS count
         FROM base${statusWhere}
         GROUP BY effective_status
         ORDER BY effective_status`,
        params
      ),
      pool.query(
        `${baseCte}
         SELECT COALESCE(document_type, 'UNKNOWN') AS document_type, is_rejected, COUNT(*)::int AS count
         FROM base${statusWhere}
         GROUP BY document_type, is_rejected
         ORDER BY document_type, is_rejected`,
        params
      ),
    ]);

    res.json({
      success: true,
      data: {
        summary: summaryResult.rows[0] || { total_records: 0, total_taxable_value: 0, total_tax: 0 },
        statusBreakdown: statusResult.rows || [],
        docTypeBreakdown: docTypeResult.rows || [],
      },
    });
  } catch (error) {
    console.error('IMS summary error:', error);
    res.status(500).json({ success: false, message: 'Failed to load IMS summary.' });
  }
});

router.get('/records/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const filters = parseBaseFilters(req);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }

    const statusFilter = normalizeStatusFilter(req.query.status);
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });
    const params = [clientId, financialYearId];
    const baseCte = buildImsBaseCte(filters, params, gstinScope);

    let statusWhere = '';
    if (statusFilter !== 'ALL') {
      params.push(statusFilter);
      statusWhere = ` WHERE effective_status = $${params.length}`;
    }

    const totalResult = await pool.query(
      `${baseCte}
       SELECT COUNT(*)::int AS total_records FROM base${statusWhere}`,
      params
    );

    const dataParams = [...params];
    dataParams.push(limit);
    const limitPosition = dataParams.length;
    dataParams.push(offset);
    const offsetPosition = dataParams.length;

    const recordsResult = await pool.query(
      `${baseCte}
       SELECT
         id,
         return_period,
         generated_date,
         document_type,
         is_rejected,
         supplier_gstin,
         supplier_name,
         trade_name,
         supplier_filing_period,
         supplier_filing_date,
         invoice_number,
         invoice_date,
         place_of_supply,
         reverse_charge,
         taxable_value,
         igst,
         cgst,
         sgst,
         cess,
         invoice_value,
         itc_availability,
         reason,
         irn,
         irn_date,
         source_type,
         note_type,
         note_number,
         note_date,
         original_invoice_number,
         original_invoice_date,
         port_code,
         boe_number,
         boe_date,
         isd_doc_number,
         isd_doc_date,
         isd_doc_type,
         raw_data,
         gstin_id,
         fingerprint,
         source_ims_status,
         manual_action_status,
         action_source,
         action_notes,
         acted_at,
         gstr3b_filed,
         effective_status
       FROM base${statusWhere}
       ORDER BY COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) DESC, id DESC
       LIMIT $${limitPosition} OFFSET $${offsetPosition}`,
      dataParams
    );

    res.json({
      success: true,
      data: {
        records: recordsResult.rows || [],
        total: totalResult.rows[0]?.total_records || 0,
        paging: {
          page,
          limit,
          totalRecords: totalResult.rows[0]?.total_records || 0,
          totalPages: Math.max(1, Math.ceil((totalResult.rows[0]?.total_records || 0) / limit)),
        },
      },
    });
  } catch (error) {
    console.error('IMS records error:', error);
    res.status(500).json({ success: false, message: 'Failed to load IMS records.' });
  }
});

router.get('/export/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const filters = parseBaseFilters(req);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }

    const statusFilter = normalizeStatusFilter(req.query.status);
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });
    const params = [clientId, financialYearId];
    const baseCte = buildImsBaseCte(filters, params, gstinScope);

    let whereClauses = [];
    if (statusFilter !== 'ALL') {
      params.push(statusFilter);
      whereClauses.push(`effective_status = $${params.length}`);
    }

    const idsRaw = String(req.query.ids || '').trim();
    if (idsRaw) {
      const ids = Array.from(
        new Set(
          idsRaw
            .split(',')
            .map((item) => toPositiveInt(item))
            .filter(Boolean)
        )
      );
      if (ids.length > 0) {
        params.push(ids);
        whereClauses.push(`id = ANY($${params.length}::int[])`);
      }
    }

    const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';

    const exportResult = await pool.query(
      `${baseCte}
       SELECT
         id,
         return_period,
         document_type,
         is_rejected,
         supplier_gstin,
         supplier_name,
         trade_name,
         invoice_number,
         invoice_date,
         place_of_supply,
         taxable_value,
         igst,
         cgst,
         sgst,
         cess,
         invoice_value,
         itc_availability,
         reason,
         source_ims_status,
         manual_action_status,
         action_source,
         action_notes,
         acted_at,
         gstr3b_filed,
         effective_status
       FROM base${whereSql}
       ORDER BY COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) DESC, id DESC`,
      params
    );

    const format = String(req.query.format || 'csv').trim().toLowerCase();
    if (format !== 'csv' && format !== 'xlsx') {
      return res.status(400).json({ success: false, message: 'Unsupported export format. Use csv or xlsx.' });
    }

    const safePeriod = filters.returnPeriod || 'all';
    const filename = `ims_${financialYearId}_${safePeriod}_${statusFilter.toLowerCase()}.${format}`;
    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(exportResult.rows || [], 'ims_records');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = rowsToCsv(exportResult.rows || []);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('IMS export error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export IMS records.' });
  }
});

router.post('/records/:clientId/actions', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.body.financialYearId);
    const actionStatus = normalizeActionStatus(req.body.actionStatus);
    const notes = typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : null;
    const recordIdsRaw = Array.isArray(req.body.recordIds) ? req.body.recordIds : [];
    const directRecordIds = Array.from(new Set(recordIdsRaw.map((item) => toPositiveInt(item)).filter(Boolean)));
    const applyAllFiltered = req.body.applyAllFiltered === true;
    const filtersInput = isRecord(req.body.filters) ? req.body.filters : {};
    const statusFilter = normalizeStatusFilter(filtersInput.status);
    const actorId = toPositiveInt(req.user?.id);

    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }
    if (!actionStatus) {
      return res.status(400).json({ success: false, message: 'Valid actionStatus is required.' });
    }
    if (!applyAllFiltered && directRecordIds.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one record id is required.' });
    }

    let validIds = [];
    let resolvedByFilterCount = 0;
    const gstinScope = await resolveGstinScope(pool, clientId, req, {
      requestedGstinId: req.body.gstinId || req.body.gstin_id,
      fallbackToPrimary: false,
    });

    if (applyAllFiltered) {
      const parsedFilters = parseBaseFiltersInput(filtersInput);
      const dateValidationError = validateDateFilters(parsedFilters);
      if (dateValidationError) {
        return res.status(400).json({ success: false, message: dateValidationError });
      }
      const filteredIds = await resolveFilteredRecordIds({
        clientId,
        financialYearId,
        filters: parsedFilters,
        statusFilter,
        gstinScope,
      });
      validIds = Array.from(new Set(filteredIds.map((item) => toPositiveInt(item)).filter(Boolean)));
      resolvedByFilterCount = validIds.length;
    } else {
      let validRecordsQuery = `SELECT id
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND id = ANY($3::int[])`;
      const validRecordParams = [clientId, financialYearId, directRecordIds];
      validRecordsQuery = appendGstinIdScope(validRecordsQuery, validRecordParams, gstinScope);
      const validRecords = await pool.query(validRecordsQuery, validRecordParams);
      validIds = validRecords.rows.map((row) => row.id);
    }
    if (validIds.length === 0) {
      return res.status(404).json({ success: false, message: 'No valid GSTR-2B records found for update.' });
    }

    const settings = await getComplianceSettings(clientId);
    const approvalSettings = settings.imsApprovalWorkflow || {};
    const shouldQueueApproval =
      approvalSettings.enabled &&
      (actionStatus !== 'NO_ACTION' || approvalSettings.autoApplyNoAction === false);

    if (shouldQueueApproval) {
      const duplicatePending = await pool.query(
        `SELECT id
         FROM ims_action_approval_requests
         WHERE client_id = $1
           AND financial_year_id = $2
           AND approval_status = 'PENDING'
           AND record_ids && $3::int[]
         ORDER BY requested_at DESC, id DESC
         LIMIT 1`,
        [clientId, financialYearId, validIds]
      );
      if (duplicatePending.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: `A pending approval request already exists for part of this selection (request #${duplicatePending.rows[0].id}).`,
        });
      }

      const queued = await pool.query(
        `INSERT INTO ims_action_approval_requests (
           client_id,
           financial_year_id,
           action_status,
           record_ids,
           request_notes,
           requested_by,
           requested_at,
           approval_status,
           updated_at
         )
         VALUES ($1, $2, $3, $4::int[], $5, $6, CURRENT_TIMESTAMP, 'PENDING', CURRENT_TIMESTAMP)
         RETURNING id`,
        [clientId, financialYearId, actionStatus, validIds, notes, actorId]
      );

      await logGstActivity({
        clientId,
        financialYearId,
        moduleKey: 'ims',
        actionType: 'ims_action_submitted_for_approval',
        severity: 'info',
        entityType: 'gstr2b_record',
        entityIds: validIds,
        details: {
          approvalRequestId: queued.rows[0]?.id || null,
          actionStatus,
          count: validIds.length,
        },
        createdBy: actorId,
      });

      return res.json({
        success: true,
        message: `Submitted IMS action request for approval (${validIds.length} record(s)).`,
        data: {
          queued: true,
          approvalRequestId: queued.rows[0]?.id || null,
          recordIds: validIds,
          selectedByFilter: applyAllFiltered,
          matchedCount: resolvedByFilterCount || validIds.length,
          actionStatus,
        },
      });
    }

    const applied = await applyImsAction({
      clientId,
      financialYearId,
      recordIds: validIds,
      actionStatus,
      notes,
      actorId,
      actionSource: 'manual',
    });

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'ims',
      actionType: 'ims_action_applied',
      severity: 'info',
      entityType: 'gstr2b_record',
      entityIds: applied.recordIds,
      details: {
        actionStatus,
        count: applied.recordIds.length,
        selectedByFilter: applyAllFiltered,
        requestedCount: applyAllFiltered ? resolvedByFilterCount : directRecordIds.length,
        lockedCount: applied.lockedRecordIds.length,
      },
      createdBy: actorId,
    });

    const lockedCount = applied.lockedRecordIds.length;
    const updatedCount = applied.recordIds.length;
    const messagePrefix =
      actionStatus === 'NO_ACTION'
        ? `Cleared IMS action for ${updatedCount} record(s).`
        : `Updated IMS action to ${actionStatus} for ${updatedCount} record(s).`;

    return res.json({
      success: true,
      message: lockedCount > 0 ? `${messagePrefix} Skipped ${lockedCount} locked record(s).` : messagePrefix,
      data: {
        updated: applied.updated,
        recordIds: applied.recordIds,
        lockedRecordIds: applied.lockedRecordIds,
        queued: false,
        selectedByFilter: applyAllFiltered,
      },
    });
  } catch (error) {
    console.error('IMS action update error:', error);
    res.status(500).json({ success: false, message: 'Failed to update IMS action.' });
  }
});

const handlePushPortalInteractive = async (req, res) => {
  if (req.socket) req.socket.setTimeout(900000);
  let selectedGstinForLogs = null;
  try {
    const clientId = resolveClientIdFromRequest(req);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query?.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const selectedGstin = await resolveSelectedGstin(
      pool,
      clientId,
      req.headers['x-selected-gstin'],
      req.headers['x-company-gstin'],
      req.body?.gstin,
      req.query?.gstin
    );
    selectedGstinForLogs = selectedGstin;
    if (!selectedGstin) {
      return res.status(400).json({
        success: false,
        message: 'No valid GSTIN found for selected entity. Select entity GSTIN and retry.',
      });
    }

    const { username: gstnUsername, password: gstnPassword } = await resolveGstPortalCredentials(
      pool,
      req,
      clientId,
      selectedGstin
    );
    if (!gstnUsername || !gstnPassword) {
      return res.status(400).json({
        success: false,
        message: 'GST portal username/password not configured for selected GSTIN. Update GSTN credentials in Client GSTIN settings.',
      });
    }

    const recordIdsRaw = Array.isArray(req.body?.recordIds) ? req.body.recordIds : [];
    const directRecordIds = Array.from(new Set(recordIdsRaw.map((item) => toPositiveInt(item)).filter(Boolean)));
    const applyAllFiltered = req.body?.applyAllFiltered === true;
    if (!applyAllFiltered && directRecordIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one IMS record to push to GST portal.' });
    }

    const filtersInput = isRecord(req.body?.filters) ? req.body.filters : {};
    const filters = parseBaseFiltersInput(filtersInput);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }
    const statusFilter = normalizeStatusFilter(filtersInput.status);
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : '';
    const actorId = toPositiveInt(req.user?.id);
    const gstinScope = await resolveGstinScope(pool, clientId, req, {
      gstin: selectedGstin,
      fallbackToPrimary: false,
    });

    const resolved = await resolvePortalPushTargets({
      clientId,
      financialYearId,
      recordIds: directRecordIds,
      applyAllFiltered,
      filters,
      statusFilter,
      gstinScope,
    });

    if (resolved.targets.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No pushable IMS local changes found. Only local Accepted/Rejected/Pending rows different from GST portal status can be pushed.',
        data: {
          selectedCount: resolved.selectedCount,
          skipped: resolved.skipped.slice(0, 100),
        },
      });
    }

    const portalResult = await pushImsActionsInteractiveBrowser({
      gstin: selectedGstin,
      username: gstnUsername,
      password: gstnPassword,
      targets: resolved.targets,
      options: {
        timeoutMs: Math.max(PORTAL_PLAYWRIGHT_TIMEOUT_MS, 90000),
        userLoginWaitMs: PORTAL_USER_LOGIN_WAIT_MS,
        remarks: notes,
      },
    });

    const successfulResults = (portalResult.results || []).filter((row) => row.ok && toPositiveInt(row.id));
    const statusUpdates = new Map();
    for (const row of successfulResults) {
      const actionStatus = normalizePortalActionComparable(row.actionStatus);
      if (['ACCEPTED', 'REJECTED', 'PENDING'].includes(actionStatus)) {
        statusUpdates.set(toPositiveInt(row.id), actionStatus);
      }
    }
    const updated = await applyImsStatusUpdates(pool, statusUpdates);

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'ims',
      actionType: 'ims_portal_push_interactive',
      severity: portalResult.failedCount > 0 ? 'warning' : 'info',
      entityType: 'gstr2b_record',
      entityIds: Array.from(statusUpdates.keys()),
      details: {
        gstin: selectedGstin,
        requestedCount: resolved.targets.length,
        successCount: portalResult.successCount,
        failedCount: portalResult.failedCount,
        skippedCount: resolved.skipped.length,
        selectedByFilter: applyAllFiltered,
        results: (portalResult.results || []).slice(0, 100),
        skipped: resolved.skipped.slice(0, 100),
      },
      createdBy: actorId,
    });

    const logs = getRecentImsPortalLogs({ limit: 100, gstin: selectedGstinForLogs || undefined });
    return res.json({
      success: true,
      message:
        portalResult.failedCount > 0
          ? `Pushed ${portalResult.successCount} IMS action(s) to GST portal; ${portalResult.failedCount} failed. Updated local portal status for ${updated} record(s).`
          : `Pushed ${portalResult.successCount} IMS action(s) to GST portal. Updated local portal status for ${updated} record(s).`,
      data: {
        gstin: selectedGstin,
        requestedCount: resolved.targets.length,
        successCount: portalResult.successCount,
        failedCount: portalResult.failedCount,
        skippedCount: resolved.skipped.length,
        updated,
        results: portalResult.results || [],
        skipped: resolved.skipped,
        logs,
      },
    });
  } catch (error) {
    const message = buildGstPortalImsErrorMessage(error, { maxAttempts: 1 });
    console.error('IMS portal push error:', error);
    const logs = getRecentImsPortalLogs({ limit: 100, gstin: selectedGstinForLogs || undefined });
    return res.status(500).json({
      success: false,
      message,
      data: {
        code: String(error?.code || 'GST_PORTAL_IMS_PUSH_ERROR'),
        portalDetails: error?.portalDetails || null,
        logs,
      },
    });
  }
};

router.post('/push-portal-interactive/:clientId', handlePushPortalInteractive);
router.post('/push-portal-interactive', handlePushPortalInteractive);

router.get('/approvals/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const statusRaw = String(req.query.status || '').trim();
    const status = statusRaw ? normalizeApprovalStatus(statusRaw) : 'PENDING';
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(250, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const params = [clientId, financialYearId];
    const whereClauses = ['ar.client_id = $1', 'ar.financial_year_id = $2'];
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });
    if (status !== 'ALL') {
      params.push(status);
      whereClauses.push(`ar.approval_status = $${params.length}`);
    }
    if (gstinScope?.gstinId) {
      params.push(gstinScope.gstinId);
      whereClauses.push(`EXISTS (
        SELECT 1 FROM gstr2b_data gs
        WHERE gs.id = ANY(ar.record_ids)
          AND gs.gstin_id = $${params.length}
      )`);
    } else if (gstinScope?.requested) {
      whereClauses.push('1 = 0');
    }
    const whereSql = whereClauses.join(' AND ');

    const totalResult = await pool.query(
      `SELECT COUNT(*)::int AS total_records
       FROM ims_action_approval_requests ar
       WHERE ${whereSql}`,
      params
    );

    const dataParams = [...params];
    dataParams.push(limit);
    const limitPosition = dataParams.length;
    dataParams.push(offset);
    const offsetPosition = dataParams.length;

    const result = await pool.query(
      `SELECT
         ar.id,
         ar.client_id,
         ar.financial_year_id,
         ar.action_status,
         ar.record_ids,
         ar.request_notes,
         ar.requested_by,
         ar.requested_at,
         ar.approval_status,
         ar.reviewed_by,
         ar.reviewed_at,
         ar.reviewer_notes,
         ar.applied_count,
         COALESCE(ur.name, ur.email, CONCAT('User #', ar.requested_by::text)) AS requested_by_name,
         COALESCE(rv.name, rv.email, CONCAT('User #', ar.reviewed_by::text)) AS reviewed_by_name,
         stats.record_count,
         stats.periods
       FROM ims_action_approval_requests ar
       LEFT JOIN users ur ON ur.id = ar.requested_by
       LEFT JOIN users rv ON rv.id = ar.reviewed_by
       LEFT JOIN LATERAL (
         SELECT
           COUNT(*)::int AS record_count,
           array_agg(DISTINCT g.return_period ORDER BY g.return_period) AS periods
         FROM gstr2b_data g
         WHERE g.id = ANY(ar.record_ids)
       ) AS stats ON TRUE
       WHERE ${whereSql}
       ORDER BY ar.requested_at DESC, ar.id DESC
       LIMIT $${limitPosition} OFFSET $${offsetPosition}`,
      dataParams
    );

    const totalRecords = totalResult.rows[0]?.total_records || 0;
    return res.json({
      success: true,
      data: {
        rows: result.rows || [],
        total: totalRecords,
        paging: {
          page,
          limit,
          totalRecords,
          totalPages: Math.max(1, Math.ceil(totalRecords / limit)),
        },
      },
    });
  } catch (error) {
    console.error('IMS approvals list error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load IMS approval queue.' });
  }
});

router.post('/approvals/:clientId/:approvalId/decision', async (req, res) => {
  const client = await pool.connect();
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const approvalId = toPositiveInt(req.params.approvalId);
    const actorId = toPositiveInt(req.user?.id);
    const decisionRaw = String(req.body?.decision || '').trim().toUpperCase();
    const decision = decisionRaw === 'APPROVE' ? 'APPROVED' : decisionRaw === 'REJECT' ? 'REJECTED' : null;
    const reviewerNotes = typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes.trim().slice(0, 1000) : null;

    if (!clientId || !approvalId) {
      return res.status(400).json({ success: false, message: 'clientId and approvalId are required.' });
    }
    if (!decision) {
      return res.status(400).json({ success: false, message: 'decision must be APPROVE or REJECT.' });
    }

    await client.query('BEGIN');

    const existing = await client.query(
      `SELECT *
       FROM ims_action_approval_requests
       WHERE id = $1
         AND client_id = $2
       FOR UPDATE`,
      [approvalId, clientId]
    );

    if (!existing.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Approval request not found.' });
    }

    const requestRow = existing.rows[0];
    if (requestRow.approval_status !== 'PENDING') {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Request is already ${requestRow.approval_status}.` });
    }

    const settings = await getComplianceSettings(clientId);
    const allowSelfApproval = Boolean(settings.imsApprovalWorkflow?.allowSelfApproval);
    if (!allowSelfApproval && actorId && requestRow.requested_by && actorId === requestRow.requested_by) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Self-approval is disabled by IMS workflow settings.' });
    }

    if (decision === 'REJECTED') {
      await client.query(
        `UPDATE ims_action_approval_requests
         SET approval_status = 'REJECTED',
             reviewed_by = $1,
             reviewed_at = CURRENT_TIMESTAMP,
             reviewer_notes = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [actorId, reviewerNotes, approvalId]
      );

      await client.query(
        `INSERT INTO gst_activity_log (
           client_id,
           financial_year_id,
           module_key,
           action_type,
           severity,
           entity_type,
           entity_ids,
           details,
           created_by
         )
         VALUES ($1, $2, 'ims', 'ims_action_rejected', 'warning', 'ims_action_approval_request', $3::jsonb, $4::jsonb, $5)`,
        [
          clientId,
          requestRow.financial_year_id,
          JSON.stringify([approvalId]),
          JSON.stringify({ actionStatus: requestRow.action_status, reviewerNotes }),
          actorId,
        ]
      );

      await client.query('COMMIT');
      return res.json({
        success: true,
        message: 'IMS action request rejected.',
        data: { approvalId, status: 'REJECTED' },
      });
    }

    const requestRecordIds = Array.from(
      new Set((Array.isArray(requestRow.record_ids) ? requestRow.record_ids : []).map((id) => toPositiveInt(id)).filter(Boolean))
    );
    const approvedActionStatus = normalizeActionStatus(requestRow.action_status);
    if (!approvedActionStatus) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Request has invalid action status.' });
    }
    const gstinScope = await resolveGstinScope(client, clientId, req, {
      requestedGstinId: req.body.gstinId || req.body.gstin_id,
      fallbackToPrimary: false,
    });
    if (gstinScope?.requested && !gstinScope.gstinId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Selected GSTIN does not belong to selected client.' });
    }
    if (gstinScope?.gstinId && requestRecordIds.length > 0) {
      const scopedRecords = await client.query(
        `SELECT id
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND gstin_id = $3
           AND id = ANY($4::int[])`,
        [clientId, requestRow.financial_year_id, gstinScope.gstinId, requestRecordIds]
      );
      if (scopedRecords.rows.length !== requestRecordIds.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Approval request contains records outside selected GSTIN.' });
      }
    }

    const applied = await applyImsAction({
      clientId,
      financialYearId: requestRow.financial_year_id,
      recordIds: requestRecordIds,
      actionStatus: approvedActionStatus,
      notes: requestRow.request_notes || null,
      actorId,
      actionSource: 'approval',
      db: client,
    });

    await client.query(
      `UPDATE ims_action_approval_requests
       SET approval_status = 'APPROVED',
           reviewed_by = $1,
           reviewed_at = CURRENT_TIMESTAMP,
           reviewer_notes = $2,
           applied_count = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [actorId, reviewerNotes, applied.updated, approvalId]
    );

    await client.query(
      `INSERT INTO gst_activity_log (
         client_id,
         financial_year_id,
         module_key,
         action_type,
         severity,
         entity_type,
         entity_ids,
         details,
         created_by
       )
       VALUES ($1, $2, 'ims', 'ims_action_approved', 'info', 'gstr2b_record', $3::jsonb, $4::jsonb, $5)`,
      [
        clientId,
        requestRow.financial_year_id,
        JSON.stringify(applied.recordIds),
        JSON.stringify({
          approvalId,
          actionStatus: requestRow.action_status,
          reviewerNotes,
          appliedCount: applied.updated,
          lockedCount: applied.lockedRecordIds.length,
        }),
        actorId,
      ]
    );

    await client.query('COMMIT');
    const lockedCount = applied.lockedRecordIds.length;
    const approvedMessage =
      lockedCount > 0
        ? `Approved IMS action request and applied to ${applied.updated} record(s). Skipped ${lockedCount} locked record(s).`
        : `Approved IMS action request and applied to ${applied.updated} record(s).`;
    return res.json({
      success: true,
      message: approvedMessage,
      data: {
        approvalId,
        status: 'APPROVED',
        appliedCount: applied.updated,
        recordIds: applied.recordIds,
        lockedRecordIds: applied.lockedRecordIds,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('IMS approval decision error:', error);
    return res.status(500).json({ success: false, message: 'Failed to process IMS approval decision.' });
  } finally {
    client.release();
  }
});

module.exports = router;
