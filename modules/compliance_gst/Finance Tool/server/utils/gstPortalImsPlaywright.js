const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const JSZip = require('jszip');
const { normalizeImsStatus } = require('./imsStatus');

const GST_ORIGIN = String(process.env.GST_PORTAL_BASE_URL || 'https://services.gst.gov.in').replace(/\/+$/, '');
const GST_RETURNS_ORIGIN = String(process.env.GST_RETURNS_BASE_URL || 'https://return.gst.gov.in').replace(/\/+$/, '');
const LOGIN_URL = `${GST_ORIGIN}/services/login#/login`;
const SERVICES_AUTH_URL = `${GST_ORIGIN}/services/auth/`;
const SERVICES_FOWELCOME_URL = `${GST_ORIGIN}/services/auth/fowelcome`;
const SERVICES_AUTH_DASHBOARD_URL = `${GST_ORIGIN}/services/auth/dashboard`;
const RETURNS_MANAGER_URL = `${GST_RETURNS_ORIGIN}/returns/auth/managertnprofile`;
const RETURNS_DASHBOARD_URL = `${GST_RETURNS_ORIGIN}/returns/auth/dashboard`;
const IMS_PAGE_CANDIDATES = [
  `${GST_RETURNS_ORIGIN}/imsweb/auth/imsDashboard`,
  `${GST_RETURNS_ORIGIN}/imsweb/auth/imsdashboard`,
  `${GST_RETURNS_ORIGIN}/imsweb/auth/dashboard`,
];
const IMS_OFFLINE_DOWNLOAD_URL = `${GST_RETURNS_ORIGIN}/imsweb/auth/imsoffline/download`;
const RETURNS_PREWARM_URLS = [RETURNS_MANAGER_URL, RETURNS_DASHBOARD_URL, ...IMS_PAGE_CANDIDATES];
const CAPTCHA_ENDPOINT = '/services/captcha';
const AUTH_ENDPOINT = '/services/authenticate';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const DEFAULT_TIMEOUT_MS = 60000;
const DEFAULT_MAX_ATTEMPTS = 2;
const CAPTCHA_SESSION_TTL_MS = 8 * 60 * 1000;

// Injected into every browser context to mask Playwright/headless automation signals
// that the GST portal's F5 APM WAF uses to restrict headless sessions.
const ANTI_DETECTION_INIT_SCRIPT = `
(function () {
  try {
    // Primary detection flag: navigator.webdriver = true in automation
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined, configurable: true });
  } catch (_) {}
  try {
    // Restore realistic language list
    Object.defineProperty(navigator, 'languages', { get: () => ['en-IN', 'en-GB', 'en'], configurable: true });
  } catch (_) {}
  try {
    // Add a minimal Chrome runtime object (absent in headless)
    if (!window.chrome) {
      window.chrome = { runtime: {}, loadTimes: function () {}, csi: function () {}, app: {} };
    }
  } catch (_) {}
  try {
    // Restore Notification permission to a non-suspicious value
    if (typeof Notification !== 'undefined') {
      Object.defineProperty(Notification, 'permission', { get: () => 'default', configurable: true });
    }
  } catch (_) {}
  try {
    // Override permissions.query so headless "denied" notification status is hidden
    const orig = window.navigator.permissions && window.navigator.permissions.query.bind(window.navigator.permissions);
    if (orig) {
      window.navigator.permissions.query = (params) =>
        params && params.name === 'notifications'
          ? Promise.resolve({ state: 'prompt', onchange: null })
          : orig(params);
    }
  } catch (_) {}
})();
`;

const IMS_BASE_CANDIDATES = [
  '/imsweb/auth/api/ims',
  '/imsweb/auth/api/returns/ims',
  '/imsweb/api/ims',
  '/imsweb/api/returns/ims',
  '/imsweb/taxpayerapi/dec/v1.0/returns/ims',
  '/imsweb/taxpayerapi/v1.0/returns/ims',
  '/returns/auth/api/returns/ims',
  '/returns/auth/api/ims',
  '/returns/auth/api/returns/ims/getinv',
  '/returns/auth/api/returns/ims/getcnt',
  '/returns/auth/api/ims/getinv',
  '/returns/auth/api/ims/getcnt',
  '/services/auth/api/returns/ims',
  '/services/auth/api/ims',
  '/services/auth/api/returns/ims/getinv',
  '/services/auth/api/returns/ims/getcnt',
  '/services/auth/api/ims/getinv',
  '/services/auth/api/ims/getcnt',
  '/services/api/returns/ims',
  '/services/api/ims',
  '/services/api/returns/ims/getinv',
  '/services/api/returns/ims/getcnt',
  '/services/api/ims/getinv',
  '/services/api/ims/getcnt',
  '/taxpayerapi/dec/v1.0/returns/ims',
  '/taxpayerapi/v1.0/returns/ims',
  '/taxpayerapi/returns/ims',
  '/returns/ims',
];

const IMS_SECTION_CANDIDATES = [
  'B2B',
  'B2BA',
  'CDNR',
  'CDNRA',
  'ECO',
  'ECOA',
  'ISD',
  'ISDA',
  'IMPG',
  'IMPGA',
  'IMPGSEZ',
  'IMPGSEZA',
  'B2B-ITCR',
  'B2BA-ITCR',
];

const DOC_TYPE_ALIASES = {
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

const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNABORTED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'PLAYWRIGHT_PAGE_FETCH_FAILED',
  'PLAYWRIGHT_LAUNCH_FAILED',
  'PLAYWRIGHT_NAVIGATION_FAILED',
]);

const captchaSessions = new Map();
const IMS_PORTAL_DEBUG_LOG_MAX = toPositiveInt(process.env.GST_PORTAL_IMS_DEBUG_LOG_MAX) || 300;
const imsPortalDebugLog = [];
const IMS_OFFLINE_DOWNLOAD_MODES = new Set(['download_available', 'generate_latest']);
const IMS_PORTAL_PUSH_ACTIONS = new Set(['ACCEPTED', 'REJECTED', 'PENDING']);

function sanitizeDebugPayload(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeDebugPayload(item));
  if (typeof value !== 'object') return value;
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    const lowerKey = String(key || '').toLowerCase();
    if (lowerKey.includes('password') || lowerKey === 'captcha') {
      out[key] = '***';
      continue;
    }
    out[key] = sanitizeDebugPayload(raw);
  }
  return out;
}

function pushImsPortalDebugLog(event, payload = {}) {
  const entry = {
    at: new Date().toISOString(),
    event: String(event || 'unknown'),
    ...(sanitizeDebugPayload(payload || {}) || {}),
  };
  imsPortalDebugLog.push(entry);
  if (imsPortalDebugLog.length > IMS_PORTAL_DEBUG_LOG_MAX) {
    imsPortalDebugLog.splice(0, imsPortalDebugLog.length - IMS_PORTAL_DEBUG_LOG_MAX);
  }
}

async function captureImsPushDebugArtifact(page, label, gstin) {
  try {
    const safeLabel = String(label || 'snapshot').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 60) || 'snapshot';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(process.cwd(), 'tmp_ims_push_debug');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `${stamp}_${safeLabel}`);
    const screenshotPath = `${base}.png`;
    const htmlPath = `${base}.html`;
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    const html = await page.content().catch(() => '');
    if (html) fs.writeFileSync(htmlPath, html, 'utf8');
    pushImsPortalDebugLog('ims_push_debug_artifact', {
      gstin,
      label: safeLabel,
      screenshotPath,
      htmlPath: html ? htmlPath : null,
      currentUrl: page.url?.() || '',
    });
    return { screenshotPath, htmlPath: html ? htmlPath : null };
  } catch (error) {
    pushImsPortalDebugLog('ims_push_debug_artifact_error', {
      gstin,
      label,
      message: String(error?.message || error).slice(0, 180),
    });
    return null;
  }
}

function getRecentImsPortalLogs(options = {}) {
  const limit = Math.min(300, Math.max(1, toPositiveInt(options.limit) || 80));
  const gstinFilter = normalizeGstin(options.gstin || '');
  const logs = gstinFilter
    ? imsPortalDebugLog.filter((row) => normalizeGstin(row?.gstin) === gstinFilter)
    : imsPortalDebugLog.slice();
  return logs.slice(-limit);
}

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseBoolean(value, fallback) {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function normalizeImsOfflineDownloadMode(value) {
  const raw = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!raw) return 'download_available';
  if (IMS_OFFLINE_DOWNLOAD_MODES.has(raw)) return raw;
  if (['available', 'download', 'download_existing', 'existing', 'existing_file'].includes(raw)) {
    return 'download_available';
  }
  if (['generate', 'latest', 'generate_latest_file', 'fresh', 'new_file'].includes(raw)) {
    return 'generate_latest';
  }
  return 'download_available';
}

