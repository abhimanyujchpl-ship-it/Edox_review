const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const multer = require('multer');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess, userHasClientAccess } = require('../middleware/clientAccess');
const { createFingerprint, withDbTransaction } = require('../utils/importUtils');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');
const { loadFinancialYearById, isReturnPeriodInFinancialYear } = require('../utils/financialYearPeriod');
const gstr1Route = require('./gstr1');
const gstr2bRoute = require('./gstr2b');
const gstr3bRoute = require('./gstr3b');
const einvoiceRoute = require('./einvoice');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

const cloudFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Number(process.env.GST_PORTAL_DB_FILE_MAX_BYTES || 100 * 1024 * 1024),
  },
});

const GSTR1 = gstr1Route._internals;
const GSTR2B = gstr2bRoute._internals;
const GSTR3B = gstr3bRoute._internals;
const EINVOICE = einvoiceRoute._internals;

const RETURN_TYPES = new Set(['GSTR1', 'GSTR2B', 'GSTR3B', 'EINVOICE']);
const MONTHS = [
  ['JANUARY', '01'],
  ['FEBRUARY', '02'],
  ['MARCH', '03'],
  ['APRIL', '04'],
  ['MAY', '05'],
  ['JUNE', '06'],
  ['JULY', '07'],
  ['AUGUST', '08'],
  ['SEPTEMBER', '09'],
  ['OCTOBER', '10'],
  ['NOVEMBER', '11'],
  ['DECEMBER', '12'],
];
const MONTH_BY_NAME = Object.fromEntries(
  MONTHS.flatMap(([name, mm]) => [
    [name, mm],
    [name.slice(0, 3), mm],
    ...(name === 'SEPTEMBER' ? [['SEPT', mm]] : []),
  ])
);
const MONTH_NAME_BY_MM = Object.fromEntries(MONTHS.map(([name, mm]) => [mm, name]));

