import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, createEntity, pushAudit } from '../store/db.js';
import { service } from './coreService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const downloadRoot = path.resolve(__dirname, '../../downloads');
const debugRoot = path.resolve(__dirname, '../../../debug');

const STATES = {
  HOME_PAGE: 'HOME_PAGE',
  LOGIN_LINK_VISIBLE: 'LOGIN_LINK_VISIBLE',
  USER_ID_PAGE: 'USER_ID_PAGE',
  PASSWORD_PAGE: 'PASSWORD_PAGE',
  CONFIRMATION_REQUIRED: 'CONFIRMATION_REQUIRED',
  OTP_REQUIRED: 'OTP_REQUIRED',
  CAPTCHA_REQUIRED: 'CAPTCHA_REQUIRED',
  LOGIN_SUCCESS: 'LOGIN_SUCCESS',
  LOADER_VISIBLE: 'LOADER_VISIBLE',
  MENU_READY: 'MENU_READY',
  EFILE_SELECTED: 'EFILE_SELECTED',
  ITR_SELECTED: 'ITR_SELECTED',
  VIEW_26AS_SELECTED: 'VIEW_26AS_SELECTED',
  REDIRECT_TO_TRACES: 'REDIRECT_TO_TRACES',
  TRACES_PROCEED_PAGE: 'TRACES_PROCEED_PAGE',
  TRACES_AY_PAGE: 'TRACES_AY_PAGE',
  TRACES_VIEW_READY: 'TRACES_VIEW_READY',
  PDF_READY: 'PDF_READY',
  PARSE_READY: 'PARSE_READY',
  SYNC_COMPLETE: 'SYNC_COMPLETE',
  SYNC_FAILED: 'SYNC_FAILED'
};

const incomeTaxSelectors = {
  loginLink: [
    'a.btn.login[href*="/iec/foservices/#/login"]',
    'a[aria-label="Login button"]',
    'a.login',
    'a[href*="#/login"]'
  ],
  panInput: [
    '#panAdhaarUserId',
    'input[name="panAdhaarUserId"]',
    'input[placeholder*="PAN"]',
    'input[placeholder*="Aadhaar"]',
    'input[placeholder*="User ID"]'
  ],
  continueAfterPan: [
    'button.large-button-primary',
    'button:has-text("Continue")'
  ],
  confirmation: [
    'input[type="checkbox"]',
    'mat-checkbox',
    'label:has-text("confirm")',
    'label:has-text("secure")',
    'label:has-text("Please confirm")'
  ],
  passwordInput: [
    '#loginPasswordField',
    'input[name="loginPasswordField"]',
    'input[type="password"]'
  ],
  continueAfterPassword: [
    'button.large-button-primary.marTop26',
    'button:has-text("Continue")'
  ],
  loader: ['.cdk-overlay-backdrop.customLoaderBackdrop'],
  efile: ['span:has-text("e-File")', '.mat-mdc-list-item-unscoped-content:has-text("e-File")'],
  itr: ['span:has-text("Income Tax Returns")', '.mat-mdc-list-item-unscoped-content:has-text("Income Tax Returns")'],
  view26as: ['a:has-text("View Form 26AS")', 'span:has-text("View Form 26AS")'],
  otp: ['input[name*=otp]', 'input[id*=otp]', 'input[placeholder*=OTP]'],
  captcha: ['input[name*=captcha]', 'input[id*=captcha]', 'input[placeholder*=CAPTCHA]']
};

const tracesSelectors = {
  proceed: [
    'input[type="submit"][value="Proceed to View Annual Tax Statement"]',
    'input[value*="Proceed"]',
    'input[value*="Annual Tax Statement"]'
  ],
  assessmentYear: ['#AssessmentYearDropDown'],
  viewType: ['#viewType'],
  viewDownload: ['#btnSubmit', 'input[type="button"][value="View / Download"]', 'input[value*="View"]'],
  pdfBtn: ['#pdfBtn', 'input[type="button"][value="Export as PDF"]', 'input[value*="PDF"]']
};