function normalizeWhitespace(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function extractGeneratedAtTextFromSample(value) {
  const text = normalizeWhitespace(value);
  if (!text) return null;
  const dateTimePatterns = [
    /(?:generated|created|available|file\s+date|generation\s+date|date\s*&?\s*time)[^0-9A-Za-z]{0,30}((?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/][A-Za-z]{3,9}[-/]\d{2,4})(?:[,\s]+(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM|am|pm)?))?)/i,
    /((?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/][A-Za-z]{3,9}[-/]\d{2,4})(?:[,\s]+(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM|am|pm)?)))/,
  ];
  for (const pattern of dateTimePatterns) {
    const match = pattern.exec(text);
    if (match?.[1]) return normalizeWhitespace(match[1]);
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, timeoutMs, timeoutMessage) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(timeoutMessage || `Timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function buildCookieHeader(cookies) {
  return (Array.isArray(cookies) ? cookies : [])
    .filter((cookie) => cookie?.name && cookie?.value !== undefined && cookie?.value !== null)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

async function getBrowserCookieHeader(page, href) {
  const urls = Array.from(
    new Set(
      [href, page?.url?.(), GST_ORIGIN, GST_RETURNS_ORIGIN]
        .map((url) => String(url || '').trim())
        .filter((url) => /^https?:\/\//i.test(url))
    )
  );
  const cookies = await page.context().cookies(urls).catch(() => []);
  return buildCookieHeader(cookies);
}

function downloadUrlToBuffer(urlString, options = {}, redirectCount = 0) {
  const startedAt = Date.now();
  const timeoutMs = Math.min(toPositiveInt(options.timeoutMs) || 30000, 120000);
  const stallTimeoutMs = Math.min(toPositiveInt(options.stallTimeoutMs) || 8000, timeoutMs);
  const maxBytes = toPositiveInt(options.maxBytes) || 100 * 1024 * 1024;
  const headers = options.headers && typeof options.headers === 'object' ? options.headers : {};

  return new Promise((resolve, reject) => {
    let settled = false;
    let totalTimer = null;
    let stallTimer = null;
    let req = null;
    const finish = (error, result = null) => {
      if (settled) return;
      settled = true;
      if (totalTimer) clearTimeout(totalTimer);
      if (stallTimer) clearTimeout(stallTimer);
      if (error) {
        try {
          req?.destroy?.();
        } catch (_) {}
        reject(error);
      } else {
        resolve(result);
      }
    };
    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        finish(new Error(`Timed out waiting for GST IMS download data after ${stallTimeoutMs}ms idle.`));
      }, stallTimeoutMs);
    };

    let url;
    try {
      url = new URL(urlString);
    } catch (_error) {
      finish(new Error('Invalid GST IMS download URL.'));
      return;
    }
    const transport = url.protocol === 'http:' ? http : https;
    totalTimer = setTimeout(() => {
      finish(new Error(`Timed out downloading GST IMS file after ${timeoutMs}ms.`));
    }, timeoutMs);
    resetStallTimer();

    req = transport.request(
      url,
      {
        method: 'GET',
        headers,
        family: 4,
      },
      (res) => {
        const status = Number(res.statusCode || 0);
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location && redirectCount < 5) {
          res.resume();
          const nextUrl = new URL(location, url).toString();
          if (totalTimer) clearTimeout(totalTimer);
          if (stallTimer) clearTimeout(stallTimer);
          downloadUrlToBuffer(nextUrl, options, redirectCount + 1).then(
            (result) => finish(null, result),
            (error) => finish(error)
          );
          return;
        }

        const chunks = [];
        let bytes = 0;
        res.on('data', (chunk) => {
          resetStallTimer();
          const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += part.length;
          if (bytes > maxBytes) {
            finish(new Error(`GST IMS download exceeded ${maxBytes} bytes.`));
            return;
          }
          chunks.push(part);
        });
        res.on('end', () => {
          finish(null, {
            buffer: Buffer.concat(chunks),
            status,
            headers: res.headers || {},
            finalUrl: url.toString(),
            elapsedMs: Date.now() - startedAt,
          });
        });
        res.on('error', (error) => finish(error));
      }
    );
    req.on('timeout', () => finish(new Error(`Timed out opening GST IMS download request after ${stallTimeoutMs}ms.`)));
    req.on('error', (error) => finish(error));
    req.setTimeout(stallTimeoutMs);
    req.end();
  });
}

async function downloadUrlViaPageFetch(page, href, options = {}) {
  const timeoutMs = Math.min(toPositiveInt(options.timeoutMs) || 15000, 120000);
  const maxBytes = toPositiveInt(options.maxBytes) || 100 * 1024 * 1024;
  const startedAt = Date.now();
  const result = await page.evaluate(
    async ({ url, timeout, max }) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const response = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            Accept: 'application/zip,application/octet-stream,application/json,text/plain,*/*',
          },
          signal: controller.signal,
        });
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > max) {
          throw new Error(`GST IMS download exceeded ${max} bytes.`);
        }
        const bytes = new Uint8Array(buffer);
        const chunkSize = 0x8000;
        let binary = '';
        for (let index = 0; index < bytes.length; index += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
        }
        return {
          status: response.status,
          finalUrl: response.url,
          contentType: response.headers.get('content-type') || '',
          contentDisposition: response.headers.get('content-disposition') || '',
          bytes: bytes.length,
          base64: btoa(binary),
        };
      } finally {
        clearTimeout(timer);
      }
    },
    { url: href, timeout: timeoutMs, max: maxBytes }
  );
  return {
    buffer: Buffer.from(String(result?.base64 || ''), 'base64'),
    status: Number(result?.status || 0),
    headers: {
      'content-type': String(result?.contentType || ''),
      'content-disposition': String(result?.contentDisposition || ''),
    },
    finalUrl: String(result?.finalUrl || href),
    elapsedMs: Date.now() - startedAt,
  };
}

function makeError(code, message, details = null) {
  const error = new Error(String(message || 'GST portal IMS fetch failed.'));
  error.code = String(code || 'GST_PORTAL_IMS_ERROR');
  if (details && typeof details === 'object') {
    error.portalDetails = details;
  }
  return error;
}

function isRetryableError(error) {
  const code = String(error?.code || '').toUpperCase();
  if (RETRYABLE_CODES.has(code)) return true;
  const message = String(error?.message || '').toLowerCase();
  if (
    message.includes('err_network_access_denied') ||
    message.includes('request blocked by client') ||
    message.includes('err_blocked_by_client')
  ) {
    return false;
  }
  return (
    message.includes('econnreset') ||
    message.includes('net::err_connection_reset') ||
    message.includes('timed out') ||
    message.includes('request rejected') ||
    message.includes('request was rejected')
  );
}

function cleanupCaptchaSessions(now = Date.now()) {
  for (const [token, row] of captchaSessions.entries()) {
    if (!row || row.expiresAt <= now) {
      captchaSessions.delete(token);
      disposeCaptchaSession(row);
    }
  }
}

function disposeCaptchaSession(row) {
  if (!row || row.disposed) return;
  row.disposed = true;
  try {
    row.requestContext?.dispose?.().catch?.(() => {});
  } catch (_error) {
    // best-effort cleanup
  }
  try {
    row.context?.close?.().catch?.(() => {});
  } catch (_error) {
    // best-effort cleanup
  }
  try {
    row.browser?.close?.().catch?.(() => {});
  } catch (_error) {
    // best-effort cleanup
  }
}

function makeCaptchaToken() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return crypto.randomBytes(24).toString('hex');
}

function normalizeGstin(value) {
  const txt = String(value || '').trim().toUpperCase();
  if (!txt) return null;
  if (!/^[0-9A-Z]{15}$/.test(txt)) return null;
  return txt;
}

function responseLooksRejected(payload) {
  if (!payload) return false;
  const lowered = String(payload).toLowerCase();
  return lowered.includes('request rejected') || lowered.includes('access denied') || lowered.includes('support id');
}

function responseLooksSessionExpired(payload) {
  if (!payload) return false;
  const lowered = String(payload).toLowerCase();
  return (
    lowered.includes('session is expired') ||
    lowered.includes("don't have permission") ||
    lowered.includes('access denied')
  );
}

function normalizeImsBasePathFromUrl(rawUrl) {
  const txt = String(rawUrl || '').trim();
  if (!txt) return null;
  let url = null;
  try {
    url = new URL(txt, GST_ORIGIN);
  } catch (_error) {
    return null;
  }
  if (!url.pathname || !url.pathname.toLowerCase().includes('ims')) return null;
  if (!url.pathname.includes('/api/') && !url.pathname.includes('/taxpayerapi/')) return null;
  return url.pathname.replace(/\/+$/, '');
}

function mergeImsBaseCandidates(dynamicCandidates = [], includeStatic = true) {
  const ordered = [];
  const seen = new Set();
  const append = (candidate) => {
    const normalized = normalizeImsBasePathFromUrl(candidate) || String(candidate || '').trim();
    if (!normalized) return;
    if (!normalized.startsWith('/')) return;
    if (seen.has(normalized)) return;
    seen.add(normalized);
    ordered.push(normalized);
  };
  dynamicCandidates.forEach(append);
  if (includeStatic) {
    IMS_BASE_CANDIDATES.forEach(append);
  }
  return ordered;
}

function inferImsActionFromBasePath(basePath) {
  const lower = String(basePath || '').trim().toLowerCase();
  if (!lower) return null;
  if (lower.endsWith('/getinv') || lower.endsWith('/get-inv') || lower.endsWith('/invoice')) return 'GETINV';
  if (lower.endsWith('/getcnt') || lower.endsWith('/get-count') || lower.endsWith('/count') || lower.endsWith('/summary')) return 'GETCNT';
  return null;
}

function normalizeDocTypeToken(value) {
  const compact = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!compact) return null;
  return DOC_TYPE_ALIASES[compact] || null;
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

function pickRecordValue(record, keys) {
  for (const key of keys) {
    const value = record?.[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}

function normalizeTextToken(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text || null;
}

function parseNumberToken(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const cleaned = String(value).replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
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

function normalizeMimeType(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  return raw.split(';')[0].trim();
}

function sniffImageMimeFromBuffer(buffer) {
  if (!buffer || buffer.length < 4) return null;
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (
    b.length >= 6 &&
    b[0] === 0x47 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) &&
    b[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function isValidCaptchaImagePayload(base64, declaredMimeType) {
  const encoded = String(base64 || '').trim();
  if (!encoded) return { valid: false, mimeType: null };
  let bytes = null;
  try {
    bytes = Buffer.from(encoded, 'base64');
  } catch (_error) {
    return { valid: false, mimeType: null };
  }
  if (!bytes || bytes.length < 4) return { valid: false, mimeType: null };
  const sniffed = sniffImageMimeFromBuffer(bytes);
  if (!sniffed) return { valid: false, mimeType: null };
  const declared = normalizeMimeType(declaredMimeType);
  if (declared && declared.startsWith('image/')) {
    return { valid: true, mimeType: declared };
  }
  return { valid: true, mimeType: sniffed };
}

function extractJsonRecords(payload, context = {}) {
  const statusKeys = [
    'imsStatus',
    'ims_status',
    'imsstatus',
    'imsSts',
    'ims_sts',
    'actionStatus',
    'action_status',
    'action',
    'status',
  ];
  const invoiceKeys = [
    'invoice_number',
    'invoiceNumber',
    'invoiceNo',
    'invNo',
    'inv_num',
    'invnum',
    'inum',
    'note_number',
    'noteNumber',
    'nt_num',
    'ntnum',
    'boe_number',
    'benum',
    'docnum',
  ];
  const gstinKeys = ['supplier_gstin', 'supplierGstin', 'supplierGSTIN', 'sup_gstin', 'supgstin', 'ctin', 'stin'];
  const dateKeys = ['invoice_date', 'invoiceDate', 'dt', 'idt', 'nt_dt', 'ntdt', 'bedt', 'docdt'];
  const supplierNameKeys = ['supplier_name', 'supplierName', 'legal_name', 'legalName', 'lgnm', 'tradenm', 'trdnm'];
  const tradeNameKeys = ['trade_name', 'tradeName', 'tradenm', 'trdnm'];
  const filingPeriodKeys = ['supplier_filing_period', 'supplierFilingPeriod', 'supprd'];
  const filingDateKeys = ['supplier_filing_date', 'supplierFilingDate', 'supfildt'];
  const invoiceValueKeys = ['invoice_value', 'invoiceValue', 'val', 'invval', 'totval', 'totalValue'];
  const taxableValueKeys = ['taxable_value', 'taxableValue', 'txval', 'taxval'];
  const placeOfSupplyKeys = ['place_of_supply', 'placeOfSupply', 'pos'];
  const reverseChargeKeys = ['reverse_charge', 'reverseCharge', 'rev'];
  const itcKeys = ['itc_availability', 'itcAvailability', 'itcavl'];
  const reasonKeys = ['reason', 'rsn'];
  const sourceTypeKeys = ['source_type', 'sourceType', 'sourceForm', 'srcform', 'srctyp'];
  const noteTypeKeys = ['note_type', 'noteType', 'ntty', 'typ'];
  const noteNumberKeys = ['note_number', 'noteNumber', 'nt_num', 'ntnum'];
  const noteDateKeys = ['note_date', 'noteDate', 'nt_dt', 'ntdt'];
  const originalInvoiceNumberKeys = ['original_invoice_number', 'originalInvoiceNumber', 'oinum', 'orginum'];
  const originalInvoiceDateKeys = ['original_invoice_date', 'originalInvoiceDate', 'oidt', 'orgidt'];
  const portCodeKeys = ['port_code', 'portCode', 'portcd'];
  const boeNumberKeys = ['boe_number', 'boeNumber', 'benum'];
  const boeDateKeys = ['boe_date', 'boeDate', 'bedt'];
  const isdDocNumberKeys = ['isd_doc_number', 'isdDocNumber', 'docnum'];
  const isdDocDateKeys = ['isd_doc_date', 'isdDocDate', 'docdt'];
  const isdDocTypeKeys = ['isd_doc_type', 'isdDocType', 'isd_docty'];
  const irnKeys = ['irn'];
  const irnDateKeys = ['irn_date', 'irnDate', 'irngendate'];
  const periodKeys = [
    'returnPeriod',
    'return_period',
    'rtnprd',
    'ret_period',
    'filingPeriod',
    'filing_period',
    'taxPeriod',
    'tax_period',
    'period',
    'prd',
    'fp',
  ];

  const rows = [];
  const dedupe = new Set();

  function toStatus(record) {
    for (const key of statusKeys) {
      const value = record?.[key];
      if (value !== null && value !== undefined && String(value).trim() !== '') {
        return normalizeImsStatus(value, 'NO_ACTION');
      }
    }
    return null;
  }

  function toInvoice(record) {
    for (const key of invoiceKeys) {
      const value = normalizeInvoiceToken(record?.[key]);
      if (value) return value;
    }
    return null;
  }

  function toSupplierGstin(record) {
    for (const key of gstinKeys) {
      const value = normalizeGstin(record?.[key]);
      if (value) return value;
    }
    return null;
  }

  function toInvoiceDate(record) {
    for (const key of dateKeys) {
      const value = normalizeDateToken(record?.[key]);
      if (value) return value;
    }
    return null;
  }

  function toReturnPeriod(record) {
    for (const key of periodKeys) {
      const value = normalizeReturnPeriodToken(record?.[key]);
      if (value) return value;
    }
    return null;
  }

  function walk(node, state) {
    if (Array.isArray(node)) {
      node.forEach((entry) => walk(entry, state));
      return;
    }
    if (!node || typeof node !== 'object') return;

    const status = toStatus(node);
    const invoice = toInvoice(node);
    const supplierGstin = toSupplierGstin(node) || state.supplierGstin || null;
    const invoiceDate = toInvoiceDate(node);
    const nodeReturnPeriod = toReturnPeriod(node) || state.returnPeriod || context.returnPeriod || null;
    const rowDocType =
      normalizeDocTypeToken(node.document_type || node.documentType || node.section || node.table) ||
      state.docType ||
      context.defaultDocType ||
      null;
    const supplierName = normalizeTextToken(pickRecordValue(node, supplierNameKeys)) || state.supplierName || null;
    const tradeName = normalizeTextToken(pickRecordValue(node, tradeNameKeys)) || state.tradeName || null;
    const supplierFilingPeriod =
      normalizeReturnPeriodToken(pickRecordValue(node, filingPeriodKeys)) || state.supplierFilingPeriod || null;
    const supplierFilingDate =
      normalizeDateToken(pickRecordValue(node, filingDateKeys)) || state.supplierFilingDate || null;

    if (invoice) {
      const effectiveStatus = status || 'NO_ACTION';
      const key = [
        nodeReturnPeriod || '',
        rowDocType || '',
        supplierGstin || '',
        invoice,
        invoiceDate || '',
        effectiveStatus,
      ].join('|');
      if (!dedupe.has(key)) {
        dedupe.add(key);
        rows.push({
          returnPeriod: nodeReturnPeriod,
          documentType: rowDocType,
          supplierGstin,
          supplierName,
          tradeName,
          supplierFilingPeriod,
          supplierFilingDate,
          invoiceNumber: invoice,
          invoiceDate,
          invoiceValue: parseNumberToken(pickRecordValue(node, invoiceValueKeys)),
          placeOfSupply: normalizeTextToken(pickRecordValue(node, placeOfSupplyKeys)),
          reverseCharge: normalizeTextToken(pickRecordValue(node, reverseChargeKeys)) || 'N',
          taxableValue: parseNumberToken(pickRecordValue(node, taxableValueKeys)),
          igst: parseNumberToken(node.igst ?? node.iamt),
          cgst: parseNumberToken(node.cgst ?? node.camt),
          sgst: parseNumberToken(node.sgst ?? node.samt),
          cess: parseNumberToken(node.cess ?? node.csamt),
          itcAvailability: normalizeTextToken(pickRecordValue(node, itcKeys)) || 'Y',
          reason: normalizeTextToken(pickRecordValue(node, reasonKeys)),
          sourceType: normalizeTextToken(pickRecordValue(node, sourceTypeKeys)) || 'IMS Portal',
          imsStatus: effectiveStatus,
          noteType: normalizeTextToken(pickRecordValue(node, noteTypeKeys)),
          noteNumber: normalizeInvoiceToken(pickRecordValue(node, noteNumberKeys)),
          noteDate: normalizeDateToken(pickRecordValue(node, noteDateKeys)),
          originalInvoiceNumber: normalizeInvoiceToken(pickRecordValue(node, originalInvoiceNumberKeys)),
          originalInvoiceDate: normalizeDateToken(pickRecordValue(node, originalInvoiceDateKeys)),
          portCode: normalizeTextToken(pickRecordValue(node, portCodeKeys)),
          boeNumber: normalizeInvoiceToken(pickRecordValue(node, boeNumberKeys)),
          boeDate: normalizeDateToken(pickRecordValue(node, boeDateKeys)),
          isdDocNumber: normalizeInvoiceToken(pickRecordValue(node, isdDocNumberKeys)),
          isdDocDate: normalizeDateToken(pickRecordValue(node, isdDocDateKeys)),
          isdDocType: normalizeTextToken(pickRecordValue(node, isdDocTypeKeys)),
          irn: normalizeTextToken(pickRecordValue(node, irnKeys)),
          irnDate: normalizeDateToken(pickRecordValue(node, irnDateKeys)),
          rawData: node,
        });
      }
    }

    for (const [key, value] of Object.entries(node)) {
      const nextDocType = normalizeDocTypeToken(key) || state.docType || context.defaultDocType || null;
      const nextReturnPeriod = normalizeReturnPeriodToken(key) || nodeReturnPeriod || state.returnPeriod || context.returnPeriod || null;
      walk(value, {
        docType: nextDocType,
        returnPeriod: nextReturnPeriod,
        supplierGstin,
        supplierName,
        tradeName,
        supplierFilingPeriod,
        supplierFilingDate,
      });
    }
  }

  walk(payload, { docType: context.defaultDocType || null, returnPeriod: context.returnPeriod || null });
  return rows;
}

function buildLaunchCandidates() {
  const envExecutablePath = String(process.env.GST_PORTAL_PLAYWRIGHT_EXECUTABLE_PATH || '').trim();
  const preferredChannel = String(process.env.GST_PORTAL_PLAYWRIGHT_CHANNEL || 'chrome').trim().toLowerCase();
  const candidates = [];
  const pushChannel = (channel) => {
    if (!channel) return;
    if (candidates.some((candidate) => candidate.channel === channel)) return;
    candidates.push({ channel });
  };
  if (envExecutablePath) {
    candidates.push({ executablePath: envExecutablePath });
  }
  pushChannel(preferredChannel);
  if (process.platform === 'win32') {
    pushChannel('chrome');
    pushChannel('msedge');
  } else if (process.platform === 'darwin') {
    pushChannel('chrome');
    pushChannel('msedge');
  } else {
    pushChannel('chrome');
  }
  candidates.push({});
  return candidates;
}

async function getPlaywrightModule() {
  try {
    return require('playwright');
  } catch (error) {
    throw makeError('PLAYWRIGHT_NOT_INSTALLED', 'Playwright package is not installed on backend server.', {
      cause: String(error?.message || error),
    });
  }
}

async function launchBrowser(playwright, headless) {
  const launchBase = {
    headless,
    args: [
      // Remove automation control flag that WAFs detect
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage',
      '--no-sandbox',
      // '--disable-gpu' intentionally omitted: it is a primary headless indicator
      // that causes the GST portal F5 APM WAF to restrict the session to /fowelcome only.
      '--enable-features=NetworkService,NetworkServiceInProcess',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-infobars',
      '--disable-popup-blocking',
      '--window-size=1366,768',
    ],
  };
  const candidates = buildLaunchCandidates();
  const errors = [];
  for (const candidate of candidates) {
    try {
      return await playwright.chromium.launch({ ...launchBase, ...candidate });
    } catch (error) {
      errors.push(`${JSON.stringify(candidate)}:${String(error?.message || error)}`);
    }
  }
  throw makeError('PLAYWRIGHT_LAUNCH_FAILED', `Unable to launch Playwright Chromium (${errors.join(' | ')})`);
}

// Apply the anti-detection init script to a context so every page created from it
// masks navigator.webdriver and other automation signals before any page JS runs.
async function applyAntiDetection(context) {
  try {
    await context.addInitScript(ANTI_DETECTION_INIT_SCRIPT);
  } catch (_) {}
}

async function fetchCaptchaImage(page) {
  return page.evaluate(async ({ endpoint }) => {
    const response = await fetch(`${endpoint}?rnd=${Math.random()}`, { credentials: 'include' });
    const contentType = response.headers.get('content-type') || 'image/png';
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index]);
    }
    const base64 = btoa(binary);
    return {
      status: response.status,
      contentType,
      imageBase64: base64,
      size: bytes.length,
    };
  }, { endpoint: CAPTCHA_ENDPOINT });
}

async function createGstPortalCaptchaSession(options = {}) {
  cleanupCaptchaSessions();
  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const headless = parseBoolean(options.headless, parseBoolean(process.env.GST_PORTAL_PLAYWRIGHT_HEADLESS, true));
  const normalizedUser = String(options.username || '').trim();
  const normalizedPassword = String(options.password || '').trim();
  const gstin = normalizeGstin(options.gstin || '') || null;
  const preferApiContext = parseBoolean(
    options.preferApiContext,
    parseBoolean(process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST, true)
  );

  const runBrowserCaptcha = async () => {
    let browser = null;
    let context = null;
    let page = null;
    let keepAlive = false;
    try {
      pushImsPortalDebugLog('captcha_browser_start', { timeoutMs, headless, gstin });
      const playwright = await getPlaywrightModule();
      browser = await launchBrowser(playwright, headless);
      context = await browser.newContext({
        userAgent: DEFAULT_USER_AGENT,
        viewport: { width: 1366, height: 768 },
        locale: 'en-IN',
        timezoneId: 'Asia/Kolkata',
      });
      await applyAntiDetection(context);
      page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);
      try {
        await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      } catch (error) {
        throw makeError('PLAYWRIGHT_NAVIGATION_FAILED', `Failed to open GST login page (${String(error?.message || error)})`);
      }
      await page.waitForTimeout(300);
      if (normalizedUser) {
        await page.waitForSelector('#username', { state: 'visible', timeout: Math.min(timeoutMs, 12000) }).catch(() => {});
        if ((await page.locator('#username').count().catch(() => 0)) > 0) {
          await page.fill('#username', normalizedUser).catch(() => {});
          if (normalizedPassword && (await page.locator('#user_pass').count().catch(() => 0)) > 0) {
            await page.fill('#user_pass', normalizedPassword).catch(() => {});
          }
          await page.waitForSelector('#captcha', { state: 'visible', timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
          await page.waitForTimeout(300);
        }
      }

      const captcha = await fetchCaptchaImage(page);
      if ((captcha?.status || 0) !== 200 || !captcha?.imageBase64) {
        throw makeError('CAPTCHA_FETCH_FAILED', 'Failed to fetch GST portal captcha image.', {
          status: captcha?.status || 0,
        });
      }
      const verified = isValidCaptchaImagePayload(captcha.imageBase64, captcha.contentType);
      if (!verified.valid || !verified.mimeType) {
        throw makeError('CAPTCHA_FETCH_FAILED', 'GST portal captcha endpoint returned non-image content.');
      }

      const token = makeCaptchaToken();
      const storageState = await context.storageState();
      const expiresAt = Date.now() + CAPTCHA_SESSION_TTL_MS;
      keepAlive = true;
      captchaSessions.set(token, {
        storageState,
        expiresAt,
        browser,
        context,
        page,
        transport: 'browser-live',
      });
      pushImsPortalDebugLog('captcha_browser_ok', { timeoutMs, gstin, tokenTail: token.slice(-8) });

      return {
        token,
        imageDataUrl: `data:${verified.mimeType};base64,${captcha.imageBase64}`,
        expiresInSeconds: Math.floor(CAPTCHA_SESSION_TTL_MS / 1000),
      };
    } catch (error) {
      pushImsPortalDebugLog('captcha_browser_error', {
        gstin,
        code: String(error?.code || ''),
        message: String(error?.message || error),
      });
      throw error;
    } finally {
      if (!keepAlive) {
        await context?.close?.().catch(() => {});
        await browser?.close?.().catch(() => {});
      }
    }
  };

  const runApiCaptcha = () => createCaptchaSessionViaApiContext({ timeoutMs, gstin });

  if (preferApiContext) {
    try {
      return await runApiCaptcha();
    } catch (_apiFirstError) {
      return runBrowserCaptcha();
    }
  }

  try {
    return await runBrowserCaptcha();
  } catch (browserError) {
    const detail = String(browserError?.message || '').toLowerCase();
    const shouldFallbackToApi =
      browserError?.code === 'PLAYWRIGHT_NAVIGATION_FAILED' ||
      browserError?.code === 'PLAYWRIGHT_LAUNCH_FAILED' ||
      detail.includes('err_network_access_denied') ||
      detail.includes('err_name_not_resolved');
    if (!shouldFallbackToApi) {
      throw browserError;
    }
    return runApiCaptcha();
  }
}

function takeCaptchaSession(token) {
  cleanupCaptchaSessions();
  const key = String(token || '').trim();
  if (!key) return null;
  const row = captchaSessions.get(key) || null;
  if (!row) return null;
  captchaSessions.delete(key);
  if (row.expiresAt <= Date.now()) {
    disposeCaptchaSession(row);
    return null;
  }
  return row;
}

async function createPortalApiRequestContext(playwright, options = {}) {
  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  return playwright.request.newContext({
    baseURL: GST_ORIGIN,
    ignoreHTTPSErrors: true,
    timeout: timeoutMs,
    failOnStatusCode: false,
    storageState: options.storageState || undefined,
    userAgent: DEFAULT_USER_AGENT,
    extraHTTPHeaders: {
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: GST_ORIGIN,
      Referer: `${RETURNS_DASHBOARD_URL}`,
    },
  });
}

async function runPortalRequestWithApiContext(requestContext, request) {
  const method = String(request?.method || 'GET').toUpperCase();
  const url = String(request?.url || '').trim();
  const payload = request?.payload || null;
  const isAbsoluteUrl = /^https?:\/\//i.test(url);
  const targetUrl = isAbsoluteUrl ? url : `${GST_ORIGIN}${url}`;

  try {
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: GST_ORIGIN,
      Referer: String(request?.referer || RETURNS_DASHBOARD_URL),
      ...(request?.headers && typeof request.headers === 'object' ? request.headers : {}),
    };
    const useFormBody = method === 'POST' && request?.bodyType === 'form';
    const response = await requestContext.fetch(targetUrl, {
      method,
      headers,
      data: method === 'POST' && payload && !useFormBody ? payload : undefined,
      form: method === 'POST' && payload && useFormBody ? payload : undefined,
      failOnStatusCode: false,
    });
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (_error) {
      data = null;
    }
    return {
      ok: true,
      status: response.status(),
      url: targetUrl,
      text,
      data,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      url: targetUrl,
      text: '',
      data: null,
      error: String(error?.message || error),
    };
  }
}

async function createCaptchaSessionViaApiContext(options = {}) {
  cleanupCaptchaSessions();
  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const gstin = normalizeGstin(options.gstin || '') || null;
  const playwright = await getPlaywrightModule();
  let requestContext = null;
  try {
    pushImsPortalDebugLog('captcha_api_start', { timeoutMs, gstin });
    requestContext = await createPortalApiRequestContext(playwright, { timeoutMs });
    await requestContext.get(LOGIN_URL, { failOnStatusCode: false });
    const response = await requestContext.get(`${CAPTCHA_ENDPOINT}?rnd=${Math.random()}`, { failOnStatusCode: false });
    if ((response.status() || 0) !== 200) {
      throw makeError('CAPTCHA_FETCH_FAILED', 'Failed to fetch GST portal captcha image.', {
        status: response.status() || 0,
      });
    }

    const bytes = await response.body();
    const base64 = Buffer.from(bytes || Buffer.alloc(0)).toString('base64');
    if (!base64) {
      throw makeError('CAPTCHA_FETCH_FAILED', 'GST portal captcha response was empty.');
    }
    const headers = response.headers();
    const contentType = headers['content-type'] || headers['Content-Type'] || '';
    const verified = isValidCaptchaImagePayload(base64, contentType);
    if (!verified.valid || !verified.mimeType) {
      throw makeError('CAPTCHA_FETCH_FAILED', 'GST portal captcha endpoint returned non-image content.');
    }

    const token = makeCaptchaToken();
    const storageState = await requestContext.storageState();
    const expiresAt = Date.now() + CAPTCHA_SESSION_TTL_MS;
    captchaSessions.set(token, { storageState, expiresAt });
    pushImsPortalDebugLog('captcha_api_ok', { timeoutMs, gstin, status: response.status(), tokenTail: token.slice(-8) });

    return {
      token,
      imageDataUrl: `data:${verified.mimeType};base64,${base64}`,
      expiresInSeconds: Math.floor(CAPTCHA_SESSION_TTL_MS / 1000),
    };
  } catch (error) {
    pushImsPortalDebugLog('captcha_api_error', {
      gstin,
      code: String(error?.code || ''),
      message: String(error?.message || error),
    });
    throw makeError(error?.code || 'CAPTCHA_FETCH_FAILED', String(error?.message || error));
  } finally {
    await requestContext?.dispose?.().catch(() => {});
  }
}

async function runPortalRequest(page, request) {
  return page.evaluate(async (input) => {
    const method = String(input?.method || 'GET').toUpperCase();
    const url = String(input?.url || '');
    const payload = input?.payload || null;
    const dynamicHeaders = input?.headers && typeof input.headers === 'object' ? input.headers : {};
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      ...(dynamicHeaders || {}),
    };
    let body;
    if (method === 'POST' && payload) {
      if (String(input?.bodyType || '').toLowerCase() === 'form') {
        const params = new URLSearchParams();
        Object.entries(payload).forEach(([key, value]) => {
          if (value === undefined || value === null) return;
          params.append(String(key), String(value));
        });
        headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
        body = params.toString();
      } else {
        headers['Content-Type'] = 'application/json;charset=UTF-8';
        body = JSON.stringify(payload);
      }
    }
    try {
      const response = await fetch(url, {
        method,
        credentials: 'include',
        headers,
        body,
      });
      const text = await response.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch (_error) {
        data = null;
      }
      return {
        ok: true,
        status: response.status,
        url: response.url,
        text,
        data,
      };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        url,
        text: '',
        data: null,
        error: String(error?.message || error),
      };
    }
  }, request);
}

async function buildBrowserLoginPayload(page, input) {
  const username = String(input?.username || '').trim();
  const password = String(input?.password || '').trim();
  const captcha = String(input?.captcha || '').trim();
  const type = String(input?.type || 'username').trim() || 'username';
  return page.evaluate(({ username: u, password: p, captcha: c, type: t }) => {
    const payload = {
      username: u,
      password: p,
      captcha: c,
      type: t,
    };
    try {
      const RiskClient = window?.ca?.rm?.Client;
      if (typeof RiskClient === 'function') {
        const client = new RiskClient();
        const contextPath = window?.location?.pathname || '/services/login';
        if (typeof client.setProperty === 'function') {
          client.setProperty('baseurl', contextPath);
          client.setProperty('format', 'json');
          client.setProperty('didname', 'RBA_COOKIE');
        }
        if (typeof client.processDNA === 'function') {
          client.processDNA();
        }
        if (typeof client.getDNA === 'function') {
          const mfp = client.getDNA();
          if (mfp) payload.mFP = String(mfp);
        }
        if (typeof client.getDID === 'function') {
          const did = client.getDID();
          if (did) payload.deviceID = String(did);
        }
      }
    } catch (_error) {
      // best-effort risk payload enrichment
    }
    return payload;
  }, { username, password, captcha, type });
}

async function getPageBodySample(page, timeoutMs = 2000, maxChars = 240) {
  const limit = Math.max(80, Math.min(10000, Number(maxChars || 240)));
  return page
    .locator('body')
    .innerText({ timeout: timeoutMs })
    .then((text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, limit))
    .catch(() => '');
}

async function submitLoginFormInBrowser(page, context, input = {}) {
  const username = String(input.username || '').trim();
  const password = String(input.password || '').trim();
  const captcha = String(input.captcha || '').trim();
  const gstin = normalizeGstin(input.gstin || '') || null;
  const attempt = toPositiveInt(input.attempt) || 1;
  const timeoutMs = toPositiveInt(input.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const shortTimeoutMs = Math.min(timeoutMs, 12000);

  pushImsPortalDebugLog('ims_browser_ui_login_start', {
    attempt,
    gstin,
    url: page.url(),
  });

  try {
    if (!page.url().startsWith(LOGIN_URL.replace('#/login', ''))) {
      await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    }
    await page.waitForSelector('#username', { state: 'visible', timeout: shortTimeoutMs });
  } catch (error) {
    throw makeError('LOGIN_PAGE_NOT_READY', `GST portal login form was not available (${String(error?.message || error)})`);
  }

  await page.fill('#username', username);
  await page.fill('#user_pass', password);
  await page.waitForSelector('#captcha', { state: 'visible', timeout: shortTimeoutMs }).catch(() => {});
  const captchaInputCount = await page.locator('#captcha').count().catch(() => 0);
  if (captchaInputCount <= 0) {
    throw makeError('LOGIN_PAGE_NOT_READY', 'GST portal captcha input was not available on login form.');
  }
  await page.fill('#captcha', captcha);

  const loginResponsePromise = page
    .waitForResponse(
      (response) => {
        try {
          return response.url().includes(AUTH_ENDPOINT);
        } catch (_error) {
          return false;
        }
      },
      { timeout: shortTimeoutMs }
    )
    .catch(() => null);

  const submitButton = page.locator('form[name="loginform"] button[type="submit"], button[type="submit"], input[type="submit"]').first();
  const buttonCount = await submitButton.count().catch(() => 0);
  if (buttonCount > 0) {
    await submitButton.click({ timeout: shortTimeoutMs });
  } else {
    await page.press('#captcha', 'Enter');
  }

  const loginResponse = await loginResponsePromise;
  let loginResult = null;
  if (loginResponse) {
    const text = await loginResponse.text().catch(() => '');
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (_error) {
      data = null;
    }
    loginResult = {
      ok: loginResponse.ok(),
      status: loginResponse.status(),
      url: loginResponse.url(),
      text,
      data,
    };
    pushImsPortalDebugLog('ims_browser_ui_login_response', {
      attempt,
      gstin,
      status: loginResult.status,
      sample: String(text || '').slice(0, 180),
    });
    if (loginResult.data) {
      parseLoginResult(loginResult);
    } else if (responseLooksRejected(loginResult.text || '')) {
      throw makeError('REQUEST_REJECTED', 'GST portal login request was rejected.');
    }
  } else {
    pushImsPortalDebugLog('ims_browser_ui_login_response_missing', {
      attempt,
      gstin,
      url: page.url(),
    });
  }

  await page
    .waitForFunction(
      () => {
        const href = String(window.location.href || '').toLowerCase();
        return href.includes('/services/auth') || href.includes('/otpforauth') || href.includes('/services/error/');
      },
      null,
      { timeout: Math.min(timeoutMs, 15000) }
    )
    .catch(() => {});
  await page.waitForLoadState('domcontentloaded', { timeout: shortTimeoutMs }).catch(() => {});
  await page.waitForTimeout(700);

  const currentUrl = page.url();
  const sample = await getPageBodySample(page, 2500);
  const cookies = await getCookieDiagnostics(context);
  pushImsPortalDebugLog('ims_browser_ui_login_result', {
    attempt,
    gstin,
    currentUrl,
    cookies,
    sample,
  });

  const lowerUrl = String(currentUrl || '').toLowerCase();
  if (lowerUrl.includes('/otpforauth')) {
    throw makeError('OTP_REQUIRED', 'GST portal requested OTP/RBA verification. This GSTIN cannot be fetched in headless mode.');
  }
  if (responseLooksRejected(sample) || lowerUrl.includes('/services/error/accessdenied')) {
    throw makeError('SERVICES_SESSION_UNAVAILABLE', 'GST services portal session was not available after UI login.', {
      diagnostics: [
        {
          url: LOGIN_URL,
          currentUrl,
          status: Number(loginResult?.status || 0),
          cookieDomains: cookies.domains,
          sample,
        },
      ],
    });
  }
  if (lowerUrl.includes('/services/auth')) {
    return {
      ok: true,
      url: currentUrl,
      loginResult,
    };
  }
  if (loginResult?.data) {
    parseLoginResult(loginResult);
  }
  throw makeError('LOGIN_FAILED', 'GST portal login did not open authenticated services page.');
}

async function prewarmAuthenticatedReturnsSession(executeRequest) {
  for (const url of RETURNS_PREWARM_URLS) {
    try {
      await executeRequest({
        method: 'GET',
        url,
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: LOGIN_URL,
        },
      });
    } catch (_error) {
      // Best-effort. Some URLs may redirect/403 based on account/profile.
    }
  }
}

async function getCookieDiagnostics(context) {
  try {
    const cookies = await context.cookies();
    const domainCounts = {};
    let gstDomainCookies = 0;
    for (const cookie of cookies || []) {
      const domain = String(cookie?.domain || '').replace(/^\./, '') || 'unknown';
      domainCounts[domain] = (domainCounts[domain] || 0) + 1;
      if (domain.endsWith('gst.gov.in')) gstDomainCookies += 1;
    }
    return {
      total: Array.isArray(cookies) ? cookies.length : 0,
      gstDomainCookies,
      domains: domainCounts,
    };
  } catch (_error) {
    return {
      total: 0,
      gstDomainCookies: 0,
      domains: {},
    };
  }
}

async function bootstrapAuthenticatedServicesSession(page, context, timeoutMs, gstin) {
  const diagnostics = [];
  const currentUrlBeforeProbe = page.url();
  if (String(currentUrlBeforeProbe || '').toLowerCase().startsWith(`${GST_ORIGIN.toLowerCase()}/services/auth/`)) {
    const sample = await getPageBodySample(page, 2500);
    const cookies = await getCookieDiagnostics(context);
    const currentDiagnostic = {
      url: currentUrlBeforeProbe,
      currentUrl: currentUrlBeforeProbe,
      status: 200,
      cookieDomains: cookies.domains,
      sample: String(sample || '').slice(0, 180),
    };
    diagnostics.push(currentDiagnostic);
    pushImsPortalDebugLog('ims_services_bootstrap_current', {
      gstin,
      url: currentUrlBeforeProbe,
      currentUrl: currentUrlBeforeProbe,
      status: 200,
      cookies,
      sample: String(sample || '').slice(0, 180),
    });
    if (!responseLooksRejected(sample) && !responseLooksSessionExpired(sample)) {
      return {
        ok: true,
        url: currentUrlBeforeProbe,
        diagnostics,
      };
    }
  }

  for (const url of [SERVICES_FOWELCOME_URL, SERVICES_AUTH_DASHBOARD_URL, SERVICES_AUTH_URL]) {
    if (url === currentUrlBeforeProbe) continue;
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
      await page.waitForTimeout(700);
      const status = Number(response?.status?.() || 0);
      const currentUrl = page.url();
      const sample = await page
        .locator('body')
        .innerText({ timeout: 2000 })
        .catch(() => '');
      const cookies = await getCookieDiagnostics(context);
      diagnostics.push({
        url,
        currentUrl,
        status,
        cookieDomains: cookies.domains,
        sample: String(sample || '').slice(0, 180),
      });
      pushImsPortalDebugLog('ims_services_bootstrap_probe', {
        gstin,
        url,
        currentUrl,
        status,
        cookies,
        sample: String(sample || '').slice(0, 180),
      });
      if (status >= 200 && status < 400 && !responseLooksRejected(sample) && !responseLooksSessionExpired(sample)) {
        return {
          ok: true,
          url: currentUrl,
          diagnostics,
        };
      }
    } catch (error) {
      diagnostics.push({
        url,
        status: 0,
        sample: String(error?.message || error).slice(0, 180),
      });
      pushImsPortalDebugLog('ims_services_bootstrap_error', {
        gstin,
        url,
        message: String(error?.message || error),
      });
    }
  }
  throw makeError(
    'SERVICES_SESSION_UNAVAILABLE',
    'GST services portal session was not available after login.',
    { diagnostics }
  );
}

async function openAuthenticatedReturnsPage(page, timeoutMs, gstin) {
  const candidates = [...IMS_PAGE_CANDIDATES, RETURNS_DASHBOARD_URL, RETURNS_MANAGER_URL];
  const diagnostics = [];
  for (const url of candidates) {
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await page.waitForTimeout(650);
      const status = Number(response?.status?.() || 0);
      const currentUrl = page.url();
      const sample = await page
        .locator('body')
        .innerText({ timeout: 2000 })
        .catch(() => '');
      diagnostics.push({
        url,
        currentUrl,
        status,
        sample: String(sample || '').slice(0, 180),
      });
      pushImsPortalDebugLog('ims_returns_page_probe', {
        gstin,
        url,
        currentUrl,
        status,
        sample: String(sample || '').slice(0, 180),
      });
      const onReturnsOrigin = currentUrl.toLowerCase().startsWith(`${GST_RETURNS_ORIGIN.toLowerCase()}/`);
      if (onReturnsOrigin && status >= 200 && status < 400 && !responseLooksRejected(sample) && !responseLooksSessionExpired(sample)) {
        return {
          ok: true,
          url: currentUrl,
          diagnostics,
        };
      }
    } catch (error) {
      diagnostics.push({
        url,
        status: 0,
        sample: String(error?.message || error).slice(0, 180),
      });
      pushImsPortalDebugLog('ims_returns_page_probe_error', {
        gstin,
        url,
        message: String(error?.message || error),
      });
    }
  }
  throw makeError(
    'RETURNS_SESSION_UNAVAILABLE',
    'GST returns portal session was not available after login.',
    { diagnostics }
  );
}

// Establish an authenticated session on return.gst.gov.in by navigating from the
// services portal. Direct navigation to return.gst.gov.in is rejected unless the
// session is handed off via services.gst.gov.in's own navigation mechanism.
//
// CRITICAL: Do NOT use page.goto() to navigate away from /services/auth/fowelcome before
// extracting links. Hard URL navigation to /services/auth/dashboard or similar routes
// triggers Angular route guards that reject direct access, breaking the session.
// All navigation must happen via clicking links found on the current authenticated page.
async function bridgeToReturnsPortal(page, context, timeoutMs, gstin) {
  const diagnostics = [];

  async function isOnReturnsPortal(targetPage) {
    const url = targetPage.url();
    if (!url.toLowerCase().startsWith(`${GST_RETURNS_ORIGIN.toLowerCase()}/`)) return false;
    const sample = await getPageBodySample(targetPage, 2000);
    return !responseLooksRejected(sample) && !responseLooksSessionExpired(sample);
  }

  // After any click, check both same-tab navigation and new-tab opening.
  async function checkNavigationResult(waitMs = 2500) {
    await page.waitForTimeout(waitMs);
    // Check new tabs opened by the click
    const pages = context.pages();
    for (const p of pages) {
      if (p === page) continue;
      await p.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
      if (await isOnReturnsPortal(p)) {
        pushImsPortalDebugLog('ims_returns_new_tab_ok', { gstin, url: p.url() });
        return p;
      }
    }
    if (await isOnReturnsPortal(page)) {
      pushImsPortalDebugLog('ims_returns_same_tab_ok', { gstin, url: page.url() });
      return page;
    }
    return null;
  }

  async function clickCandidateAndCheck(locator, label, waitMs = 2500) {
    const count = Math.min(20, await locator.count().catch(() => 0));
    for (let index = 0; index < count; index += 1) {
      const item = locator.nth(index);
      const visible = await item.isVisible({ timeout: 800 }).catch(() => false);
      if (!visible) continue;
      const enabled = await item.isEnabled({ timeout: 800 }).catch(() => true);
      if (!enabled) continue;
      const text = await item.textContent().catch(() => '');
      const href = await item.getAttribute('href').catch(() => '');
      pushImsPortalDebugLog('ims_returns_click_attempt', {
        gstin,
        label,
        index,
        text: String(text || '').trim().slice(0, 80),
        href: String(href || '').slice(0, 180),
      });
      const newTabPromise = context.waitForEvent('page', { timeout: 4000 }).catch(() => null);
      await item.click({ timeout: Math.min(timeoutMs, 10000) });
      const newTab = await newTabPromise;
      if (newTab) {
        await newTab.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
      }
      const result = await checkNavigationResult(waitMs);
      if (result) return result;
    }
    return null;
  }

  async function hoverFirstVisible(locator, label) {
    const count = Math.min(20, await locator.count().catch(() => 0));
    for (let index = 0; index < count; index += 1) {
      const item = locator.nth(index);
      const visible = await item.isVisible({ timeout: 800 }).catch(() => false);
      if (!visible) continue;
      await item.hover({ timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
      pushImsPortalDebugLog('ims_returns_hover', { gstin, label, index });
      await page.waitForTimeout(350);
      return true;
    }
    return false;
  }

  async function exposeAndClickPortalAnchor({ hrefNeedle, textNeedle, label }) {
    const marker = `edoxPortalClick${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const exposed = await page.evaluate(
      ({ marker: markerValue, hrefNeedle: hrefNeedleValue, textNeedle: textNeedleValue }) => {
        const hrefNeedleLower = String(hrefNeedleValue || '').toLowerCase();
        const textNeedleLower = String(textNeedleValue || '').toLowerCase();
        const anchors = Array.from(document.querySelectorAll('a[href]'));
        const anchor = anchors.find((item) => {
          const href = String(item.href || '').toLowerCase();
          const text = String(item.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          return (
            (!hrefNeedleLower || href.includes(hrefNeedleLower)) &&
            (!textNeedleLower || text.includes(textNeedleLower))
          );
        });
        if (!anchor) return null;
        anchor.setAttribute('target', '_self');
        anchor.setAttribute('data-edox-portal-click', markerValue);
        let parent = anchor.parentElement;
        while (parent && parent !== document.body && parent !== document.documentElement) {
          parent.removeAttribute('hidden');
          parent.setAttribute('aria-hidden', 'false');
          parent.style.setProperty('display', 'block', 'important');
          parent.style.setProperty('visibility', 'visible', 'important');
          parent.style.setProperty('opacity', '1', 'important');
          parent.style.setProperty('pointer-events', 'auto', 'important');
          parent = parent.parentElement;
        }
        const style = anchor.style;
        style.setProperty('display', 'block', 'important');
        style.setProperty('visibility', 'visible', 'important');
        style.setProperty('opacity', '1', 'important');
        style.setProperty('pointer-events', 'auto', 'important');
        style.setProperty('position', 'fixed', 'important');
        style.setProperty('left', '24px', 'important');
        style.setProperty('top', '24px', 'important');
        style.setProperty('z-index', '2147483647', 'important');
        style.setProperty('background', '#ffffff', 'important');
        style.setProperty('color', '#111827', 'important');
        style.setProperty('padding', '8px 12px', 'important');
        style.setProperty('border', '1px solid #111827', 'important');
        style.setProperty('border-radius', '4px', 'important');
        return {
          href: anchor.href || '',
          text: String(anchor.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        };
      },
      { marker, hrefNeedle, textNeedle }
    ).catch(() => null);
    if (!exposed?.href) return null;
    pushImsPortalDebugLog('ims_returns_exposed_anchor', {
      gstin,
      label,
      href: String(exposed.href || '').slice(0, 180),
      text: String(exposed.text || '').slice(0, 80),
    });
    const exposedLocator = page.locator(`a[data-edox-portal-click="${marker}"]`);
    const count = await exposedLocator.count().catch(() => 0);
    const visible = count > 0 ? await exposedLocator.nth(0).isVisible({ timeout: 1000 }).catch(() => false) : false;
    pushImsPortalDebugLog('ims_returns_exposed_anchor_state', {
      gstin,
      label,
      count,
      visible,
    });
    const clicked = await clickCandidateAndCheck(exposedLocator, label, 3500);
    if (clicked) return clicked;

    // Last try while still on the authenticated GST page: dispatch a DOM click on
    // the portal's own anchor. This keeps the navigation source inside the portal
    // document and avoids page.goto/direct-return navigation.
    await page.evaluate((markerValue) => {
      const anchor = document.querySelector(`a[data-edox-portal-click="${markerValue}"]`);
      if (anchor) anchor.click();
    }, marker).catch(() => {});
    const result = await checkNavigationResult(3500);
    if (result) return result;
    return null;
  }

  // Intercept redirect responses from return.gst.gov.in to diagnose what auth token
  // or URL parameter the portal needs for cross-domain session establishment.
  const returnRedirects = [];
  page.on('response', (response) => {
    try {
      const url = String(response.url() || '');
      const status = response.status();
      if (url.includes('return.gst.gov.in') && status >= 300 && status < 400) {
        const location = response.headers()['location'] || '';
        returnRedirects.push({ url, status, location });
        pushImsPortalDebugLog('ims_return_redirect_intercepted', { gstin, url, status, location });
      }
    } catch (_) {}
  });

  // STEP 1: Snapshot all links from the CURRENT authenticated page (fowelcome) BEFORE
  // any navigation. This avoids breaking the Angular session state.
  const fowelcomeLinks = await page.evaluate(() =>
    Array.from(document.querySelectorAll('a[href]'))
      .map((a) => ({ text: (a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60), href: a.href || '' }))
      .filter((l) => l.href)
  ).catch(() => []);

  const returnRelated = fowelcomeLinks.filter((l) =>
    l.href.toLowerCase().includes('return') ||
    l.text.toLowerCase().includes('return') ||
    l.text.toLowerCase().includes('ims')
  );
  pushImsPortalDebugLog('ims_returns_fowelcome_links', {
    gstin,
    pageUrl: page.url(),
    totalLinks: fowelcomeLinks.length,
    returnsLinks: returnRelated.slice(0, 20),
  });

  const imsDashboardLink = returnRelated.find((l) => l.href.toLowerCase().includes('/imsweb/auth/imsdashboard'));
  const imsDashboardHref = imsDashboardLink?.href || `${GST_RETURNS_ORIGIN}/imsweb/auth/imsDashboard`;

  // Prefer clicking a real portal link from the authenticated Services page.
  // GST denies hard navigations to return.gst.gov.in for some sessions, while
  // the same target works when reached through the rendered portal menu.
  for (const candidate of [
    {
      label: 'ims-dashboard-exact',
      locator: page.locator(`a[href="${imsDashboardHref}"]`),
    },
    {
      label: 'ims-dashboard-href',
      locator: page.locator('a[href*="/imsweb/auth/imsDashboard"], a[href*="/imsweb/auth/imsdashboard"]'),
    },
    {
      label: 'ims-dashboard-text',
      locator: page.locator('a').filter({ hasText: /Invoice\s+Management\s+System\s+\(IMS\)\s+Dashboard/i }),
    },
  ]) {
    const result = await clickCandidateAndCheck(candidate.locator, candidate.label, 3000);
    if (result) return result;
  }

  // If IMS is only visible inside hover menus, open Services > Returns first.
  await hoverFirstVisible(page.locator('a.dropdown-toggle, a[role="button"], a').filter({ hasText: /^Services\b/i }), 'services-menu');
  await hoverFirstVisible(page.locator('li.has-sub, li.dropdown, a').filter({ hasText: /^Returns\b/i }), 'returns-menu');
  for (const candidate of [
    {
      label: 'ims-dashboard-menu-href',
      locator: page.locator('a[href*="/imsweb/auth/imsDashboard"], a[href*="/imsweb/auth/imsdashboard"]'),
    },
    {
      label: 'ims-dashboard-menu-text',
      locator: page.locator('a').filter({ hasText: /Invoice\s+Management\s+System\s+\(IMS\)\s+Dashboard/i }),
    },
  ]) {
    const result = await clickCandidateAndCheck(candidate.locator, candidate.label, 3500);
    if (result) return result;
  }

  const exposedImsResult = await exposeAndClickPortalAnchor({
    hrefNeedle: '/imsweb/auth/imsdashboard',
    textNeedle: 'invoice management system',
    label: 'ims-dashboard-exposed',
  });
  if (exposedImsResult) return exposedImsResult;
  if (imsDashboardLink?.href) {
    throw makeError(
      'RETURNS_SESSION_UNAVAILABLE',
      'GST IMS dashboard link was present after login, but GST portal denied opening it from this session.',
      {
        diagnostics: [
          {
            url: imsDashboardHref,
            currentUrl: page.url(),
            sample: await getPageBodySample(page, 2000),
          },
        ],
      }
    );
  }

  // STEP 2: Look for the quicklinks/returns URL on the current page.
  // services.gst.gov.in/services/auth/quicklinks/returns is a server-side bridge that
  // redirects to return.gst.gov.in with a valid session token. It lives on the same
  // origin as the active session, so it is accessible without extra handshaking.
  const quicklinksHref = fowelcomeLinks.find((l) =>
    l.href.toLowerCase().includes('/quicklinks/returns') ||
    l.href.toLowerCase().includes('/quicklinks/return')
  )?.href || `${GST_ORIGIN}/services/auth/quicklinks/returns`;

  // STEP 3: Click the quicklinks/returns element (preferred — Angular handles the redirect).
  for (const candidate of [
    { label: 'quicklinks-exact', locator: page.locator(`a[href="${quicklinksHref}"]`) },
    { label: 'quicklinks-href', locator: page.locator('a[href*="quicklinks/return"]') },
    { label: 'returns-link', locator: page.getByRole('link', { name: /^Returns$/i }) },
    { label: 'returns-text', locator: page.locator('a, li').filter({ hasText: /^Returns$/ }) },
  ]) {
    const result = await clickCandidateAndCheck(candidate.locator, candidate.label, 2500);
    if (result) return result;
  }

  // STEP 4: Navigate to quicklinks/returns using JAVASCRIPT navigation (window.location.href)
  // rather than page.goto(). JS-triggered navigation preserves the Angular session state
  // because the browser treats it as a same-tab user action, not an automated CDP command.
  // page.goto() goes through Playwright's CDP pipe which the WAF can fingerprint differently.
  for (const bridgeUrl of [
    quicklinksHref,
    `${GST_ORIGIN}/services/auth/quicklinks/returns`,
  ]) {
    try {
      const prevUrl = page.url();
      pushImsPortalDebugLog('ims_returns_quicklinks_js_nav', { gstin, url: bridgeUrl, from: prevUrl });
      const newTabPromise = context.waitForEvent('page', { timeout: 4000 }).catch(() => null);
      // Use JS navigation — behaves like a user typing in the address bar or clicking a link
      await page.evaluate((url) => { window.location.href = url; }, bridgeUrl);
      await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 12000) }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 6000) }).catch(() => {});
      await page.waitForTimeout(1000);
      const newTab = await newTabPromise;
      if (newTab) {
        await newTab.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
        if (await isOnReturnsPortal(newTab)) {
          pushImsPortalDebugLog('ims_returns_quicklinks_new_tab_ok', { gstin, url: newTab.url() });
          return newTab;
        }
      }
      const currentUrl = page.url();
      const sample = await getPageBodySample(page, 2000);
      diagnostics.push({ url: bridgeUrl, currentUrl, sample: String(sample).slice(0, 180) });
      pushImsPortalDebugLog('ims_returns_quicklinks_probe', { gstin, url: bridgeUrl, currentUrl, sample: String(sample).slice(0, 180) });
      if (await isOnReturnsPortal(page)) return page;
    } catch (err) {
      diagnostics.push({ url: bridgeUrl, status: 0, sample: String(err?.message || err).slice(0, 120) });
    }
  }

  // STEP 5: Try clicking any link on the current page (wherever we are now) that points
  // to return.gst.gov.in directly, then follow it.
  const currentLinks = await page.evaluate(() =>
    Array.from(document.querySelectorAll('a[href]'))
      .map((a) => a.href || '')
      .filter((h) => h)
  ).catch(() => []);

  const returnHrefs = [...new Set(
    currentLinks.filter((h) => h.toLowerCase().startsWith(`${GST_RETURNS_ORIGIN.toLowerCase()}/`))
  )];

  for (const href of returnHrefs) {
    try {
      pushImsPortalDebugLog('ims_returns_href_goto', { gstin, url: href });
      const newTabPromise = context.waitForEvent('page', { timeout: 3000 }).catch(() => null);
      await page.goto(href, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 15000) });
      await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
      const newTab = await newTabPromise;
      if (newTab) {
        await newTab.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
        if (await isOnReturnsPortal(newTab)) return newTab;
      }
      await page.waitForTimeout(700);
      if (await isOnReturnsPortal(page)) return page;
    } catch (err) {
      diagnostics.push({ url: href, status: 0, sample: String(err?.message || err).slice(0, 120) });
    }
  }

  // STEP 6: Last resort — direct navigation to IMS download URL. The prior steps
  // may have set cookies on return.gst.gov.in even if they didn't produce a clean
  // authenticated page, giving this a slightly better chance.
  for (const url of [IMS_OFFLINE_DOWNLOAD_URL, ...IMS_PAGE_CANDIDATES, RETURNS_DASHBOARD_URL]) {
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 15000) });
      await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
      await page.waitForTimeout(700);
      const status = Number(response?.status?.() || 0);
      const currentUrl = page.url();
      const sample = await getPageBodySample(page, 2000);
      const diag = { url, currentUrl, status, sample: String(sample).slice(0, 180) };
      diagnostics.push(diag);
      pushImsPortalDebugLog('ims_returns_direct_probe', { gstin, ...diag });
      if (await isOnReturnsPortal(page)) return page;
    } catch (err) {
      diagnostics.push({ url, status: 0, sample: String(err?.message || err).slice(0, 180) });
    }
  }

  throw makeError('RETURNS_SESSION_UNAVAILABLE', 'Could not navigate to GST returns portal after login.', { diagnostics });
}