const REPO_ROOT = path.resolve(__dirname, '../../../../../');
const GST_DOWNLOADS_ROOT = path.resolve(REPO_ROOT, 'GSTDownloads');
const AUTOMATION_RUNS_PATH = path.resolve(GST_DOWNLOADS_ROOT, '_automation_runs.json');
const PORTAL_DB_FILE_PREFIX = 'portal-db:';
const PORTAL_CLOUD_CACHE_ROOT = path.resolve(GST_DOWNLOADS_ROOT, '_cloud_cache');

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function normalizeReturnType(value) {
  const token = String(value || '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (token === 'EINVOICE' || token === 'EINV') return 'EINVOICE';
  if (token === 'GSTR1' || token === 'R1') return 'GSTR1';
  if (token === 'GSTR2B' || token === 'R2B') return 'GSTR2B';
  if (token === 'GSTR3B' || token === 'R3B') return 'GSTR3B';
  return token;
}

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeGstin(value) {
  const gstin = String(value || '').trim().toUpperCase();
  return /^[0-9A-Z]{15}$/.test(gstin) ? gstin : '';
}

function normalizeDate(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  return text.length >= 10 ? text.slice(0, 10) : text;
}

function toAmount(value) {
  const parsed = Number.parseFloat(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
}

function monthNameFromReturnPeriod(returnPeriod) {
  const mm = String(returnPeriod || '').slice(0, 2);
  return MONTH_NAME_BY_MM[mm] || '';
}

function formatReturnPeriod(returnPeriod) {
  const text = String(returnPeriod || '').trim();
  if (!/^\d{6}$/.test(text)) return text || '-';
  return `${monthNameFromReturnPeriod(text) || text.slice(0, 2)} ${text.slice(2)}`;
}

function financialYearParts(financialYear) {
  const raw = String(financialYear?.name || financialYear?.year_name || financialYear || '').trim();
  const match = raw.match(/(20\d{2})\D*(\d{2,4})/);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2].length === 2 ? Number(`20${match[2]}`) : Number(match[2]);
  if (!start || !end) return null;
  return { start, end, short: `${start}-${String(end).slice(-2)}`, long: `${start}-${end}` };
}

function financialYearAliases(financialYear) {
  const parts = financialYearParts(financialYear);
  if (!parts) return [];
  return [
    parts.short,
    parts.long,
    `FY${parts.short}`,
    `FY${parts.long}`,
    `FY ${parts.short}`,
    `FY ${parts.long}`,
  ].map((item) => item.toUpperCase());
}

function returnPeriodFromMonth(monthName, financialYear) {
  const parts = financialYearParts(financialYear);
  const mm = MONTH_BY_NAME[String(monthName || '').trim().toUpperCase()];
  if (!parts || !mm) return '';
  const month = Number(mm);
  const year = month >= 4 ? parts.start : parts.end;
  return `${mm}${year}`;
}

function returnPeriodFromText(text) {
  const value = String(text || '').toUpperCase();
  const matches = [...value.matchAll(/(?:^|[^0-9])((0[1-9]|1[0-2])20\d{2})(?:[^0-9]|$)/g)];
  if (matches.length) return matches[matches.length - 1][1];

  const monthToken = '(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T|TEMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)';
  const monthFirst = [...value.matchAll(new RegExp(`\\b${monthToken}[\\s._-]*(20\\d{2})\\b`, 'g'))];
  if (monthFirst.length) {
    const match = monthFirst[monthFirst.length - 1];
    const mm = MONTH_BY_NAME[match[1]] || MONTH_BY_NAME[match[1].slice(0, 3)];
    if (mm) return `${mm}${match[2]}`;
  }

  const yearFirst = [...value.matchAll(new RegExp(`\\b(20\\d{2})[\\s._-]*${monthToken}\\b`, 'g'))];
  if (yearFirst.length) {
    const match = yearFirst[yearFirst.length - 1];
    const mm = MONTH_BY_NAME[match[2]] || MONTH_BY_NAME[match[2].slice(0, 3)];
    if (mm) return `${mm}${match[1]}`;
  }

  return '';
}

function normalizeFinancialYearLabel(value) {
  const parts = financialYearParts(value);
  return parts ? parts.short.toUpperCase() : String(value || '').trim().toUpperCase();
}

function readAutomationRuns() {
  try {
    if (!fs.existsSync(AUTOMATION_RUNS_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(AUTOMATION_RUNS_PATH, 'utf8'));
    const runs = isPlainObject(parsed?.runs) ? parsed.runs : parsed;
    if (!isPlainObject(runs)) return [];
    return Object.values(runs).filter((item) => isPlainObject(item));
  } catch {
    return [];
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function automationRunGstins(run) {
  return [
    run.selected_gstin,
    run.entity_gstin,
    run.company_gstin,
    run.gstin,
    run.gstin_number,
  ].map(normalizeGstin).filter(Boolean);
}

function automationRecordReturnPeriod(record, financialYear) {
  const direct = returnPeriodFromText(record.returnPeriod || record.return_period || record.period || record.file_name || record.file_path || '');
  if (direct) return direct;
  return returnPeriodFromMonth(record.month, financialYear);
}

function automationRecordFileExists(value) {
  const args = isPlainObject(value) ? value : { filePath: value, allowNameSearch: false };
  return Boolean(resolveAutomationRecordFilePath(args));
}

function listPortalDownloadDiagnostics({ returnType, financialYear, returnPeriod, selectedGstin }) {
  const selected = normalizeGstin(selectedGstin);
  const targetFy = normalizeFinancialYearLabel(financialYear);
  const runs = readAutomationRuns();
  const diagnostics = [];

  for (const run of runs) {
    const runReturnType = normalizeReturnType(run.active_return_tab || run.return_type || '');
    const returnTypes = Array.isArray(run.return_types)
      ? run.return_types.map(normalizeReturnType)
      : [];
    if (runReturnType !== returnType && !returnTypes.includes(returnType)) continue;

    const runFy = normalizeFinancialYearLabel(run.financial_year || run.financialYear || '');
    if (targetFy && runFy && runFy !== targetFy) continue;

    const runGstins = automationRunGstins(run);
    if (selected && runGstins.length && !runGstins.includes(selected)) continue;

    const records = Array.isArray(run.download_records) ? run.download_records : [];
    for (const record of records) {
      if (!isPlainObject(record)) continue;
      if (normalizeReturnType(record.return_type || record.returnType || runReturnType) !== returnType) continue;
      const recordPeriod = automationRecordReturnPeriod(record, financialYear);
      if (returnPeriod && recordPeriod && recordPeriod !== returnPeriod) continue;
      if (returnPeriod && !recordPeriod) continue;

      const status = String(record.status || '').trim().toLowerCase();
      const filePath = String(record.file_path || record.filePath || '').trim();
      const fileExists = automationRecordFileExists({
        filePath,
        fileName: record.file_name || record.fileName,
        companyName: run.company_name,
        financialYear: financialYear || run.financial_year || run.financialYear,
        returnType,
        month: record.month || monthNameFromReturnPeriod(recordPeriod),
      });
      if (status === 'downloaded' && filePath && fileExists) continue;
      const diagnosticStatus = status === 'downloaded' && filePath && !fileExists
        ? 'missing_file'
        : status || 'unknown';

      diagnostics.push({
        runId: String(run.id || ''),
        runStatus: String(run.status || ''),
        month: String(record.month || ''),
        returnPeriod: recordPeriod,
        returnType,
        status: diagnosticStatus,
        message: diagnosticStatus === 'missing_file'
          ? 'GST Portal recorded this as downloaded, but the ZIP file is missing on this machine. Re-fetch this period from GST Portal.'
          : String(record.message || run.error || ''),
        filePath,
        fileName: String(record.file_name || record.fileName || (filePath ? path.basename(filePath) : '')),
        fileExists,
        downloadDate: String(record.download_date || record.downloadDate || run.updated_at || ''),
      });
    }
  }

  diagnostics.sort((a, b) => new Date(b.downloadDate).getTime() - new Date(a.downloadDate).getTime());
  return diagnostics.slice(0, 10);
}

function inferReturnPeriodFromPath(filePath, financialYear) {
  const filePeriod = returnPeriodFromText(path.basename(filePath));
  if (filePeriod) return filePeriod;
  const parts = filePath.split(path.sep);
  for (const part of parts) {
    const mm = MONTH_BY_NAME[String(part || '').trim().toUpperCase()];
    if (mm) return returnPeriodFromMonth(part, financialYear);
  }
  return '';
}

function extractGstinsFromText(text) {
  const matches = String(text || '').toUpperCase().match(/[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}/g);
  return Array.from(new Set(matches || []));
}

function uniqueGstins(values) {
  return Array.from(new Set((values || []).map(normalizeGstin).filter(Boolean)));
}

function isInsideRoot(target, root) {
  const resolvedTarget = path.resolve(target);
  const resolvedRoot = path.resolve(root);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}

function fileExists(filePath) {
  if (!filePath) return false;
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function directoryExists(dirPath) {
  if (!dirPath) return false;
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function sanitizeStoredFileName(value) {
  const base = path.basename(String(value || '').trim() || 'portal-download');
  return base.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_').replace(/^\.+$/, 'portal-download') || 'portal-download';
}

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function portalDbFilePath(id) {
  return `${PORTAL_DB_FILE_PREFIX}${id}`;
}

function parsePortalDbFileId(filePath) {
  const text = String(filePath || '').trim();
  if (!text.toLowerCase().startsWith(PORTAL_DB_FILE_PREFIX)) return null;
  return toPositiveInt(text.slice(PORTAL_DB_FILE_PREFIX.length));
}

function isPortalDbFilePath(filePath) {
  return parsePortalDbFileId(filePath) !== null;
}

async function ensureCloudFileAccess(req, row) {
  const clientId = toPositiveInt(row?.client_id);
  if (!clientId) throw fail(404, 'Selected GST Portal cloud file was not found.');

  if (req.trustedGateway) {
    const contextClientId = toPositiveInt(req.platformContext?.clientId || req.platformContext?.companyId || req.headers['x-company-id']);
    const contextWorkspaceId = toPositiveInt(req.platformContext?.workspaceId || req.headers['x-workspace-id']);
    const contextGstin = normalizeGstin(req.query.gstin || req.query.selectedGstin || req.query.selected_gstin || req.headers['x-selected-gstin']);
    const rowWorkspaceId = toPositiveInt(row.workspace_id);
    const rowGstin = normalizeGstin(row.gstin);
    if (contextClientId && contextClientId !== clientId) throw fail(403, 'Access denied for GST Portal cloud file.');
    if (contextWorkspaceId && rowWorkspaceId && contextWorkspaceId !== rowWorkspaceId) throw fail(403, 'Access denied for GST Portal cloud file.');
    if (contextGstin && rowGstin !== contextGstin) throw fail(403, 'Access denied for GST Portal cloud file.');
    if (!contextClientId && !contextWorkspaceId) throw fail(403, 'Access denied for GST Portal cloud file.');
    return;
  }

  const userId = toPositiveInt(req.user?.id);
  if (!userId) throw fail(401, 'User context is missing.');
  const allowed = await userHasClientAccess(clientId, userId);
  if (!allowed) throw fail(403, 'Access denied for GST Portal cloud file.');
}

function cloudFileBuffer(row) {
  const buffer = Buffer.isBuffer(row.file_content)
    ? row.file_content
    : Buffer.from(row.file_content || '');
  if (!buffer.length) throw fail(404, 'Selected GST Portal cloud file is empty.');

  const expectedHash = String(row.sha256 || '').trim().toLowerCase();
  if (expectedHash && hashBuffer(buffer) !== expectedHash) {
    throw fail(500, 'Selected GST Portal cloud file failed integrity check.');
  }
  return buffer;
}

function isoDateString(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toISOString();
  return date.toISOString();
}

function inferReturnPeriodFromCloudRow(row, financialYear) {
  const direct = returnPeriodFromText(row.return_period || row.file_name || row.local_file_path || '');
  if (direct) return direct;
  return returnPeriodFromMonth(row.month, financialYear);
}

async function listCloudPortalFiles({ clientId, returnType, financialYear, returnPeriod, selectedGstin }) {
  const selected = normalizeGstin(selectedGstin);
  const targetFy = normalizeFinancialYearLabel(financialYear);
  const result = await pool.query(
    `SELECT id, client_id, workspace_id, source_run_id, company_name, gstin, financial_year,
            return_period, return_type, quarter, month, file_format, file_name, file_ext,
            content_type, file_size, sha256, local_file_path, downloaded_at, updated_at, created_at
       FROM gst_portal_download_files
      WHERE client_id = $1
        AND return_type = $2
      ORDER BY downloaded_at DESC, updated_at DESC, id DESC
      LIMIT 250`,
    [clientId, returnType]
  );

  const files = [];
  for (const row of result.rows) {
    const rowGstin = normalizeGstin(row.gstin);
    if (selected && rowGstin !== selected) continue;

    const rowFy = normalizeFinancialYearLabel(row.financial_year || '');
    if (targetFy && rowFy && rowFy !== targetFy) continue;

    const inferredReturnPeriod = inferReturnPeriodFromCloudRow(row, financialYear);
    if (returnPeriod && inferredReturnPeriod && inferredReturnPeriod !== returnPeriod) continue;
    if (returnPeriod && !inferredReturnPeriod) continue;

    const fileName = sanitizeStoredFileName(row.file_name);
    const ext = (path.extname(fileName).replace('.', '') || String(row.file_ext || '').replace('.', '') || row.file_format || '-')
      .toUpperCase();
    files.push({
      filePath: portalDbFilePath(row.id),
      fileName,
      format: ext,
      returnType,
      inferredReturnPeriod,
      inferredPeriodLabel: formatReturnPeriod(inferredReturnPeriod),
      size: Number(row.file_size || 0),
      modifiedAt: isoDateString(row.downloaded_at || row.updated_at || row.created_at),
      gstins: rowGstin ? [rowGstin] : [],
      matchesSelectedPeriod: returnPeriod ? inferredReturnPeriod === returnPeriod : false,
      source: 'database',
      cloudFileId: row.id,
      sha256: row.sha256 || '',
    });
  }
  return files;
}

async function restoreCloudPortalFile(filePath) {
  const id = parsePortalDbFileId(filePath);
  if (!id) throw fail(400, 'Invalid GST Portal database file reference.');

  const result = await pool.query(
    `SELECT id, workspace_id, client_id, file_name, file_content, file_size, sha256
       FROM gst_portal_download_files
      WHERE id = $1
      LIMIT 1`,
    [id]
  );
  const row = result.rows[0];
  if (!row) throw fail(404, 'Selected GST Portal cloud file was not found.');

  const buffer = cloudFileBuffer(row);
  const expectedHash = String(row.sha256 || '').trim().toLowerCase();

  const targetDir = path.resolve(PORTAL_CLOUD_CACHE_ROOT, String(id));
  if (!isInsideRoot(targetDir, PORTAL_CLOUD_CACHE_ROOT)) {
    throw fail(400, 'Invalid GST Portal cloud cache path.');
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const target = path.resolve(targetDir, sanitizeStoredFileName(row.file_name));
  if (!isInsideRoot(target, targetDir)) {
    throw fail(400, 'Invalid GST Portal cloud cache file path.');
  }

  if (fileExists(target)) {
    const current = fs.readFileSync(target);
    if (!expectedHash || hashBuffer(current) === expectedHash) return target;
  }

  fs.writeFileSync(target, buffer);
  return target;
}

async function inferSelectedPortalFileReturnPeriod(filePath, financialYear) {
  const id = parsePortalDbFileId(filePath);
  if (id) {
    const result = await pool.query(
      `SELECT return_period, month, file_name, local_file_path
         FROM gst_portal_download_files
        WHERE id = $1
        LIMIT 1`,
      [id]
    );
    if (result.rows[0]) return inferReturnPeriodFromCloudRow(result.rows[0], financialYear);
  }
  return inferReturnPeriodFromPath(String(filePath || ''), financialYear);
}

function gstDownloadsRootFromPath(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  const parts = resolved.split(path.sep);
  const index = parts.findIndex((part) => part.toLowerCase() === 'gstdownloads');
  if (index < 0) return '';
  return parts.slice(0, index + 1).join(path.sep);
}

function portalDownloadRoots() {
  const roots = new Set([GST_DOWNLOADS_ROOT]);
  for (const run of readAutomationRuns()) {
    const filePaths = [
      ...(Array.isArray(run.downloaded_files) ? run.downloaded_files : []),
      ...(Array.isArray(run.download_records)
        ? run.download_records
            .map((record) => (isPlainObject(record) ? record.file_path || record.filePath : ''))
            .filter(Boolean)
        : []),
    ];
    for (const filePath of filePaths) {
      const root = gstDownloadsRootFromPath(filePath);
      if (root) roots.add(path.resolve(root));
    }
  }
  return Array.from(roots).filter(directoryExists);
}

function currentRootPathForRecordedPath(filePath) {
  const sourceRoot = gstDownloadsRootFromPath(filePath);
  if (!sourceRoot) return '';
  const resolved = path.resolve(String(filePath));
  const relative = path.relative(sourceRoot, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return '';
  return path.resolve(GST_DOWNLOADS_ROOT, relative);
}

function financialYearFolderAliases(financialYear) {
  const parts = financialYearParts(financialYear);
  if (!parts) return [];
  return [
    `FY${parts.long}`,
    `FY${parts.short}`,
    parts.long,
    parts.short,
  ];
}

function findFilesByName(fileName, { companyName, financialYear, returnType, month } = {}, limit = 20) {
  const matches = [];
  const target = String(fileName || '').trim().toLowerCase();
  if (!target) return matches;
  const company = String(companyName || '').trim().toUpperCase();
  const monthName = String(month || '').trim().toUpperCase();
  const fyAliases = financialYearAliases(financialYear);
  for (const root of portalDownloadRoots()) {
    walkFiles(root, (filePath) => {
      if (matches.length >= limit) return;
      if (path.basename(filePath).toLowerCase() !== target) return;
      const upperPath = filePath.toUpperCase();
      if (company && !upperPath.includes(company)) return;
      if (monthName && !upperPath.split(path.sep).includes(monthName)) return;
      if (returnType && !upperPath.split(path.sep).includes(returnType)) return;
      if (fyAliases.length && !fyAliases.some((alias) => upperPath.includes(alias))) return;
      matches.push(path.resolve(filePath));
    });
  }
  return matches;
}

function resolveAutomationRecordFilePath({
  filePath,
  fileName,
  companyName,
  financialYear,
  returnType,
  month,
  allowNameSearch = true,
} = {}) {
  const candidates = [];
  const recordedPath = String(filePath || '').trim();
  const recordedName = String(fileName || (recordedPath ? path.basename(recordedPath) : '')).trim();

  if (recordedPath) {
    candidates.push(path.resolve(recordedPath));
    const remapped = currentRootPathForRecordedPath(recordedPath);
    if (remapped) candidates.push(remapped);
  }

  if (recordedName && allowNameSearch) {
    const company = String(companyName || '').trim();
    const monthName = String(month || '').trim();
    for (const fyAlias of financialYearFolderAliases(financialYear)) {
      if (company && monthName && returnType) {
        candidates.push(path.resolve(GST_DOWNLOADS_ROOT, company, fyAlias, returnType, monthName, recordedName));
      }
    }
    if (company && monthName && returnType && financialYearFolderAliases(financialYear).length) {
      candidates.push(...findFilesByName(recordedName, { companyName, financialYear, returnType, month }));
    }
  }

  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (fileExists(resolved)) return resolved;
  }
  return '';
}

function isInsidePortalDownloadRoots(target) {
  return portalDownloadRoots().some((root) => isInsideRoot(target, root));
}

async function resolvePortalFilePath(filePath) {
  if (!filePath) throw fail(400, 'Portal file path is required.');
  if (isPortalDbFilePath(filePath)) {
    return restoreCloudPortalFile(filePath);
  }
  const resolved = path.resolve(String(filePath));
  if (!isInsidePortalDownloadRoots(resolved)) {
    throw fail(400, 'Selected file is outside GST Portal downloads storage.');
  }
  if (!fileExists(resolved)) {
    throw fail(404, 'Selected GST Portal file was not found.');
  }
  return resolved;
}

function allowedExtensions(returnType) {
  if (returnType === 'GSTR1') return new Set(['.zip', '.json']);
  if (returnType === 'GSTR2B') return new Set(['.json', '.xlsx', '.xls', '.zip']);
  if (returnType === 'GSTR3B') return new Set(['.pdf']);
  if (returnType === 'EINVOICE') return new Set(['.xlsx', '.xls', '.csv']);
  return new Set();
}

function candidateMatchesReturnType(filePath, returnType) {
  const ext = path.extname(filePath).toLowerCase();
  if (!allowedExtensions(returnType).has(ext)) return false;
  const lower = filePath.toLowerCase();
  const fileName = path.basename(filePath).toLowerCase();
  const parts = filePath.split(path.sep).map((part) => part.toLowerCase());

  if (returnType === 'EINVOICE') {
    return parts.includes('einvoice') || fileName.startsWith('einv_') || fileName.includes('e-invoice');
  }
  if (returnType === 'GSTR1') {
    return parts.includes('gstr1') && !fileName.startsWith('einv_') && !parts.includes('einvoice');
  }
  if (returnType === 'GSTR2B') return parts.includes('gstr2b') || lower.includes('_r2b_');
  if (returnType === 'GSTR3B') return parts.includes('gstr3b') || fileName.includes('gstr3b');
  return false;
}

function walkFiles(root, visitor, limit = 1500) {
  if (!fs.existsSync(root)) return;
  const stack = [root];
  let seen = 0;
  while (stack.length && seen < limit) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (seen >= limit) break;
      const full = path.join(current, entry.name);
      const low = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (low.startsWith('_') || low === 'notices') continue;
        stack.push(full);
      } else if (entry.isFile()) {
        seen += 1;
        visitor(full);
      }
    }
  }
}

function inferJsonPortalScope(json, fallbackText = '') {
  if (!isPlainObject(json)) return { gstins: extractGstinsFromText(fallbackText), returnPeriod: returnPeriodFromText(fallbackText) };
  const gstins = uniqueGstins([
    json.gstin,
    json.gstn,
    json.gstinNo,
    json.gstin_no,
    json.ctin,
    json?.data?.gstin,
    json?.data?.gstn,
    json?.data?.gstinNo,
    ...extractGstinsFromText(fallbackText),
  ]);
  const returnPeriod = returnPeriodFromText(
    json.fp ||
    json.rtnprd ||
    json.returnPeriod ||
    json.return_period ||
    json.period ||
    json?.data?.fp ||
    json?.data?.rtnprd ||
    json?.data?.returnPeriod ||
    json?.data?.return_period ||
    fallbackText
  );
  return { gstins, returnPeriod };
}

function inferPortalFileContentScope(filePath, returnType) {
  const ext = path.extname(filePath).toLowerCase();
  if (!['GSTR1', 'GSTR2B'].includes(returnType) || !['.json', '.zip'].includes(ext)) {
    return { gstins: [], returnPeriod: '' };
  }
  try {
    if (ext === '.json') {
      return inferJsonPortalScope(readJsonFile(filePath), path.basename(filePath));
    }
    const objects = extractZipJsonObjects(filePath);
    const first = objects[0] || {};
    return inferJsonPortalScope(first.json, `${path.basename(filePath)} ${first.fileName || ''}`);
  } catch {
    return { gstins: [], returnPeriod: '' };
  }
}

async function listPortalCandidateFiles({ clientId, returnType, financialYear, returnPeriod, selectedGstin }) {
  const aliases = financialYearAliases(financialYear);
  const selected = normalizeGstin(selectedGstin);
  const filesByPath = new Map();
  const logicalKeys = new Set();

  const addCandidateObject = (file) => {
    if (!file?.filePath || !file?.fileName) return;
    const inferredReturnPeriod = file.inferredReturnPeriod || '';
    if (returnPeriod && inferredReturnPeriod !== returnPeriod) return;
    const fileGstins = uniqueGstins(file.gstins || []);
    if (selected && (!fileGstins.length || !fileGstins.includes(selected))) return;
    const logicalKey = [
      returnType,
      inferredReturnPeriod,
      fileGstins.join(','),
      String(file.fileName || '').toLowerCase(),
      String(file.size || ''),
    ].join('|');
    if (logicalKeys.has(logicalKey)) return;
    logicalKeys.add(logicalKey);
    filesByPath.set(String(file.filePath), file);
  };

  const addCandidate = (filePath) => {
    const upperPath = filePath.toUpperCase();
    if (aliases.length && !aliases.some((alias) => upperPath.includes(alias))) return;
    if (!candidateMatchesReturnType(filePath, returnType)) return;
    const pathGstins = extractGstinsFromText(filePath);
    if (selected && pathGstins.length && !pathGstins.includes(selected)) return;
    const resolved = path.resolve(filePath);
    if (filesByPath.has(resolved)) return;

    const stat = fs.statSync(filePath);
    const contentScope = inferPortalFileContentScope(filePath, returnType);
    const fileGstins = uniqueGstins([...pathGstins, ...(contentScope.gstins || [])]);
    if (selected && (!fileGstins.length || !fileGstins.includes(selected))) return;
    const inferredReturnPeriod = contentScope.returnPeriod || inferReturnPeriodFromPath(filePath, financialYear);
    if (returnPeriod && inferredReturnPeriod !== returnPeriod) return;
    addCandidateObject({
      filePath: resolved,
      fileName: path.basename(filePath),
      format: path.extname(filePath).replace('.', '').toUpperCase() || '-',
      returnType,
      inferredReturnPeriod,
      inferredPeriodLabel: formatReturnPeriod(inferredReturnPeriod),
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      gstins: fileGstins,
      matchesSelectedPeriod: returnPeriod ? inferredReturnPeriod === returnPeriod : false,
      source: 'local',
    });
  };

  for (const file of await listCloudPortalFiles({ clientId, returnType, financialYear, returnPeriod, selectedGstin })) {
    addCandidateObject(file);
  }

  for (const root of portalDownloadRoots()) {
    walkFiles(root, addCandidate);
  }

  for (const run of readAutomationRuns()) {
    const runReturnType = normalizeReturnType(run.active_return_tab || run.return_type || '');
    const returnTypes = Array.isArray(run.return_types)
      ? run.return_types.map(normalizeReturnType)
      : [];
    if (runReturnType !== returnType && !returnTypes.includes(returnType)) continue;

    const runFy = normalizeFinancialYearLabel(run.financial_year || run.financialYear || '');
    const targetFy = normalizeFinancialYearLabel(financialYear);
    if (targetFy && runFy && runFy !== targetFy) continue;

    const runGstins = automationRunGstins(run);
    if (selected && runGstins.length && !runGstins.includes(selected)) continue;

    const records = Array.isArray(run.download_records) ? run.download_records : [];
    for (const record of records) {
      if (!isPlainObject(record)) continue;
      if (normalizeReturnType(record.return_type || record.returnType || runReturnType) !== returnType) continue;
      const recordPeriod = automationRecordReturnPeriod(record, financialYear);
      if (returnPeriod && recordPeriod && recordPeriod !== returnPeriod) continue;
      if (returnPeriod && !recordPeriod) continue;
      const resolved = resolveAutomationRecordFilePath({
        filePath: record.file_path || record.filePath,
        fileName: record.file_name || record.fileName,
        companyName: run.company_name,
        financialYear: financialYear || run.financial_year || run.financialYear,
        returnType,
        month: record.month || monthNameFromReturnPeriod(recordPeriod),
      });
      if (resolved) addCandidate(resolved);
    }
  }

  const files = Array.from(filesByPath.values());
  files.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
  const latestByPeriod = new Map();
  for (const file of files) {
    const key = file.inferredReturnPeriod || 'unknown';
    if (!latestByPeriod.has(key)) latestByPeriod.set(key, file.filePath);
  }
  return files.map((file, index) => ({
    ...file,
    isLatestForPeriod: latestByPeriod.get(file.inferredReturnPeriod || 'unknown') === file.filePath,
    isPreferred: returnPeriod
      ? file.inferredReturnPeriod === returnPeriod && latestByPeriod.get(returnPeriod) === file.filePath
      : index === 0,
  }));
}

function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function extractZipJsonObjects(filePath) {
  const buffer = fs.readFileSync(filePath);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw fail(400, 'Could not read GST Portal ZIP file.');

  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralDirOffset = buffer.readUInt32LE(eocd + 16);
  const jsonObjects = [];
  let cursor = centralDirOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const fileName = buffer.slice(cursor + 46, cursor + 46 + fileNameLength).toString('utf8');

    cursor += 46 + fileNameLength + extraLength + commentLength;
    if (!fileName.toLowerCase().endsWith('.json')) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.slice(dataStart, dataStart + compressedSize);
    let content;
    if (method === 0) {
      content = compressed;
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressed);
    } else {
      continue;
    }
    jsonObjects.push({ fileName, json: JSON.parse(content.toString('utf8')) });
  }
  if (!jsonObjects.length) throw fail(400, 'No JSON file was found inside the GST Portal ZIP.');
  return jsonObjects;
}

function parseGstr1PortalFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const json = ext === '.zip' ? extractZipJsonObjects(filePath)[0].json : readJsonFile(filePath);
  const parsed = GSTR1.parseGSTR1Json(json);
  return {
    returnType: 'GSTR1',
    records: parsed.records || [],
    detectedReturnPeriod: parsed.returnPeriod || '',
    detectedGstin: parsed.filerGstin || json.gstin || '',
    filingDate: parsed.filingDate || null,
    sourceFormat: ext === '.zip' ? 'ZIP_JSON' : 'JSON',
  };
}

function parseGstr2bPortalFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json' || ext === '.zip') {
    const json = ext === '.zip' ? extractZipJsonObjects(filePath)[0].json : readJsonFile(filePath);
    const parsed = GSTR2B.parseGSTR2BJson(json);
    return {
      returnType: 'GSTR2B',
      records: parsed.records || [],
      detectedReturnPeriod: parsed.returnPeriod || '',
      detectedGstin: parsed.gstin || json?.data?.gstin || json.gstin || '',
      generatedDate: parsed.generatedDate || null,
      sourceFormat: ext === '.zip' ? 'ZIP_JSON' : 'JSON',
    };
  }
  const parsed = GSTR2B.parseExcelGSTR2B(filePath);
  return {
    returnType: 'GSTR2B',
    records: parsed.records || [],
    detectedReturnPeriod: '',
    detectedGstin: '',
    generatedDate: parsed.generatedDate || null,
    sourceFormat: 'EXCEL',
  };
}

