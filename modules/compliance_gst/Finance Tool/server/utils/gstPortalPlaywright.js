const DEFAULT_TIMEOUT_MS = 60000;
const DEFAULT_MAX_ATTEMPTS = 3;
const PORTAL_HOME_URL = 'https://services.gst.gov.in/services/searchtp';
const PORTAL_FY_URL = 'https://services.gst.gov.in/services/api/dropdownfinyear';
const PORTAL_FILING_URL = 'https://services.gst.gov.in/services/api/search/taxpayerReturnDetails';
const REAL_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const RETRYABLE_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPROTO',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_ABORTED',
  'ERR_TIMED_OUT',
  'TARGET_CLOSED',
  'REQUEST_REJECTED',
  'PLAYWRIGHT_PAGE_FETCH_FAILED',
]);

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBoolean(value, fallback) {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function responseLooksRejected(payload) {
  if (typeof payload !== 'string') return false;
  const lowered = payload.toLowerCase();
  return lowered.includes('request rejected') || lowered.includes('access denied') || lowered.includes('support id');
}

function extractPortalRows(payload) {
  if (!payload || typeof payload !== 'object') return [];
  const filingStatus = payload.filingStatus;
  if (!Array.isArray(filingStatus)) return [];
  return filingStatus
    .flatMap((section) => (Array.isArray(section) ? section : []))
    .filter((row) => row && typeof row === 'object');
}

function resolvePortalFyValue(payload, fyStartYear) {
  const fyList = Array.isArray(payload?.data) ? payload.data : [];
  const fyToken = String(fyStartYear || '').trim();
  const matched =
    fyList.find((row) => String(row?.value || '').trim() === fyToken) ||
    fyList.find((row) => String(row?.year || '').startsWith(`${fyToken}-`));
  const portalFyValue = String(matched?.value || fyToken).trim();
  if (/^\d{4}$/.test(portalFyValue)) return portalFyValue;
  return null;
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
    const wrapped = new Error('Playwright package is not installed on backend server.');
    wrapped.code = 'PLAYWRIGHT_NOT_INSTALLED';
    wrapped.cause = error;
    throw wrapped;
  }
}

async function launchBrowser(playwright, headless) {
  const candidates = buildLaunchCandidates();
  const launchErrors = [];
  const launchBase = {
    headless,
    args: [
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage',
      '--no-sandbox',
      '--disable-gpu',
    ],
  };

  for (const candidate of candidates) {
    try {
      return await playwright.chromium.launch({
        ...launchBase,
        ...candidate,
      });
    } catch (error) {
      launchErrors.push(`${JSON.stringify(candidate)}:${String(error?.message || error)}`);
    }
  }

  const launchError = new Error(
    `Unable to launch Playwright Chromium (${launchErrors.join(' | ')})`
  );
  launchError.code = 'PLAYWRIGHT_LAUNCH_FAILED';
  throw launchError;
}

function coerceError(code, message, details = null) {
  const error = new Error(String(message || 'GST portal fetch failed.'));
  if (code) error.code = String(code);
  if (details && typeof details === 'object') {
    error.portalDetails = details;
  }
  return error;
}

function isRetryableGstPortalPlaywrightError(error) {
  const code = String(error?.code || '').trim().toUpperCase();
  if (RETRYABLE_ERROR_CODES.has(code)) return true;
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes('econnreset') ||
    message.includes('socket hang up') ||
    message.includes('timed out') ||
    message.includes('net::err_connection_reset') ||
    message.includes('net::err_connection_aborted') ||
    message.includes('net::err_timed_out') ||
    message.includes('request rejected') ||
    message.includes('target page, context or browser has been closed')
  );
}