async function clickFirstVisible(locator, options = {}) {
  const limit = Math.min(10, Math.max(1, Number(options.limit || 10)));
  const timeoutMs = toPositiveInt(options.timeoutMs) || 5000;
  const count = Math.min(limit, await locator.count().catch(() => 0));
  for (let index = 0; index < count; index += 1) {
    const item = locator.nth(index);
    const visible = await item.isVisible({ timeout: 500 }).catch(() => false);
    if (!visible) continue;
    const enabled = await item.isEnabled({ timeout: 500 }).catch(() => true);
    if (!enabled) continue;
    await item.click({ timeout: timeoutMs });
    return true;
  }
  return false;
}

async function getImsOfflineDownloadAvailability(page) {
  const marker = `edoxImsFileDownload${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const raw = await page.evaluate((markerValue) => {
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const isVisible = (node) => {
      if (!node || !node.ownerDocument) return false;
      const win = node.ownerDocument.defaultView || window;
      const style = win.getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && rect.width >= 0 && rect.height >= 0;
    };
    const nodes = Array.from(document.querySelectorAll('a[href], button, input[type="button"], input[type="submit"]'));
    const candidates = nodes
      .map((node) => {
        const tag = String(node.tagName || '').toLowerCase();
        const text = clean(node.innerText || node.textContent || node.value || node.getAttribute('aria-label') || '');
        const href = tag === 'a' ? String(node.href || node.getAttribute('href') || '') : '';
        const lowerText = text.toLowerCase();
        const lowerHref = href.toLowerCase();
        const isExplicitDownloadText =
          lowerText.includes('click here to download file') ||
          lowerText === 'download file' ||
          lowerText.endsWith(' download file');
        const isDownload = tag === 'a' && isExplicitDownloadText;
        return { node, tag, text, href, isDownload, visible: isVisible(node) };
      })
      .filter((item) => item.isDownload);
    const candidate = candidates.find((item) => item.visible) || null;
    const pageText = clean(document.body?.innerText || document.body?.textContent || '').slice(0, 1800);
    if (!candidate) {
      return { available: false, pageText };
    }
    candidate.node.setAttribute('target', '_self');
    candidate.node.setAttribute('data-edox-ims-file-download', markerValue);

    let containerText = '';
    let current = candidate.node;
    for (let depth = 0; current && depth < 8; depth += 1) {
      const text = clean(current.innerText || current.textContent || '');
      if (
        text &&
        text.length >= candidate.text.length &&
        (text.toLowerCase().includes('download') || text.toLowerCase().includes('generated'))
      ) {
        containerText = text.slice(0, 1200);
        if (text.length > candidate.text.length + 20) break;
      }
      current = current.parentElement;
    }

    return {
      available: true,
      href: candidate.href || '',
      text: candidate.text || '',
      contextText: containerText || pageText,
      pageText,
      marker: markerValue,
    };
  }, marker).catch(() => ({ available: false, pageText: '' }));

  const contextText = normalizeWhitespace(raw?.contextText || raw?.pageText || '');
  return {
    available: Boolean(raw?.available),
    href: String(raw?.href || ''),
    text: normalizeWhitespace(raw?.text || ''),
    contextText,
    generatedAtText: extractGeneratedAtTextFromSample(contextText),
    marker: raw?.marker || marker,
  };
}

async function triggerImsOfflineDownload(page, timeoutMs, gstin, options = {}) {
  const downloadWaitMs = Math.min(timeoutMs, 12000);
  const downloadMode = normalizeImsOfflineDownloadMode(options.downloadMode);
  const waitForDownload = (waitMs = downloadWaitMs) => page.waitForEvent('download', { timeout: waitMs }).catch(() => null);
  const clickWithDownloadWait = async (locator, eventName, waitMs = downloadWaitMs, metadata = {}) => {
    const preCount = await locator.count().catch(() => 0);
    if (preCount <= 0) return null;
    const downloadPromise = waitForDownload(waitMs);
    const clicked = await clickFirstVisible(locator, { timeoutMs: Math.min(timeoutMs, 10000) });
    if (!clicked) {
      return null;
    }
    const download = await downloadPromise;
    pushImsPortalDebugLog(eventName, {
      gstin,
      downloaded: Boolean(download),
      downloadMode,
      downloadSource: metadata.downloadSource || null,
      generatedAtText: metadata.generatedAtText || null,
    });
    return {
      clicked: true,
      download: download || null,
      downloadMode,
      downloadSource: metadata.downloadSource || null,
      generatedAtText: metadata.generatedAtText || null,
      availableFileText: metadata.availableFileText || null,
    };
  };

  const getLinkLocators = (currentAvailability = availability) => {
    if (!currentAvailability?.available || !currentAvailability?.marker) return [];
    return [page.locator(`a[data-edox-ims-file-download="${currentAvailability.marker}"]`)];
  };

  const generateLocators = [
    page.getByRole('button', { name: /generate\s+json/i }),
    page.getByRole('link', { name: /generate\s+json/i }),
    page.locator('button, a').filter({ hasText: /generate\s+json/i }),
    page.locator('input[type="button"][value*="Generate"], input[type="submit"][value*="Generate"]'),
  ];

  let availability = await getImsOfflineDownloadAvailability(page);
  pushImsPortalDebugLog('ims_offline_available_file_probe', {
    gstin,
    downloadMode,
    available: availability.available,
    href: String(availability.href || '').slice(0, 180),
    text: String(availability.text || '').slice(0, 120),
    generatedAtText: availability.generatedAtText || null,
  });

  const clickAvailableDownload = async (source, currentAvailability = availability) => {
    if (currentAvailability?.available && currentAvailability?.href && !/^javascript:/i.test(currentAvailability.href)) {
      const isUsableDownload = (response, filename) => {
        const status = Number(response?.status || 0);
        const buffer = response?.buffer;
        const contentType = String(response?.headers?.['content-type'] || '');
        return (
          status >= 200 &&
          status < 300 &&
          Buffer.isBuffer(buffer) &&
          buffer.length > 0 &&
          (looksLikeZipBuffer(buffer) || contentType.toLowerCase().includes('json') || String(filename || '').toLowerCase().endsWith('.json'))
        );
      };
      const pageFetchStartedAt = Date.now();
      try {
        const response = await downloadUrlViaPageFetch(page, currentAvailability.href, {
          timeoutMs: Math.min(timeoutMs, 20000),
          maxBytes: 100 * 1024 * 1024,
        });
        const disposition = String(response.headers?.['content-disposition'] || '');
        const filename = filenameFromContentDisposition(disposition, currentAvailability.href.split('/').pop() || 'ims.zip');
        const usable = isUsableDownload(response, filename);
        pushImsPortalDebugLog('ims_offline_download_page_fetch', {
          gstin,
          status: Number(response.status || 0),
          bytes: response.buffer?.length || 0,
          elapsedMs: Date.now() - pageFetchStartedAt,
          usable,
          downloadMode,
          downloadSource: source,
          filename,
          contentType: String(response.headers?.['content-type'] || '').slice(0, 120),
          href: String(currentAvailability.href || '').slice(0, 180),
        });
        if (usable) {
          return {
            clicked: false,
            download: null,
            buffer: response.buffer,
            filename,
            downloadMode,
            downloadSource: source,
            generatedAtText: currentAvailability.generatedAtText || null,
            availableFileText: currentAvailability.contextText || null,
          };
        }
      } catch (error) {
        pushImsPortalDebugLog('ims_offline_download_page_fetch_error', {
          gstin,
          elapsedMs: Date.now() - pageFetchStartedAt,
          downloadMode,
          downloadSource: source,
          href: String(currentAvailability.href || '').slice(0, 180),
          message: String(error?.message || error).slice(0, 180),
        });
      }

      const startedAt = Date.now();
      try {
        const userAgent = await page.evaluate(() => navigator.userAgent || '').catch(() => DEFAULT_USER_AGENT);
        const cookieHeader = await getBrowserCookieHeader(page, currentAvailability.href);
        const headers = {
          'User-Agent': String(userAgent || DEFAULT_USER_AGENT),
          Accept: 'application/zip,application/octet-stream,application/json,text/plain,*/*',
          'Accept-Encoding': 'identity',
          Referer: page.url(),
          Connection: 'close',
        };
        if (cookieHeader) headers.Cookie = cookieHeader;
        const response = await downloadUrlToBuffer(currentAvailability.href, {
          timeoutMs: Math.min(timeoutMs, 30000),
          stallTimeoutMs: 6000,
          headers,
        });
        const status = Number(response.status || 0);
        const buffer = response.buffer;
        const contentType = String(response.headers?.['content-type'] || '');
        const disposition = String(response.headers?.['content-disposition'] || '');
        const filename = filenameFromContentDisposition(disposition, currentAvailability.href.split('/').pop() || 'ims.zip');
        const usable = isUsableDownload(response, filename);
        pushImsPortalDebugLog('ims_offline_download_direct_fetch', {
          gstin,
          status,
          bytes: buffer?.length || 0,
          elapsedMs: Date.now() - startedAt,
          usable,
          downloadMode,
          downloadSource: source,
          filename,
          contentType: contentType.slice(0, 120),
          href: String(currentAvailability.href || '').slice(0, 180),
        });
        if (usable) {
          return {
            clicked: false,
            download: null,
            buffer,
            filename,
            downloadMode,
            downloadSource: source,
            generatedAtText: currentAvailability.generatedAtText || null,
            availableFileText: currentAvailability.contextText || null,
          };
        }
      } catch (error) {
        pushImsPortalDebugLog('ims_offline_download_direct_fetch_error', {
          gstin,
          elapsedMs: Date.now() - startedAt,
          downloadMode,
          downloadSource: source,
          href: String(currentAvailability.href || '').slice(0, 180),
          message: String(error?.message || error).slice(0, 180),
        });
      }
    }

    await page.evaluate(() => {
      const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
      Array.from(document.querySelectorAll('a[href]')).forEach((anchor) => {
        const text = clean(anchor.innerText || anchor.textContent || anchor.getAttribute('aria-label') || '');
        if (text.includes('click here to download file') || text === 'download file') {
          anchor.setAttribute('target', '_self');
        }
      });
    }).catch(() => {});
    for (const locator of getLinkLocators(currentAvailability)) {
      const result = await clickWithDownloadWait(locator, 'ims_offline_download_link_clicked', downloadWaitMs, {
        downloadSource: source,
        generatedAtText: currentAvailability.generatedAtText || null,
        availableFileText: currentAvailability.contextText || null,
      });
      if (result?.download) return result;
    }
    return null;
  };

  const clickGenerate = async () => {
    for (const locator of generateLocators) {
      const result = await clickWithDownloadWait(locator, 'ims_offline_generate_clicked', Math.min(timeoutMs, 7000), {
        downloadSource: 'generated_latest',
      });
      if (result?.clicked) return result;
    }
    return null;
  };

  if (downloadMode === 'download_available') {
    if (availability.available) {
      const availableDownload = await clickAvailableDownload('available_file');
      if (availableDownload) return availableDownload;
      pushImsPortalDebugLog('ims_offline_available_file_download_failed_no_generate', {
        gstin,
        downloadMode,
        href: String(availability.href || '').slice(0, 180),
        generatedAtText: availability.generatedAtText || null,
      });
      return null;
    }

    const generateResult = await clickGenerate();
    if (generateResult?.download) return generateResult;

    await page.waitForTimeout(1500);
    availability = await getImsOfflineDownloadAvailability(page);
    pushImsPortalDebugLog('ims_offline_available_file_after_generate_probe', {
      gstin,
      downloadMode,
      available: availability.available,
      href: String(availability.href || '').slice(0, 180),
      text: String(availability.text || '').slice(0, 120),
      generatedAtText: availability.generatedAtText || null,
    });
    const afterGenerateDownload = await clickAvailableDownload('available_after_generate', availability);
    if (afterGenerateDownload) return afterGenerateDownload;
    return null;
  }

  const generateResult = await clickGenerate();
  if (generateResult?.download) return generateResult;

  await page.waitForTimeout(1500);
  if (!availability.available) {
    availability = await getImsOfflineDownloadAvailability(page);
    pushImsPortalDebugLog('ims_offline_generated_file_probe', {
      gstin,
      downloadMode,
      available: availability.available,
      href: String(availability.href || '').slice(0, 180),
      text: String(availability.text || '').slice(0, 120),
      generatedAtText: availability.generatedAtText || null,
    });
    const generatedLinkDownload = await clickAvailableDownload('generated_latest_link', availability);
    if (generatedLinkDownload) return generatedLinkDownload;
  } else {
    pushImsPortalDebugLog('ims_offline_existing_file_skipped_for_latest', {
      gstin,
      downloadMode,
      generatedAtText: availability.generatedAtText || null,
    });
  }

  return null;
}

async function clickAnchorNavigation(page, locator, timeoutMs, gstin, label) {
  const count = Math.min(20, await locator.count().catch(() => 0));
  for (let index = 0; index < count; index += 1) {
    const item = locator.nth(index);
    const visible = await item.isVisible({ timeout: 800 }).catch(() => false);
    if (!visible) continue;
    const enabled = await item.isEnabled({ timeout: 800 }).catch(() => true);
    if (!enabled) continue;
    const href = await item.getAttribute('href').catch(() => '');
    const text = await item.textContent().catch(() => '');
    pushImsPortalDebugLog('ims_offline_nav_click_attempt', {
      gstin,
      label,
      index,
      href: String(href || '').slice(0, 180),
      text: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    });
    const navigation = page.waitForNavigation({
      waitUntil: 'domcontentloaded',
      timeout: Math.min(timeoutMs, 15000),
    }).catch(() => null);
    await item.click({ timeout: Math.min(timeoutMs, 10000) });
    await navigation;
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 6000) }).catch(() => {});
    await page.waitForTimeout(700);
    const currentUrl = String(page.url() || '');
    const sample = await getPageBodySample(page, 1200);
    const reachedOfflineDownload =
      currentUrl.toLowerCase().startsWith(`${GST_RETURNS_ORIGIN.toLowerCase()}/imsweb/auth/imsoffline/download`) &&
      !responseLooksRejected(sample) &&
      !responseLooksSessionExpired(sample);
    pushImsPortalDebugLog('ims_offline_nav_click_result', {
      gstin,
      label,
      index,
      currentUrl,
      reachedOfflineDownload,
      sample: String(sample || '').slice(0, 180),
    });
    if (reachedOfflineDownload) return true;
  }
  return false;
}

async function exposeAndClickOfflineDownloadLink(page, timeoutMs, gstin) {
  const marker = `edoxOfflineDownload${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const exposed = await page.evaluate(
    ({ marker: markerValue, targetUrl }) => {
      let anchor = Array.from(document.querySelectorAll('a[href]')).find((item) =>
        String(item.href || '').toLowerCase().includes('/imsweb/auth/imsoffline/download')
      );
      if (!anchor) {
        anchor = document.createElement('a');
        anchor.href = targetUrl;
        anchor.textContent = 'IMS Offline Download';
        document.body.appendChild(anchor);
      }
      anchor.setAttribute('target', '_self');
      anchor.setAttribute('data-edox-offline-download', markerValue);
      const style = anchor.style;
      style.setProperty('display', 'block', 'important');
      style.setProperty('visibility', 'visible', 'important');
      style.setProperty('opacity', '1', 'important');
      style.setProperty('pointer-events', 'auto', 'important');
      style.setProperty('position', 'fixed', 'important');
      style.setProperty('left', '24px', 'important');
      style.setProperty('top', '72px', 'important');
      style.setProperty('z-index', '2147483647', 'important');
      style.setProperty('background', '#ffffff', 'important');
      style.setProperty('color', '#111827', 'important');
      style.setProperty('padding', '8px 12px', 'important');
      style.setProperty('border', '1px solid #111827', 'important');
      style.setProperty('border-radius', '4px', 'important');
      return {
        href: anchor.href || '',
        text: String(anchor.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      };
    },
    { marker, targetUrl: IMS_OFFLINE_DOWNLOAD_URL }
  ).catch(() => null);
  if (!exposed?.href) return false;
  pushImsPortalDebugLog('ims_offline_nav_exposed_anchor', {
    gstin,
    href: String(exposed.href || '').slice(0, 180),
    text: String(exposed.text || '').slice(0, 80),
  });
  return clickAnchorNavigation(
    page,
    page.locator(`a[data-edox-offline-download="${marker}"]`),
    timeoutMs,
    gstin,
    'offline-download-exposed'
  );
}

async function navigateToImsOfflineDownload(page, timeoutMs, gstin) {
  const startingUrl = String(page.url() || '');
  if (startingUrl.toLowerCase().startsWith(`${GST_RETURNS_ORIGIN.toLowerCase()}/`)) {
    const linkLocators = [
      page.locator('a[href*="/imsweb/auth/imsoffline/download"]'),
    ];
    for (const locator of linkLocators) {
      const clicked = await clickAnchorNavigation(page, locator, timeoutMs, gstin, 'offline-download-link');
      if (clicked) return null;
    }
    const exposedClicked = await exposeAndClickOfflineDownloadLink(page, timeoutMs, gstin);
    if (exposedClicked) return null;
  }

  return page.goto(IMS_OFFLINE_DOWNLOAD_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
}

async function readDownloadBuffer(download, options = {}) {
  const timeoutMs = Math.min(toPositiveInt(options.timeoutMs) || 45000, 120000);
  const filename = String(download?.suggestedFilename?.() || '').trim();
  const startedAt = Date.now();

  const path = await withTimeout(
    Promise.resolve().then(() => download.path()),
    timeoutMs,
    'Timed out waiting for GST IMS download file to complete.'
  ).catch((error) => {
    pushImsPortalDebugLog('ims_offline_download_path_error', {
      filename,
      elapsedMs: Date.now() - startedAt,
      message: String(error?.message || error).slice(0, 180),
    });
    return null;
  });
  if (path) {
    const buffer = await require('fs').promises.readFile(path);
    pushImsPortalDebugLog('ims_offline_download_path_read', {
      filename,
      elapsedMs: Date.now() - startedAt,
      bytes: buffer.length,
    });
    return buffer;
  }

  const stream = await withTimeout(
    Promise.resolve().then(() => download.createReadStream()),
    Math.min(timeoutMs, 30000),
    'Timed out opening GST IMS download stream.'
  ).catch((error) => {
    pushImsPortalDebugLog('ims_offline_download_stream_open_error', {
      filename,
      elapsedMs: Date.now() - startedAt,
      message: String(error?.message || error).slice(0, 180),
    });
    return null;
  });
  if (!stream) return Buffer.alloc(0);

  const buffer = await withTimeout(
    (async () => {
      const chunks = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    })(),
    timeoutMs,
    'Timed out reading GST IMS download stream.'
  );
  pushImsPortalDebugLog('ims_offline_download_stream_read', {
    filename,
    elapsedMs: Date.now() - startedAt,
    bytes: buffer.length,
  });
  return buffer;
}

function looksLikeZipBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

function filenameFromContentDisposition(disposition, fallback = '') {
  const raw = String(disposition || '');
  const utfMatch = /filename\*=UTF-8''([^;]+)/i.exec(raw);
  if (utfMatch?.[1]) return decodeURIComponent(utfMatch[1].trim());
  const plainMatch = /filename="?([^";]+)"?/i.exec(raw);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallback;
}

async function extractJsonPayloadsFromBuffer(buffer, filename = '') {
  if (!buffer.length) {
    throw makeError('IMS_OFFLINE_DOWNLOAD_EMPTY', 'Downloaded IMS file was empty.');
  }

  const payloads = [];
  if (looksLikeZipBuffer(buffer) || String(filename || '').toLowerCase().endsWith('.zip')) {
    const zip = await JSZip.loadAsync(buffer);
    const files = Object.values(zip.files || {}).filter((file) => !file.dir);
    for (const file of files) {
      const name = String(file.name || '');
      if (!name.toLowerCase().endsWith('.json')) continue;
      const text = await file.async('string');
      if (!String(text || '').trim()) continue;
      payloads.push(JSON.parse(text));
    }
    if (payloads.length === 0) {
      throw makeError('IMS_OFFLINE_JSON_NOT_FOUND', 'Downloaded IMS ZIP did not contain a JSON file.');
    }
    return { filename, payloads };
  }

  const text = buffer.toString('utf8');
  payloads.push(JSON.parse(text));
  return { filename, payloads };
}

async function extractJsonPayloadsFromDownload(download) {
  const filename = String(download.suggestedFilename?.() || '').trim();
  const buffer = await readDownloadBuffer(download);
  const extracted = await extractJsonPayloadsFromBuffer(buffer, filename);
  return { ...extracted, buffer };
}

async function fetchImsRowsViaOfflineDownload(page, timeoutMs, gstin, periods, options = {}) {
  const downloadMode = normalizeImsOfflineDownloadMode(options.downloadMode);
  let response = null;
  try {
    response = await navigateToImsOfflineDownload(page, timeoutMs, gstin);
  } catch (error) {
    throw makeError('RETURNS_SESSION_UNAVAILABLE', `GST IMS offline download page could not be opened (${String(error?.message || error)})`, {
      diagnostics: [{ url: IMS_OFFLINE_DOWNLOAD_URL, status: 0, sample: String(error?.message || error).slice(0, 180) }],
    });
  }
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 12000) }).catch(() => {});
  await page.waitForTimeout(800);

  const status = Number(response?.status?.() || 0);
  const currentUrl = page.url();
  const sample = await getPageBodySample(page, 3000, 3000);
  pushImsPortalDebugLog('ims_offline_page_probe', {
    gstin,
    url: IMS_OFFLINE_DOWNLOAD_URL,
    currentUrl,
    status,
    downloadMode,
    sample,
  });
  if (!currentUrl.toLowerCase().startsWith(`${GST_RETURNS_ORIGIN.toLowerCase()}/`) || responseLooksRejected(sample) || responseLooksSessionExpired(sample)) {
    throw makeError('RETURNS_SESSION_UNAVAILABLE', 'GST IMS offline download page was not available after login.', {
      diagnostics: [{ url: IMS_OFFLINE_DOWNLOAD_URL, currentUrl, status, sample }],
    });
  }

  const downloadResult = await triggerImsOfflineDownload(page, timeoutMs, gstin, { downloadMode });
  const download = downloadResult?.download || null;
  const directBuffer = Buffer.isBuffer(downloadResult?.buffer) ? downloadResult.buffer : null;
  if (!download && !directBuffer) {
    const afterClickSample = await getPageBodySample(page, 3000, 3000);
    pushImsPortalDebugLog('ims_offline_download_not_ready', {
      gstin,
      currentUrl: page.url(),
      downloadMode,
      sample: afterClickSample,
    });
    const lower = String(afterClickSample || '').toLowerCase();
    if (
      lower.includes('request for file generation has been accepted') ||
      lower.includes('it may take some time to download') ||
      lower.includes('file generation has been accepted') ||
      lower.includes('generation is in progress') ||
      lower.includes('generation under process') ||
      lower.includes('please try after some time')
    ) {
      throw makeError('IMS_OFFLINE_GENERATION_PENDING', 'GST portal accepted IMS JSON generation. Retry fetch after a few minutes.', {
        downloadMode,
        currentUrl: page.url(),
        sample: afterClickSample,
      });
    }
    throw makeError('IMS_OFFLINE_DOWNLOAD_UNAVAILABLE', 'GST portal did not provide an IMS JSON download link.', {
      downloadMode,
      currentUrl: page.url(),
      sample: afterClickSample,
    });
  }

  const extractedDownload = directBuffer
    ? {
        ...(await extractJsonPayloadsFromBuffer(directBuffer, String(downloadResult?.filename || 'ims.zip'))),
        buffer: directBuffer,
      }
    : await extractJsonPayloadsFromDownload(download);
  const { filename, payloads } = extractedDownload;
  const downloadedBuffer = Buffer.isBuffer(extractedDownload?.buffer) ? extractedDownload.buffer : null;
  const periodSet = new Set(periods);
  const filterByPeriod = periodSet.size > 0;
  const allRows = [];
  for (const payload of payloads) {
    const parsed = extractJsonRecords(payload, { returnPeriod: periods.length === 1 ? periods[0] : null });
    for (const row of parsed) {
      const rowPeriod = normalizeReturnPeriodToken(row.returnPeriod) || (periods.length === 1 ? periods[0] : null);
      if (filterByPeriod && (!rowPeriod || !periodSet.has(rowPeriod))) continue;
      allRows.push({ ...row, returnPeriod: rowPeriod });
    }
  }
  pushImsPortalDebugLog('ims_offline_download_parsed', {
    gstin,
    filename,
    payloads: payloads.length,
    rows: allRows.length,
    periodCount: periods.length,
    downloadMode,
    downloadSource: downloadResult.downloadSource || null,
    generatedAtText: downloadResult.generatedAtText || null,
  });
  return {
    rows: allRows,
    filename,
    downloadMode,
    downloadSource: downloadResult.downloadSource || null,
    generatedAtText: downloadResult.generatedAtText || null,
    availableFileText: downloadResult.availableFileText || null,
    downloadFile: downloadedBuffer
      ? {
          buffer: downloadedBuffer,
          filename,
          contentType:
            looksLikeZipBuffer(downloadedBuffer) || String(filename || '').toLowerCase().endsWith('.zip')
              ? 'application/zip'
              : 'application/json',
          bytes: downloadedBuffer.length,
        }
      : null,
    basePath: 'ims-offline-json-download',
  };
}