function parseGstr3bPortalFile(filePath) {
  return GSTR3B.parseGSTR3BPDF(filePath).then((pdfData) => ({
    returnType: 'GSTR3B',
    records: pdfData ? [pdfData] : [],
    pdfData,
    detectedReturnPeriod: pdfData?.return_period || '',
    detectedGstin: pdfData?.gstin || '',
    sourceFormat: 'PDF',
  }));
}

function parseEinvoicePortalFile(filePath) {
  const parsed = EINVOICE.parseEinvoiceWorkbook(filePath);
  return {
    returnType: 'EINVOICE',
    records: parsed.records || [],
    detectedReturnPeriod: parsed.taxPeriod || '',
    detectedGstin: parsed.gstin || '',
    sourceFormat: 'EXCEL',
  };
}

async function parsePortalFile({ filePath, returnType }) {
  if (returnType === 'GSTR1') return parseGstr1PortalFile(filePath);
  if (returnType === 'GSTR2B') return parseGstr2bPortalFile(filePath);
  if (returnType === 'GSTR3B') return parseGstr3bPortalFile(filePath);
  if (returnType === 'EINVOICE') return parseEinvoicePortalFile(filePath);
  throw fail(400, 'Unsupported return type.');
}

function gstr1Identity(record) {
  return [
    record.invoice_type || '',
    normalizeGstin(record.receiver_gstin || record.party_gstin),
    String(record.invoice_number || '').trim().toUpperCase(),
    normalizeDate(record.invoice_date),
    String(record.note_type || '').trim().toUpperCase(),
  ].join('|');
}