function buildGstPortalPlaywrightErrorMessage(error, options = {}) {
  const maxAttempts = toPositiveInt(options.maxAttempts) || DEFAULT_MAX_ATTEMPTS;
  const code = String(error?.code || '').trim().toUpperCase();
  const detail = String(error?.message || '').trim();
  const lowered = detail.toLowerCase();

  if (code === 'PLAYWRIGHT_NOT_INSTALLED') {
    return 'Playwright is not installed on backend server. Run npm install in GST backend and retry.';
  }
  if (code === 'PLAYWRIGHT_LAUNCH_FAILED') {
    return 'GST portal browser launch failed. Verify Chrome/Edge availability on backend host and retry.';
  }
  if (code === 'REQUEST_REJECTED' || lowered.includes('request rejected')) {
    return 'GST portal request was rejected. Retry after a short wait.';
  }
  if (code === 'FY_HTTP_STATUS' || code === 'FILING_HTTP_STATUS') {
    return `GST portal responded with non-200 status: ${detail}`;
  }
  if (code === 'GST_PORTAL_ERROR') {
    return `GST portal returned an error response: ${detail}`;
  }
  if (
    code === 'ECONNRESET' ||
    lowered.includes('econnreset') ||
    lowered.includes('net::err_connection_reset') ||
    lowered.includes('socket hang up')
  ) {
    return `GST portal connection was reset. Auto-retry was attempted ${maxAttempts} times; please retry once.`;
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNABORTED' || lowered.includes('timeout') || lowered.includes('timed out')) {
    return `GST portal timed out. Auto-retry was attempted ${maxAttempts} times; please retry.`;
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || lowered.includes('dns') || lowered.includes('name resolution')) {
    return 'GST portal host resolution failed. Check backend DNS/network connectivity and retry.';
  }
  if (detail) {
    return `GST portal fetch failed: ${detail}`;
  }
  return 'Failed to fetch filing summary from GST portal.';
}

async function runPortalFetchInPage(page, gstin, fyStartYear) {
  return page.evaluate(
    async ({ gstin: gstinParam, fyStartYear: fyStartYearParam, fyUrl, filingUrl }) => {
      const headers = {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json;charset=UTF-8',
      };

      const parseResponse = async (response) => {
        const text = await response.text();
        let data = text;
        try {
          data = JSON.parse(text);
        } catch (_error) {
          // keep text payload
        }
        return { status: response.status, text, data };
      };

      const looksRejected = (value) => {
        if (typeof value !== 'string') return false;
        const lowered = value.toLowerCase();
        return lowered.includes('request rejected') || lowered.includes('access denied') || lowered.includes('support id');
      };

      try {
        const fyEndpoint = `${fyUrl}?${new URLSearchParams({ gstin: gstinParam }).toString()}`;
        const fyResponse = await fetch(fyEndpoint, {
          method: 'GET',
          credentials: 'include',
          headers,
        });
        const fyParsed = await parseResponse(fyResponse);
        if (fyParsed.status !== 200) {
          return {
            ok: false,
            code: 'FY_HTTP_STATUS',
            message: `GST portal FY lookup failed with status ${fyParsed.status}.`,
            details: { status: fyParsed.status },
          };
        }
        if (looksRejected(fyParsed.text) || looksRejected(fyParsed.data)) {
          return { ok: false, code: 'REQUEST_REJECTED', message: 'GST portal request rejected. Please retry after a short wait.' };
        }

        const fyList = Array.isArray(fyParsed.data?.data) ? fyParsed.data.data : [];
        const fyToken = String(fyStartYearParam || '').trim();
        const matched =
          fyList.find((row) => String(row?.value || '').trim() === fyToken) ||
          fyList.find((row) => String(row?.year || '').startsWith(`${fyToken}-`));
        const portalFyValue = String(matched?.value || fyToken).trim();
        if (!/^\d{4}$/.test(portalFyValue)) {
          return { ok: false, code: 'INVALID_PORTAL_FY', message: 'GST portal did not return a valid FY selector value.' };
        }

        const filingResponse = await fetch(filingUrl, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ gstin: gstinParam, fy: portalFyValue }),
        });
        const filingParsed = await parseResponse(filingResponse);
        if (filingParsed.status !== 200) {
          return {
            ok: false,
            code: 'FILING_HTTP_STATUS',
            message: `GST portal filing lookup failed with status ${filingParsed.status}.`,
            details: { status: filingParsed.status },
          };
        }
        if (looksRejected(filingParsed.text) || looksRejected(filingParsed.data)) {
          return { ok: false, code: 'REQUEST_REJECTED', message: 'GST portal request rejected. Please retry after a short wait.' };
        }
        if (filingParsed.data?.errorCode && filingParsed.data.errorCode !== 'RET13510') {
          return {
            ok: false,
            code: 'GST_PORTAL_ERROR',
            message: `GST portal returned ${filingParsed.data.errorCode}.`,
            details: { errorCode: filingParsed.data.errorCode },
          };
        }

        return {
          ok: true,
          data: {
            fyPayload: fyParsed.data,
            filingPayload: filingParsed.data,
            portalFyValue,
            fyStatus: fyParsed.status,
            filingStatus: filingParsed.status,
          },
        };
      } catch (error) {
        return {
          ok: false,
          code: 'PLAYWRIGHT_PAGE_FETCH_FAILED',
          message: `GST portal browser fetch failed: ${String(error?.message || error)}`,
        };
      }
    },
    {
      gstin: String(gstin || '').trim().toUpperCase(),
      fyStartYear: String(fyStartYear || '').trim(),
      fyUrl: PORTAL_FY_URL,
      filingUrl: PORTAL_FILING_URL,
    }
  );
}