function buildImsGetInvRequests(basePath, gstin, returnPeriod, section = null) {
  const endpointAction = inferImsActionFromBasePath(basePath);
  const isActionEndpoint = endpointAction === 'GETINV';
  const queryPayload = {
    gstin,
    rtnprd: returnPeriod,
  };
  if (!isActionEndpoint) {
    queryPayload.action = 'GETINV';
  }
  const query = new URLSearchParams(queryPayload);
  if (section) query.set('section', section);

  const payload = { gstin, rtnprd: returnPeriod };
  if (!isActionEndpoint) {
    payload.action = 'GETINV';
  }
  if (section) payload.section = section;

  const requests = [
    { method: 'GET', url: `${basePath}?${query.toString()}` },
    { method: 'POST', url: basePath, payload },
    { method: 'POST', url: basePath, payload, bodyType: 'form' },
  ];
  if (!isActionEndpoint) {
    requests.push({ method: 'POST', url: `${basePath}?action=GETINV`, payload });
    requests.push({ method: 'POST', url: `${basePath}?action=GETINV`, payload, bodyType: 'form' });
  }
  return requests;
}

function buildImsGetCountRequests(basePath, gstin, returnPeriod) {
  const endpointAction = inferImsActionFromBasePath(basePath);
  const isActionEndpoint = endpointAction === 'GETCNT';
  const variants = [
    { gstin, rtnprd: returnPeriod },
    { gstin, rtnprd: returnPeriod, goods_typ: 'ALL_OTH' },
    { gstin, rtnprd: returnPeriod, goods_typ: 'ALL' },
    { gstin, goods_typ: 'ALL_OTH' },
    { gstin, goods_typ: 'ALL' },
  ];
  const requests = [];
  variants.forEach((payload) => {
    const queryPayload = { ...payload };
    if (!isActionEndpoint) {
      queryPayload.action = 'GETCNT';
    }
    const query = new URLSearchParams(queryPayload);
    const bodyPayload = { ...payload };
    if (!isActionEndpoint) {
      bodyPayload.action = 'GETCNT';
    }
    requests.push({ method: 'GET', url: `${basePath}?${query.toString()}` });
    requests.push({ method: 'POST', url: basePath, payload: bodyPayload });
    requests.push({ method: 'POST', url: basePath, payload: bodyPayload, bodyType: 'form' });
    if (!isActionEndpoint) {
      requests.push({ method: 'POST', url: `${basePath}?action=GETCNT`, payload: bodyPayload });
      requests.push({ method: 'POST', url: `${basePath}?action=GETCNT`, payload: bodyPayload, bodyType: 'form' });
    }
  });
  return requests;
}

function buildImsProbeRequests(basePath, gstin, returnPeriod) {
  const endpointAction = inferImsActionFromBasePath(basePath);
  const requests = [];
  ['ALL_OTH', 'ALL'].forEach((goodsType) => {
    const payload = { gstin, rtnprd: returnPeriod, goods_typ: goodsType };
    if (endpointAction !== 'GETCNT') payload.action = 'GETCNT';
    requests.push({ method: 'GET', url: `${basePath}?${new URLSearchParams(payload).toString()}` });
  });
  const invSections = ['B2B', 'CDNR'];
  invSections.forEach((section) => {
    const payload = { gstin, rtnprd: returnPeriod, section };
    if (endpointAction !== 'GETINV') payload.action = 'GETINV';
    requests.push({ method: 'GET', url: `${basePath}?${new URLSearchParams(payload).toString()}` });
  });
  return requests;
}

function isUsefulJsonResponse(result) {
  if (!result || result.ok !== true) return false;
  const status = Number(result.status || 0);
  if (status < 200 || status >= 500) return false;
  if (result.data && typeof result.data === 'object') return true;
  const text = String(result.text || '').trim();
  if (!text) return false;
  return text.startsWith('{') || text.startsWith('[');
}

function looksLikeImsPayload(result) {
  if (!result || result.ok !== true) return false;
  if (responseLooksRejected(result?.text)) return false;
  const status = Number(result.status || 0);
  if (status < 200 || status >= 500) return false;
  const data = result.data;
  if (!data || typeof data !== 'object') return false;

  const keys = Object.keys(data).map((key) => String(key || '').toLowerCase());
  const hasImsKey = keys.some((key) => key.includes('ims'));
  const hasKnownEnvelope = keys.some((key) =>
    [
      'status',
      'status_cd',
      'errorcode',
      'error_code',
      'message',
      'successcode',
      'data',
      'b2b',
      'b2ba',
      'cdnr',
      'cdnra',
      'records',
      'items',
      'result',
      'response',
    ].includes(key)
  );
  return hasImsKey || hasKnownEnvelope;
}

async function detectWorkingImsBase(executeRequest, gstin, returnPeriod, baseCandidates = IMS_BASE_CANDIDATES) {
  const diagnostics = [];
  const hasDynamicCandidates = Array.isArray(baseCandidates) && baseCandidates.length > 0;
  for (const basePath of mergeImsBaseCandidates(baseCandidates, !hasDynamicCandidates)) {
    const attempts = buildImsProbeRequests(basePath, gstin, returnPeriod);
    let lastStatus = null;
    let lastSnippet = '';
    let attemptedRequests = 0;
    let hadAuthDenied = false;
    let consecutiveAuthDenied = 0;
    for (const attempt of attempts) {
      const response = await executeRequest(attempt);
      attemptedRequests += 1;
      lastStatus = Number(response?.status || 0);
      lastSnippet = String(response?.text || '').slice(0, 220);
      if (lastStatus === 401 || lastStatus === 403) {
        hadAuthDenied = true;
        consecutiveAuthDenied += 1;
      } else {
        consecutiveAuthDenied = 0;
      }
      if (responseLooksRejected(response?.text)) {
        break;
      }
      if (looksLikeImsPayload(response) && isUsefulJsonResponse(response)) {
        pushImsPortalDebugLog('ims_probe_success', {
          basePath,
          status: lastStatus,
          attempts: attemptedRequests,
          authDenied: hadAuthDenied,
        });
        return {
          basePath,
          diagnostics,
        };
      }
      if (consecutiveAuthDenied >= 8) {
        break;
      }
    }
    diagnostics.push({
      basePath,
      status: lastStatus,
      sample: lastSnippet,
      attempts: attemptedRequests,
      authDenied: hadAuthDenied,
    });
    pushImsPortalDebugLog('ims_probe_base', {
      basePath,
      status: lastStatus,
      sample: lastSnippet,
      attempts: attemptedRequests,
      authDenied: hadAuthDenied,
    });
  }
  return {
    basePath: null,
    diagnostics,
  };
}

function parseLoginResult(loginResult) {
  const payload = loginResult?.data && typeof loginResult.data === 'object' ? loginResult.data : null;
  if (!payload) {
    if (responseLooksRejected(loginResult?.text || '')) {
      throw makeError('REQUEST_REJECTED', 'GST portal login request was rejected.');
    }
    throw makeError('LOGIN_FAILED', 'GST portal login failed (unexpected response).');
  }

  const errorCode = String(payload.errorCode || payload.error_code || '').trim().toUpperCase();
  const message = String(payload.message || payload.successCode || '').trim().toLowerCase();
  if (message === 'auth' || errorCode === 'AUTH') {
    return;
  }
  if (errorCode === 'SWEB_9000' || errorCode === 'SWEB_9034') {
    throw makeError('INVALID_CAPTCHA', 'Invalid captcha. Please refresh captcha and retry.');
  }
  if (errorCode === 'AUTH_9002') {
    throw makeError('INVALID_CREDENTIALS', 'Invalid GST portal username or password.');
  }
  if (errorCode === 'RSK_1000' || errorCode === 'RSK_1001') {
    throw makeError('OTP_REQUIRED', 'GST portal requested OTP/RBA verification. This GSTIN cannot be fetched in headless mode.');
  }
  if (errorCode) {
    throw makeError(errorCode, `GST portal login failed (${errorCode}).`);
  }
  if (message === 'true' || message === 'auth') return;
  throw makeError('LOGIN_FAILED', 'GST portal login failed. Please verify credentials and captcha.');
}