function gstr2bIdentity(record) {
  return [
    record.document_type || '',
    normalizeGstin(record.supplier_gstin),
    String(record.invoice_number || record.note_number || '').trim().toUpperCase(),
    normalizeDate(record.invoice_date || record.note_date),
    String(record.note_number || '').trim().toUpperCase(),
  ].join('|');
}

function einvoiceIdentity(record) {
  const irn = String(record.irn || '').trim().toUpperCase();
  if (irn) return `IRN|${irn}`;
  return [
    record.document_type || '',
    normalizeGstin(record.receiver_gstin),
    String(record.invoice_number || record.note_number || '').trim().toUpperCase(),
    normalizeDate(record.invoice_date || record.note_date),
  ].join('|');
}

function einvoiceFingerprint(record) {
  return createFingerprint([
    record.document_type,
    record.receiver_gstin,
    record.invoice_number,
    record.invoice_date || '',
    record.invoice_value || 0,
    record.taxable_value || 0,
    record.igst || 0,
    record.cgst || 0,
    record.sgst || 0,
    record.cess || 0,
    record.irn || '',
    record.note_number || '',
  ]);
}

function rowComparable(record, returnType) {
  if (returnType === 'GSTR1') {
    return [
      record.invoice_type,
      record.receiver_gstin || record.party_gstin,
      record.invoice_number,
      normalizeDate(record.invoice_date),
      toAmount(record.invoice_value),
      toAmount(record.taxable_value),
      toAmount(record.igst),
      toAmount(record.cgst),
      toAmount(record.sgst),
      toAmount(record.cess),
    ].join('|');
  }
  if (returnType === 'GSTR2B') {
    return [
      record.document_type,
      record.supplier_gstin,
      record.invoice_number,
      normalizeDate(record.invoice_date),
      toAmount(record.invoice_value),
      toAmount(record.taxable_value),
      toAmount(record.igst),
      toAmount(record.cgst),
      toAmount(record.sgst),
      toAmount(record.cess),
      record.is_rejected ? 'Y' : 'N',
    ].join('|');
  }
  return [
    record.document_type,
    record.receiver_gstin,
    record.invoice_number,
    normalizeDate(record.invoice_date),
    toAmount(record.invoice_value),
    toAmount(record.taxable_value),
    toAmount(record.igst),
    toAmount(record.cgst),
    toAmount(record.sgst),
    toAmount(record.cess),
    record.irn || '',
  ].join('|');
}

function recordKeys(record, returnType) {
  if (returnType === 'GSTR1') {
    return {
      identity: gstr1Identity(record),
      exact: GSTR1.buildGstr1Fingerprint(record),
      comparable: rowComparable(record, returnType),
    };
  }
  if (returnType === 'GSTR2B') {
    return {
      identity: gstr2bIdentity(record),
      exact: GSTR2B.buildGstr2bFingerprint(record),
      comparable: rowComparable(record, returnType),
    };
  }
  return {
    identity: einvoiceIdentity(record),
    exact: einvoiceFingerprint(record),
    comparable: rowComparable(record, returnType),
  };
}