async function fetchPortalReturnStatusRowsViaPlaywright(gstin, fyStartYear, options = {}) {
  const normalizedGstin = String(gstin || '').trim().toUpperCase();
  const normalizedFy = String(fyStartYear || '').trim();
  if (!/^[0-9A-Z]{15}$/.test(normalizedGstin)) {
    throw coerceError('INVALID_GSTIN', 'Invalid GSTIN provided for GST portal fetch.');
  }
  if (!/^\d{4}$/.test(normalizedFy)) {
    throw coerceError('INVALID_FY', 'Invalid financial year start provided for GST portal fetch.');
  }

  const maxAttempts = toPositiveInt(options.maxAttempts) || DEFAULT_MAX_ATTEMPTS;
  const timeoutMs = toPositiveInt(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const headless = parseBoolean(options.headless, parseBoolean(process.env.GST_PORTAL_PLAYWRIGHT_HEADLESS, true));

  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let browser = null;
    let context = null;
    try {
      const playwright = await getPlaywrightModule();
      browser = await launchBrowser(playwright, headless);
      context = await browser.newContext({
        userAgent: REAL_USER_AGENT,
        viewport: { width: 1366, height: 768 },
        locale: 'en-IN',
        timezoneId: 'Asia/Kolkata',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);
      await page.goto(PORTAL_HOME_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await page.waitForTimeout(450);

      const portalResult = await runPortalFetchInPage(page, normalizedGstin, normalizedFy);
      if (!portalResult?.ok) {
        throw coerceError(
          portalResult?.code || 'GST_PORTAL_PLAYWRIGHT_FAILED',
          portalResult?.message || 'GST portal fetch failed.',
          portalResult?.details || null
        );
      }

      const fyPayload = portalResult?.data?.fyPayload || null;
      const filingPayload = portalResult?.data?.filingPayload || null;
      const portalFyValue = resolvePortalFyValue(fyPayload, normalizedFy) || String(portalResult?.data?.portalFyValue || '').trim();
      if (!portalFyValue || !/^\d{4}$/.test(portalFyValue)) {
        throw coerceError('INVALID_PORTAL_FY', 'GST portal did not return a valid FY selector value.');
      }

      if (responseLooksRejected(typeof filingPayload === 'string' ? filingPayload : null)) {
        throw coerceError('REQUEST_REJECTED', 'GST portal request rejected. Please retry after a short wait.');
      }

      const rows = extractPortalRows(filingPayload);
      return {
        rows,
        portalFyValue,
        fyStatus: Number(portalResult?.data?.fyStatus) || 0,
        filingStatus: Number(portalResult?.data?.filingStatus) || 0,
        attemptsUsed: attempt,
        transport: 'PLAYWRIGHT',
      };
    } catch (error) {
      lastError = error;
      if (!isRetryableGstPortalPlaywrightError(error) || attempt >= maxAttempts) {
        throw error;
      }
      const delayMs = Math.min(2000, attempt * 700);
      console.warn(`GST portal Playwright retry ${attempt}/${maxAttempts} after ${delayMs}ms:`, error?.code || error?.message);
      await sleep(delayMs);
    } finally {
      await context?.close?.().catch(() => {});
      await browser?.close?.().catch(() => {});
    }
  }

  throw lastError || coerceError('GST_PORTAL_PLAYWRIGHT_FAILED', 'GST portal fetch failed.');
}

module.exports = {
  fetchPortalReturnStatusRowsViaPlaywright,
  isRetryableGstPortalPlaywrightError,
  buildGstPortalPlaywrightErrorMessage,
};