async function fetchImsRowsForPeriod(executeRequest, gstin, returnPeriod, basePath) {
  const rows = [];

  const primaryAttempts = buildImsGetInvRequests(basePath, gstin, returnPeriod, null);
  for (const attempt of primaryAttempts) {
    const response = await executeRequest(attempt);
    if (responseLooksRejected(response?.text)) continue;
    if (!isUsefulJsonResponse(response)) continue;
    const parsedRows = extractJsonRecords(response.data, { returnPeriod, defaultDocType: null });
    if (parsedRows.length > 0) {
      rows.push(...parsedRows);
      return rows;
    }
  }

  for (const section of IMS_SECTION_CANDIDATES) {
    const attempts = buildImsGetInvRequests(basePath, gstin, returnPeriod, section);
    for (const attempt of attempts) {
      const response = await executeRequest(attempt);
      if (responseLooksRejected(response?.text)) continue;
      if (!isUsefulJsonResponse(response)) continue;
      const parsedRows = extractJsonRecords(response.data, { returnPeriod, defaultDocType: section });
      if (parsedRows.length > 0) {
        rows.push(...parsedRows);
        break;
      }
    }
  }

  return rows;
}

async function fetchPortalImsRowsViaApiContext({
  captchaSession,
  normalizedGstin,
  normalizedUser,
  normalizedPassword,
  normalizedCaptcha,
  periods,
  timeoutMs,
  maxAttempts,
}) {
  if (!Array.isArray(periods) || periods.length === 0) {
    throw makeError('MISSING_PERIODS', 'No return periods available for GST IMS API fetch.');
  }
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let requestContext = null;
    try {
      pushImsPortalDebugLog('ims_api_attempt_start', {
        attempt,
        maxAttempts,
        gstin: normalizedGstin,
        periodCount: periods.length,
      });
      const playwright = await getPlaywrightModule();
      requestContext = await createPortalApiRequestContext(playwright, {
        timeoutMs,
        storageState: captchaSession.storageState,
      });

      const loginResult = await runPortalRequestWithApiContext(requestContext, {
        method: 'POST',
        url: AUTH_ENDPOINT,
        payload: {
          username: normalizedUser,
          password: normalizedPassword,
          captcha: normalizedCaptcha,
          type: 'username',
        },
      });
      parseLoginResult(loginResult);

      const requestExecutor = (request) => runPortalRequestWithApiContext(requestContext, request);
      await prewarmAuthenticatedReturnsSession(requestExecutor);

      const detected = await detectWorkingImsBase(
        requestExecutor,
        normalizedGstin,
        periods[0]
      );
      if (!detected?.basePath) {
        throw makeError(
          'IMS_ENDPOINT_UNAVAILABLE',
          'Unable to locate GST portal IMS API in authenticated session. Please retry after login.',
          { diagnostics: detected?.diagnostics || [] }
        );
      }

      const allRows = [];
      for (const period of periods) {
        const periodRows = await fetchImsRowsForPeriod(
          (request) => runPortalRequestWithApiContext(requestContext, request),
          normalizedGstin,
          period,
          detected.basePath
        );
        allRows.push(...periodRows);
      }
      pushImsPortalDebugLog('ims_api_attempt_ok', {
        attempt,
        gstin: normalizedGstin,
        basePath: detected.basePath,
        rows: allRows.length,
      });

      return {
        rows: allRows,
        basePath: detected.basePath,
        attemptsUsed: attempt,
      };

    } catch (error) {
      pushImsPortalDebugLog('ims_api_attempt_error', {
        attempt,
        gstin: normalizedGstin,
        code: String(error?.code || ''),
        message: String(error?.message || error),
        diagnostics: error?.portalDetails?.diagnostics || null,
      });
      lastError = error;
      if (!isRetryableError(error) || attempt >= maxAttempts) {
        throw error;
      }
      const delayMs = Math.min(2000, 600 * attempt);
      await sleep(delayMs);
    } finally {
      await requestContext?.dispose?.().catch(() => {});
    }
  }

  throw lastError || makeError('GST_PORTAL_IMS_FETCH_FAILED', 'Failed to fetch IMS from GST portal.');
}

async function fetchPortalImsRowsViaPlaywright({
  captchaToken,
  captchaValue,
  gstin,
  username,
  password,
  returnPeriods,
  options = {},
}) {
  const normalizedGstin = normalizeGstin(gstin);
  if (!normalizedGstin) {
    throw makeError('INVALID_GSTIN', 'Invalid GSTIN for IMS fetch.');
  }
  const normalizedUser = String(username || '').trim();
  const normalizedPassword = String(password || '').trim();
  if (!normalizedUser || !normalizedPassword) {
    throw makeError('MISSING_CREDENTIALS', 'GST portal username/password is not configured for selected GSTIN.');
  }
  const normalizedCaptcha = String(captchaValue || '').trim();
  if (!normalizedCaptcha) {
    throw makeError('MISSING_CAPTCHA', 'Captcha is required for GST portal login.');
  }
  const periods = Array.from(
    new Set(
      (Array.isArray(returnPeriods) ? returnPeriods : [])
        .map((period) => String(period || '').trim())
        .filter((period) => /^\d{6}$/.test(period))
    )
  );

  const captchaSession = takeCaptchaSession(captchaToken);
  if (!captchaSession) {
    throw makeError('CAPTCHA_SESSION_EXPIRED', 'Captcha session expired. Please refresh captcha and retry.');
  }

  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const maxAttempts = toPositiveInt(options.maxAttempts) || DEFAULT_MAX_ATTEMPTS;
  const headless = parseBoolean(options.headless, parseBoolean(process.env.GST_PORTAL_PLAYWRIGHT_HEADLESS, true));
  const preferApiContext = parseBoolean(
    options.preferApiContext,
    parseBoolean(process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST, false)
  );
  const downloadMode = normalizeImsOfflineDownloadMode(options.downloadMode);
  pushImsPortalDebugLog('ims_fetch_start', {
    gstin: normalizedGstin,
    periodCount: periods.length,
    periods: periods.slice(0, 24),
    timeoutMs,
    maxAttempts,
    preferApiContext,
    headless,
    downloadMode,
  });

  const runBrowserFlow = async () => {
    let lastError = null;
    const hasLiveCaptchaSession = Boolean(captchaSession?.browser && captchaSession?.context && captchaSession?.page);
    const browserMaxAttempts = hasLiveCaptchaSession ? 1 : maxAttempts;
    for (let attempt = 1; attempt <= browserMaxAttempts; attempt += 1) {
      let browser = null;
      let context = null;
      let page = null;
      let usingLiveCaptchaSession = false;
      try {
        pushImsPortalDebugLog('ims_browser_attempt_start', {
          attempt,
          maxAttempts: browserMaxAttempts,
          gstin: normalizedGstin,
          periodCount: periods.length,
          liveCaptchaSession: hasLiveCaptchaSession,
        });
        const playwright = await getPlaywrightModule();
        if (hasLiveCaptchaSession && attempt === 1) {
          browser = captchaSession.browser;
          context = captchaSession.context;
          page = captchaSession.page;
          usingLiveCaptchaSession = true;
          if (!page || page.isClosed?.()) {
            throw makeError('CAPTCHA_SESSION_EXPIRED', 'Captcha browser session expired. Please refresh captcha and retry.');
          }
        } else {
          browser = await launchBrowser(playwright, headless);
          context = await browser.newContext({
            userAgent: DEFAULT_USER_AGENT,
            viewport: { width: 1366, height: 768 },
            locale: 'en-IN',
            timezoneId: 'Asia/Kolkata',
            storageState: captchaSession.storageState,
          });
          await applyAntiDetection(context);
          page = await context.newPage();
        }
        page.setDefaultTimeout(timeoutMs);
        const discoveredImsBases = new Set();
        page.on('response', (response) => {
          try {
            const detectedBase = normalizeImsBasePathFromUrl(response?.url?.() || '');
            if (detectedBase) discoveredImsBases.add(detectedBase);
          } catch (_error) {
            // best-effort discovery
          }
        });
        if (usingLiveCaptchaSession) {
          await submitLoginFormInBrowser(page, context, {
            username: normalizedUser,
            password: normalizedPassword,
            captcha: normalizedCaptcha,
            gstin: normalizedGstin,
            attempt,
            timeoutMs,
          });
        } else {
          try {
            await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
          } catch (error) {
            throw makeError('PLAYWRIGHT_NAVIGATION_FAILED', `Failed to open GST login page (${String(error?.message || error)})`);
          }
          await page.waitForTimeout(250);
          pushImsPortalDebugLog('ims_browser_login_page_ready', {
            attempt,
            gstin: normalizedGstin,
            url: page.url(),
          });
          await page
            .waitForFunction(() => Boolean(window?.ca?.rm?.Client), null, { timeout: Math.min(timeoutMs, 5000) })
            .catch(() => {});

          const loginPayload = await buildBrowserLoginPayload(page, {
            username: normalizedUser,
            password: normalizedPassword,
            captcha: normalizedCaptcha,
            type: 'username',
          });
          pushImsPortalDebugLog('ims_browser_login_payload', {
            attempt,
            gstin: normalizedGstin,
            hasMfp: Boolean(loginPayload?.mFP),
            hasDeviceId: Boolean(loginPayload?.deviceID),
          });

          const loginResult = await runPortalRequest(page, {
            method: 'POST',
            url: AUTH_ENDPOINT,
            payload: loginPayload,
          });
          pushImsPortalDebugLog('ims_browser_login_response', {
            attempt,
            gstin: normalizedGstin,
            status: Number(loginResult?.status || 0),
            sample: String(loginResult?.text || '').slice(0, 180),
          });
          parseLoginResult(loginResult);
        }

        const servicesSession = await bootstrapAuthenticatedServicesSession(page, context, timeoutMs, normalizedGstin);
        pushImsPortalDebugLog('ims_services_session_ready', {
          attempt,
          gstin: normalizedGstin,
          url: servicesSession.url,
          discoveredBaseCount: discoveredImsBases.size,
        });
        // Bridge from services.gst.gov.in session to return.gst.gov.in session.
        // Direct navigation to return.gst.gov.in is rejected without this handoff.
        page = await bridgeToReturnsPortal(page, context, timeoutMs, normalizedGstin);
        pushImsPortalDebugLog('ims_returns_session_ready', {
          attempt,
          gstin: normalizedGstin,
          url: page.url(),
        });
        const offlineResult = await fetchImsRowsViaOfflineDownload(page, timeoutMs, normalizedGstin, periods, {
          downloadMode,
        });
        const allRows = offlineResult.rows || [];
        pushImsPortalDebugLog('ims_browser_attempt_ok', {
          attempt,
          gstin: normalizedGstin,
          basePath: offlineResult.basePath,
          filename: offlineResult.filename || null,
          downloadMode: offlineResult.downloadMode || downloadMode,
          downloadSource: offlineResult.downloadSource || null,
          generatedAtText: offlineResult.generatedAtText || null,
          rows: allRows.length,
        });

        return {
          rows: allRows,
          basePath: offlineResult.basePath,
          filename: offlineResult.filename || null,
          downloadMode: offlineResult.downloadMode || downloadMode,
          downloadSource: offlineResult.downloadSource || null,
          generatedAtText: offlineResult.generatedAtText || null,
          availableFileText: offlineResult.availableFileText || null,
          downloadFile: offlineResult.downloadFile || null,
          attemptsUsed: attempt,
        };
      } catch (error) {
        pushImsPortalDebugLog('ims_browser_attempt_error', {
          attempt,
          gstin: normalizedGstin,
          code: String(error?.code || ''),
          message: String(error?.message || error),
          diagnostics: error?.portalDetails?.diagnostics || null,
        });
        lastError = error;
        if (!isRetryableError(error) || attempt >= browserMaxAttempts) {
          throw error;
        }
        const delayMs = Math.min(2000, 600 * attempt);
        await sleep(delayMs);
      } finally {
        await context?.close?.().catch(() => {});
        await browser?.close?.().catch(() => {});
        if (usingLiveCaptchaSession) {
          captchaSession.disposed = true;
        }
      }
    }

    throw lastError || makeError('GST_PORTAL_IMS_FETCH_FAILED', 'Failed to fetch IMS from GST portal.');
  };

  const runApiFlow = () =>
    fetchPortalImsRowsViaApiContext({
      captchaSession,
      normalizedGstin,
      normalizedUser,
      normalizedPassword,
      normalizedCaptcha,
      periods,
      timeoutMs,
      maxAttempts,
    });

  if (preferApiContext && periods.length > 0) {
    try {
      pushImsPortalDebugLog('ims_fetch_route', { route: 'api-first', gstin: normalizedGstin });
      return await runApiFlow();
    } catch (_apiError) {
      pushImsPortalDebugLog('ims_fetch_fallback', { from: 'api', to: 'browser', gstin: normalizedGstin });
      return runBrowserFlow();
    }
  }

  try {
    pushImsPortalDebugLog('ims_fetch_route', { route: 'browser-first', gstin: normalizedGstin });
    return await runBrowserFlow();
  } catch (browserError) {
    const detail = String(browserError?.message || '').toLowerCase();
    const shouldFallbackToApi =
      browserError?.code === 'PLAYWRIGHT_NAVIGATION_FAILED' ||
      browserError?.code === 'PLAYWRIGHT_LAUNCH_FAILED' ||
      detail.includes('err_network_access_denied') ||
      detail.includes('err_name_not_resolved');
    if (!shouldFallbackToApi || periods.length === 0) {
      throw browserError;
    }
    pushImsPortalDebugLog('ims_fetch_fallback', { from: 'browser', to: 'api', gstin: normalizedGstin });
    return runApiFlow();
  }
}

function buildGstPortalImsErrorMessage(error, options = {}) {
  const maxAttempts = toPositiveInt(options.maxAttempts) || DEFAULT_MAX_ATTEMPTS;
  const code = String(error?.code || '').trim().toUpperCase();
  const detail = String(error?.message || '').trim();
  const detailLower = detail.toLowerCase();

  if (code === 'PLAYWRIGHT_NOT_INSTALLED') {
    return 'Playwright is not installed on backend server. Run npm install in GST backend and retry.';
  }
  if (code === 'PLAYWRIGHT_LAUNCH_FAILED') {
    return 'GST portal browser launch failed. Verify Chrome/Edge availability on backend host and retry.';
  }
  if (code === 'PLAYWRIGHT_NAVIGATION_FAILED') {
    if (detailLower.includes('err_network_access_denied') || detailLower.includes('access denied')) {
      return 'GST portal was blocked for Playwright browser traffic. Allow browser outbound HTTPS to services.gst.gov.in:443 and retry.';
    }
    if (detailLower.includes('err_name_not_resolved') || detailLower.includes('enotfound')) {
      return 'GST portal DNS lookup failed for Playwright browser. Verify backend DNS for services.gst.gov.in and retry.';
    }
    if (detailLower.includes('timed out') || detailLower.includes('timeout')) {
      return `GST portal did not respond in time for browser login. Auto-retry attempted ${maxAttempts} time(s); please retry once.`;
    }
    return 'Unable to open GST portal login page in Playwright. Verify backend internet access and retry.';
  }
  if (code === 'LOGIN_PAGE_NOT_READY') {
    return 'GST portal login form did not load correctly in Playwright. Click Load GST Captcha again and retry.';
  }
  if (code === 'LOGIN_FAILED') {
    return 'GST portal login did not complete. Verify captcha/credentials and retry with a fresh captcha.';
  }
  if (code === 'CAPTCHA_FETCH_FAILED') {
    if (detailLower.includes('non-image content')) {
      return 'GST portal captcha response was not an image (portal block/challenge). Retry once after opening GST portal in a normal browser.';
    }
    return 'GST captcha could not be loaded from portal. Please retry once.';
  }
  if (code === 'CAPTCHA_SESSION_EXPIRED') {
    return 'Captcha expired. Please refresh captcha and retry.';
  }
  if (code === 'MISSING_CREDENTIALS') {
    return 'GST portal username/password not configured for selected GSTIN. Update GSTIN credentials and retry.';
  }
  if (code === 'MISSING_PERIODS') {
    return 'No return period data found in selected FY and filters for IMS fetch.';
  }
  if (code === 'INVALID_CAPTCHA') {
    return 'Invalid GST portal captcha. Please refresh captcha and retry.';
  }
  if (code === 'INVALID_CREDENTIALS') {
    return 'Invalid GST portal username/password for selected GSTIN.';
  }
  if (code === 'OTP_REQUIRED') {
    return 'GST portal requested OTP verification. Please login manually in portal once and retry later.';
  }
  if (code === 'SERVICES_SESSION_UNAVAILABLE') {
    const diagnostics = Array.isArray(error?.portalDetails?.diagnostics) ? error.portalDetails.diagnostics : [];
    const diag = diagnostics
      .slice(0, 3)
      .map((entry) => `${entry.url}:${entry.status || 0}`)
      .join(', ');
    return diag
      ? `GST login succeeded, but GST Services portal did not open an authenticated session. Probe result: ${diag}.`
      : 'GST login succeeded, but GST Services portal did not open an authenticated session.';
  }
  if (code === 'RETURNS_SESSION_UNAVAILABLE') {
    const diagnostics = Array.isArray(error?.portalDetails?.diagnostics) ? error.portalDetails.diagnostics : [];
    const diag = diagnostics
      .slice(0, 3)
      .map((entry) => `${entry.url}:${entry.status || 0}`)
      .join(', ');
    return diag
      ? `GST login succeeded, but GST Returns portal did not open an authenticated session. Probe result: ${diag}.`
      : 'GST login succeeded, but GST Returns portal did not open an authenticated session.';
  }
  if (code === 'IMS_OFFLINE_GENERATION_PENDING') {
    return 'GST portal accepted IMS JSON generation. Please retry Fetch IMS after a few minutes; the portal will then provide the ZIP download.';
  }
  if (code === 'IMS_OFFLINE_DOWNLOAD_UNAVAILABLE') {
    return 'GST IMS offline page opened, but no JSON download link was available. Retry after a few minutes.';
  }
  if (code === 'IMS_OFFLINE_DOWNLOAD_EMPTY' || code === 'IMS_OFFLINE_JSON_NOT_FOUND') {
    return 'GST IMS ZIP download completed, but no usable JSON file was found inside it.';
  }
  if (code === 'IMS_ENDPOINT_UNAVAILABLE') {
    const diagnostics = Array.isArray(error?.portalDetails?.diagnostics) ? error.portalDetails.diagnostics : [];
    if (diagnostics.length > 0) {
      const authDeniedOnly = diagnostics.every((entry) => Number(entry?.status || 0) === 401 || Number(entry?.status || 0) === 403);
      if (authDeniedOnly) {
        return 'IMS API was denied by GST portal for this authenticated session (HTTP 401/403). Retry captcha once; if it persists, verify IMS access for this GSTIN on portal and retry.';
      }
      const diag = diagnostics
        .slice(0, 3)
        .map((entry) => `${entry.basePath}:${entry.status || 0}`)
        .join(', ');
      return `GST portal IMS endpoint was not available in authenticated session. Probe result: ${diag}. Please retry.`;
    }
    return 'GST portal IMS endpoint was not available in authenticated session. Please retry.';
  }
  if (code === 'IMS_PUSH_NO_TARGETS') {
    return 'No accepted/rejected/pending local IMS changes are available to push to GST portal.';
  }
  if (code === 'IMS_PUSH_DASHBOARD_UNAVAILABLE') {
    return 'GST IMS dashboard could not be opened after login. Please retry from the browser method.';
  }
  if (code === 'IMS_PUSH_ACTION_BUTTON_NOT_FOUND') {
    return 'GST IMS row was found, but the portal action button could not be selected. Check whether this action is allowed for the selected invoice.';
  }
  if (code === 'REQUEST_REJECTED') {
    return 'GST portal request was rejected. Please retry after 1-2 minutes.';
  }
  if (
    code === 'ECONNRESET' ||
    code === 'ECONNABORTED' ||
    code === 'ETIMEDOUT' ||
    detail.toLowerCase().includes('timed out')
  ) {
    return `GST portal connection issue. Auto-retry attempted ${maxAttempts} time(s); please retry once.`;
  }
  if (detail) {
    return `GST portal IMS operation failed: ${detail}`;
  }
  return 'Failed to complete GST portal IMS operation.';
}

async function fetchImsInteractiveBrowser({
  gstin,
  username,
  password,
  returnPeriods,
  options = {},
}) {
  const normalizedGstin = normalizeGstin(gstin);
  if (!normalizedGstin) throw makeError('INVALID_GSTIN', 'Invalid GSTIN for IMS fetch.');
  const normalizedUser = String(username || '').trim();
  const normalizedPassword = String(password || '').trim();
  if (!normalizedUser || !normalizedPassword) {
    throw makeError('MISSING_CREDENTIALS', 'GST portal username/password is not configured for selected GSTIN.');
  }
  const periods = Array.from(
    new Set(
      (Array.isArray(returnPeriods) ? returnPeriods : [])
        .map((p) => String(p || '').trim())
        .filter((p) => /^\d{6}$/.test(p))
    )
  );
  // Empty periods means "no period filter — download all available IMS data"

  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const userLoginWaitMs = toPositiveInt(options.userLoginWaitMs) || 240000;
  const downloadMode = normalizeImsOfflineDownloadMode(options.downloadMode);

  pushImsPortalDebugLog('ims_interactive_start', {
    gstin: normalizedGstin,
    periodCount: periods.length,
    periods: periods.slice(0, 24),
    timeoutMs,
    userLoginWaitMs,
    downloadMode,
  });

  let browser = null;
  let context = null;
  let page = null;
  try {
    const playwright = await getPlaywrightModule();
    browser = await launchBrowser(playwright, false);
    context = await browser.newContext({
      userAgent: DEFAULT_USER_AGENT,
      viewport: { width: 1366, height: 768 },
      locale: 'en-IN',
      timezoneId: 'Asia/Kolkata',
    });
    await applyAntiDetection(context);
    page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    page.on('response', (response) => {
      try {
        const detectedBase = normalizeImsBasePathFromUrl(response?.url?.() || '');
        if (detectedBase) pushImsPortalDebugLog('ims_interactive_base_discovered', { gstin: normalizedGstin, base: detectedBase });
      } catch (_) {}
    });

    try {
      await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    } catch (error) {
      throw makeError('PLAYWRIGHT_NAVIGATION_FAILED', `Failed to open GST login page (${String(error?.message || error)})`);
    }
    await page.waitForTimeout(500);

    try {
      await page.waitForSelector('#username', { state: 'visible', timeout: Math.min(timeoutMs, 20000) });
      await page.fill('#username', normalizedUser);
      await page.fill('#user_pass', normalizedPassword);
      pushImsPortalDebugLog('ims_interactive_autofill_ok', { gstin: normalizedGstin });
    } catch (error) {
      pushImsPortalDebugLog('ims_interactive_autofill_warn', {
        gstin: normalizedGstin,
        message: String(error?.message || error),
      });
    }

    pushImsPortalDebugLog('ims_interactive_awaiting_login', {
      gstin: normalizedGstin,
      hint: 'User must enter captcha and click login in the browser window',
    });

    const loginOriginPrefix = `${GST_ORIGIN.toLowerCase()}/services/auth/`;
    await page
      .waitForFunction(
        (prefix) => {
          const href = String(window.location.href || '').toLowerCase();
          return href.startsWith(prefix) && !href.includes('/login') && !href.includes('/error/');
        },
        loginOriginPrefix,
        { timeout: userLoginWaitMs }
      )
      .catch(async (err) => {
        const currentUrl = page?.url?.() || '';
        if (String(currentUrl).toLowerCase().includes('/otpforauth')) {
          pushImsPortalDebugLog('ims_interactive_otp_detected', { gstin: normalizedGstin, url: currentUrl });
          await page
            .waitForFunction(
              (prefix) => {
                const href = String(window.location.href || '').toLowerCase();
                return href.startsWith(prefix) && !href.includes('/login') && !href.includes('/error/');
              },
              loginOriginPrefix,
              { timeout: Math.min(userLoginWaitMs, 120000) }
            )
            .catch(() => {
              throw makeError('LOGIN_FAILED', 'Timed out waiting for OTP/RBA verification to complete in browser window.');
            });
          return;
        }
        throw makeError('LOGIN_FAILED', `Timed out waiting for GST login to complete in browser window (${String(err?.message || err)})`);
      });

    pushImsPortalDebugLog('ims_interactive_login_detected', { gstin: normalizedGstin, url: page.url() });
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
    await page.waitForTimeout(500);

    const servicesSession = await bootstrapAuthenticatedServicesSession(page, context, timeoutMs, normalizedGstin);
    pushImsPortalDebugLog('ims_services_session_ready', { gstin: normalizedGstin, url: servicesSession.url });

    page = await bridgeToReturnsPortal(page, context, timeoutMs, normalizedGstin);
    pushImsPortalDebugLog('ims_returns_session_ready', { gstin: normalizedGstin, url: page.url() });

    const offlineResult = await fetchImsRowsViaOfflineDownload(page, timeoutMs, normalizedGstin, periods, {
      downloadMode,
    });
    const allRows = offlineResult.rows || [];
    pushImsPortalDebugLog('ims_interactive_download_ok', {
      gstin: normalizedGstin,
      rows: allRows.length,
      filename: offlineResult.filename || null,
      downloadMode: offlineResult.downloadMode || downloadMode,
      downloadSource: offlineResult.downloadSource || null,
      generatedAtText: offlineResult.generatedAtText || null,
    });

    return {
      rows: allRows,
      basePath: offlineResult.basePath,
      filename: offlineResult.filename || null,
      downloadMode: offlineResult.downloadMode || downloadMode,
      downloadSource: offlineResult.downloadSource || null,
      generatedAtText: offlineResult.generatedAtText || null,
      availableFileText: offlineResult.availableFileText || null,
      downloadFile: offlineResult.downloadFile || null,
      attemptsUsed: 1,
    };
  } finally {
    await context?.close?.().catch(() => {});
    await browser?.close?.().catch(() => {});
  }
}