function totalsForRecords(records) {
  return records.reduce((acc, row) => {
    acc.taxable += toAmount(row.taxable_value);
    acc.igst += toAmount(row.igst);
    acc.cgst += toAmount(row.cgst);
    acc.sgst += toAmount(row.sgst);
    acc.cess += toAmount(row.cess);
    acc.invoiceValue += toAmount(row.invoice_value);
    return acc;
  }, { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, invoiceValue: 0 });
}

async function loadExistingRows({ clientId, financialYearId, returnPeriod, returnType, gstinId }) {
  const table = returnType === 'GSTR1'
    ? 'gstr1_data'
    : returnType === 'GSTR2B'
      ? 'gstr2b_data'
      : 'e_invoice_data';
  const params = [clientId, financialYearId, returnPeriod];
  let query = `SELECT * FROM ${table} WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3`;
  if (gstinId) {
    params.push(gstinId);
    query += ` AND gstin_id = $${params.length}`;
  }
  const result = await pool.query(query, params);
  return result.rows || [];
}

function classifyRecords({ incoming, existing, returnType }) {
  const existingByExact = new Set();
  const existingByIdentity = new Map();
  for (const row of existing) {
    const keys = recordKeys(row, returnType);
    existingByExact.add(keys.exact);
    if (!existingByIdentity.has(keys.identity)) existingByIdentity.set(keys.identity, new Set());
    existingByIdentity.get(keys.identity).add(keys.comparable);
  }

  let duplicates = 0;
  let mismatches = 0;
  let newRecords = 0;
  const incomingIdentities = new Set();
  const rowStatuses = incoming.map((record, index) => {
    const keys = recordKeys(record, returnType);
    incomingIdentities.add(keys.identity);
    if (existingByExact.has(keys.exact)) {
      duplicates += 1;
      return { index, status: 'duplicate', identity: keys.identity, exact: keys.exact };
    }
    if (existingByIdentity.has(keys.identity)) {
      const comparableSet = existingByIdentity.get(keys.identity);
      if (!comparableSet.has(keys.comparable)) {
        mismatches += 1;
        return { index, status: 'mismatch', identity: keys.identity, exact: keys.exact };
      }
    }
    newRecords += 1;
    return { index, status: 'new', identity: keys.identity, exact: keys.exact };
  });

  let existingOnly = 0;
  for (const identity of existingByIdentity.keys()) {
    if (!incomingIdentities.has(identity)) existingOnly += 1;
  }
  return { duplicates, mismatches, newRecords, existingOnly, rowStatuses };
}

const GSTR3B_FIELDS = [
  'gstin', 'legal_name', 'trade_name', 'arn', 'filing_date', 'filing_status',
  'outward_taxable_value', 'outward_taxable_igst', 'outward_taxable_cgst', 'outward_taxable_sgst', 'outward_taxable_cess',
  'outward_zero_rated', 'inward_reverse_charge_value',
  'inward_reverse_charge_igst', 'inward_reverse_charge_cgst', 'inward_reverse_charge_sgst', 'inward_reverse_charge_cess',
  'non_gst_outward',
  'interstate_unreg_taxable', 'interstate_unreg_igst', 'interstate_comp_taxable', 'interstate_comp_igst',
  'itc_import_goods_igst', 'itc_import_goods_cgst', 'itc_import_goods_sgst', 'itc_import_goods_cess',
  'itc_reverse_charge_igst', 'itc_reverse_charge_cgst', 'itc_reverse_charge_sgst', 'itc_reverse_charge_cess',
  'itc_other_igst', 'itc_other_cgst', 'itc_other_sgst', 'itc_other_cess',
  'itc_net_igst', 'itc_net_cgst', 'itc_net_sgst', 'itc_net_cess',
  'itc_ineligible_igst', 'itc_ineligible_cgst', 'itc_ineligible_sgst', 'itc_ineligible_cess',
  'exempt_inter', 'exempt_intra', 'non_gst_inter', 'non_gst_intra',
  'tax_payable_igst', 'tax_payable_cgst', 'tax_payable_sgst', 'tax_payable_cess',
  'tax_paid_cash_igst', 'tax_paid_cash_cgst', 'tax_paid_cash_sgst', 'tax_paid_cash_cess',
  'tax_paid_itc_igst', 'tax_paid_itc_cgst', 'tax_paid_itc_sgst', 'tax_paid_itc_cess',
  'tax_payable_rcm_igst', 'tax_payable_rcm_cgst', 'tax_payable_rcm_sgst', 'tax_payable_rcm_cess',
  'tax_paid_cash_rcm_igst', 'tax_paid_cash_rcm_cgst', 'tax_paid_cash_rcm_sgst', 'tax_paid_cash_rcm_cess',
  'interest_igst', 'interest_cgst', 'interest_sgst', 'interest_cess',
  'late_fee_cgst', 'late_fee_sgst',
];

function gstr3bComparable(row) {
  return GSTR3B_FIELDS.map((field) => {
    const value = row?.[field];
    if (field.includes('date')) return normalizeDate(value);
    if (typeof value === 'number' || /^[\d,.-]+$/.test(String(value || ''))) return toAmount(value);
    return String(value || '').trim().toUpperCase();
  }).join('|');
}

async function classifyGstr3b({ clientId, financialYearId, returnPeriod, pdfData, gstinId }) {
  let query = `SELECT * FROM gstr3b_data WHERE client_id = $1 AND return_period = $2 AND (financial_year_id = $3 OR financial_year_id IS NULL)`;
  const params = [clientId, returnPeriod, financialYearId];
  if (gstinId) {
    params.push(gstinId);
    query += ` AND gstin_id = $${params.length}`;
  } else if (pdfData?.gstin) {
    params.push(normalizeGstin(pdfData.gstin));
    query += ` AND UPPER(COALESCE(gstin, '')) = $${params.length}`;
  }
  query += ` LIMIT 1`;
  const existing = await pool.query(query, params);
  const row = existing.rows[0] || null;
  if (!row) return { duplicates: 0, mismatches: 0, newRecords: 1, existingOnly: 0, isFrozen: false };
  const duplicate = gstr3bComparable(row) === gstr3bComparable(pdfData);
  return {
    duplicates: duplicate ? 1 : 0,
    mismatches: duplicate ? 0 : 1,
    newRecords: 0,
    existingOnly: 0,
    isFrozen: Boolean(row.is_frozen),
  };
}

async function resolveContext({ clientId, financialYearId, gstinId, selectedGstin: requestedSelectedGstin }) {
  const client = await pool.query('SELECT id, name, gstin FROM clients WHERE id = $1 LIMIT 1', [clientId]);
  if (!client.rows[0]) throw fail(404, 'Client was not found.');
  const financialYear = await loadFinancialYearById(pool, financialYearId);
  if (!financialYear) throw fail(400, 'Invalid financial year.');
  let selectedGstin = '';
  let resolvedGstinId = toPositiveInt(gstinId);
  const requestedGstin = normalizeGstin(requestedSelectedGstin);
  if (resolvedGstinId) {
    const gstin = await pool.query(
      'SELECT id, gstin FROM client_gstins WHERE id = $1 AND client_id = $2 LIMIT 1',
      [resolvedGstinId, clientId]
    );
    if (gstin.rows[0]) {
      selectedGstin = normalizeGstin(gstin.rows[0].gstin);
    } else if (requestedGstin) {
      resolvedGstinId = null;
    } else {
      throw fail(400, 'Selected GSTIN does not belong to selected client.');
    }
  }

  if (!resolvedGstinId && requestedGstin) {
    const gstin = await pool.query(
      'SELECT id, gstin FROM client_gstins WHERE client_id = $1 AND gstin = $2 LIMIT 1',
      [clientId, requestedGstin]
    );
    if (gstin.rows[0]) {
      resolvedGstinId = gstin.rows[0].id;
      selectedGstin = normalizeGstin(gstin.rows[0].gstin);
    } else if (normalizeGstin(client.rows[0].gstin) === requestedGstin) {
      selectedGstin = requestedGstin;
    } else {
      throw fail(400, `Selected GSTIN ${requestedGstin} does not belong to selected client.`);
    }
  } else if (!resolvedGstinId) {
    const primary = await pool.query(
      'SELECT id, gstin FROM client_gstins WHERE client_id = $1 ORDER BY is_primary DESC, created_at LIMIT 1',
      [clientId]
    );
    if (primary.rows[0]) {
      resolvedGstinId = primary.rows[0].id;
      selectedGstin = normalizeGstin(primary.rows[0].gstin);
    } else {
      selectedGstin = normalizeGstin(client.rows[0].gstin);
    }
  }
  return { client: client.rows[0], financialYear, selectedGstin, resolvedGstinId };
}

function validateParsedScope({ parsed, selectedGstin, returnPeriod, financialYear }) {
  const parsedGstin = normalizeGstin(parsed.detectedGstin);
  if (parsedGstin && selectedGstin && parsedGstin !== selectedGstin) {
    throw fail(400, `Selected file belongs to GSTIN ${parsedGstin}, not selected GSTIN ${selectedGstin}.`);
  }
  const detectedPeriod = parsed.detectedReturnPeriod || returnPeriod;
  if (!detectedPeriod) throw fail(400, 'Return period could not be detected from selected portal file.');
  if (returnPeriod && detectedPeriod !== returnPeriod) {
    throw fail(400, `Selected file is for ${formatReturnPeriod(detectedPeriod)}, not selected period ${formatReturnPeriod(returnPeriod)}.`);
  }
  if (!isReturnPeriodInFinancialYear(detectedPeriod, financialYear)) {
    throw fail(400, `Return period ${detectedPeriod} is outside financial year ${financialYear.name}.`);
  }
  return detectedPeriod;
}