const REAL_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function ensureFolders() {
  if (!fs.existsSync(downloadRoot)) fs.mkdirSync(downloadRoot, { recursive: true });
  if (!fs.existsSync(debugRoot)) fs.mkdirSync(debugRoot, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function humanPause(min = 300, max = 900) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  await sleep(ms);
}

function updateRun(run, patch) {
  Object.assign(run, patch, { updatedAt: new Date().toISOString() });
}

function sanitizeEntity(entityName) {
  return String(entityName || 'ENTITY').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function ayStartYear(assessmentYear) {
  const start = Number(String(assessmentYear || '').split('-')[0]);
  if (Number.isFinite(start)) return String(start);
  return '';
}

function mapStatusFromState(state) {
  if (state === STATES.OTP_REQUIRED) return 'OTP Required';
  if (state === STATES.CAPTCHA_REQUIRED) return 'CAPTCHA Required';
  if (state === STATES.SYNC_COMPLETE) return 'Preview Ready';
  if (state === STATES.SYNC_FAILED) return 'Failed';
  if ([STATES.TRACES_VIEW_READY, STATES.PDF_READY, STATES.PARSE_READY, STATES.REDIRECT_TO_TRACES].includes(state)) return 'Parsing';
  return 'Downloading';
}

async function getPlaywright() {
  try {
    return await import('playwright');
  } catch {
    return null;
  }
}

async function isVisible(page, selector) {
  return page.locator(selector).first().isVisible().catch(() => false);
}

async function findVisible(page, selectors) {
  for (const sel of selectors) {
    if (await isVisible(page, sel)) return sel;
  }
  return null;
}

async function clickFirstVisible(page, selectors, missingSelectorLabel) {
  const found = await findVisible(page, selectors);
  if (!found) throw new Error(`Missing selector: ${missingSelectorLabel}`);
  await humanPause();
  await page.locator(found).first().click({ timeout: 8000 });
  await humanPause();
  return found;
}

async function fillFirstVisible(page, selectors, value, missingSelectorLabel) {
  const found = await findVisible(page, selectors);
  if (!found) throw new Error(`Missing selector: ${missingSelectorLabel}`);
  await humanPause();
  await page.locator(found).first().fill(value);
  await humanPause();
  return found;
}

async function saveDebugArtifacts(run, page, state, missingSelector, error) {
  ensureFolders();
  const runFolder = path.join(debugRoot, run.id);
  if (!fs.existsSync(runFolder)) fs.mkdirSync(runFolder, { recursive: true });
  const now = Date.now();
  const url = page ? page.url() : '';
  const title = page ? await page.title().catch(() => '') : '';
  const html = page ? await page.content().catch(() => '') : '';
  if (page) {
    const screenshotPath = path.join(runFolder, `failure_${now}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
  }
  fs.writeFileSync(path.join(runFolder, `snapshot_${now}.html`), html || '', 'utf8');
  fs.writeFileSync(
    path.join(runFolder, `debug_${now}.json`),
    JSON.stringify({
      run_id: run.id,
      detected_state: state,
      missing_selector: missingSelector || '',
      error_message: error?.message || String(error || ''),
      current_url: url,
      page_title: title,
      created_at: new Date().toISOString()
    }, null, 2),
    'utf8'
  );
}

function findSession(run) {
  return db.form26ASSyncSessions.find((x) => x.id === run.sessionId);
}

async function setRunState(run, state, message) {
  const session = findSession(run);
  updateRun(run, { detectedState: state, status: mapStatusFromState(state), message });
  if (session) {
    session.status = mapStatusFromState(state);
    session.updatedAt = new Date().toISOString();
  }
}

async function detectAuthChallenge(page) {
  if (await findVisible(page, incomeTaxSelectors.otp)) return STATES.OTP_REQUIRED;
  if (await findVisible(page, incomeTaxSelectors.captcha)) return STATES.CAPTCHA_REQUIRED;
  return null;
}

async function proceedToTracesFromIncomeTax(run) {
  const page = run.page;
  await setRunState(run, STATES.MENU_READY, 'Dashboard/menu check');
  if (await findVisible(page, incomeTaxSelectors.loader)) {
    await setRunState(run, STATES.LOADER_VISIBLE, 'Waiting for loader to disappear');
    await page.locator('.cdk-overlay-backdrop').first().waitFor({ state: 'hidden', timeout: 40000 }).catch(() => {});
  }
  await clickFirstVisible(page, incomeTaxSelectors.efile, 'e-File menu');
  await setRunState(run, STATES.EFILE_SELECTED, 'e-File selected');
  await clickFirstVisible(page, incomeTaxSelectors.itr, 'Income Tax Returns menu');
  await setRunState(run, STATES.ITR_SELECTED, 'Income Tax Returns selected');
  await clickFirstVisible(page, incomeTaxSelectors.view26as, 'View Form 26AS');
  await setRunState(run, STATES.VIEW_26AS_SELECTED, 'View Form 26AS selected');

  await page.waitForURL(/tdscpc\.gov\.in|view26ASThrdPrty\.xhtml|traces/i, { timeout: 60000 }).catch(() => {});
  const url = page.url();
  if (!/tdscpc\.gov\.in|view26ASThrdPrty\.xhtml|traces/i.test(url)) {
    throw new Error(`Missing selector: TRACES redirect URL not detected (current: ${url})`);
  }
  await setRunState(run, STATES.REDIRECT_TO_TRACES, 'Redirected to TRACES');
}

async function executeTracesFlow(run, actorId) {
  const page = run.page;
  const session = findSession(run);
  await page.waitForURL(/tdscpc\.gov\.in|view26ASThrdPrty\.xhtml/i, { timeout: 90000 }).catch(() => {});
  if (await isPermissionDeniedPage(page)) {
    throw new Error(`Permission denied/expired TRACES route at ${page.url()}`);
  }

  await clickFirstVisible(page, tracesSelectors.proceed, 'TRACES proceed button');
  await setRunState(run, STATES.TRACES_PROCEED_PAGE, 'Proceed clicked on TRACES');

  await setRunState(run, STATES.TRACES_AY_PAGE, 'Selecting assessment year and view type');
  const ayStart = ayStartYear(session?.assessment_year || run.assessmentYear);
  if (!ayStart) throw new Error('Missing selector: Assessment year start value not derivable');
  await page.selectOption(tracesSelectors.assessmentYear[0], ayStart).catch(() => {
    throw new Error(`Missing selector: ${tracesSelectors.assessmentYear[0]}`);
  });

  const viewTypeOptions = await page.locator(`${tracesSelectors.viewType[0]} option`).allTextContents().catch(() => []);
  const hasHtml = viewTypeOptions.some((x) => /html/i.test(x));
  if (hasHtml) {
    await page.selectOption(tracesSelectors.viewType[0], { label: /html/i }).catch(() => {});
  } else {
    await page.selectOption(tracesSelectors.viewType[0], { label: /text/i }).catch(() => {});
  }
  await clickFirstVisible(page, tracesSelectors.viewDownload, 'TRACES view/download button');
  await setRunState(run, STATES.TRACES_VIEW_READY, 'TRACES view prepared');

  const pdfEnabled = await page.locator('#pdfBtn:not([disabled])').first().isVisible().catch(() => false);
  if (pdfEnabled) {
    await setRunState(run, STATES.PDF_READY, 'PDF button enabled');
    const dlPromise = page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
    await clickFirstVisible(page, tracesSelectors.pdfBtn, 'TRACES PDF export button');
    const dl = await dlPromise;
    if (dl) {
      const entitySafe = sanitizeEntity(session?.entity_name);
      const targetName = `26AS_${session?.financial_year}_${entitySafe}.pdf`;
      const runDir = path.join(downloadRoot, run.id);
      if (!fs.existsSync(runDir)) fs.mkdirSync(runDir, { recursive: true });
      const targetPath = path.join(runDir, targetName);
      await dl.saveAs(targetPath);
      const rawText = fs.readFileSync(targetPath, 'utf8');
      service.attachAndParse26ASFile({
        sessionId: run.sessionId,
        fileName: targetName,
        rawText,
        sourceType: run.portalType === 'TRACES' ? 'TRACES Portal' : 'Income Tax Portal'
      }, actorId);
      await setRunState(run, STATES.SYNC_COMPLETE, 'PDF downloaded and parsed');
      updateRun(run, { downloadFile: targetPath, pdfUnavailable: false });
      return;
    }
  }

  const html = await page.content();
  const entitySafe = sanitizeEntity(session?.entity_name);
  const htmlName = `26AS_${session?.financial_year}_${entitySafe}.xlsx`;
  service.attachAndParse26ASFile({
    sessionId: run.sessionId,
    fileName: htmlName,
    rawText: html,
    sourceType: run.portalType === 'TRACES' ? 'TRACES Portal' : 'Income Tax Portal'
  }, actorId);
  await setRunState(run, STATES.PARSE_READY, 'PDF unavailable; parsed HTML and enabled Excel flow');
  await setRunState(run, STATES.SYNC_COMPLETE, 'Sync complete via HTML parse');
  updateRun(run, { pdfUnavailable: true, message: 'PDF unavailable on TRACES. HTML parsed and Excel is available.' });
}

async function runIncomeTaxFlow(run) {
  const page = run.page;
  await setRunState(run, STATES.HOME_PAGE, 'Income Tax home opened');
  const loginSelector = await findVisible(page, incomeTaxSelectors.loginLink);
  if (!loginSelector) throw new Error('Missing selector: Income Tax login link');
  await Promise.all([
    page.waitForURL(/foservices/i, { timeout: 90000 }),
    (async () => {
      await humanPause();
      await page.click(loginSelector);
      await humanPause();
    })()
  ]);
  await setRunState(run, STATES.LOGIN_LINK_VISIBLE, 'Login clicked');

  await fillFirstVisible(page, incomeTaxSelectors.panInput, run.pan, 'PAN/User ID input');
  await setRunState(run, STATES.USER_ID_PAGE, 'PAN entered');
  await clickFirstVisible(page, incomeTaxSelectors.continueAfterPan, 'Continue after PAN');

  const confirmSel = await findVisible(page, incomeTaxSelectors.confirmation);
  if (confirmSel) {
    await setRunState(run, STATES.CONFIRMATION_REQUIRED, 'Confirmation required');
    await page.locator(confirmSel).first().click({ timeout: 8000 }).catch(() => {});
  }

  await fillFirstVisible(page, incomeTaxSelectors.passwordInput, run.password, 'Password input');
  await setRunState(run, STATES.PASSWORD_PAGE, 'Password entered');
  await clickFirstVisible(page, incomeTaxSelectors.continueAfterPassword, 'Continue after password');

  const challenge = await detectAuthChallenge(page);
  if (challenge) {
    await setRunState(run, challenge, challenge === STATES.OTP_REQUIRED ? 'OTP required' : 'CAPTCHA required');
    return;
  }
  await setRunState(run, STATES.LOGIN_SUCCESS, 'Logged in successfully');
  await proceedToTracesFromIncomeTax(run);
}

async function continueAfterChallenge(run, actorId) {
  const page = run.page;
  const challenge = await detectAuthChallenge(page);
  if (challenge) {
    await setRunState(run, challenge, challenge === STATES.OTP_REQUIRED ? 'OTP still required' : 'CAPTCHA still required');
    return run;
  }

  if (run.portalType === 'IT_PORTAL') {
    const url = page.url();
    if (!/tdscpc\.gov\.in|view26ASThrdPrty\.xhtml|traces/i.test(url)) {
      await setRunState(run, STATES.LOGIN_SUCCESS, 'Auth complete; continuing navigation');
      await proceedToTracesFromIncomeTax(run);
    }
  }
  await executeTracesFlow(run, actorId);
  return run;
}

async function isPermissionDeniedPage(page) {
  const title = await page.title().catch(() => '');
  const bodyText = await page.locator('body').innerText().catch(() => '');
  const url = page.url().toLowerCase();
  const text = `${title}\n${bodyText}`.toLowerCase();
  return text.includes('permission denied')
    || text.includes('404 not found')
    || url.includes('servfeatureexpiry')
    || url.includes('/en/servfeatureexpiry.html');
}

async function recoverFromPermissionDenied(run) {
  const page = run.page;
  await setRunState(run, STATES.SYNC_FAILED, 'TRACES permission denied detected');
  updateRun(run, {
    error: 'Permission denied by TRACES direct access. Use Income Tax Portal route or manual upload fallback.',
    message: 'Permission denied by TRACES direct access. Switching to fallback path.'
  });
  const session = findSession(run);
  if (session) {
    session.status = 'Retry Required';
    session.error_message = 'Permission denied by TRACES direct access';
    session.updatedAt = new Date().toISOString();
  }
  await saveDebugArtifacts(run, page, run.detectedState, 'TRACES access gate', new Error('Permission denied'));
}

export const portalAutomation = {
  async start({ sessionId, portalType, pan, password, financialYear, assessmentYear, actorId = 'system' }) {
    ensureFolders();
    const session = db.form26ASSyncSessions.find((x) => x.id === sessionId);
    if (!session) throw new Error('Sync session not found');

    const run = createEntity({
      sessionId,
      sync_batch_id: session.sync_batch_id,
      portalType,
      pan: String(pan || '').toUpperCase(),
      password: String(password || ''),
      financialYear,
      assessmentYear,
      status: 'Login Required',
      detectedState: STATES.HOME_PAGE,
      message: 'Initializing portal automation',
      error: '',
      downloadFile: '',
      debugPath: path.join(debugRoot, sessionId),
      pdfUnavailable: false,
      restartAttempts: 0
    });
    db.portalAutomationRuns.push(run);
    pushAudit(actorId, 'PORTAL_AUTOMATION_START', 'PortalAutomationRun', run.id, null, { sessionId, portalType, financialYear });

    const playwright = await getPlaywright();
    if (!playwright) {
      await setRunState(run, STATES.SYNC_FAILED, 'Playwright missing');
      run.error = 'Playwright not installed';
      session.status = 'Failed';
      session.error_message = 'Playwright not installed';
      return this.status(run.id);
    }

    const browser = await playwright.chromium.launch({ headless: false, slowMo: 100 });
    const context = await browser.newContext({
      acceptDownloads: true,
      userAgent: REAL_USER_AGENT,
      locale: 'en-IN',
      timezoneId: 'Asia/Kolkata',
      viewport: { width: 1366, height: 768 }
    });
    const page = await context.newPage();
    run.browser = browser;
    run.context = context;
    run.page = page;

    try {
      const startUrl = 'https://www.incometax.gov.in/iec/foportal/';
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await runIncomeTaxFlow(run);
      if ([STATES.OTP_REQUIRED, STATES.CAPTCHA_REQUIRED].includes(run.detectedState)) return this.status(run.id);

      if (await isPermissionDeniedPage(page)) {
        await recoverFromPermissionDenied(run);
        updateRun(run, { restartAttempts: (run.restartAttempts || 0) + 1 });
        await page.goto('https://www.incometax.gov.in/iec/foportal/', { waitUntil: 'domcontentloaded', timeout: 120000 });
        await runIncomeTaxFlow(run);
        if ([STATES.OTP_REQUIRED, STATES.CAPTCHA_REQUIRED].includes(run.detectedState)) return this.status(run.id);
      }

      await executeTracesFlow(run, actorId);
      pushAudit(actorId, 'PORTAL_AUTOMATION_SUCCESS', 'PortalAutomationRun', run.id, null, { detectedState: run.detectedState, status: run.status });
      return this.status(run.id);
    } catch (error) {
      run.error = error.message || String(error);
      await setRunState(run, STATES.SYNC_FAILED, `Automation failed: ${run.error}`);
      const missingSelector = /Missing selector:\s*(.*)/i.exec(run.error)?.[1] || '';
      await saveDebugArtifacts(run, page, run.detectedState, missingSelector, error);
      const s = findSession(run);
      if (s) {
        s.status = 'Failed';
        s.error_message = run.error;
      }
      pushAudit(actorId, 'PORTAL_AUTOMATION_FAILED', 'PortalAutomationRun', run.id, null, { detectedState: run.detectedState, error: run.error });
      return this.status(run.id);
    }
  },

  async submitOtp(runId, otp, actorId = 'system') {
    const run = db.portalAutomationRuns.find((x) => x.id === runId);
    if (!run) throw new Error('Automation run not found');
    if (!run.page) throw new Error('Automation browser is not available');
    try {
      await fillFirstVisible(run.page, incomeTaxSelectors.otp, otp, 'OTP input');
      await run.page.keyboard.press('Enter').catch(() => {});
      return await continueAfterChallenge(run, actorId);
    } catch (error) {
      run.error = error.message || String(error);
      await setRunState(run, STATES.SYNC_FAILED, `OTP submit failed: ${run.error}`);
      await saveDebugArtifacts(run, run.page, run.detectedState, 'OTP input', error);
      throw error;
    }
  },

  async submitCaptcha(runId, captcha, actorId = 'system') {
    const run = db.portalAutomationRuns.find((x) => x.id === runId);
    if (!run) throw new Error('Automation run not found');
    if (!run.page) throw new Error('Automation browser is not available');
    try {
      await fillFirstVisible(run.page, incomeTaxSelectors.captcha, captcha, 'CAPTCHA input');
      await run.page.keyboard.press('Enter').catch(() => {});
      return await continueAfterChallenge(run, actorId);
    } catch (error) {
      run.error = error.message || String(error);
      await setRunState(run, STATES.SYNC_FAILED, `CAPTCHA submit failed: ${run.error}`);
      await saveDebugArtifacts(run, run.page, run.detectedState, 'CAPTCHA input', error);
      throw error;
    }
  },

  async continueFromCurrentPage(runId, actorId = 'system') {
    const run = db.portalAutomationRuns.find((x) => x.id === runId);
    if (!run) throw new Error('Automation run not found');
    if (!run.page) throw new Error('Automation browser is not available');
    try {
      const challenge = await detectAuthChallenge(run.page);
      if (challenge === STATES.OTP_REQUIRED || challenge === STATES.CAPTCHA_REQUIRED) {
        await setRunState(run, challenge, challenge === STATES.OTP_REQUIRED ? 'OTP required before resume' : 'CAPTCHA required before resume');
        return this.status(run.id);
      }
      const currentUrl = run.page.url();
      if (/tdscpc\.gov\.in|view26ASThrdPrty\.xhtml|traces/i.test(currentUrl)) {
        await executeTracesFlow(run, actorId);
        return this.status(run.id);
      }
      if (run.portalType === 'IT_PORTAL') {
        await proceedToTracesFromIncomeTax(run);
        await executeTracesFlow(run, actorId);
        return this.status(run.id);
      }
      throw new Error(`Unknown page state at URL: ${currentUrl}`);
    } catch (error) {
      run.error = error.message || String(error);
      await setRunState(run, STATES.SYNC_FAILED, `Manual resume failed: ${run.error}`);
      await saveDebugArtifacts(run, run.page, run.detectedState, 'manual-resume', error);
      throw error;
    }
  },

  async close(runId) {
    const run = db.portalAutomationRuns.find((x) => x.id === runId);
    if (!run) return { ok: true };
    await run.page?.close?.().catch(() => {});
    await run.context?.close?.().catch(() => {});
    await run.browser?.close?.().catch(() => {});
    delete run.page;
    delete run.context;
    delete run.browser;
    return { ok: true };
  },

  status(runId) {
    const run = db.portalAutomationRuns.find((x) => x.id === runId);
    if (!run) throw new Error('Automation run not found');
    const { browser, context, page, password, ...rest } = run;
    return rest;
  }
};