function normalizePortalPushAction(value) {
  const compact = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (compact === 'A' || compact === 'ACCEPT' || compact === 'ACCEPTED') return 'ACCEPTED';
  if (compact === 'R' || compact === 'REJECT' || compact === 'REJECTED') return 'REJECTED';
  if (compact === 'P' || compact === 'PENDING') return 'PENDING';
  return null;
}

function portalPushActionConfig(actionStatus) {
  const normalized = normalizePortalPushAction(actionStatus);
  if (normalized === 'ACCEPTED') {
    return { status: normalized, short: 'A', labels: ['Accept', 'Accepted', 'A'] };
  }
  if (normalized === 'REJECTED') {
    return { status: normalized, short: 'R', labels: ['Reject', 'Rejected', 'R'] };
  }
  if (normalized === 'PENDING') {
    return { status: normalized, short: 'P', labels: ['Pending', 'P'] };
  }
  return null;
}

function buildPortalPushSearchTerms(target) {
  const terms = [];
  for (const value of [
    target?.invoiceNumber,
    target?.noteNumber,
    target?.boeNumber,
    target?.supplierGstin,
    target?.returnPeriod,
  ]) {
    const text = normalizeWhitespace(value);
    if (text && !terms.includes(text)) terms.push(text);
  }
  return terms;
}

function buildPortalPushTargetForLog(target) {
  return {
    id: target?.id || null,
    actionStatus: target?.actionStatus || null,
    documentType: target?.documentType || null,
    returnPeriod: target?.returnPeriod || null,
    supplierGstin: target?.supplierGstin || null,
    invoiceNumber: target?.invoiceNumber || null,
    noteNumber: target?.noteNumber || null,
    boeNumber: target?.boeNumber || null,
    invoiceDate: target?.invoiceDate || null,
  };
}

async function ensureImsDashboardForPush(page, timeoutMs, gstin) {
  const currentUrl = String(page.url() || '').toLowerCase();
  if (currentUrl.includes('/imsweb/auth/') && !currentUrl.includes('/imsweb/auth/imsdashboard')) {
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
    await page.waitForTimeout(800);
    const sample = await getPageBodySample(page, 2400, 500);
    pushImsPortalDebugLog('ims_push_detail_current_probe', {
      gstin,
      currentUrl: page.url(),
      sample: String(sample || '').slice(0, 240),
    });
    if (!responseLooksRejected(sample) && !responseLooksSessionExpired(sample)) return;
  }
  if (currentUrl.includes('/imsweb/auth/inwardsupplies')) {
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
    await page.waitForTimeout(800);
    const sample = await getPageBodySample(page, 2400, 500);
    pushImsPortalDebugLog('ims_push_inward_current_probe', {
      gstin,
      currentUrl: page.url(),
      sample: String(sample || '').slice(0, 240),
    });
    if (!responseLooksRejected(sample) && !responseLooksSessionExpired(sample)) return;
  }
  if (currentUrl.includes('/imsweb/auth/imsdashboard')) {
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
    await page.waitForTimeout(1500);
    const sample = await getPageBodySample(page, 2400, 500);
    pushImsPortalDebugLog('ims_push_dashboard_current_probe', {
      gstin,
      currentUrl: page.url(),
      sample: String(sample || '').slice(0, 240),
    });
    if (!responseLooksRejected(sample) && !responseLooksSessionExpired(sample)) return;
  }
  for (const url of IMS_PAGE_CANDIDATES) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 15000) });
      await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
      await page.waitForTimeout(700);
      const sample = await getPageBodySample(page, 2000, 500);
      pushImsPortalDebugLog('ims_push_dashboard_probe', {
        gstin,
        url,
        currentUrl: page.url(),
        sample: String(sample || '').slice(0, 160),
      });
      if (
        String(page.url() || '').toLowerCase().includes('/imsweb/auth/') &&
        !responseLooksRejected(sample) &&
        !responseLooksSessionExpired(sample)
      ) {
        return;
      }
    } catch (error) {
      pushImsPortalDebugLog('ims_push_dashboard_probe_error', {
        gstin,
        url,
        message: String(error?.message || error).slice(0, 180),
      });
    }
  }
  throw makeError('IMS_PUSH_DASHBOARD_UNAVAILABLE', 'GST IMS dashboard could not be opened for portal push.');
}

function portalPushSourceStatusLabel(value) {
  const normalized = normalizePortalPushAction(value);
  if (normalized === 'ACCEPTED') return 'Accepted';
  if (normalized === 'REJECTED') return 'Rejected';
  if (normalized === 'PENDING') return 'Pending';
  const compact = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (compact === 'DEEMEDACCEPTED') return 'Deemed Accepted';
  return 'No Action';
}

function portalPushBucketKey(target) {
  const docType = normalizeDocTypeToken(target?.documentType) || String(target?.documentType || '').trim().toUpperCase() || 'UNKNOWN';
  const sourceStatus = portalPushSourceStatusLabel(target?.sourceStatus);
  return `${docType}|${sourceStatus}`;
}

function groupPortalPushTargets(targets) {
  const grouped = new Map();
  for (const target of Array.isArray(targets) ? targets : []) {
    const key = portalPushBucketKey(target);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(target);
  }
  return Array.from(grouped.values());
}

function portalPushDocHeadingNeedles(documentType) {
  const docType = normalizeDocTypeToken(documentType) || String(documentType || '').trim().toUpperCase();
  if (docType === 'B2B') return ['B2B - Invoices', 'B2B Invoices', 'B2B'];
  if (docType === 'B2BA') return ['B2B - Invoices (Amendments)', 'B2B Invoices Amendments', 'B2BA'];
  if (docType === 'CDNR') return ['B2B - Credit Notes', 'Credit Notes', 'CDNR'];
  if (docType === 'CDNRA') return ['B2B - Credit Notes (Amendments)', 'Credit Notes Amendments', 'CDNRA'];
  if (docType === 'DNR') return ['B2B - Debit Notes', 'Debit Notes', 'DNR'];
  if (docType === 'DNRA') return ['B2B - Debit Notes (Amendments)', 'Debit Notes Amendments', 'DNRA'];
  if (docType === 'ECO') return ['Eco [9(5)] Invoices', 'ECO Invoices', 'ECO'];
  if (docType === 'ECOA') return ['Eco [9(5)] Invoices (Amendments)', 'ECO Invoices Amendments', 'ECOA'];
  if (docType === 'ISD') return ['ISD'];
  if (docType === 'ISDA') return ['ISDA', 'ISD Amendments'];
  if (docType === 'IMPG') return ['Import of Goods', 'IMPG'];
  if (docType === 'IMPGA') return ['Import of Goods Amendments', 'IMPGA'];
  if (docType === 'IMPGSEZ') return ['Import of Goods from SEZ', 'IMPGSEZ'];
  if (docType === 'IMPGSEZA') return ['Import of Goods from SEZ Amendments', 'IMPGSEZA'];
  if (docType === 'B2B-ITCR') return ['B2B ITC Reversal', 'B2B-ITCR'];
  if (docType === 'B2BA-ITCR') return ['B2BA ITC Reversal', 'B2BA-ITCR'];
  return [docType].filter(Boolean);
}