async function buildPreview({ clientId, financialYearId, returnType, returnPeriod, gstinId, selectedGstin, filePath }) {
  const {
    financialYear,
    selectedGstin: resolvedSelectedGstin,
    resolvedGstinId,
  } = await resolveContext({ clientId, financialYearId, gstinId, selectedGstin });
  const fileScopeReturnPeriod = await inferSelectedPortalFileReturnPeriod(filePath, financialYear);
  const resolvedFile = await resolvePortalFilePath(filePath);
  const parsed = await parsePortalFile({ filePath: resolvedFile, returnType });
  const scopedParsed = returnType === 'EINVOICE'
    ? { ...parsed, detectedReturnPeriod: fileScopeReturnPeriod || returnPeriod || parsed.detectedReturnPeriod || '' }
    : parsed;
  const detectedReturnPeriod = validateParsedScope({ parsed: scopedParsed, selectedGstin: resolvedSelectedGstin, returnPeriod, financialYear });
  const records = parsed.records || [];

  let classification;
  if (returnType === 'GSTR3B') {
    classification = await classifyGstr3b({
      clientId,
      financialYearId,
      returnPeriod: detectedReturnPeriod,
      pdfData: parsed.pdfData,
      gstinId: resolvedGstinId,
    });
  } else {
    const existing = await loadExistingRows({
      clientId,
      financialYearId,
      returnPeriod: detectedReturnPeriod,
      returnType,
      gstinId: resolvedGstinId,
    });
    classification = classifyRecords({ incoming: records, existing, returnType });
  }

  return {
    returnType,
    file: {
      filePath: resolvedFile,
      fileName: path.basename(resolvedFile),
      format: parsed.sourceFormat,
      size: fs.statSync(resolvedFile).size,
    },
    detected: {
      gstin: normalizeGstin(parsed.detectedGstin) || resolvedSelectedGstin || '',
      returnPeriod: detectedReturnPeriod,
      periodLabel: formatReturnPeriod(detectedReturnPeriod),
      sourceFormat: parsed.sourceFormat,
    },
    summary: {
      totalRecords: records.length,
      duplicates: classification.duplicates || 0,
      mismatches: classification.mismatches || 0,
      newRecords: classification.newRecords || 0,
      existingOnly: classification.existingOnly || 0,
      isFrozen: Boolean(classification.isFrozen),
      totals: returnType === 'GSTR3B' ? null : totalsForRecords(records),
    },
    canApply: !classification.isFrozen && records.length > 0,
    warning: classification.isFrozen
      ? 'This GSTR-3B period is frozen. Unfreeze before importing from GST Portal.'
      : classification.mismatches
        ? 'Mismatched records are shown for review. Merge import will skip mismatches to avoid duplicate rows.'
        : '',
    _resolvedGstinId: resolvedGstinId,
    _parsed: parsed,
    _classification: classification,
  };
}

function uploadFileShape(filePath, prefix) {
  const stat = fs.statSync(filePath);
  const fileName = path.basename(filePath);
  return {
    originalname: `${prefix} - ${fileName}`,
    filename: fileName,
    size: stat.size,
  };
}

async function deletePeriodRows({ db, clientId, financialYearId, returnPeriod, returnType, gstinId }) {
  const table = returnType === 'GSTR1' ? 'gstr1_data' : returnType === 'GSTR2B' ? 'gstr2b_data' : 'e_invoice_data';
  const params = [clientId, financialYearId, returnPeriod];
  let query = `DELETE FROM ${table} WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3`;
  if (gstinId) {
    params.push(gstinId);
    query += ` AND gstin_id = $${params.length}`;
  }
  const result = await db.query(query, params);
  return result.rowCount || 0;
}

async function applyGstr1({ db, preview, clientId, financialYearId, gstinId, applyMode }) {
  const records = preview._parsed.records || [];
  const statuses = preview._classification.rowStatuses || [];
  const statusByIndex = new Map(statuses.map((row) => [row.index, row.status]));
  let deleted = 0;
  if (applyMode === 'replace_period') {
    deleted = await deletePeriodRows({
      db,
      clientId,
      financialYearId,
      returnPeriod: preview.detected.returnPeriod,
      returnType: 'GSTR1',
      gstinId,
    });
  }
  let imported = 0;
  const errors = [];
  for (let i = 0; i < records.length; i += 1) {
    const status = applyMode === 'replace_period' ? 'new' : statusByIndex.get(i);
    if (status !== 'new') continue;
    try {
      const result = await GSTR1.insertGstr1Record(db, {
        clientId,
        financialYearId,
        returnPeriod: preview.detected.returnPeriod,
        record: records[i],
        filingDate: preview._parsed.filingDate || null,
        resolvedGstinId: gstinId,
      });
      imported += result.rowCount || 0;
    } catch (error) {
      errors.push({ row: records[i].invoice_number || records[i].invoice_type || i + 1, error: error.message });
    }
  }
  return { imported, deleted, errors };
}

async function applyGstr2b({ db, preview, clientId, financialYearId, gstinId, applyMode }) {
  const records = preview._parsed.records || [];
  const statuses = preview._classification.rowStatuses || [];
  const statusByIndex = new Map(statuses.map((row) => [row.index, row.status]));
  let deleted = 0;
  if (applyMode === 'replace_period') {
    deleted = await deletePeriodRows({
      db,
      clientId,
      financialYearId,
      returnPeriod: preview.detected.returnPeriod,
      returnType: 'GSTR2B',
      gstinId,
    });
  }
  let imported = 0;
  const errors = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const status = applyMode === 'replace_period' ? 'new' : statusByIndex.get(i);
    if (status !== 'new') continue;
    try {
      const fingerprint = GSTR2B.buildGstr2bFingerprint(record);
      const result = await db.query(
        `INSERT INTO gstr2b_data (
          client_id, financial_year_id, return_period, generated_date, document_type, is_rejected,
          supplier_gstin, supplier_name, trade_name, supplier_filing_period, supplier_filing_date,
          invoice_number, invoice_date, invoice_value, place_of_supply, reverse_charge,
          taxable_value, igst, cgst, sgst, cess, itc_availability, reason,
          irn, irn_date, source_type, ims_status, note_type, note_number, note_date,
          original_invoice_number, original_invoice_date, port_code, boe_number, boe_date,
          isd_doc_number, isd_doc_date, isd_doc_type, raw_data, gstin_id, fingerprint
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41)
        ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
        WHERE fingerprint IS NOT NULL
        DO NOTHING`,
        [
          clientId, financialYearId, preview.detected.returnPeriod, preview._parsed.generatedDate || null, record.document_type, record.is_rejected || false,
          record.supplier_gstin || null, record.supplier_name || null, record.trade_name || null,
          record.supplier_filing_period || null, record.supplier_filing_date || null,
          record.invoice_number || null, record.invoice_date || null, record.invoice_value || 0,
          record.place_of_supply || null, record.reverse_charge || 'N',
          record.taxable_value || 0, record.igst || 0, record.cgst || 0, record.sgst || 0, record.cess || 0,
          record.itc_availability || 'Y', record.reason || null,
          record.irn || null, record.irn_date || null, record.source_type || null, record.ims_status || null,
          record.note_type || null, record.note_number || null, record.note_date || null,
          record.original_invoice_number || null, record.original_invoice_date || null,
          record.port_code || null, record.boe_number || null, record.boe_date || null,
          record.isd_doc_number || null, record.isd_doc_date || null, record.isd_doc_type || null,
          JSON.stringify(record.raw_data || record),
          gstinId,
          fingerprint,
        ]
      );
      imported += result.rowCount || 0;
    } catch (error) {
      errors.push({ row: record.invoice_number || record.note_number || i + 1, error: error.message });
    }
  }
  return { imported, deleted, errors };
}

async function applyEinvoice({ db, preview, clientId, financialYearId, gstinId, applyMode }) {
  const records = preview._parsed.records || [];
  const statuses = preview._classification.rowStatuses || [];
  const statusByIndex = new Map(statuses.map((row) => [row.index, row.status]));
  let deleted = 0;
  if (applyMode === 'replace_period') {
    deleted = await deletePeriodRows({
      db,
      clientId,
      financialYearId,
      returnPeriod: preview.detected.returnPeriod,
      returnType: 'EINVOICE',
      gstinId,
    });
  }
  let imported = 0;
  const errors = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const status = applyMode === 'replace_period' ? 'new' : statusByIndex.get(i);
    if (status !== 'new') continue;
    try {
      const recordReturnPeriod = record.return_period || preview.detected.returnPeriod;
      const result = await db.query(
        `INSERT INTO e_invoice_data (
          client_id, financial_year_id, return_period, document_type,
          receiver_gstin, receiver_name, invoice_number, invoice_date,
          invoice_value, place_of_supply, reverse_charge, applicable_tax_rate_pct,
          invoice_type, ecommerce_gstin, rate, taxable_value,
          igst, cgst, sgst, cess,
          note_number, note_date, note_type, note_supply_type, ur_type, export_type,
          port_code, shipping_bill_number, shipping_bill_date,
          irn, irn_date, einvoice_status,
          gstr1_autopop_date, gstr1_autopop_status, gstr1_autopop_error,
          raw_data, gstin_id
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
          $31, $32, $33, $34, $35, $36, $37
        )`,
        [
          clientId, financialYearId, recordReturnPeriod, record.document_type,
          record.receiver_gstin || null, record.receiver_name || null, record.invoice_number || null, record.invoice_date || null,
          record.invoice_value || 0, record.place_of_supply || null, record.reverse_charge || null, record.applicable_tax_rate_pct || null,
          record.invoice_type || null, record.ecommerce_gstin || null, record.rate || null, record.taxable_value || 0,
          record.igst || 0, record.cgst || 0, record.sgst || 0, record.cess || 0,
          record.note_number || null, record.note_date || null, record.note_type || null, record.note_supply_type || null,
          record.ur_type || null, record.export_type || null,
          record.port_code || null, record.shipping_bill_number || null, record.shipping_bill_date || null,
          record.irn || null, record.irn_date || null, record.einvoice_status || null,
          record.gstr1_autopop_date || null, record.gstr1_autopop_status || null, record.gstr1_autopop_error || null,
          JSON.stringify(record.raw_data || record),
          gstinId,
        ]
      );
      imported += result.rowCount || 0;
    } catch (error) {
      errors.push({ row: record.invoice_number || record.note_number || i + 1, error: error.message });
    }
  }
  return { imported, deleted, errors };
}

async function applyGstr3b({ db, preview, clientId, financialYearId, gstinId }) {
  const pdfData = preview._parsed.pdfData || {};
  const returnPeriod = preview.detected.returnPeriod;
  let existingQuery = `SELECT id, is_frozen FROM gstr3b_data WHERE client_id = $1 AND return_period = $2 AND (financial_year_id = $3 OR financial_year_id IS NULL)`;
  const existingParams = [clientId, returnPeriod, financialYearId];
  if (gstinId) {
    existingParams.push(gstinId);
    existingQuery += ` AND gstin_id = $${existingParams.length}`;
  } else if (pdfData.gstin) {
    existingParams.push(normalizeGstin(pdfData.gstin));
    existingQuery += ` AND UPPER(COALESCE(gstin, '')) = $${existingParams.length}`;
  }
  existingQuery += ` LIMIT 1 FOR UPDATE`;
  const existing = await db.query(existingQuery, existingParams);
  const existingRow = existing.rows[0] || null;
  if (existingRow?.is_frozen) throw fail(400, 'This GSTR-3B record is frozen. Unfreeze it first.');

  const values = GSTR3B_FIELDS.map((field) => pdfData[field] ?? null);
  if (existingRow) {
    const assignments = GSTR3B_FIELDS.map((field, idx) => `${field} = $${idx + 1}`).join(', ');
    await db.query(
      `UPDATE gstr3b_data SET financial_year_id = $${values.length + 1}, ${assignments}, gstin_id = $${values.length + 2}, updated_at = NOW() WHERE id = $${values.length + 3}`,
      [...values, financialYearId, gstinId || null, existingRow.id]
    );
    return { imported: 0, updated: 1, deleted: 0, errors: [] };
  }

  const columns = ['client_id', 'return_period', 'financial_year_id', 'gstin_id', ...GSTR3B_FIELDS, 'is_frozen'];
  const params = [clientId, returnPeriod, financialYearId, gstinId || null, ...values, true];
  const placeholders = params.map((_, idx) => `$${idx + 1}`).join(', ');
  await db.query(
    `INSERT INTO gstr3b_data (${columns.join(', ')}) VALUES (${placeholders})`,
    params
  );
  return { imported: 1, updated: 0, deleted: 0, errors: [] };
}

router.post('/cloud-files', cloudFileUpload.single('file'), async (req, res) => {
  try {
    const clientId = toPositiveInt(req.body.clientId || req.body.client_id || req.headers['x-company-id']);
    const workspaceId = toPositiveInt(req.body.workspaceId || req.body.workspace_id || req.headers['x-workspace-id']);
    const returnType = normalizeReturnType(req.body.returnType || req.body.return_type);
    const financialYear = String(req.body.financialYear || req.body.financial_year || '').trim();
    const month = String(req.body.month || '').trim();
    const returnPeriod = String(
      req.body.returnPeriod ||
      req.body.return_period ||
      returnPeriodFromText(req.body.fileName || req.body.file_name || '') ||
      returnPeriodFromMonth(month, financialYear) ||
      ''
    ).trim();
    const file = req.file;

    if (!clientId) throw fail(400, 'Client is required for GST Portal cloud file storage.');
    if (!returnType || !/^[A-Z0-9_]{2,32}$/.test(returnType)) throw fail(400, 'Return type is required.');
    if (!file?.buffer?.length) throw fail(400, 'GST Portal file is required.');

    const fileName = sanitizeStoredFileName(req.body.fileName || req.body.file_name || file.originalname);
    const gstin = normalizeGstin(req.body.gstin || req.body.selectedGstin || req.body.selected_gstin || req.headers['x-selected-gstin'] || req.headers['x-company-gstin']);
    const fileHash = hashBuffer(file.buffer);
    const fileExt = path.extname(fileName).replace('.', '').toLowerCase();
    const downloadedAt = isoDateString(req.body.downloadedAt || req.body.downloaded_at || new Date().toISOString());
    let metadata = {};
    try {
      metadata = req.body.metadata ? JSON.parse(String(req.body.metadata)) : {};
    } catch {
      metadata = {};
    }

    const result = await pool.query(
      `INSERT INTO gst_portal_download_files (
        workspace_id, client_id, source_run_id, company_name, gstin, financial_year,
        return_period, return_type, quarter, month, file_format, file_name, file_ext,
        content_type, file_size, sha256, local_file_path, file_content, metadata,
        downloaded_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, $18, $19::jsonb,
        $20, CURRENT_TIMESTAMP
      )
      ON CONFLICT (client_id, gstin, financial_year, return_type, return_period, file_name, sha256)
      DO UPDATE SET
        workspace_id = EXCLUDED.workspace_id,
        source_run_id = COALESCE(NULLIF(EXCLUDED.source_run_id, ''), gst_portal_download_files.source_run_id),
        company_name = COALESCE(NULLIF(EXCLUDED.company_name, ''), gst_portal_download_files.company_name),
        quarter = EXCLUDED.quarter,
        month = EXCLUDED.month,
        file_format = EXCLUDED.file_format,
        file_ext = EXCLUDED.file_ext,
        content_type = EXCLUDED.content_type,
        file_size = EXCLUDED.file_size,
        local_file_path = COALESCE(NULLIF(EXCLUDED.local_file_path, ''), gst_portal_download_files.local_file_path),
        file_content = EXCLUDED.file_content,
        metadata = gst_portal_download_files.metadata || EXCLUDED.metadata,
        downloaded_at = GREATEST(gst_portal_download_files.downloaded_at, EXCLUDED.downloaded_at),
        updated_at = CURRENT_TIMESTAMP
      RETURNING id, file_name, file_size, sha256, downloaded_at`,
      [
        workspaceId,
        clientId,
        String(req.body.runId || req.body.run_id || '').trim(),
        String(req.body.companyName || req.body.company_name || req.headers['x-company-name'] || '').trim(),
        gstin,
        financialYear,
        returnPeriod,
        returnType,
        String(req.body.quarter || '').trim(),
        month,
        String(req.body.fileFormat || req.body.file_format || '').trim(),
        fileName,
        fileExt,
        String(file.mimetype || req.body.contentType || req.body.content_type || '').trim(),
        file.buffer.length,
        fileHash,
        String(req.body.localFilePath || req.body.local_file_path || '').trim(),
        file.buffer,
        JSON.stringify(metadata && typeof metadata === 'object' ? metadata : {}),
        downloadedAt,
      ]
    );

    res.json({
      success: true,
      data: {
        id: result.rows[0].id,
        filePath: portalDbFilePath(result.rows[0].id),
        fileName: result.rows[0].file_name,
        size: Number(result.rows[0].file_size || 0),
        sha256: result.rows[0].sha256,
        downloadedAt: result.rows[0].downloaded_at,
      },
    });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Failed to store GST Portal file in database: ${error.message}` });
  }
});

router.get('/cloud-files', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.query.clientId || req.query.client_id || req.headers['x-company-id'] || req.platformContext?.clientId);
    const workspaceId = toPositiveInt(req.query.workspaceId || req.query.workspace_id || req.headers['x-workspace-id'] || req.platformContext?.workspaceId);
    const returnType = normalizeReturnType(req.query.returnType || req.query.return_type || '');
    const financialYear = String(req.query.financialYear || req.query.financial_year || '').trim();
    const gstin = normalizeGstin(req.query.gstin || req.query.selectedGstin || req.query.selected_gstin || req.headers['x-selected-gstin'] || '');
    const limit = Math.max(1, Math.min(500, toPositiveInt(req.query.limit) || 200));

    if (!clientId) throw fail(400, 'Client is required to list GST Portal cloud files.');
    if (returnType && !/^[A-Z0-9_]{2,32}$/.test(returnType)) throw fail(400, 'Invalid return type.');

    await ensureCloudFileAccess(req, { client_id: clientId, workspace_id: workspaceId, gstin });

    const where = ['client_id = $1'];
    const params = [clientId];
    if (workspaceId) {
      params.push(workspaceId);
      where.push(`workspace_id = $${params.length}`);
    }
    if (returnType) {
      params.push(returnType);
      where.push(`return_type = $${params.length}`);
    }
    if (financialYear) {
      params.push(financialYear);
      where.push(`financial_year = $${params.length}`);
    }
    if (gstin) {
      params.push(gstin);
      where.push(`gstin = $${params.length}`);
    }
    params.push(limit);

    const result = await pool.query(
      `SELECT id, workspace_id, client_id, source_run_id, company_name, gstin, financial_year,
              return_period, return_type, quarter, month, file_format, file_name, file_ext,
              content_type, file_size, sha256, local_file_path, downloaded_at, created_at, updated_at
         FROM gst_portal_download_files
        WHERE ${where.join(' AND ')}
        ORDER BY COALESCE(downloaded_at, updated_at, created_at) DESC, id DESC
        LIMIT $${params.length}`,
      params
    );

    res.json({
      success: true,
      data: result.rows.map((row) => {
        const fileName = sanitizeStoredFileName(row.file_name);
        return {
          id: row.id,
          filePath: portalDbFilePath(row.id),
          fileName,
          size: Number(row.file_size || 0),
          sha256: row.sha256 || '',
          workspaceId: row.workspace_id,
          clientId: row.client_id,
          sourceRunId: row.source_run_id || '',
          companyName: row.company_name || '',
          gstin: row.gstin || '',
          financialYear: row.financial_year || '',
          returnPeriod: row.return_period || '',
          returnType: row.return_type || '',
          quarter: row.quarter || '',
          month: row.month || '',
          fileFormat: row.file_format || (path.extname(fileName).replace('.', '').toUpperCase() || ''),
          fileExt: row.file_ext || path.extname(fileName).replace('.', '').toLowerCase(),
          contentType: row.content_type || '',
          localFilePath: row.local_file_path || '',
          downloadedAt: isoDateString(row.downloaded_at || row.updated_at || row.created_at),
          updatedAt: isoDateString(row.updated_at || row.downloaded_at || row.created_at),
          source: 'database',
        };
      }),
    });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Failed to list GST Portal cloud files: ${error.message}` });
  }
});