async function hasImsDetailGridForPush(page) {
  return page.evaluate(() => {
    const text = String(document.body?.innerText || document.body?.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const hasSearch = Array.from(document.querySelectorAll('input, textarea')).some((node) => {
      const value = `${node.getAttribute('type') || ''} ${node.getAttribute('placeholder') || ''} ${node.getAttribute('aria-label') || ''} ${node.getAttribute('name') || ''} ${node.getAttribute('id') || ''}`.toLowerCase();
      return value.includes('search') || value.includes('filter');
    });
    return (
      hasSearch ||
      (text.includes('records per page') && text.includes('invoice number')) ||
      (text.includes('download excel') && text.includes('save') && text.includes('invoice'))
    );
  }).catch(() => false);
}

async function openImsInwardSuppliesForPush(page, timeoutMs, gstin) {
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
  await page.waitForTimeout(700);
  const hasSummary = await page.evaluate(() => {
    const text = String(document.body?.innerText || document.body?.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return (
      text.includes('inward supplies') &&
      text.includes('no action') &&
      text.includes('accepted') &&
      (text.includes('b2b') || text.includes('all other itc') || text.includes('import of goods'))
    );
  }).catch(() => false);
  if (hasSummary) return true;

  const marker = `edoxImsPushInward${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const exposed = await page.evaluate((markerValue) => {
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const actionSelector = 'a, button, [role="button"], [ng-click], [data-ng-click], [onclick], input[type="button"], input[type="submit"]';
    const candidates = Array.from(document.querySelectorAll(`${actionSelector}, div, span`));
    const found = candidates.find((node) => {
      const text = normalize(node.innerText || node.textContent || node.getAttribute?.('title') || node.getAttribute?.('aria-label') || '');
      const href = normalize(node.getAttribute?.('href') || node.href || '');
      const haystack = `${text} ${href}`.toLowerCase();
      if (!haystack.includes('inward')) return false;
      if (haystack.includes('offline') || haystack.includes('download') || haystack.includes('upload')) return false;
      return haystack.includes('suppl') || haystack.includes('supply') || haystack.includes('inward');
    });
    if (!found) return null;
    const clickable = found.closest(actionSelector) || found.querySelector?.(actionSelector) || found;
    clickable.setAttribute('data-edox-ims-push-inward', markerValue);
    if (clickable.style) {
      clickable.style.setProperty('display', 'inline-block', 'important');
      clickable.style.setProperty('visibility', 'visible', 'important');
      clickable.style.setProperty('opacity', '1', 'important');
      clickable.style.setProperty('pointer-events', 'auto', 'important');
    }
    return {
      text: normalize(clickable.innerText || clickable.textContent || found.innerText || found.textContent || ''),
      href: normalize(clickable.getAttribute?.('href') || clickable.href || ''),
    };
  }, marker).catch(() => null);

  if (!exposed) {
    const sample = await getPageBodySample(page, 2400, 500);
    pushImsPortalDebugLog('ims_push_inward_link_not_found', {
      gstin,
      currentUrl: page.url(),
      sample: String(sample || '').slice(0, 300),
    });
    return false;
  }

  const beforeUrl = page.url();
  const locator = page.locator(`[data-edox-ims-push-inward="${marker}"]`).first();
  await locator.click({ timeout: Math.min(timeoutMs, 10000) }).catch(async () => {
    await page.evaluate((markerValue) => {
      const node = document.querySelector(`[data-edox-ims-push-inward="${markerValue}"]`);
      if (node) node.click();
    }, marker);
  });
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
  await page.waitForTimeout(1600);
  const sample = await getPageBodySample(page, 2400, 500);
  pushImsPortalDebugLog('ims_push_inward_clicked', {
    gstin,
    beforeUrl,
    currentUrl: page.url(),
    text: exposed.text || '',
    href: exposed.href || '',
    sample: String(sample || '').slice(0, 220),
  });
  return true;
}

async function clickImsSummaryBucketForPush(page, target, timeoutMs, gstin) {
  const docNeedles = portalPushDocHeadingNeedles(target?.documentType);
  const statusLabel = portalPushSourceStatusLabel(target?.sourceStatus);
  const marker = `edoxImsPushBucket${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const exposed = await page.evaluate(
    ({ marker: markerValue, docNeedles: rawDocNeedles, statusLabel: rawStatusLabel }) => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const compact = (value) => normalize(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const docNeedles = (Array.isArray(rawDocNeedles) ? rawDocNeedles : []).map(compact).filter(Boolean);
      const statusNeedle = compact(rawStatusLabel || 'No Action');
      const actionSelector = 'a, button, [role="button"], [ng-click], [data-ng-click], [onclick], input[type="button"], input[type="submit"]';
      const clickTargetFor = (node) =>
        node?.querySelector?.(actionSelector) ||
        node?.closest?.(actionSelector) ||
        node;
      const tables = Array.from(document.querySelectorAll('table'));
      for (const table of tables) {
        const headerNodes = Array.from(table.querySelectorAll('th, td')).filter((cell) => compact(cell.textContent) === statusNeedle);
        const header = headerNodes[0] || null;
        const rows = Array.from(table.querySelectorAll('tr'));
        const row = rows.find((candidate) => {
          const text = compact(candidate.innerText || candidate.textContent || '');
          if (!text || text.includes('NOACTIONACCEPTEDREJECTEDPENDING')) return false;
          return docNeedles.some((needle) => text.includes(needle));
        });
        if (!row) continue;
        const cells = Array.from(row.querySelectorAll('td, th'));
        if (cells.length === 0) continue;

        let cell = null;
        if (header) {
          const headerRect = header.getBoundingClientRect();
          const headerCenter = headerRect.left + headerRect.width / 2;
          cell = cells
            .map((item) => {
              const rect = item.getBoundingClientRect();
              return { item, distance: Math.abs(rect.left + rect.width / 2 - headerCenter) };
            })
            .sort((a, b) => a.distance - b.distance)[0]?.item || null;
        }
        if (!cell) {
          cell = cells.find((item) => compact(item.textContent) === statusNeedle) || cells[cells.length - 4] || null;
        }
        const clickable = clickTargetFor(cell);
        if (!clickable) continue;
        clickable.setAttribute('data-edox-ims-push-bucket', markerValue);
        if (clickable.style) {
          clickable.style.setProperty('display', 'inline-block', 'important');
          clickable.style.setProperty('visibility', 'visible', 'important');
          clickable.style.setProperty('opacity', '1', 'important');
          clickable.style.setProperty('pointer-events', 'auto', 'important');
        }
        return {
          rowText: normalize(row.innerText || row.textContent || '').slice(0, 260),
          cellText: normalize(cell?.innerText || cell?.textContent || '').slice(0, 80),
        };
      }
      return null;
    },
    { marker, docNeedles, statusLabel }
  ).catch(() => null);

  if (!exposed) {
    pushImsPortalDebugLog('ims_push_summary_bucket_not_found', {
      gstin,
      target: buildPortalPushTargetForLog(target),
      sourceStatus: target?.sourceStatus || null,
      statusLabel,
    });
    return false;
  }

  const beforeUrl = page.url();
  const locator = page.locator(`[data-edox-ims-push-bucket="${marker}"]`).first();
  await locator.click({ timeout: Math.min(timeoutMs, 10000) }).catch(async () => {
    await page.evaluate((markerValue) => {
      const node = document.querySelector(`[data-edox-ims-push-bucket="${markerValue}"]`);
      if (node) node.click();
    }, marker);
  });
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
  await page.waitForTimeout(2200);
  const sample = await getPageBodySample(page, 2400, 500);
  const detailGridReady = await hasImsDetailGridForPush(page);
  pushImsPortalDebugLog('ims_push_summary_bucket_clicked', {
    gstin,
    documentType: target?.documentType || null,
    sourceStatus: target?.sourceStatus || null,
    statusLabel,
    beforeUrl,
    currentUrl: page.url(),
    rowText: exposed.rowText || '',
    cellText: exposed.cellText || '',
    detailGridReady,
    sample: String(sample || '').slice(0, 220),
  });
  return detailGridReady;
}

async function clickImsSectionForPush(page, target, timeoutMs, gstin) {
  await ensureImsDashboardForPush(page, timeoutMs, gstin);
  await openImsInwardSuppliesForPush(page, timeoutMs, gstin);
  if (await hasImsDetailGridForPush(page)) return true;
  const bucketClicked = await clickImsSummaryBucketForPush(page, target, timeoutMs, gstin);
  if (bucketClicked) return true;

  const docType = normalizeDocTypeToken(target?.documentType) || '';
  const needles = [
    docType,
    docType.replace(/-/g, ''),
    String(target?.documentType || '').trim(),
  ].filter(Boolean);
  const marker = `edoxImsPushSection${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const exposed = await page.evaluate(
    ({ marker: markerValue, needles: needleValues }) => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const compact = (value) => normalize(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const wanted = (Array.isArray(needleValues) ? needleValues : []).map(compact).filter(Boolean);
      if (wanted.length === 0) return null;
      const actionSelector = 'a, button, [role="button"], [ng-click], [data-ng-click], [onclick]';
      const candidates = Array.from(document.querySelectorAll(`${actionSelector}, td, th, div, span`));
      const found = candidates.find((node) => {
        const text = compact(node.textContent || node.getAttribute?.('title') || node.getAttribute?.('aria-label') || '');
        if (!text) return false;
        return wanted.some((needle) => text === needle || text.includes(needle));
      });
      if (!found) return null;
      const clickable = found.closest(actionSelector) || found.querySelector?.(actionSelector) || found;
      clickable.setAttribute('data-edox-ims-push-section', markerValue);
      if (clickable.style) {
        clickable.style.setProperty('display', 'inline-block', 'important');
        clickable.style.setProperty('visibility', 'visible', 'important');
        clickable.style.setProperty('opacity', '1', 'important');
        clickable.style.setProperty('pointer-events', 'auto', 'important');
      }
      return normalize(clickable.textContent || found.textContent || '');
    },
    { marker, needles }
  ).catch(() => null);
  if (!exposed) {
    pushImsPortalDebugLog('ims_push_section_not_found', { gstin, target: buildPortalPushTargetForLog(target) });
    return false;
  }
  const locator = page.locator(`[data-edox-ims-push-section="${marker}"]`).first();
  const beforeUrl = page.url();
  await locator.click({ timeout: Math.min(timeoutMs, 10000) }).catch(async () => {
    await page.evaluate((markerValue) => {
      const node = document.querySelector(`[data-edox-ims-push-section="${markerValue}"]`);
      if (node) node.click();
    }, marker);
  });
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 7000) }).catch(() => {});
  await page.waitForTimeout(1000);
  pushImsPortalDebugLog('ims_push_section_clicked', {
    gstin,
    documentType: target?.documentType || null,
    sectionText: String(exposed || '').slice(0, 100),
    beforeUrl,
    currentUrl: page.url(),
  });
  return true;
}

async function fillImsPortalSearch(page, searchTerm, timeoutMs, gstin) {
  const term = String(searchTerm || '').trim();
  if (!term) return false;
  const searchLocator = page
    .locator(
      [
        'input[type="search"]',
        'input[placeholder*="Search" i]',
        'input[aria-label*="Search" i]',
        'input[name*="search" i]',
        'input[id*="search" i]',
        'input[ng-model*="search" i]',
        'input[placeholder*="Filter" i]',
      ].join(', ')
    )
    .first();
  const count = await searchLocator.count().catch(() => 0);
  if (count === 0 || !(await searchLocator.isVisible({ timeout: 1200 }).catch(() => false))) {
    pushImsPortalDebugLog('ims_push_search_input_not_found', { gstin, term });
    return false;
  }
  await searchLocator.fill('', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
  await searchLocator.fill(term, { timeout: Math.min(timeoutMs, 5000) });
  await page.keyboard.press('Enter').catch(() => {});
  await page
    .locator('button, input[type="button"], input[type="submit"]')
    .filter({ hasText: /search|filter|apply/i })
    .first()
    .click({ timeout: 1500 })
    .catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
  await page.waitForTimeout(900);
  pushImsPortalDebugLog('ims_push_search_applied', { gstin, term, currentUrl: page.url() });
  return true;
}

async function markImsPortalRowForPush(page, target) {
  const marker = `edoxImsPushRow${Date.now()}${Math.floor(Math.random() * 100000)}`;
  return page.evaluate(
    ({ marker: markerValue, target: rawTarget }) => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const compact = (value) => normalize(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const target = rawTarget || {};
      const invoice = compact(target.invoiceNumber || target.noteNumber || target.boeNumber || '');
      const supplier = compact(target.supplierGstin || '');
      const invoiceDate = compact(target.invoiceDate || '');
      const returnPeriod = compact(target.returnPeriod || '');
      const rows = Array.from(document.querySelectorAll('tr, [role="row"], .ag-row, .ui-grid-row'));
      let best = null;
      let bestScore = -1;
      for (const row of rows) {
        const text = normalize(row.innerText || row.textContent || '');
        const rowCompact = compact(text);
        if (!rowCompact) continue;
        let score = 0;
        if (invoice && rowCompact.includes(invoice)) score += 8;
        if (supplier && rowCompact.includes(supplier)) score += 5;
        if (invoiceDate && rowCompact.includes(invoiceDate)) score += 2;
        if (returnPeriod && rowCompact.includes(returnPeriod)) score += 1;
        if (invoice && !rowCompact.includes(invoice)) continue;
        if (supplier && !rowCompact.includes(supplier) && score < 8) continue;
        if (score > bestScore) {
          best = row;
          bestScore = score;
        }
      }
      if (!best || bestScore < 8) {
        return { found: false, score: bestScore, marker: markerValue };
      }
      best.setAttribute('data-edox-ims-push-row', markerValue);
      if (best.scrollIntoView) best.scrollIntoView({ block: 'center', inline: 'nearest' });
      return {
        found: true,
        score: bestScore,
        marker: markerValue,
        text: normalize(best.innerText || best.textContent || '').slice(0, 500),
      };
    },
    { marker, target }
  );
}

async function readMarkedImsPortalRowStatus(page, marker) {
  const rowMarker = String(marker || '').trim();
  if (!rowMarker) return { found: false, status: null, action: null, sample: '' };
  return page
    .evaluate((markerValue) => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const statusFromAction = (value) => {
        const compact = String(value || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
        if (compact === 'A' || compact === 'ACCEPT' || compact === 'ACCEPTED') return 'ACCEPTED';
        if (compact === 'R' || compact === 'REJECT' || compact === 'REJECTED') return 'REJECTED';
        if (compact === 'P' || compact === 'PENDING') return 'PENDING';
        if (compact === 'N' || compact === 'NOACTION' || compact === 'NO') return 'NO_ACTION';
        return null;
      };
      const row = document.querySelector(`[data-edox-ims-push-row="${markerValue}"]`);
      if (!row) return { found: false, status: null, action: null, sample: '' };
      const win = row.ownerDocument?.defaultView || window;
      const isVisible = (node) => {
        if (!node) return false;
        const style = win.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && rect.width > 0 && rect.height > 0;
      };
      const angular = win.angular;
      const scope = angular?.element ? angular.element(row).scope?.() : null;
      const model = scope?.b2binv || {};
      const modelStatus = statusFromAction(model.action);
      if (modelStatus) {
        return {
          found: true,
          status: modelStatus,
          action: String(model.action || '').toUpperCase(),
          source: 'angular_model',
          sample: normalize(row.innerText || row.textContent || '').slice(0, 500),
        };
      }
      const buttons = Array.from(row.querySelectorAll('button, a, span, label, [role="button"], [ng-click], [data-ng-click]'));
      const filled = buttons
        .map((node) => {
          const text = normalize(node.innerText || node.textContent || node.value || node.getAttribute?.('aria-label') || node.getAttribute?.('title') || '').toUpperCase();
          const className = String(node.getAttribute?.('class') || '');
          const status = statusFromAction(text);
          const selected = /filled-btns|active|selected|checked/i.test(className);
          return status && selected && isVisible(node) ? { status, text, className } : null;
        })
        .filter(Boolean)[0] || null;
      if (filled?.status) {
        return {
          found: true,
          status: filled.status,
          action: filled.text,
          source: 'selected_button',
          sample: normalize(row.innerText || row.textContent || '').slice(0, 500),
        };
      }
      return {
        found: true,
        status: null,
        action: null,
        source: 'row_found_no_status',
        sample: normalize(row.innerText || row.textContent || '').slice(0, 500),
      };
    }, rowMarker)
    .catch(() => ({ found: false, status: null, action: null, sample: '' }));
}

async function findVisibleImsPortalTargetStatus(page, target, timeoutMs, gstin) {
  const terms = buildPortalPushSearchTerms(target).slice(0, 3);
  for (const term of terms) {
    await fillImsPortalSearch(page, term, timeoutMs, gstin);
    const rowMatch = await markImsPortalRowForPush(page, target).catch(() => null);
    if (!rowMatch?.found) {
      continue;
    }
    const rowStatus = await readMarkedImsPortalRowStatus(page, rowMatch.marker);
    return {
      found: true,
      term,
      score: rowMatch.score ?? null,
      status: rowStatus.status || null,
      source: rowStatus.source || null,
      sample: String(rowStatus.sample || rowMatch.text || '').slice(0, 500),
    };
  }
  return { found: false, status: null, sample: '' };
}

async function openImsPortalBucketForStatus(page, target, actionStatus, timeoutMs, gstin) {
  const wantedStatus = normalizePortalPushAction(actionStatus);
  if (!wantedStatus) return false;
  await page.goto(IMS_PAGE_CANDIDATES[0], { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 15000) }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
  await page.waitForTimeout(1200);
  await openImsInwardSuppliesForPush(page, timeoutMs, gstin);
  const opened = await clickImsSummaryBucketForPush(
    page,
    {
      ...target,
      sourceStatus: wantedStatus,
    },
    timeoutMs,
    gstin
  );
  if (opened) return true;
  return false;
}

async function verifyImsPortalSavedTarget(page, target, timeoutMs, gstin) {
  const wantedStatus = normalizePortalPushAction(target?.actionStatus);
  const logTarget = buildPortalPushTargetForLog(target);
  if (!wantedStatus) {
    return { ok: false, verified: false, message: 'Unsupported portal action for verification.' };
  }

  const current = await findVisibleImsPortalTargetStatus(page, target, timeoutMs, gstin);
  if (current.found && current.status === wantedStatus) {
    pushImsPortalDebugLog('ims_push_record_verified_current_bucket', {
      gstin,
      target: logTarget,
      status: current.status,
      source: current.source || null,
      sample: String(current.sample || '').slice(0, 180),
    });
    return {
      ok: true,
      verified: true,
      status: current.status,
      message: `Verified ${wantedStatus} on GST IMS portal.`,
      sample: current.sample || '',
    };
  }

  const opened = await openImsPortalBucketForStatus(page, target, wantedStatus, timeoutMs, gstin);
  if (!opened) {
    return {
      ok: false,
      verified: false,
      verificationUnavailable: true,
      status: current.status || null,
      message: `GST save succeeded, but the ${wantedStatus} bucket could not be opened for invoice verification.`,
      sample: current.sample || '',
    };
  }

  const verified = await findVisibleImsPortalTargetStatus(page, target, timeoutMs, gstin);
  const ok = Boolean(verified.found && (!verified.status || verified.status === wantedStatus));
  pushImsPortalDebugLog(ok ? 'ims_push_record_verified_target_bucket' : 'ims_push_record_verification_failed', {
    gstin,
    target: logTarget,
    wantedStatus,
    found: Boolean(verified.found),
    actualStatus: verified.status || null,
    verifiedFromTargetBucket: Boolean(verified.found && !verified.status),
    source: verified.source || null,
    sample: String(verified.sample || '').slice(0, 220),
  });
  return {
    ok,
    verified: ok,
    verificationUnavailable: false,
    status: verified.status || (ok ? wantedStatus : null),
    message: ok
      ? `Verified ${wantedStatus} on GST IMS portal.`
      : `GST save succeeded, but invoice was not verified as ${wantedStatus} on GST IMS portal.`,
    sample: verified.sample || current.sample || '',
  };
}

async function selectMarkedImsPortalRow(page, marker, timeoutMs) {
  const direct = await page
    .evaluate((rowMarker) => {
      const row = document.querySelector(`[data-edox-ims-push-row="${rowMarker}"]`);
      if (!row) return { found: false, checked: false };
      const checkbox =
        row.querySelector('input[type="checkbox"]:not([disabled])') ||
        row.querySelector('[role="checkbox"]:not([aria-disabled="true"])');
      if (!checkbox) return { found: false, checked: false };
      if (checkbox.scrollIntoView) checkbox.scrollIntoView({ block: 'center', inline: 'nearest' });
      const before =
        checkbox instanceof HTMLInputElement
          ? Boolean(checkbox.checked)
          : String(checkbox.getAttribute('aria-checked') || '').toLowerCase() === 'true';
      if (!before) {
        checkbox.click();
        if (checkbox instanceof HTMLInputElement && !checkbox.checked) {
          checkbox.checked = true;
          checkbox.dispatchEvent(new Event('input', { bubbles: true }));
          checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      return {
        found: true,
        checked:
          checkbox instanceof HTMLInputElement
            ? Boolean(checkbox.checked)
            : String(checkbox.getAttribute('aria-checked') || '').toLowerCase() === 'true',
      };
    }, marker)
    .catch(() => ({ found: false, checked: false }));
  if (direct?.found) {
    await page.waitForTimeout(350);
    if (direct.checked) return true;
  }

  const row = page.locator(`[data-edox-ims-push-row="${marker}"]`).first();
  const checkbox = row.locator('input[type="checkbox"]:not([disabled]), [role="checkbox"]').first();
  if ((await checkbox.count().catch(() => 0)) > 0) {
    const checked = await checkbox.isChecked?.().catch(() => false);
    if (!checked) {
      await checkbox.click({ timeout: Math.min(timeoutMs, 5000), force: true }).catch(async () => {
        const visible = await checkbox.isVisible({ timeout: 500 }).catch(() => false);
        if (visible) {
          await checkbox.click({ timeout: Math.min(timeoutMs, 5000) });
          return;
        }
        await row.click({ timeout: Math.min(timeoutMs, 5000), force: true });
      });
      await page.waitForTimeout(250);
    }
    return true;
  }
  await row.click({ timeout: Math.min(timeoutMs, 5000), force: true });
  await page.waitForTimeout(250);
  return true;
}

async function clickImsPortalAction(page, actionStatus, timeoutMs, rowMarker = '') {
  const config = portalPushActionConfig(actionStatus);
  if (!config) return false;
  const marker = String(rowMarker || '').trim();
  if (marker) {
    const actionMarker = `edoxImsPushAction${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const directRowAction = await page
      .evaluate(
        ({ rowMarker: rowMarkerValue, actionMarker: actionMarkerValue, short }) => {
          const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
          const row = document.querySelector(`[data-edox-ims-push-row="${rowMarkerValue}"]`);
          if (!row) return null;
          const wanted = String(short || '').trim().toUpperCase();
          const candidates = Array.from(row.querySelectorAll('button, [data-ng-click], [ng-click], [onclick]'));
          const found = candidates.find((node) => {
            const text = normalize(node.innerText || node.textContent || node.value || '');
            const ngClick = String(node.getAttribute?.('data-ng-click') || node.getAttribute?.('ng-click') || node.getAttribute?.('onclick') || '');
            const hasActionFunction = /changeStatusB2bEco/i.test(ngClick);
            const hasWantedArg = new RegExp(`['"]${wanted}['"]`).test(ngClick);
            return hasActionFunction && hasWantedArg && text.toUpperCase() === wanted;
          });
          if (!found) return null;
          const disabled =
            Boolean(found.disabled) ||
            String(found.getAttribute?.('disabled') || '').toLowerCase() === 'disabled' ||
            String(found.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true';
          found.setAttribute('data-edox-ims-push-action', actionMarkerValue);
          if (found.style) {
            found.style.setProperty('visibility', 'visible', 'important');
            found.style.setProperty('opacity', '1', 'important');
            found.style.setProperty('pointer-events', 'auto', 'important');
          }
          return {
            text: normalize(found.innerText || found.textContent || found.value || ''),
            tag: String(found.tagName || '').toLowerCase(),
            disabled,
            ngClick: String(found.getAttribute?.('data-ng-click') || found.getAttribute?.('ng-click') || '').slice(0, 180),
          };
        },
        { rowMarker: marker, actionMarker, short: config.short }
      )
      .catch(() => null);
    if (directRowAction) {
      pushImsPortalDebugLog('ims_push_direct_row_action_target', {
        actionStatus: config.status,
        rowMarker: marker.slice(0, 40),
        tag: directRowAction.tag || null,
        text: String(directRowAction.text || '').slice(0, 80),
        disabled: Boolean(directRowAction.disabled),
        ngClick: String(directRowAction.ngClick || '').slice(0, 120),
      });
      if (directRowAction.disabled) return false;
      const invokeResult = await page
        .evaluate(
          ({ actionMarker: actionMarkerValue, short }) => {
            const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
            const wanted = String(short || '').trim().toUpperCase();
            const node = document.querySelector(`[data-edox-ims-push-action="${actionMarkerValue}"]`);
            const row = node?.closest?.('tr, [data-ng-repeat], [ng-repeat]');
            if (!node || !row) return { changed: false, nativeClicked: false, angularInvoked: false, message: 'Action node or row not found.' };
            const win = node.ownerDocument?.defaultView || window;
            const isVisible = (item) => {
              if (!item) return false;
              const style = win.getComputedStyle(item);
              const rect = item.getBoundingClientRect();
              return (
                style.display !== 'none' &&
                style.visibility !== 'hidden' &&
                Number(style.opacity || 1) !== 0 &&
                rect.width > 0 &&
                rect.height > 0 &&
                !String(item.className || '').includes('ng-hide')
              );
            };
            const readState = () => {
              const angular = win.angular;
              const scope =
                angular?.element && (angular.element(node).scope?.() || angular.element(row).scope?.());
              const model = scope?.b2binv || {};
              const buttons = Array.from(row.querySelectorAll('button'));
              const filledVisible = buttons.some((button) => {
                const text = normalize(button.innerText || button.textContent || button.value || '').toUpperCase();
                const className = String(button.className || '');
                return text === wanted && /filled-btns|btn-success|btn-danger|btn-warning/.test(className) && isVisible(button);
              });
              const saveEnabled = Array.from(document.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"]')).some((button) => {
                const text = normalize(button.innerText || button.textContent || button.value || '').toUpperCase();
                const disabled =
                  Boolean(button.disabled) ||
                  String(button.getAttribute?.('disabled') || '').toLowerCase() === 'disabled' ||
                  String(button.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true';
                return text === 'SAVE' && !disabled && isVisible(button);
              });
              return {
                action: String(model.action || '').toUpperCase(),
                acceptFlag: Boolean(model.Acceptbtn),
                rejectFlag: Boolean(model.Rejectbtn),
                pendingFlag: Boolean(model.Pendingbtn),
                filledVisible,
                saveEnabled,
              };
            };
            const changedForWanted = (state) => {
              if (!state) return false;
              if (state.action === wanted || state.filledVisible || state.saveEnabled) return true;
              if (wanted === 'A' && state.acceptFlag) return true;
              if (wanted === 'R' && state.rejectFlag) return true;
              if (wanted === 'P' && state.pendingFlag) return true;
              return false;
            };

            const before = readState();
            let nativeClicked = false;
            let angularInvoked = false;
            let angularError = '';
            try {
              node.click();
              nativeClicked = true;
            } catch (error) {
              angularError = String(error?.message || error).slice(0, 160);
            }
            let afterNative = readState();
            if (!changedForWanted(afterNative)) {
              try {
                const angular = win.angular;
                const scope =
                  angular?.element && (angular.element(node).scope?.() || angular.element(row).scope?.());
                const expression = String(node.getAttribute('data-ng-click') || node.getAttribute('ng-click') || '').trim();
                if (scope?.$eval && expression) {
                  if (scope.$root?.$$phase) {
                    scope.$eval(expression);
                  } else if (scope.$apply) {
                    scope.$apply(() => scope.$eval(expression));
                  } else {
                    scope.$eval(expression);
                  }
                  angularInvoked = true;
                }
              } catch (error) {
                angularError = String(error?.message || error).slice(0, 160);
              }
            }
            const after = readState();
            return {
              changed: changedForWanted(after),
              nativeClicked,
              angularInvoked,
              angularError,
              before,
              afterNative,
              after,
            };
          },
          { actionMarker, short: config.short }
        )
        .catch((error) => ({ changed: false, nativeClicked: false, angularInvoked: false, angularError: String(error?.message || error).slice(0, 160) }));
      pushImsPortalDebugLog('ims_push_direct_row_action_invoked', {
        actionStatus: config.status,
        rowMarker: marker.slice(0, 40),
        changed: Boolean(invokeResult?.changed),
        nativeClicked: Boolean(invokeResult?.nativeClicked),
        angularInvoked: Boolean(invokeResult?.angularInvoked),
        angularError: invokeResult?.angularError || '',
        after: invokeResult?.after || null,
      });
      await page.waitForTimeout(650);
      return Boolean(invokeResult?.changed);
    }

    const rowAction = await page.evaluate(
      ({ rowMarker: rowMarkerValue, actionMarker: actionMarkerValue, short }) => {
        const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
        const compact = (value) => normalize(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
        const row = document.querySelector(`[data-edox-ims-push-row="${rowMarkerValue}"]`);
        if (!row) return null;
        const wanted = compact(short);
        const actionSelector = 'input, a, button, label, span, td, div, [role="button"], [ng-click], [data-ng-click], [onclick]';
        const candidates = Array.from(row.querySelectorAll(actionSelector));
        const isVisible = (node) => {
          if (!node || !node.ownerDocument) return false;
          const win = node.ownerDocument.defaultView || window;
          const style = win.getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && rect.width >= 0 && rect.height >= 0;
        };
        const actionSlot = (status) => {
          const normalized = compact(status);
          if (normalized === 'A' || normalized === 'ACCEPTED' || normalized === 'ACCEPT') return 0.2;
          if (normalized === 'R' || normalized === 'REJECTED' || normalized === 'REJECT') return 0.5;
          return 0.8;
        };
        const scored = candidates
          .map((node) => {
            const tag = String(node.tagName || '').toLowerCase();
            const ownText = normalize(node.innerText || node.textContent || node.value || node.getAttribute?.('aria-label') || node.getAttribute?.('title') || '');
            const ownCompact = compact(ownText);
            const valueCompact = compact(node.getAttribute?.('value') || node.value || '');
            const ariaCompact = compact(node.getAttribute?.('aria-label') || node.getAttribute?.('title') || '');
            let score = -1;
            if (valueCompact === wanted || ariaCompact === wanted) score = 20;
            if (ownCompact === wanted) score = Math.max(score, 18);
            if (tag === 'input' && ['radio', 'checkbox', 'button'].includes(String(node.type || '').toLowerCase()) && (valueCompact === wanted || ariaCompact === wanted)) {
              score = Math.max(score, 25);
            }
            if (ownCompact.includes(wanted) && ownCompact.length <= 4) score = Math.max(score, 10);
            if (!isVisible(node) && tag !== 'input') score -= 8;
            return { node, score, text: ownText.slice(0, 80), tag };
          })
          .filter((item) => item.score >= 10)
          .sort((a, b) => b.score - a.score);
        const chosen = scored[0] || null;
        if (!chosen) return null;
        const chosenCompact = compact(chosen.text);
        if (
          chosen.score < 18 &&
          (chosen.tag === 'td' || chosen.tag === 'th' || chosen.tag === 'div' || chosen.tag === 'span') &&
          chosenCompact.includes('A') &&
          chosenCompact.includes('R') &&
          chosenCompact.includes('P')
        ) {
          const rect = chosen.node.getBoundingClientRect();
          return {
            text: chosen.text,
            tag: chosen.tag,
            score: chosen.score,
            coordinate: true,
            x: rect.left + rect.width * actionSlot(short),
            y: rect.top + rect.height / 2,
          };
        }
        const clickable = chosen.node.closest?.('a, button, label, [role="button"], [ng-click], [data-ng-click], [onclick]') || chosen.node;
        clickable.setAttribute('data-edox-ims-push-action', actionMarkerValue);
        if (clickable.style) {
          clickable.style.setProperty('visibility', 'visible', 'important');
          clickable.style.setProperty('opacity', '1', 'important');
          clickable.style.setProperty('pointer-events', 'auto', 'important');
        }
        return { text: chosen.text, tag: chosen.tag, score: chosen.score };
      },
      { rowMarker: marker, actionMarker, short: config.short }
    ).catch(() => null);
    if (rowAction) {
      pushImsPortalDebugLog('ims_push_action_click_target', {
        actionStatus: config.status,
        rowMarker: marker.slice(0, 40),
        tag: rowAction.tag || null,
        text: String(rowAction.text || '').slice(0, 120),
        score: rowAction.score ?? null,
        coordinate: Boolean(rowAction.coordinate),
      });
      if (rowAction.coordinate && Number.isFinite(rowAction.x) && Number.isFinite(rowAction.y)) {
        await page.mouse.click(rowAction.x, rowAction.y);
      } else {
        const locator = page.locator(`[data-edox-ims-push-action="${actionMarker}"]`).first();
        await locator.click({ timeout: Math.min(timeoutMs, 5000), force: true }).catch(async () => {
          await page.evaluate((markerValue) => {
            const node = document.querySelector(`[data-edox-ims-push-action="${markerValue}"]`);
            if (node) node.click();
          }, actionMarker);
        });
      }
      await page.waitForTimeout(450);
      return true;
    }
    pushImsPortalDebugLog('ims_push_row_action_not_found', {
      actionStatus: config.status,
      rowMarker: marker.slice(0, 40),
    });
    return false;
  }

  const bulkAction = await clickImsPortalBulkAction(page, actionStatus, Math.min(timeoutMs, 6000)).catch(() => null);
  if (bulkAction) {
    await page.waitForTimeout(450);
    return true;
  }

  for (const label of config.labels) {
    if (label.length === 1) continue;
    const regex = label.length === 1 ? new RegExp(`^\\s*${label}\\s*$`, 'i') : new RegExp(label, 'i');
    for (const locator of [
      page.getByRole('button', { name: regex }),
      page.getByRole('radio', { name: regex }),
      page.locator(`button, a, label, span, input[type="button"], input[type="submit"]`).filter({ hasText: regex }),
      page.locator(`input[value="${label}"], input[title*="${label}" i], input[aria-label*="${label}" i]`),
    ]) {
      const clicked = await clickFirstVisible(locator, { timeoutMs: Math.min(timeoutMs, 5000), limit: 12 }).catch(() => false);
      if (clicked) {
        await page.waitForTimeout(350);
        return true;
      }
    }
  }
  return false;
}

async function fillImsPortalRemarksIfPresent(page, remarks) {
  const text = String(remarks || '').trim().slice(0, 100);
  if (!text) return;
  const textarea = page.locator('textarea:visible, input[placeholder*="remark" i]:visible, input[name*="remark" i]:visible').first();
  if ((await textarea.count().catch(() => 0)) > 0) {
    await textarea.fill(text, { timeout: 2000 }).catch(() => {});
  }
  const select = page.locator('select:visible').filter({ hasText: /remark|reason|other/i }).first();
  if ((await select.count().catch(() => 0)) > 0) {
    const value = await select
      .evaluate((node) => {
        const options = Array.from(node.options || []);
        const option =
          options.find((item) => /other|others/i.test(String(item.textContent || item.label || ''))) ||
          options.find((item) => String(item.value || '').trim());
        return option ? String(option.value || '') : '';
      })
      .catch(() => '');
    if (value) await select.selectOption(value).catch(() => {});
  }
}

async function clickImsPortalBulkAction(page, actionStatus, timeoutMs) {
  const config = portalPushActionConfig(actionStatus);
  if (!config) return null;
  const marker = `edoxImsPushBulkAction${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const exposed = await page
    .evaluate(
      ({ marker: markerValue, status }) => {
        const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
        const actionWord =
          status === 'ACCEPTED'
            ? 'accept'
            : status === 'REJECTED'
              ? 'reject'
              : 'pending';
        const textRangeRect = (root, word) => {
          const wanted = String(word || '').toLowerCase();
          if (!root || !wanted) return null;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let textNode = walker.nextNode();
          while (textNode) {
            const value = String(textNode.nodeValue || '');
            const index = value.toLowerCase().indexOf(wanted);
            if (index >= 0) {
              const range = document.createRange();
              range.setStart(textNode, index);
              range.setEnd(textNode, index + wanted.length);
              const rect = range.getBoundingClientRect();
              range.detach?.();
              if (rect && (rect.width > 0 || rect.height > 0)) {
                return {
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                };
              }
            }
            textNode = walker.nextNode();
          }
          return null;
        };
        const actionSelector = 'a, button, label, span, div, th, td, [role="button"], [ng-click], [data-ng-click], [onclick]';
        const isVisible = (node) => {
          if (!node || !node.ownerDocument) return false;
          const win = node.ownerDocument.defaultView || window;
          const style = win.getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && (rect.width > 0 || rect.height > 0);
        };
        const candidates = Array.from(document.querySelectorAll(actionSelector))
          .map((node) => {
            const text = normalize(node.innerText || node.textContent || node.getAttribute?.('aria-label') || node.getAttribute?.('title') || '');
            const lower = text.toLowerCase();
            const exact = lower === actionWord;
            const recordLink = new RegExp(`^${actionWord}\\s+\\d+\\s+records?$`, 'i').test(text);
            if (!exact && !recordLink) return null;
            if (!isVisible(node)) return null;
            const className = String(node.getAttribute?.('class') || '').toLowerCase();
            const clickable =
              node.closest?.('a, button, label, [role="button"], [ng-click], [data-ng-click], [onclick]') ||
              node;
            const rangeRect = recordLink ? textRangeRect(node, actionWord) : null;
            const rect = node.getBoundingClientRect();
            let score = recordLink ? 30 : 12;
            if (node.hasAttribute?.('data-ng-click') || node.hasAttribute?.('ng-click')) score += 12;
            if (className.includes('disabled') || node.disabled) score -= 20;
            return {
              node: clickable,
              directNode: node,
              text,
              score,
              coordinate: Boolean(recordLink),
              x: rangeRect ? rangeRect.left + rangeRect.width / 2 : rect.left + rect.width / 2,
              y: rangeRect ? rangeRect.top + rangeRect.height / 2 : rect.top + rect.height / 2,
            };
          })
          .filter(Boolean)
          .sort((a, b) => b.score - a.score);
        const chosen = candidates[0] || null;
        if (!chosen || chosen.score < 10) return null;
        const ngClick = String(chosen.directNode?.getAttribute?.('data-ng-click') || chosen.directNode?.getAttribute?.('ng-click') || '');
        if (/changeStatusAllB2bEco/i.test(ngClick) && window.angular) {
          try {
            const scope =
              window.angular.element(chosen.directNode).scope?.() ||
              window.angular.element(document.body).scope?.();
            if (scope && typeof scope.changeStatusAllB2bEco === 'function') {
              const apply = () => scope.changeStatusAllB2bEco(status === 'ACCEPTED' ? 'A' : status === 'REJECTED' ? 'R' : 'P');
              if (typeof scope.$apply === 'function') {
                scope.$apply(apply);
              } else {
                apply();
              }
              return { text: chosen.text, score: chosen.score, invokedAngular: true };
            }
          } catch (_) {
            // Fall back to a real click below.
          }
        }
        if (chosen.coordinate && Number.isFinite(chosen.x) && Number.isFinite(chosen.y)) {
          return { text: chosen.text, score: chosen.score, coordinate: true, x: chosen.x, y: chosen.y };
        }
        chosen.node.setAttribute('data-edox-ims-push-bulk-action', markerValue);
        if (chosen.node.style) {
          chosen.node.style.setProperty('visibility', 'visible', 'important');
          chosen.node.style.setProperty('opacity', '1', 'important');
          chosen.node.style.setProperty('pointer-events', 'auto', 'important');
        }
        return { text: chosen.text, score: chosen.score };
      },
      { marker, status: config.status }
    )
    .catch(() => null);
  if (!exposed) return null;
  if (exposed.invokedAngular) {
    await page.waitForTimeout(650);
    return exposed;
  }
  if (exposed.coordinate && Number.isFinite(exposed.x) && Number.isFinite(exposed.y)) {
    await page.mouse.click(exposed.x, exposed.y);
    await page.waitForTimeout(650);
    return exposed;
  }
  const locator = page.locator(`[data-edox-ims-push-bulk-action="${marker}"]`).first();
  await locator.click({ timeout: Math.min(timeoutMs, 5000), force: true }).catch(async () => {
    await page.evaluate((markerValue) => {
      const node = document.querySelector(`[data-edox-ims-push-bulk-action="${markerValue}"]`);
      if (node) node.click();
    }, marker);
  });
  await page.waitForTimeout(650);
  return exposed;
}

async function clickImsPortalButtonByText(page, patterns, timeoutMs) {
  const marker = `edoxImsPushButton${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const exposed = await page.evaluate(
    ({ marker: markerValue, patterns: rawPatterns }) => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const regexes = (Array.isArray(rawPatterns) ? rawPatterns : [])
        .map((pattern) => {
          try {
            return new RegExp(pattern, 'i');
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      const isVisible = (node) => {
        if (!node || !node.ownerDocument) return false;
        const win = node.ownerDocument.defaultView || window;
        const style = win.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          Number(style.opacity || 1) !== 0 &&
          !node.disabled &&
          (rect.width > 0 || rect.height > 0)
        );
      };
      const actionSelector =
        'button, a, input[type="button"], input[type="submit"], [role="button"], [ng-click], [data-ng-click], [onclick], .btn, .button, div, span';
      const textRangeRect = (root, word) => {
        const wanted = String(word || '').toLowerCase();
        if (!root || !wanted) return null;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let textNode = walker.nextNode();
        while (textNode) {
          const value = String(textNode.nodeValue || '');
          const index = value.toLowerCase().indexOf(wanted);
          if (index >= 0) {
            const range = document.createRange();
            range.setStart(textNode, index);
            range.setEnd(textNode, index + wanted.length);
            const rect = range.getBoundingClientRect();
            range.detach?.();
            if (rect && (rect.width > 0 || rect.height > 0)) {
              return {
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height,
              };
            }
          }
          textNode = walker.nextNode();
        }
        return null;
      };
      const candidates = Array.from(document.querySelectorAll(actionSelector));
      const scored = candidates
        .map((node) => {
          const tag = String(node.tagName || '').toLowerCase();
          const text = normalize(
            node.innerText ||
              node.textContent ||
              node.value ||
              node.getAttribute?.('value') ||
              node.getAttribute?.('aria-label') ||
              node.getAttribute?.('title') ||
              ''
          );
          const className = String(node.getAttribute?.('class') || '').toLowerCase();
          const looksClickable =
            ['button', 'a', 'input'].includes(tag) ||
            node.getAttribute?.('role') === 'button' ||
            node.hasAttribute?.('ng-click') ||
            node.hasAttribute?.('data-ng-click') ||
            node.hasAttribute?.('onclick') ||
            className.includes('btn') ||
            className.includes('button');
          if (!looksClickable && text.length > 80) return null;
          const matches = regexes.some((regex) => regex.test(text));
          if (!matches || !isVisible(node)) return null;
          const compact = text.toLowerCase();
          const isGroupedSaveToolbar = /\bsave\b/i.test(text) && text.length > 15 && /download|summary|back|excel/i.test(text);
          const rect = node.getBoundingClientRect();
          const saveTextRect = isGroupedSaveToolbar ? textRangeRect(node, 'save') : null;
          let score = 10;
          if (looksClickable) score += 4;
          if (compact === 'save' || compact === 'proceed') score += 8;
          if (/^save$/i.test(text) || /^proceed$/i.test(text)) score += 5;
          if (isGroupedSaveToolbar) score -= 4;
          return {
            node,
            text,
            score,
            coordinate: isGroupedSaveToolbar,
            x: isGroupedSaveToolbar
              ? (saveTextRect ? saveTextRect.left + saveTextRect.width / 2 : rect.right - Math.min(36, Math.max(18, rect.width * 0.06)))
              : null,
            y: isGroupedSaveToolbar
              ? (saveTextRect ? saveTextRect.top + saveTextRect.height / 2 : rect.top + rect.height / 2)
              : null,
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);
      const chosen = scored[0] || null;
      if (!chosen) return null;
      if (chosen.coordinate && Number.isFinite(chosen.x) && Number.isFinite(chosen.y)) {
        return { text: chosen.text, score: chosen.score, coordinate: true, x: chosen.x, y: chosen.y };
      }
      chosen.node.setAttribute('data-edox-ims-push-button', markerValue);
      if (chosen.node.style) {
        chosen.node.style.setProperty('visibility', 'visible', 'important');
        chosen.node.style.setProperty('opacity', '1', 'important');
        chosen.node.style.setProperty('pointer-events', 'auto', 'important');
      }
      return { text: chosen.text, score: chosen.score };
    },
    { marker, patterns }
  ).catch(() => null);
  if (!exposed) return null;
  if (exposed.coordinate && Number.isFinite(exposed.x) && Number.isFinite(exposed.y)) {
    await page.mouse.click(exposed.x, exposed.y);
    await page.waitForTimeout(500);
    return exposed;
  }
  const locator = page.locator(`[data-edox-ims-push-button="${marker}"]`).first();
  await locator.click({ timeout: Math.min(timeoutMs, 5000), force: true }).catch(async () => {
    await page.evaluate((markerValue) => {
      const node = document.querySelector(`[data-edox-ims-push-button="${markerValue}"]`);
      if (node) node.click();
    }, marker);
  });
  await page.waitForTimeout(500);
  return exposed;
}

async function readImsPortalSaveOutcome(page) {
  return page
    .evaluate(() => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const text = normalize(document.body?.innerText || document.body?.textContent || '');
      const success =
        /saved successfully|updated successfully|submitted successfully|action(?:s)? saved|record(?:s)? saved|successfully|success/i.test(text);
      const error =
        /error|failed|invalid|not allowed|cannot|mandatory|required|try again|unable to|unsuccessful/i.test(text) && !success;
      return {
        success,
        error,
        sample: text.slice(0, 1200),
      };
    })
    .catch(() => ({ success: false, error: false, sample: '' }));
}

async function waitForImsPortalSaveOutcome(page, timeoutMs) {
  const deadline = Date.now() + Math.min(Math.max(toPositiveInt(timeoutMs) || 15000, 12000), 22000);
  let latest = { success: false, error: false, sample: '' };
  while (Date.now() < deadline) {
    latest = await readImsPortalSaveOutcome(page);
    if (latest.success) {
      return {
        ok: true,
        message: 'GST IMS portal showed a success message after Save/Proceed.',
        sample: latest.sample,
      };
    }
    if (latest.error) {
      return {
        ok: false,
        message: String(latest.sample || 'GST IMS portal showed an error after Save/Proceed.').slice(0, 240),
        sample: latest.sample,
      };
    }
    await page.waitForTimeout(600);
  }
  return {
    ok: false,
    message: 'GST IMS portal did not show a success message after Save/Proceed.',
    sample: latest.sample,
  };
}

async function clickImsPortalConfirmSaveModal(page, timeoutMs, gstin) {
  const result = await page
    .evaluate(() => {
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const modal = document.querySelector('#confirmSave');
      const proceed = modal?.querySelector?.('button[data-ng-click*="saveImsData"]');
      if (!modal || !proceed) return { clicked: false, reason: 'confirm_save_not_found' };
      const win = window;
      const style = win.getComputedStyle(modal);
      const rect = modal.getBoundingClientRect();
      const text = normalize(modal.innerText || modal.textContent || '');
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity || 1) !== 0 &&
        rect.width > 0 &&
        rect.height > 0;
      const confirmSaveDomIsActive =
        visible ||
        (
          document.body?.classList?.contains('modal-open') &&
          Boolean(document.querySelector('.modal-backdrop')) &&
          /sure to save action for selected records/i.test(text)
        );
      if (!confirmSaveDomIsActive) {
        return {
          clicked: false,
          reason: 'confirm_save_not_active',
          visible,
          text: text.slice(0, 220),
        };
      }
      let jqueryClicked = false;
      let nativeClicked = false;
      let angularInvoked = false;
      let angularError = '';
      const jquery = win.jQuery || win.$;
      try {
        const angular = win.angular;
        const scope =
          angular?.element &&
          (
            angular.element(proceed).scope?.() ||
            angular.element(modal).scope?.() ||
            angular.element(document.body).scope?.()
          );
        const invokeSave = () => {
          if (scope && typeof scope.saveImsData === 'function') {
            scope.saveImsData();
            angularInvoked = true;
            return true;
          }
          const expression = String(proceed.getAttribute('data-ng-click') || proceed.getAttribute('ng-click') || '').trim();
          if (scope?.$eval && expression) {
            scope.$eval(expression);
            angularInvoked = true;
            return true;
          }
          return false;
        };
        if (scope) {
          try {
            if (scope.$root?.$$phase) {
              invokeSave();
            } else if (typeof scope.$apply === 'function') {
              scope.$apply(invokeSave);
            } else {
              invokeSave();
            }
          } catch (error) {
            angularError = String(error?.message || error).slice(0, 180);
          }
        }
        if (jquery) {
          jquery(proceed).trigger('click');
          jqueryClicked = true;
        } else {
          proceed.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: win }));
          nativeClicked = true;
        }
      } catch (error) {
        return {
          clicked: false,
          reason: String(error?.message || error).slice(0, 180),
          angularError,
          text: text.slice(0, 220),
        };
      }
      return {
        clicked: true,
        jqueryClicked,
        nativeClicked,
        angularInvoked,
        angularError,
        visible,
        active: confirmSaveDomIsActive,
        text: text.slice(0, 220),
      };
    })
    .catch((error) => ({ clicked: false, reason: String(error?.message || error).slice(0, 180) }));
  if (result?.clicked) {
    pushImsPortalDebugLog('ims_push_confirm_save_clicked', {
      gstin,
      jqueryClicked: Boolean(result.jqueryClicked),
      nativeClicked: Boolean(result.nativeClicked),
      angularInvoked: Boolean(result.angularInvoked),
      angularError: String(result.angularError || '').slice(0, 180),
      visible: Boolean(result.visible),
      active: Boolean(result.active),
      text: String(result.text || '').slice(0, 220),
    });
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) }).catch(() => {});
    await page.waitForTimeout(1800);
    return true;
  }
  pushImsPortalDebugLog('ims_push_confirm_save_not_clicked', {
    gstin,
    reason: String(result?.reason || '').slice(0, 180),
    text: String(result?.text || '').slice(0, 220),
  });
  return false;
}

async function clickImsPortalSave(page, timeoutMs, gstin) {
  const startedAt = Date.now();
  let saveClicked = await clickImsPortalButtonByText(page, ['^\\s*save\\s*$', '\\bsave\\b'], Math.min(timeoutMs, 8000));
  if (!saveClicked) {
    await page.evaluate(() => window.scrollTo(0, document.body?.scrollHeight || document.documentElement?.scrollHeight || 0)).catch(() => {});
    await page.waitForTimeout(450);
    saveClicked = await clickImsPortalButtonByText(page, ['^\\s*save\\s*$', '\\bsave\\b'], Math.min(timeoutMs, 5000));
  }
  if (!saveClicked) {
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await page.waitForTimeout(450);
    saveClicked = await clickImsPortalButtonByText(page, ['^\\s*save\\s*$', '\\bsave\\b'], Math.min(timeoutMs, 5000));
  }
  if (!saveClicked) {
    const sample = await getPageBodySample(page, 1200, 250).catch(() => '');
    const candidates = await page
      .evaluate(() => {
        const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
        const isVisible = (node) => {
          if (!node || !node.ownerDocument) return false;
          const win = node.ownerDocument.defaultView || window;
          const style = win.getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && (rect.width > 0 || rect.height > 0);
        };
        return Array.from(
          document.querySelectorAll(
            'button, a, input[type="button"], input[type="submit"], [role="button"], [ng-click], [data-ng-click], [onclick], .btn, .button, div, span'
          )
        )
          .map((node) => {
            const text = normalize(
              node.innerText ||
                node.textContent ||
                node.value ||
                node.getAttribute?.('value') ||
                node.getAttribute?.('aria-label') ||
                node.getAttribute?.('title') ||
                ''
            );
            return {
              tag: String(node.tagName || '').toLowerCase(),
              text: text.slice(0, 100),
              className: String(node.getAttribute?.('class') || '').slice(0, 80),
              visible: isVisible(node),
              hasSave: /save/i.test(text),
            };
          })
          .filter((item) => item.visible && (item.text || item.hasSave))
          .filter((item) => item.hasSave || /proceed|confirm|yes|ok|apply|submit|action/i.test(item.text))
          .slice(0, 40);
      })
      .catch(() => []);
    await captureImsPushDebugArtifact(page, 'save_button_not_found', gstin);
    pushImsPortalDebugLog('ims_push_save_button_not_found', {
      gstin,
      currentUrl: page.url(),
      sample: String(sample || '').slice(0, 220),
      candidates,
    });
    return {
      ok: false,
      message: 'GST IMS Save button was not found.',
      saveClicked: false,
      proceedClicked: false,
      elapsedMs: Date.now() - startedAt,
      sample,
    };
  }

  pushImsPortalDebugLog('ims_push_save_clicked', {
    gstin,
    buttonText: String(saveClicked.text || '').slice(0, 80),
    coordinate: Boolean(saveClicked.coordinate),
    currentUrl: page.url(),
  });
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {});
  await page.waitForTimeout(900);
  const confirmSaveClicked = await clickImsPortalConfirmSaveModal(page, timeoutMs, gstin);
  if (!confirmSaveClicked) {
    pushImsPortalDebugLog('ims_push_proceed_not_seen', {
      gstin,
      currentUrl: page.url(),
      confirmSaveClicked,
    });
    await captureImsPushDebugArtifact(page, 'confirm_save_not_clicked', gstin);
  }

  const outcome = await waitForImsPortalSaveOutcome(page, timeoutMs);
  if (!outcome.ok) {
    await captureImsPushDebugArtifact(page, 'save_no_success', gstin);
  }
  pushImsPortalDebugLog(outcome.ok ? 'ims_push_success_detected' : 'ims_push_save_failed', {
    gstin,
    proceedClicked: Boolean(confirmSaveClicked),
    message: String(outcome.message || '').slice(0, 240),
    sample: String(outcome.sample || '').slice(0, 240),
    elapsedMs: Date.now() - startedAt,
  });
  return {
    ...outcome,
    saveClicked: true,
    proceedClicked: Boolean(confirmSaveClicked),
    confirmSaveClicked,
    elapsedMs: Date.now() - startedAt,
  };
}

async function markOneImsPortalAction(page, target, timeoutMs, gstin, remarks) {
  const startedAt = Date.now();
  const logTarget = buildPortalPushTargetForLog(target);
  try {
    const action = portalPushActionConfig(target?.actionStatus);
    if (!action) {
      return { id: target?.id || null, ok: false, actionStatus: target?.actionStatus || null, message: 'Unsupported portal action.' };
    }
    const terms = buildPortalPushSearchTerms(target);
    for (const term of terms.slice(0, 3)) {
      await fillImsPortalSearch(page, term, timeoutMs, gstin);
      const rowMatch = await markImsPortalRowForPush(page, target);
      if (!rowMatch?.found) {
        pushImsPortalDebugLog('ims_push_row_not_found_for_term', { gstin, term, target: logTarget, score: rowMatch?.score ?? null });
        continue;
      }
      pushImsPortalDebugLog('ims_push_row_found', {
        gstin,
        term,
        target: logTarget,
        score: rowMatch.score ?? null,
        rowSample: String(rowMatch.text || '').slice(0, 180),
      });
      // GST IMS enables Save after the row-level A/R/P control is clicked.
      // Selecting the row checkbox disables those circular controls for this flow.
      await fillImsPortalRemarksIfPresent(page, remarks);
      pushImsPortalDebugLog('ims_push_action_click_start', {
        gstin,
        actionStatus: action.status,
        target: logTarget,
        rowMarker: String(rowMatch.marker || '').slice(0, 40),
      });
      const actionClicked = await clickImsPortalAction(page, action.status, timeoutMs, rowMatch.marker);
      pushImsPortalDebugLog('ims_push_action_click_result', {
        gstin,
        actionStatus: action.status,
        target: logTarget,
        clicked: Boolean(actionClicked),
        rowMarker: String(rowMatch.marker || '').slice(0, 40),
      });
      if (!actionClicked) {
        throw makeError('IMS_PUSH_ACTION_BUTTON_NOT_FOUND', `Could not find ${action.status} action button on GST IMS portal.`, { target: logTarget });
      }
      await fillImsPortalRemarksIfPresent(page, remarks);
      const result = {
        id: target?.id || null,
        ok: true,
        pendingSave: true,
        actionStatus: action.status,
        target,
        message: `Marked ${action.status} on GST IMS portal; waiting for batch Save/Proceed.`,
        elapsedMs: Date.now() - startedAt,
        rowSample: String(rowMatch.text || '').slice(0, 180),
      };
      pushImsPortalDebugLog('ims_push_record_marked', {
        gstin,
        target: logTarget,
        rowSample: String(rowMatch.text || '').slice(0, 180),
        elapsedMs: result.elapsedMs,
      });
      return result;
    }
    return {
      id: target?.id || null,
      ok: false,
      actionStatus: action.status,
      message: 'Matching invoice row was not found on GST IMS portal.',
      elapsedMs: Date.now() - startedAt,
    };
  } catch (error) {
    pushImsPortalDebugLog('ims_push_record_error', {
      gstin,
      target: logTarget,
      message: String(error?.message || error).slice(0, 240),
    });
    return {
      id: target?.id || null,
      ok: false,
      actionStatus: target?.actionStatus || null,
      message: String(error?.message || error).slice(0, 240),
      elapsedMs: Date.now() - startedAt,
    };
  }
}

async function pushImsPortalActionBatch(page, targets, timeoutMs, gstin, remarks) {
  const results = [];
  const groups = groupPortalPushTargets(targets);
  for (const groupTargets of groups) {
    const groupStartedAt = Date.now();
    const firstTarget = groupTargets[0];
    const bucketKey = portalPushBucketKey(firstTarget);
    try {
      const opened = await clickImsSectionForPush(page, firstTarget, timeoutMs, gstin);
      if (!opened) {
        const message = 'GST IMS invoice bucket could not be opened for portal push.';
        pushImsPortalDebugLog('ims_push_group_open_failed', {
          gstin,
          bucketKey,
          targetCount: groupTargets.length,
          target: buildPortalPushTargetForLog(firstTarget),
        });
        for (const target of groupTargets) {
          results.push({
            id: target?.id || null,
            ok: false,
            actionStatus: target?.actionStatus || null,
            message,
            elapsedMs: Date.now() - groupStartedAt,
          });
        }
        continue;
      }

      pushImsPortalDebugLog('ims_push_group_opened', {
        gstin,
        bucketKey,
        targetCount: groupTargets.length,
        target: buildPortalPushTargetForLog(firstTarget),
      });

      const marked = [];
      for (const target of groupTargets) {
        const markedResult = await markOneImsPortalAction(page, target, timeoutMs, gstin, remarks);
        if (markedResult.ok && markedResult.pendingSave) {
          marked.push(markedResult);
        } else {
          results.push(markedResult);
        }
      }

      if (marked.length === 0) {
        pushImsPortalDebugLog('ims_push_group_no_marked_rows', {
          gstin,
          bucketKey,
          targetCount: groupTargets.length,
        });
        continue;
      }

      const saveResult = await clickImsPortalSave(page, timeoutMs, gstin);
      const groupSaveResults = [];
      for (const item of marked) {
        if (!saveResult.ok) {
          groupSaveResults.push({
            id: item.id || null,
            ok: false,
            actionStatus: item.actionStatus || null,
            message: saveResult.message || 'GST IMS portal did not confirm the save.',
            elapsedMs: Date.now() - groupStartedAt,
          });
          continue;
        }
        const verification = await verifyImsPortalSavedTarget(
          page,
          item.target || item,
          timeoutMs,
          gstin
        );
        const savedWithBestEffortVerification = Boolean(saveResult.ok && (verification.ok || verification.verificationUnavailable));
        groupSaveResults.push({
          id: item.id || null,
          ok: savedWithBestEffortVerification,
          actionStatus: item.actionStatus || null,
          message: verification.ok
            ? 'Saved and verified on GST IMS portal.'
            : verification.verificationUnavailable
              ? 'Saved on GST IMS portal; post-save verification was unavailable because the portal redirected away.'
              : verification.message || 'GST IMS portal save could not be verified for this invoice.',
          elapsedMs: Date.now() - groupStartedAt,
          portalStatus: verification.status || (savedWithBestEffortVerification ? item.actionStatus || null : null),
          verified: Boolean(verification.verified),
          verificationUnavailable: Boolean(verification.verificationUnavailable),
        });
      }
      results.push(...groupSaveResults);
      pushImsPortalDebugLog(saveResult.ok ? 'ims_push_group_saved' : 'ims_push_group_save_failed', {
        gstin,
        bucketKey,
        markedCount: marked.length,
        verifiedCount: groupSaveResults.filter((item) => item.ok).length,
        message: String(saveResult.message || '').slice(0, 240),
        elapsedMs: Date.now() - groupStartedAt,
      });
    } catch (error) {
      const message = String(error?.message || error).slice(0, 240);
      pushImsPortalDebugLog('ims_push_group_error', {
        gstin,
        bucketKey,
        targetCount: groupTargets.length,
        message,
      });
      for (const target of groupTargets) {
        results.push({
          id: target?.id || null,
          ok: false,
          actionStatus: target?.actionStatus || null,
          message,
          elapsedMs: Date.now() - groupStartedAt,
        });
      }
    }
  }
  return results;
}

async function pushImsActionsInteractiveBrowser({
  gstin,
  username,
  password,
  targets,
  options = {},
}) {
  const normalizedGstin = normalizeGstin(gstin);
  if (!normalizedGstin) throw makeError('INVALID_GSTIN', 'Invalid GSTIN for IMS portal push.');
  const normalizedUser = String(username || '').trim();
  const normalizedPassword = String(password || '').trim();
  if (!normalizedUser || !normalizedPassword) {
    throw makeError('MISSING_CREDENTIALS', 'GST portal username/password is not configured for selected GSTIN.');
  }
  const pushTargets = (Array.isArray(targets) ? targets : [])
    .map((target) => ({
      ...target,
      actionStatus: normalizePortalPushAction(target?.actionStatus),
    }))
    .filter((target) => target?.id && IMS_PORTAL_PUSH_ACTIONS.has(target.actionStatus));
  if (pushTargets.length === 0) {
    throw makeError('IMS_PUSH_NO_TARGETS', 'No accepted/rejected/pending IMS local actions are available to push.');
  }

  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const userLoginWaitMs = toPositiveInt(options.userLoginWaitMs) || 240000;
  const remarks = String(options.remarks || '').trim();
  pushImsPortalDebugLog('ims_push_interactive_start', {
    gstin: normalizedGstin,
    targetCount: pushTargets.length,
    timeoutMs,
    userLoginWaitMs,
    codeVersion: 'ims-push-confirm-save-best-effort-v11',
    sampleTargets: pushTargets.slice(0, 8).map(buildPortalPushTargetForLog),
  });
  pushImsPortalDebugLog('ims_push_code_version', {
    gstin: normalizedGstin,
    version: 'ims-push-confirm-save-best-effort-v11',
  });

  let browser = null;
  let context = null;
  let page = null;
  const results = [];
  try {
    const playwright = await getPlaywrightModule();
    browser = await launchBrowser(playwright, false);
    context = await browser.newContext({
      userAgent: DEFAULT_USER_AGENT,
      viewport: { width: 1366, height: 768 },
      locale: 'en-IN',
      timezoneId: 'Asia/Kolkata',
    });
    await applyAntiDetection(context);
    page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    page.on('dialog', (dialog) => dialog.accept().catch(() => {}));

    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs }).catch((error) => {
      throw makeError('PLAYWRIGHT_NAVIGATION_FAILED', `Failed to open GST login page (${String(error?.message || error)})`);
    });
    await page.waitForTimeout(500);
    await page.waitForSelector('#username', { state: 'visible', timeout: Math.min(timeoutMs, 20000) }).catch(() => {});
    if ((await page.locator('#username').count().catch(() => 0)) > 0) {
      await page.fill('#username', normalizedUser).catch(() => {});
      await page.fill('#user_pass', normalizedPassword).catch(() => {});
      pushImsPortalDebugLog('ims_push_autofill_ok', { gstin: normalizedGstin });
    }
    pushImsPortalDebugLog('ims_push_awaiting_login', {
      gstin: normalizedGstin,
      hint: 'User must enter captcha and click login in the browser window',
    });

    const loginOriginPrefix = `${GST_ORIGIN.toLowerCase()}/services/auth/`;
    await page
      .waitForFunction(
        (prefix) => {
          const href = String(window.location.href || '').toLowerCase();
          return href.startsWith(prefix) && !href.includes('/login') && !href.includes('/error/');
        },
        loginOriginPrefix,
        { timeout: userLoginWaitMs }
      )
      .catch(async (err) => {
        const currentUrl = page?.url?.() || '';
        if (String(currentUrl).toLowerCase().includes('/otpforauth')) {
          pushImsPortalDebugLog('ims_push_otp_detected', { gstin: normalizedGstin, url: currentUrl });
          await page.waitForFunction(
            (prefix) => {
              const href = String(window.location.href || '').toLowerCase();
              return href.startsWith(prefix) && !href.includes('/login') && !href.includes('/error/');
            },
            loginOriginPrefix,
            { timeout: Math.min(userLoginWaitMs, 120000) }
          );
          return;
        }
        throw makeError('LOGIN_FAILED', `Timed out waiting for GST login to complete in browser window (${String(err?.message || err)})`);
      });

    pushImsPortalDebugLog('ims_push_login_detected', { gstin: normalizedGstin, url: page.url() });
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 10000) }).catch(() => {});
    await page.waitForTimeout(500);
    const servicesSession = await bootstrapAuthenticatedServicesSession(page, context, timeoutMs, normalizedGstin);
    pushImsPortalDebugLog('ims_push_services_session_ready', { gstin: normalizedGstin, url: servicesSession.url });
    page = await bridgeToReturnsPortal(page, context, timeoutMs, normalizedGstin);
    pushImsPortalDebugLog('ims_push_returns_session_ready', { gstin: normalizedGstin, url: page.url() });

    results.push(...(await pushImsPortalActionBatch(page, pushTargets, timeoutMs, normalizedGstin, remarks)));

    const successCount = results.filter((row) => row.ok).length;
    pushImsPortalDebugLog('ims_push_interactive_done', {
      gstin: normalizedGstin,
      targetCount: pushTargets.length,
      successCount,
      failedCount: results.length - successCount,
    });
    return {
      results,
      successCount,
      failedCount: results.length - successCount,
      targetCount: pushTargets.length,
    };
  } finally {
    await context?.close?.().catch(() => {});
    await browser?.close?.().catch(() => {});
  }
}

module.exports = {
  createGstPortalCaptchaSession,
  fetchPortalImsRowsViaPlaywright,
  fetchImsInteractiveBrowser,
  pushImsActionsInteractiveBrowser,
  buildGstPortalImsErrorMessage,
  getRecentImsPortalLogs,
};