router.get('/cloud-files/:id/download', async (req, res) => {
  try {
    const id = toPositiveInt(req.params.id);
    if (!id) throw fail(400, 'Invalid GST Portal database file reference.');

    const result = await pool.query(
      `SELECT id, workspace_id, client_id, gstin, file_name, content_type, file_size, sha256, file_content
         FROM gst_portal_download_files
        WHERE id = $1
        LIMIT 1`,
      [id]
    );
    const row = result.rows[0];
    if (!row) throw fail(404, 'Selected GST Portal cloud file was not found.');
    await ensureCloudFileAccess(req, row);

    const buffer = cloudFileBuffer(row);
    const fileName = sanitizeStoredFileName(row.file_name);
    res.setHeader('Content-Type', row.content_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '_')}"`);
    res.send(buffer);
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Failed to download GST Portal cloud file: ${error.message}` });
  }
});

router.get('/files', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.query.clientId || req.query.client_id);
    const financialYearId = toPositiveInt(req.query.financialYearId || req.query.financial_year_id);
    const gstinId = toPositiveInt(req.query.gstinId || req.query.gstin_id);
    const selectedGstin = normalizeGstin(req.query.gstin || req.query.selectedGstin || req.query.selected_gstin || req.headers['x-selected-gstin']);
    const returnType = normalizeReturnType(req.query.returnType || req.query.return_type);
    const returnPeriod = String(req.query.returnPeriod || req.query.return_period || '').trim();

    if (!clientId || !financialYearId) throw fail(400, 'Client and financial year are required.');
    if (!RETURN_TYPES.has(returnType)) throw fail(400, 'Unsupported return type.');

    const context = await resolveContext({ clientId, financialYearId, gstinId, selectedGstin });
    const files = await listPortalCandidateFiles({ clientId, returnType, financialYear: context.financialYear, returnPeriod, selectedGstin: context.selectedGstin });
    const diagnostics = listPortalDownloadDiagnostics({ returnType, financialYear: context.financialYear, returnPeriod, selectedGstin: context.selectedGstin });
    res.json({
      success: true,
      data: {
        files,
        preferred: files.find((file) => file.isPreferred) || files[0] || null,
        diagnostics,
      },
    });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Failed to list portal files: ${error.message}` });
  }
});

router.post('/preview', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.body.clientId || req.body.client_id);
    const financialYearId = toPositiveInt(req.body.financialYearId || req.body.financial_year_id);
    const gstinId = toPositiveInt(req.body.gstinId || req.body.gstin_id);
    const selectedGstin = normalizeGstin(req.body.gstin || req.body.selectedGstin || req.body.selected_gstin || req.headers['x-selected-gstin']);
    const returnType = normalizeReturnType(req.body.returnType || req.body.return_type);
    const returnPeriod = String(req.body.returnPeriod || req.body.return_period || '').trim();
    const filePath = req.body.filePath || req.body.file_path;

    if (!clientId || !financialYearId) throw fail(400, 'Client and financial year are required.');
    if (!RETURN_TYPES.has(returnType)) throw fail(400, 'Unsupported return type.');

    const preview = await buildPreview({ clientId, financialYearId, returnType, returnPeriod, gstinId, selectedGstin, filePath });
    const { _parsed, _classification, _resolvedGstinId, ...publicPreview } = preview;
    res.json({ success: true, data: publicPreview });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Failed to preview portal file: ${error.message}` });
  }
});

router.post('/apply', async (req, res) => {
  let uploadRecord = null;
  try {
    const clientId = toPositiveInt(req.body.clientId || req.body.client_id);
    const financialYearId = toPositiveInt(req.body.financialYearId || req.body.financial_year_id);
    const gstinId = toPositiveInt(req.body.gstinId || req.body.gstin_id);
    const selectedGstin = normalizeGstin(req.body.gstin || req.body.selectedGstin || req.body.selected_gstin || req.headers['x-selected-gstin']);
    const returnType = normalizeReturnType(req.body.returnType || req.body.return_type);
    const returnPeriod = String(req.body.returnPeriod || req.body.return_period || '').trim();
    const filePath = req.body.filePath || req.body.file_path;
    const applyMode = String(req.body.applyMode || req.body.apply_mode || 'merge').trim().toLowerCase() === 'replace_period'
      ? 'replace_period'
      : 'merge';

    if (!clientId || !financialYearId) throw fail(400, 'Client and financial year are required.');
    if (!RETURN_TYPES.has(returnType)) throw fail(400, 'Unsupported return type.');

    const preview = await buildPreview({ clientId, financialYearId, returnType, returnPeriod, gstinId, selectedGstin, filePath });
    if (!preview.canApply) throw fail(400, preview.warning || 'Selected portal file cannot be imported.');

    const uploadType = returnType === 'EINVOICE' ? 'einvoice' : returnType.toLowerCase();
    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType,
      returnPeriod: preview.detected.returnPeriod,
      file: uploadFileShape(preview.file.filePath, 'GST Portal'),
    });

    let result;
    const targetGstinId = preview._resolvedGstinId || null;
    await withDbTransaction(pool, async (db) => {
      if (returnType === 'GSTR1') {
        result = await applyGstr1({ db, preview, clientId, financialYearId, gstinId: targetGstinId, applyMode });
      } else if (returnType === 'GSTR2B') {
        result = await applyGstr2b({ db, preview, clientId, financialYearId, gstinId: targetGstinId, applyMode });
      } else if (returnType === 'GSTR3B') {
        result = await applyGstr3b({ db, preview, clientId, financialYearId, gstinId: targetGstinId });
      } else {
        result = await applyEinvoice({ db, preview, clientId, financialYearId, gstinId: targetGstinId, applyMode });
      }
    });

    const skippedDuplicates = preview.summary.duplicates || 0;
    const skippedMismatches = applyMode === 'replace_period' ? 0 : (preview.summary.mismatches || 0);
    const processed = (result.imported || 0) + (result.updated || 0) + skippedDuplicates + skippedMismatches + (result.errors?.length || 0);
    await recordValidationErrors(uploadRecord.id, result.errors || []);
    await finalizeUpload(uploadRecord.id, {
      processed,
      success: (result.imported || 0) + (result.updated || 0),
      failed: result.errors?.length || 0,
      errorMessage: result.errors?.[0]?.error || null,
      returnPeriod: preview.detected.returnPeriod,
    });

    res.json({
      success: true,
      message: `Imported from GST Portal: ${result.imported || 0} new, ${result.updated || 0} updated, ${skippedDuplicates} duplicate skipped${skippedMismatches ? `, ${skippedMismatches} mismatch skipped` : ''}.`,
      data: {
        returnType,
        returnPeriod: preview.detected.returnPeriod,
        imported: result.imported || 0,
        updated: result.updated || 0,
        deleted: result.deleted || 0,
        skippedDuplicates,
        skippedMismatches,
        errors: result.errors?.length || 0,
        errorDetails: (result.errors || []).slice(0, 10),
        uploadId: uploadRecord.id,
      },
    });
  } catch (error) {
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: error.message,
        });
      } catch (_) {
        // Ignore finalize failure.
      }
    }
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Failed to import portal file: ${error.message}` });
  }
});

module.exports = router;
