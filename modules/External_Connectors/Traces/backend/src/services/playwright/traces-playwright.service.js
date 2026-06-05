
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { chromium } from 'playwright';
import { safeStep } from '../../utils/safeStep.js';
import { tracesSelectors } from '../../selectors/traces.selectors.js';

const requestedDownloadColumns = [
  'Request Date',
  'Request Number',
  'Financial Year',
  'Quarter',
  'Form Type',
  'File Processed',
  'Status'
];

const taxpayerRequestedDownloadColumns = [
  'Request Date',
  'Request Number',
  'Assessment Year',
  'Form Type',
  'Ack No.',
  'File Processed',
  'Status',
  'Remarks'
];

const statementStatusColumns = [
  'Token Number',
  'Statement Type',
  'Financial Year',
  'Quarter',
  'Form Type',
  'Date of Filing',
  'Status',
  'Status As On Date',
  'Remarks'
];
const DEFAULT_TRACES_LOGIN_URL = 'https://traces.tdscpc.gov.in/auth/login/loginScreen';
const CAPTCHA_POINTS = {
  x: 355,
  y: 685,
  width: 384,
  height: 69
};
const CAPTCHA_CLIP = CAPTCHA_POINTS;
const TAXPAYER_CAPTCHA_CLIP = {
  x: 355,
  y: 565,
  width: 390,
  height: 70
};
const CAPTCHA_REFRESH_CLICK = {
  x: 580,
  y: 729
};
const CAPTCHA_DOM_SELECTORS = {
  deductor: [
    'flt-semantics#flt-semantic-node-133[role="img"]',
    'flt-semantics[role="img"][style*="width: 367px"][style*="height: 52px"]'
  ],
  taxpayer: [
    'flt-semantics#flt-semantic-node-98[role="img"]',
    'flt-semantics[role="img"][style*="width: 367px"][style*="height: 52px"]'
  ]
};
const CAPTCHA_CAPTURE_AFTER_LOAD_DELAY_MS = Number.parseInt(process.env.TRACES_CAPTCHA_CAPTURE_AFTER_LOAD_DELAY_MS || '400', 10) || 400;
const CAPTCHA_READY_WAIT_TIMEOUT_MS = Number.parseInt(process.env.TRACES_CAPTCHA_READY_WAIT_TIMEOUT_MS || '6000', 10) || 6000;
const LOGIN_USER_ID_BACKSPACE_COUNT = 16;
const LOGIN_PASSWORD_BACKSPACE_COUNT = 15;
const LOGIN_CAPTCHA_BACKSPACE_COUNT = 6;
const SESSION_TYPES = {
  DEDUCTOR: 'deductor',
  TAXPAYER: 'taxpayer'
};
const TAXPAYER_PROFILE_ALERT_MESSAGE = "Alert : Kindly ‘Verify and Update Profile’ information to ensure that you’re able to login to TRACES Portal and to avoid any inconvenience.";
const TAXPAYER_PROFILE_ALERT_FRONTEND_MESSAGE = `${TAXPAYER_PROFILE_ALERT_MESSAGE}\n\nGo to TRACES original portal and verify your profile with OTP to continue in future.`;
const INVALID_PASSWORD_FRONTEND_MESSAGE = 'Entered password is Incorrect';
const INVALID_PASSWORD_DOM_SELECTORS = [
  'flt-semantics#flt-semantic-node-45',
  'flt-semantics#flt-semantic-node-133'
];
const INVALID_CAPTCHA_FRONTEND_MESSAGE = 'Entered Incorrect Captcha';
const INVALID_CAPTCHA_DOM_SELECTORS = [
  'flt-semantics#flt-semantic-node-21',
  'flt-semantics#flt-semantic-node-22'
];
const TAXPAYER_PROFILE_ALERT_MESSAGE_SAFE = "Alert : Kindly 'Verify and Update Profile' information to ensure that you're able to login to TRACES Portal and to avoid any inconvenience.";
const TAXPAYER_PROFILE_ALERT_FRONTEND_MESSAGE_SAFE = `${TAXPAYER_PROFILE_ALERT_MESSAGE_SAFE}\n\nGo to TRACES original portal and verify your profile with OTP to continue in future.`;
const TAXPAYER_OTP_MODE_SELECTION_RESPONSE = {
  success: true,
  requiresOtpModeSelection: true,
  sessionType: SESSION_TYPES.TAXPAYER,
  dialogType: 'TAXPAYER_OTP_MODE_SELECTION',
  title: 'Select OTP Mode',
  message: 'Select mode to receive the OTP for logging in as a Tax Payer.',
  otpModes: [
    { value: 'mobile', label: 'Registered Mobile Number' },
    { value: 'email', label: 'Registered Email Address' }
  ]
};

class TracesPlaywrightService {
  constructor() {
    this.sessions = new Map();
    this.actionQueues = new Map();
    this.actionStates = new Map();
  }

  normalizeSessionType(value) {
    const normalized = String(value || SESSION_TYPES.DEDUCTOR).trim().toLowerCase();
    if (normalized === SESSION_TYPES.TAXPAYER || normalized === 'tax-payer' || normalized === 'tax_payer') {
      return SESSION_TYPES.TAXPAYER;
    }
    return SESSION_TYPES.DEDUCTOR;
  }

  getSessionIdentifier(session) {
    const sessionType = this.normalizeSessionType(session?.sessionType);
    const identifier = sessionType === SESSION_TYPES.TAXPAYER
      ? (session?.panNumber || session?.tracesUserId || null)
      : (session?.tracesUserId || null);
    return {
      sessionType,
      identifier,
      tanNumber: sessionType === SESSION_TYPES.DEDUCTOR ? identifier : null,
      panNumber: sessionType === SESSION_TYPES.TAXPAYER ? identifier : null
    };
  }

  getActionState(userId) {
    const key = String(userId || 'default');
    return this.actionStates.get(key) || {
      isBusy: false,
      currentActionName: null,
      lastActionAt: null
    };
  }

  async queueSessionAction(userId, actionName, action, options = {}) {
    const key = String(userId || 'default');
    const currentState = this.getActionState(key);
    if (currentState.isBusy && options.rejectIfBusy !== false) {
      return {
        success: false,
        code: 'TRACES_BUSY',
        message: `TRACES is processing another action${currentState.currentActionName ? ` (${currentState.currentActionName})` : ''}. Please wait.`
      };
    }

    const previous = options.rejectIfBusy === false
      ? (this.actionQueues.get(key) || Promise.resolve())
      : Promise.resolve();
    const queued = previous.catch(() => {}).then(async () => {
      const startedAt = new Date().toISOString();
      const nextState = {
        isBusy: true,
        currentActionName: actionName || 'unknown',
        lastActionAt: startedAt
      };
      this.actionStates.set(key, nextState);
      const session = this.sessions.get(key);
      if (session) {
        session.isBusy = true;
        session.currentActionName = nextState.currentActionName;
        session.lastActionAt = startedAt;
      }

      const timerLabel = `[traces][action][${key}][${nextState.currentActionName}] total`;
      console.time(timerLabel);
      try {
        return await action();
      } finally {
        console.timeEnd(timerLabel);
        const finishedAt = new Date().toISOString();
        this.actionStates.set(key, {
          isBusy: false,
          currentActionName: null,
          lastActionAt: finishedAt
        });
        const latestSession = this.sessions.get(key);
        if (latestSession) {
          latestSession.isBusy = false;
          latestSession.currentActionName = null;
          latestSession.lastActionAt = finishedAt;
          latestSession.lastActiveAt = finishedAt;
        }
      }
    });
    this.actionQueues.set(key, queued.catch(() => {}));
    return queued;
  }

  toSafePathPart(value) {
    return String(value || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, '_');
  }

  getTempDownloadsRoot() {
    return path.resolve(process.cwd(), process.env.DOWNLOAD_TEMP_ROOT || './downloads/tmp');
  }

  async highlightClickTarget(page, { x, y }) {
    await page.evaluate(({ x, y }) => {
      const markerId = 'codex-click-marker';
      const existing = document.getElementById(markerId);
      if (existing) existing.remove();
      const marker = document.createElement('div');
      marker.id = markerId;
      marker.style.position = 'fixed';
      marker.style.left = `${x - 8}px`;
      marker.style.top = `${y - 8}px`;
      marker.style.width = '16px';
      marker.style.height = '16px';
      marker.style.border = '3px solid #ff4d4f';
      marker.style.borderRadius = '50%';
      marker.style.zIndex = '999999';
      marker.style.pointerEvents = 'none';
      document.body.appendChild(marker);
      setTimeout(() => marker.remove(), 8000);
    }, { x, y });
  }

  async drawRedMarker(page, x, y, label = 'click') {
    await page.evaluate(({ x: markerX, y: markerY, label: markerLabel }) => {
      const marker = document.createElement('div');
      marker.setAttribute('data-traces-red-marker', markerLabel);
      marker.style.position = 'fixed';
      marker.style.left = `${markerX - 8}px`;
      marker.style.top = `${markerY - 8}px`;
      marker.style.width = '16px';
      marker.style.height = '16px';
      marker.style.border = '3px solid red';
      marker.style.borderRadius = '50%';
      marker.style.background = 'rgba(255,0,0,0.25)';
      marker.style.zIndex = '2147483647';
      marker.style.pointerEvents = 'none';

      const tag = document.createElement('div');
      tag.textContent = markerLabel;
      tag.style.position = 'fixed';
      tag.style.left = `${markerX + 12}px`;
      tag.style.top = `${markerY - 8}px`;
      tag.style.background = 'red';
      tag.style.color = 'white';
      tag.style.fontSize = '11px';
      tag.style.padding = '2px 4px';
      tag.style.borderRadius = '4px';
      tag.style.zIndex = '2147483647';
      tag.style.pointerEvents = 'none';

      document.body.appendChild(marker);
      document.body.appendChild(tag);

      setTimeout(() => {
        marker.remove();
        tag.remove();
      }, 3000);
    }, { x, y, label });

    await page.waitForTimeout(300);
  }

  async clickWithRedMarker(page, locator, label = 'click') {
    let box = await locator.boundingBox();
    if (!box) {
      await locator.scrollIntoViewIfNeeded();
      box = await locator.boundingBox();
    }

    if (!box) {
      throw new Error(`Cannot draw red marker. No bounding box for ${label}`);
    }

    const x = box.x + (box.width / 2);
    const y = box.y + (box.height / 2);
    await this.drawRedMarker(page, x, y, label);
    await page.mouse.click(x, y);
    await page.waitForTimeout(500);
  }

  async resolveLoginUserIdTarget(page) {
    return page.evaluate(() => {
      const labels = ['enter tan', 'enter your user id', 'user id', 'tan'];
      const semanticsNodes = Array.from(document.querySelectorAll('flt-semantics'));
      const semanticsTarget = semanticsNodes.find((el) => {
        const text = (el.textContent || '').toLowerCase();
        return labels.some((label) => text.includes(label));
      });

      if (semanticsTarget) {
        semanticsTarget.scrollIntoView({ block: 'center', inline: 'center' });
        const r = semanticsTarget.getBoundingClientRect();
        return {
          kind: 'semantics',
          x: r.left + (r.width / 2),
          y: r.top + (r.height / 2)
        };
      }

      const candidates = Array.from(document.querySelectorAll('input, textarea')).filter((el) => {
        const haystack = [
          el.getAttribute('placeholder') || '',
          el.getAttribute('aria-label') || '',
          el.name || '',
          el.id || ''
        ].join(' ').toLowerCase();

        return labels.some((label) => haystack.includes(label));
      });

      const domTarget = candidates[0];
      if (!domTarget) {
        return null;
      }

      domTarget.scrollIntoView({ block: 'center', inline: 'center' });
      const r = domTarget.getBoundingClientRect();
      return {
        kind: 'dom',
        x: r.left + (r.width / 2),
        y: r.top + (r.height / 2)
      };
    });
  }

  async fillKnownLoginInputs(page, tracesUserId) {
    const targetedLocators = [
      page.getByPlaceholder('Enter TAN'),
      page.locator(`xpath=${tracesSelectors.loginUserIdLabelToInput}`),
      page.locator(`xpath=${tracesSelectors.loginUserIdInput}`)
    ];

    for (const locator of targetedLocators) {
      if (!(await locator.count())) {
        continue;
      }

      try {
        const input = locator.first();
        await input.waitFor({ state: 'visible', timeout: 5000 });
        await input.click({ force: true });
        await input.fill('');
        await input.type(tracesUserId, { delay: 35 });

        let currentValue = await input.inputValue().catch(async () => input.getAttribute('value'));
        if (currentValue && currentValue.trim() === tracesUserId) {
          return true;
        }

        await input.evaluate((el, value) => {
          el.focus();
          el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.blur();
        }, tracesUserId);

        currentValue = await input.inputValue().catch(async () => input.getAttribute('value'));
        if (currentValue && currentValue.trim() === tracesUserId) {
          return true;
        }
      } catch {
        // Move to the next exact-target strategy.
      }
    }

    const selectors = [
      'flt-text-editing-host input.flt-text-editing',
      'input[placeholder*="User" i]',
      'input[placeholder*="TAN" i]',
      'input[aria-label*="User" i]',
      'input[aria-label*="TAN" i]',
      'input[name*="user" i]',
      'input[id*="user" i]',
      'input[name*="tan" i]',
      'input[id*="tan" i]',
      'input',
      'textarea'
    ];

    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      if (!(await locator.count())) {
        continue;
      }

      try {
        await locator.waitFor({ state: 'visible', timeout: 3000 });
        await locator.click({ force: true });
        await locator.fill('');
        await locator.type(tracesUserId, { delay: 35 });
        let currentValue = await locator.inputValue().catch(async () => locator.getAttribute('value'));
        if (currentValue && currentValue.trim() === tracesUserId) {
          return true;
        }

        await locator.evaluate((el, value) => {
          el.focus();
          el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Tab' }));
          el.blur();
        }, tracesUserId);

        currentValue = await locator.inputValue().catch(async () => locator.getAttribute('value'));
        if (currentValue && currentValue.trim() === tracesUserId) {
          return true;
        }
      } catch {
        // Keep iterating through candidate selectors until one accepts the value.
      }
    }

    return false;
  }

  async fillFocusedInput(page, tracesUserId) {
    return page.evaluate((value) => {
      const active = document.activeElement;
      if (!active) {
        return false;
      }

      const isEditable = (
        active.tagName === 'INPUT'
        || active.tagName === 'TEXTAREA'
        || active.getAttribute('contenteditable') === 'true'
      );

      if (!isEditable) {
        return false;
      }

      active.focus();
      if ('value' in active) {
        active.value = value;
      } else {
        active.textContent = value;
      }
      active.dispatchEvent(new Event('input', { bubbles: true }));
      active.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, tracesUserId);
  }

  async tryTabFocusUserIdInput(page, tracesUserId) {
    await page.locator('body').click({ position: { x: 40, y: 40 } }).catch(() => {});

    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(250);

      if (await this.fillFocusedInput(page, tracesUserId)) {
        await page.waitForTimeout(300);
        const currentValue = await page.evaluate(() => {
          const active = document.activeElement;
          return active && 'value' in active ? active.value : null;
        });

        if (currentValue && currentValue.trim() === tracesUserId) {
          return true;
        }
      }
    }

    return false;
  }

  async tryCoordinateUserIdClick(page, tracesUserId) {
    const viewport = page.viewportSize() || { width: 1366, height: 768 };
    const points = [
      { x: 0.29, y: 0.61 },
      { x: 0.30, y: 0.61 },
      { x: 0.31, y: 0.61 },
      { x: 0.29, y: 0.58 },
      { x: 0.31, y: 0.58 }
    ];

    for (const point of points) {
      const x = Math.round(viewport.width * point.x);
      const y = Math.round(viewport.height * point.y);

      await this.highlightClickTarget(page, { x, y });
      await page.mouse.click(x, y);
      await page.waitForTimeout(300);

      if (await this.fillFocusedInput(page, tracesUserId)) {
        await page.waitForTimeout(300);
        const currentValue = await page.evaluate(() => {
          const active = document.activeElement;
          return active && 'value' in active ? active.value : null;
        });

        if (currentValue && currentValue.trim() === tracesUserId) {
          return true;
        }
      }

      if (await this.fillKnownLoginInputs(page, tracesUserId)) {
        return true;
      }
    }

    return false;
  }

  getSessionByUser(userId) {
    const session = this.sessions.get(userId);
    if (!session) {
      return null;
    }

    if (!this.isSessionStructurallyActive(session)) {
      this.sessions.delete(userId);
      return null;
    }

    return session;
  }

  hasActiveSession(userId) {
    const session = this.sessions.get(userId);
    if (!session) {
      return false;
    }

    const active = this.isSessionStructurallyActive(session);
    if (!active) {
      this.sessions.delete(userId);
    }
    return active;
  }

  async getSessionState(userId) {
    const session = this.sessions.get(userId);
    const actionState = this.getActionState(userId);
    const stateMeta = {
      sessionKey: userId,
      currentModule: session?.currentModule || null,
      isBusy: Boolean(actionState.isBusy || session?.isBusy),
      currentActionName: actionState.currentActionName || session?.currentActionName || null
    };
    console.log('[traces] Current session map keys:', [...this.sessions.keys()]);
    if (!session) {
      return { active: false, loggedIn: false, pageAlive: false, complianceReady: false, status: 'INACTIVE', lastActiveAt: null, ...stateMeta };
    }

    const pageClosed = typeof session.page?.isClosed === 'function' ? session.page.isClosed() : true;
    stateMeta.pageAlive = Boolean(session?.page) && !pageClosed;
    console.log('[traces][status-api]', {
      sessionKey: userId,
      hasSession: Boolean(session),
      pageExists: Boolean(session?.page),
      pageClosed,
      complianceReady: session?.complianceReady,
      status: session?.status
    });

    const sessionIdentifier = this.getSessionIdentifier(session);
    if (session && session.page && !pageClosed && (session.complianceReady || session.status === 'ACTIVE')) {
      return {
        active: true,
        loggedIn: true,
        complianceReady: true,
        status: 'ACTIVE',
        lastActiveAt: session.lastActiveAt || null,
        tanNumber: sessionIdentifier.tanNumber,
        panNumber: sessionIdentifier.panNumber,
        sessionType: sessionIdentifier.sessionType,
        ...stateMeta
      };
    }

    const alive = await this.isSessionAlive(session);
    if (!alive) {
      // Do not auto-dispose here; this check can be transient during navigation.
      return { active: false, loggedIn: false, pageAlive: false, complianceReady: false, status: 'INACTIVE', lastActiveAt: session.lastActiveAt || null, ...stateMeta };
    }
    stateMeta.pageAlive = true;

    try {
      const onLoginPage = await session.page.evaluate(() => {
        const url = (location.href || '').toLowerCase();
        return url.includes('login') || url.includes('loginscreen');
      });
      if (!onLoginPage) {
        session.status = 'ACTIVE';
        session.lastActiveAt = new Date().toISOString();
      }
      return {
        active: true,
        loggedIn: !onLoginPage,
        complianceReady: Boolean(session.complianceReady),
        status: session.status || (!onLoginPage ? 'ACTIVE' : 'INACTIVE'),
        lastActiveAt: session.lastActiveAt || null,
        tanNumber: sessionIdentifier.tanNumber,
        panNumber: sessionIdentifier.panNumber,
        sessionType: sessionIdentifier.sessionType,
        ...stateMeta
      };
    } catch {
      return { active: false, loggedIn: false, pageAlive: false, complianceReady: false, status: session.status || 'INACTIVE', lastActiveAt: session.lastActiveAt || null, ...stateMeta };
    }
  }

  isSessionStructurallyActive(session) {
    try {
      if (!session?.browser || !session?.context || !session?.page) {
        return false;
      }

      if (typeof session.browser.isConnected === 'function' && !session.browser.isConnected()) {
        return false;
      }

      if (typeof session.page.isClosed === 'function' && session.page.isClosed()) {
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }

  async isSessionAlive(session) {
    if (!this.isSessionStructurallyActive(session)) {
      return false;
    }

    try {
      await session.page.evaluate(() => document.readyState);
      return true;
    } catch {
      return false;
    }
  }

  async disposeSession(userId, session, reason = '') {
    if (!session) {
      this.sessions.delete(userId);
      return;
    }

    if (reason) {
      console.warn('[traces] Disposing session', { userId, reason });
    }

    try {
      if (session.context) {
        await session.context.close();
      }
    } catch (error) {
      console.warn('[traces] Failed to close Playwright context during dispose', {
        userId,
        error: error.message
      });
    }

    try {
      if (session.browser) {
        await session.browser.close();
      }
    } catch (error) {
      console.warn('[traces] Failed to close Playwright browser during dispose', {
        userId,
        error: error.message
      });
    }

    this.sessions.delete(userId);
  }

  async ensureDownloadDir(userId) {
    const rootDir = this.getTempDownloadsRoot();
    const safeUserDir = this.toSafePathPart(userId);
    const downloadDir = path.join(rootDir, safeUserDir, 'downloads');
    await fs.promises.mkdir(downloadDir, { recursive: true });
    return downloadDir;
  }

  async cleanupStaleTempDownloads(maxAgeMs = 2 * 60 * 60 * 1000) {
    const rootDir = this.getTempDownloadsRoot();
    await fs.promises.mkdir(rootDir, { recursive: true });

    const now = Date.now();
    const entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(rootDir, entry.name);
      try {
        const stats = await fs.promises.stat(fullPath);
        if ((now - stats.mtimeMs) <= maxAgeMs) {
          continue;
        }

        if (entry.isDirectory()) {
          await fs.promises.rm(fullPath, { recursive: true, force: true });
        } else {
          await fs.promises.unlink(fullPath);
        }
      } catch (error) {
        console.warn('[traces] Failed to cleanup stale temp download path', { fullPath, error: error.message });
      }
    }
  }

  async buildContext(downloadDir) {
    const defaultUserAgent = process.env.TRACES_USER_AGENT
      || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
    const browser = await chromium.launch({
      headless: false,
      args: [
        '--start-maximized',
        '--disable-blink-features=AutomationControlled',
        '--disable-dev-shm-usage',
        '--disable-background-networking',
        '--disable-extensions',
        '--disable-sync',
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });

    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: null,
      downloadsPath: downloadDir,
      userAgent: defaultUserAgent
    });

    await context.route('**/*', async (route) => {
      const type = route.request().resourceType();
      if (['font', 'media'].includes(type)) {
        await route.abort();
        return;
      }
      await route.continue();
    });

    const page = await context.newPage();
    return { browser, context, page };
  }

  async prefillTracesUserId(page, tracesUserId) {
    await safeStep('Prefill TRACES user id if available', async () => {
      await page.waitForLoadState('domcontentloaded');
      await page.evaluate(() => {
        const placeholder = document.querySelector('flt-semantics-placeholder');
        if (placeholder) placeholder.click();
      });

      await page.waitForSelector('flutter-view, flt-semantics, input, textarea', {
        timeout: 60000
      });

      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        const target = await this.resolveLoginUserIdTarget(page);
        if (target) {
          const x = Math.round(target.x);
          const y = Math.round(target.y);
          await this.highlightClickTarget(page, { x, y });
          await page.mouse.click(x, y);
          await page.waitForTimeout(300);
        }

        if (await this.fillKnownLoginInputs(page, tracesUserId)) {
          return;
        }

        if (await this.tryTabFocusUserIdInput(page, tracesUserId)) {
          return;
        }

        if (await this.tryCoordinateUserIdClick(page, tracesUserId)) {
          return;
        }

        await page.waitForTimeout(500);
      }

      const pageSource = await page.content();
      const screenshot = await page.screenshot({ fullPage: true });
      const debugDir = path.resolve(process.cwd(), 'downloads', 'debug');
      await fs.promises.mkdir(debugDir, { recursive: true });
      await fs.promises.writeFile(path.join(debugDir, 'login-page.html'), pageSource, 'utf8');
      await fs.promises.writeFile(path.join(debugDir, 'login-page.png'), screenshot);
      throw new Error('Unable to auto-fill the TRACES User ID field. Please check the login page and tell me which field should be targeted.');
    }, 0);
  }

  async captureCaptchaImage(userId) {
    const session = await this.requireSession(userId);
    const { page } = session;
    const normalizedSessionType = this.normalizeSessionType(session.sessionType);
    const captchaClip = normalizedSessionType === SESSION_TYPES.TAXPAYER
      ? TAXPAYER_CAPTCHA_CLIP
      : CAPTCHA_CLIP;
    const debugDir = path.resolve(process.cwd(), 'downloads', 'debug');
    await fs.promises.mkdir(debugDir, { recursive: true });
    const captureTimestamp = Date.now();
    const fallbackCaptchaPath = path.join(debugDir, `traces-captcha-${this.toSafePathPart(userId)}-${captureTimestamp}.png`);

    await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
    await this.enableAccessibilityIfPresent(page).catch(() => false);
    await page.waitForFunction(() => {
      const hasFlutter = Boolean(document.querySelector('flutter-view'));
      const hasPasswordInput = Boolean(
        document.querySelector('input[data-semantics-role="text-field"][aria-label*="Enter Your Password"]')
      );
      const hasRefreshButton = Boolean(
        document.querySelector('flt-semantics[aria-description*="refresh the captcha" i]')
      );
      const bodyText = String(document.body?.innerText || '').toLowerCase();
      const hasLoginText = (
        bodyText.includes('captcha')
        || bodyText.includes('password')
        || bodyText.includes('user id')
        || bodyText.includes('enter tan')
      );
      return hasFlutter && (hasPasswordInput || hasRefreshButton || hasLoginText);
    }, null, { timeout: CAPTCHA_READY_WAIT_TIMEOUT_MS }).catch(() => {});
    await page.waitForTimeout(CAPTCHA_CAPTURE_AFTER_LOAD_DELAY_MS);

    const domCaptcha = await this.captureCaptchaImageFromDom({
      page,
      userId,
      sessionType: normalizedSessionType,
      debugDir,
      timestamp: captureTimestamp
    });
    if (domCaptcha) {
      return domCaptcha;
    }

    await page.screenshot({
      path: fallbackCaptchaPath,
      clip: captchaClip
    });
    const image = await fs.promises.readFile(fallbackCaptchaPath);
    return {
      success: true,
      captchaPath: fallbackCaptchaPath,
      captureMode: 'screenshot-fallback',
      captchaImage: `data:image/png;base64,${image.toString('base64')}`
    };
  }

  async captureCaptchaImageFromDom({ page, userId, sessionType, debugDir, timestamp }) {
    const selectors = CAPTCHA_DOM_SELECTORS[sessionType] || [];
    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      const visible = await locator.isVisible({ timeout: 1200 }).catch(() => false);
      if (!visible) {
        continue;
      }

      const box = await locator.boundingBox().catch(() => null);
      if (!box || box.width < 20 || box.height < 20) {
        continue;
      }

      const domCaptchaPath = path.join(
        debugDir,
        `traces-captcha-dom-${sessionType}-${this.toSafePathPart(userId)}-${timestamp}.png`
      );

      try {
        await locator.screenshot({ path: domCaptchaPath });
        const image = await fs.promises.readFile(domCaptchaPath);
        return {
          success: true,
          captchaPath: domCaptchaPath,
          captureMode: 'dom',
          captchaImage: `data:image/png;base64,${image.toString('base64')}`
        };
      } catch (error) {
        console.log('[traces][captcha] DOM capture failed, trying next selector', {
          sessionType,
          selector,
          error: error?.message || String(error)
        });
      }
    }

    return null;
  }

  async refreshCaptcha(userId) {
    const session = await this.requireSession(userId);
    const { page } = session;
    const isTaxpayerSession = this.normalizeSessionType(session.sessionType) === SESSION_TYPES.TAXPAYER;

    if (isTaxpayerSession) {
      console.log('[traces][captcha-refresh] TAX PAYER Refresh CAPTCHA requested');
      console.log('[traces][captcha-refresh] Active TAX PAYER Playwright session found');

      const tryClickRefreshControl = async (locator, strategy) => {
        const count = await locator.count().catch(() => 0);
        if (!count) return false;
        await locator.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
        console.log('[traces][captcha-refresh] TRACES captcha refresh button located', { strategy });
        try {
          await locator.click({ timeout: 5000 });
          return true;
        } catch {
          const box = await locator.boundingBox().catch(() => null);
          if (!box) return false;
          await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2));
          return true;
        }
      };

      let clicked = await tryClickRefreshControl(
        page.locator('flt-semantics[role="button"][aria-description="This will refresh the captcha."]').first(),
        'aria-description'
      );

      if (!clicked) {
        clicked = await tryClickRefreshControl(
          page.locator('flt-semantics[role="button"]').filter({ hasText: /Reset captcha Icon Button/i }).first(),
          'text'
        );
      }

      if (!clicked) {
        clicked = await tryClickRefreshControl(
          page.getByRole('button', { name: /reset captcha|refresh captcha/i }).first(),
          'role'
        );
      }

      if (!clicked) {
        throw new Error('TAX PAYER captcha refresh button not found on TRACES page.');
      }
      console.log('[traces][captcha-refresh] TRACES captcha refresh button clicked once');
      console.log('[traces][captcha-refresh] Waiting for captcha update');
      await page.waitForTimeout(800);
      const captcha = await this.captureCaptchaImage(userId);
      console.log('[traces][captcha-refresh] Refreshed captcha captured');
      console.log('[traces][captcha-refresh] Refreshed captcha returned to frontend');
      return captcha;
    } else {
      console.log('[traces][captcha-refresh] DEDUCTOR Refresh CAPTCHA requested');
      console.log('[traces][captcha-refresh] Active DEDUCTOR Playwright session found');
      console.log('[traces][captcha-refresh] Enabling accessibility before DEDUCTOR captcha refresh');
      await this.enableAccessibilityIfPresent(page).catch(() => false);

      const tryClickRefreshControl = async (locator, strategy) => {
        const count = await locator.count().catch(() => 0);
        if (!count) return false;
        await locator.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
        console.log('[traces][captcha-refresh] TRACES captcha refresh button located', { strategy });
        try {
          await locator.click({ timeout: 5000 });
          return true;
        } catch {
          const box = await locator.boundingBox().catch(() => null);
          if (!box) return false;
          await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2));
          return true;
        }
      };

      let clicked = await tryClickRefreshControl(
        page.locator('flt-semantics[role="button"][aria-description="This will refresh the captcha."]').first(),
        'aria-description'
      );

      if (!clicked) {
        clicked = await tryClickRefreshControl(
          page.locator('flt-semantics[role="button"]').filter({ hasText: /Reset captcha Icon Button/i }).first(),
          'text'
        );
      }

      if (!clicked) {
        clicked = await tryClickRefreshControl(
          page.getByRole('button', { name: /reset captcha|refresh captcha/i }).first(),
          'role'
        );
      }

      if (!clicked) {
        clicked = await tryClickRefreshControl(
          page.locator('#flt-semantic-node-49').first(),
          'id'
        );
      }

      if (!clicked) {
        console.log('[traces][captcha-refresh] TRACES captcha refresh button not found via semantic locators, using coordinate fallback');
        await page.mouse.click(CAPTCHA_REFRESH_CLICK.x, CAPTCHA_REFRESH_CLICK.y).catch(() => {});
        clicked = true;
      }

      console.log('[traces][captcha-refresh] TRACES captcha refresh button clicked once');
      console.log('[traces][captcha-refresh] Waiting for captcha update');
      await page.waitForTimeout(800);
      const captcha = await this.captureCaptchaImage(userId);
      console.log('[traces][captcha-refresh] Refreshed captcha captured');
      console.log('[traces][captcha-refresh] Refreshed captcha returned to frontend');
      return captcha;
    }
  }

  async pressTabTimes(page, count) {
    for (let index = 0; index < count; index += 1) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(80);
    }
  }

  async replaceFocusedLoginText(page, value, backspaceCount = 0) {
    const safeValue = String(value ?? '');
    await page.keyboard.press('Control+A').catch(() => {});
    await page.waitForTimeout(50);
    await page.keyboard.press('Backspace').catch(() => {});
    await page.waitForTimeout(50);

    for (let index = 0; index < backspaceCount; index += 1) {
      await page.keyboard.press('Backspace').catch(() => {});
      await page.waitForTimeout(25);
    }

    if (safeValue.length) {
      await page.keyboard.type(safeValue, { delay: 20 });
    }
    await page.waitForTimeout(80);
  }

  async pressLoginSubmitKeys(page, tabCount = 1) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    await this.pressTabTimes(page, tabCount);
    await page.keyboard.press('Enter');
  }

  async pressDeductorLoginSubmitKeys(page) {
    await this.pressLoginSubmitKeys(page, 2);
  }

  async pressTaxpayerLoginSubmitKeys(page) {
    await this.pressLoginSubmitKeys(page, 1);
  }

  async focusLoginUserIdForKeyboardFlow(page) {
    const target = await this.resolveLoginUserIdTarget(page).catch(() => null);
    if (target) {
      const x = Math.round(target.x);
      const y = Math.round(target.y);
      await this.drawRedMarker(page, x, y, 'Enter Your User Id').catch(() => {});
      await page.mouse.click(x, y);
      await page.waitForTimeout(150);
      return true;
    }

    await page.click('flutter-view').catch(() => {});
    await page.waitForTimeout(150);
    return false;
  }

  async focusFlutterView(page) {
    await page.waitForSelector('flutter-view', { state: 'visible', timeout: 10000 });
    const flutterView = page.locator('flutter-view').first();
    await flutterView.evaluate((el) => {
      el.setAttribute('tabindex', '0');
      el.focus();
    }).catch(() => {});
    const box = await flutterView.boundingBox().catch(() => null);
    if (box) {
      await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2)).catch(() => {});
    } else {
      await page.click('flutter-view').catch(() => {});
    }
    await page.waitForTimeout(150);
  }

  async enableAccessibilityIfPresent(page) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const state = await page.evaluate(() => {
        const hasFields = document.querySelectorAll('input[data-semantics-role="text-field"], input[type="text"], input[type="password"]').length >= 2;
        const placeholder = document.querySelector('flt-semantics-placeholder[role="button"][aria-label="Enable accessibility"]');
        if (hasFields) {
          return { hasFields: true, clicked: false };
        }
        if (!placeholder) {
          return { hasFields: false, clicked: false };
        }

        placeholder.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        placeholder.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
        placeholder.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        placeholder.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        placeholder.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        if (typeof placeholder.click === 'function') {
          placeholder.click();
        }
        return { hasFields: false, clicked: true };
      }).catch(() => ({ hasFields: false, clicked: false }));

      if (state.clicked) {
        console.log('[traces][login] Enable accessibility prompt detected');
      }

      const fieldsReady = await this.waitForTaxpayerLoginFields(page, 1000);
      if (fieldsReady) {
        return Boolean(state.clicked);
      }

      await page.waitForTimeout(350);
    }

    return false;
  }

  async clickTaxpayerTabIfPresent(page) {
    const tabCandidates = [
      page.locator('flt-semantics[role="button"]').filter({ hasText: /taxpayer tab/i }).first(),
      page.getByRole('button', { name: /taxpayer tab/i }).first(),
      page.locator('[role="button"]').filter({ hasText: /taxpayer tab/i }).first()
    ];

    for (const candidate of tabCandidates) {
      const visible = await candidate.isVisible({ timeout: 1200 }).catch(() => false);
      if (!visible) {
        continue;
      }
      try {
        await this.clickWithRedMarker(page, candidate, 'taxpayer-tab');
        await page.waitForTimeout(500);
        return true;
      } catch {
        // Try next candidate.
      }
    }

    const clicked = await page.evaluate(() => {
      const normalize = (value = '') => value.replace(/\s+/g, ' ').trim().toLowerCase();
      const nodes = Array.from(document.querySelectorAll('flt-semantics[role="button"], [role="button"], button, a, div, span'));
      const tabNode = nodes.find((node) => {
        const text = normalize(node.textContent || '');
        return text.includes('taxpayer tab') && !text.includes('menu');
      });
      if (!tabNode) {
        return false;
      }
      tabNode.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      if (typeof tabNode.click === 'function') {
        tabNode.click();
      }
      return true;
    }).catch(() => false);

    if (clicked) {
      await page.waitForTimeout(500);
    }
    return Boolean(clicked);
  }

  async clickDeductorTabIfPresent(page) {
    const tabCandidates = [
      page.locator('flt-semantics[role="button"]').filter({ hasText: /deductor tab/i }).first(),
      page.getByRole('button', { name: /deductor tab/i }).first(),
      page.locator('[role="button"]').filter({ hasText: /deductor tab/i }).first()
    ];

    for (const candidate of tabCandidates) {
      const visible = await candidate.isVisible({ timeout: 1200 }).catch(() => false);
      if (!visible) {
        continue;
      }
      try {
        await this.clickWithRedMarker(page, candidate, 'deductor-tab');
        await page.waitForTimeout(500);
        return true;
      } catch {
        // Try next candidate.
      }
    }

    const clicked = await page.evaluate(() => {
      const normalize = (value = '') => value.replace(/\s+/g, ' ').trim().toLowerCase();
      const nodes = Array.from(document.querySelectorAll('flt-semantics[role="button"], [role="button"], button, a, div, span'));
      const tabNode = nodes.find((node) => {
        const text = normalize(node.textContent || '');
        return text.includes('deductor tab') && !text.includes('menu');
      });
      if (!tabNode) {
        return false;
      }
      tabNode.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      if (typeof tabNode.click === 'function') {
        tabNode.click();
      }
      return true;
    }).catch(() => false);

    if (clicked) {
      await page.waitForTimeout(500);
    }
    return Boolean(clicked);
  }

  async clearAndTypeLocatorValue(page, locator, value, fieldLabel, options = {}) {
    const safeValue = String(value ?? '');
    const extraBackspacesRaw = Number.parseInt(String(options?.extraBackspaces ?? 0), 10);
    const extraBackspaces = Number.isFinite(extraBackspacesRaw) && extraBackspacesRaw > 0 ? extraBackspacesRaw : 0;
    await locator.waitFor({ state: 'visible', timeout: 10000 });
    const pressExtraBackspacesOnLocator = async () => {
      if (!extraBackspaces) return;
      for (let index = 0; index < extraBackspaces; index += 1) {
        await locator.press('Backspace').catch(() => {});
        await page.waitForTimeout(25);
      }
    };
    const pressExtraBackspacesOnPage = async () => {
      if (!extraBackspaces) return;
      for (let index = 0; index < extraBackspaces; index += 1) {
        await page.keyboard.press('Backspace').catch(() => {});
        await page.waitForTimeout(25);
      }
    };
    const attempts = [
      async () => {
        await locator.click({ force: true });
        await page.waitForTimeout(80);
        await locator.fill('').catch(() => {});
        await pressExtraBackspacesOnLocator();
        if (safeValue.length) {
          await locator.type(safeValue, { delay: 25 });
        }
      },
      async () => {
        await locator.click({ force: true });
        await page.waitForTimeout(80);
        await locator.press('Control+A').catch(() => {});
        await locator.press('Backspace').catch(() => {});
        await pressExtraBackspacesOnLocator();
        if (safeValue.length) {
          await locator.type(safeValue, { delay: 35 });
        }
      },
      async () => {
        await locator.click({ force: true });
        await page.waitForTimeout(80);
        await page.keyboard.press('Control+A').catch(() => {});
        await page.keyboard.press('Backspace').catch(() => {});
        await pressExtraBackspacesOnPage();
        if (safeValue.length) {
          await page.keyboard.type(safeValue, { delay: 35 });
        }
      }
    ];

    let lastError = null;
    for (const runAttempt of attempts) {
      try {
        await runAttempt();
        await page.waitForTimeout(120);
        return true;
      } catch (error) {
        lastError = error;
      }
    }

    throw new Error(`Failed to set ${fieldLabel} value on TRACES login page. ${lastError?.message || ''}`.trim());
  }

  async resolveTaxpayerInputLocator(page, fieldType) {
    const byFieldType = {
      userId: [
        page.locator('input[data-semantics-role="text-field"][aria-label*="Enter Your User ID"]').first(),
        page.locator('input[aria-label*="Enter Your User ID"]').first(),
        page.locator('input[aria-label*="Enter TAN"]').first(),
        page.locator('input[aria-label*="Enter PAN"]').first(),
        page.locator('input[data-semantics-role="text-field"][type="text"]').first()
      ],
      password: [
        page.locator('input[data-semantics-role="text-field"][aria-label*="Enter Your Password"]').first(),
        page.locator('input[aria-label*="Enter Your Password"]').first(),
        page.locator('input[type="password"]').first()
      ],
      captcha: [
        page.locator('input[data-semantics-role="text-field"][aria-label*="Enter Verification Code"]').first(),
        page.locator('input[aria-label*="Verification Code"]').first(),
        page.locator('input[aria-label*="Captcha"]').first(),
        page.locator('input[data-semantics-role="text-field"][type="text"]').nth(1)
      ]
    };

    const candidates = byFieldType[fieldType] || [];
    for (const candidate of candidates) {
      const visible = await candidate.isVisible({ timeout: 1200 }).catch(() => false);
      if (visible) {
        return candidate;
      }
    }

    const semanticTextFields = page.locator('input[data-semantics-role="text-field"]');
    const semanticCount = await semanticTextFields.count().catch(() => 0);
    if (semanticCount >= 2) {
      if (fieldType === 'password') {
        const passwordField = page.locator('input[data-semantics-role="text-field"][type="password"]').first();
        if (await passwordField.isVisible({ timeout: 500 }).catch(() => false)) {
          return passwordField;
        }
      }
      if (fieldType === 'userId') {
        const userField = page.locator('input[data-semantics-role="text-field"][type="text"]').first();
        if (await userField.isVisible({ timeout: 500 }).catch(() => false)) {
          return userField;
        }
      }
      if (fieldType === 'captcha') {
        const captchaField = page.locator('input[data-semantics-role="text-field"][type="text"]').last();
        if (await captchaField.isVisible({ timeout: 500 }).catch(() => false)) {
          return captchaField;
        }
      }
    }

    if (fieldType === 'userId') {
      const fallbackUser = page.locator('input[data-semantics-role="text-field"][type="text"]').first();
      if (await fallbackUser.isVisible({ timeout: 500 }).catch(() => false)) {
        return fallbackUser;
      }
    }

    if (fieldType === 'captcha') {
      const fallbackCaptcha = page.locator('input[data-semantics-role="text-field"][type="text"]').last();
      if (await fallbackCaptcha.isVisible({ timeout: 500 }).catch(() => false)) {
        return fallbackCaptcha;
      }
    }
    return null;
  }

  async fillTaxpayerLoginFields(page, { panNumber, password, captchaValue }) {
    const userIdField = await this.resolveTaxpayerInputLocator(page, 'userId');
    const passwordField = await this.resolveTaxpayerInputLocator(page, 'password');
    const captchaField = await this.resolveTaxpayerInputLocator(page, 'captcha');
    if (!userIdField || !passwordField || !captchaField) {
      throw new Error('Unable to locate one or more TAX PAYER login input fields.');
    }

    await this.clearAndTypeLocatorValue(page, userIdField, panNumber, 'TAX PAYER user id/PAN');
    await this.clearAndTypeLocatorValue(page, passwordField, password, 'TAX PAYER password', {
      extraBackspaces: LOGIN_PASSWORD_BACKSPACE_COUNT
    });
    await this.clearAndTypeLocatorValue(page, captchaField, captchaValue, 'TAX PAYER captcha', {
      extraBackspaces: LOGIN_CAPTCHA_BACKSPACE_COUNT
    });
  }

  async resolveDeductorInputLocator(page, fieldType) {
    const byFieldType = {
      userId: [
        page.locator('input[data-semantics-role="text-field"][aria-label*="Enter Your User ID"]').first(),
        page.locator('input[aria-label*="Enter Your User ID"]').first(),
        page.locator('input[aria-label*="Enter TAN"]').first(),
        page.locator('input[data-semantics-role="text-field"][type="text"]').first()
      ],
      password: [
        page.locator('input[data-semantics-role="text-field"][aria-label*="Enter Your Password"]').first(),
        page.locator('input[aria-label*="Enter Your Password"]').first(),
        page.locator('input[type="password"]').first()
      ],
      captcha: [
        page.locator('input[data-semantics-role="text-field"][aria-label*="Enter Verification Code"]').first(),
        page.locator('input[aria-label*="Verification Code"]').first(),
        page.locator('input[aria-label*="Captcha"]').first(),
        page.locator('input[data-semantics-role="text-field"][type="text"]').nth(1)
      ]
    };

    const candidates = byFieldType[fieldType] || [];
    for (const candidate of candidates) {
      const visible = await candidate.isVisible({ timeout: 1200 }).catch(() => false);
      if (visible) {
        return candidate;
      }
    }

    const semanticTextFields = page.locator('input[data-semantics-role="text-field"]');
    const semanticCount = await semanticTextFields.count().catch(() => 0);
    if (semanticCount >= 2) {
      if (fieldType === 'password') {
        const passwordField = page.locator('input[data-semantics-role="text-field"][type="password"]').first();
        if (await passwordField.isVisible({ timeout: 500 }).catch(() => false)) {
          return passwordField;
        }
      }
      if (fieldType === 'userId') {
        const userField = page.locator('input[data-semantics-role="text-field"][type="text"]').first();
        if (await userField.isVisible({ timeout: 500 }).catch(() => false)) {
          return userField;
        }
      }
      if (fieldType === 'captcha') {
        const captchaField = page.locator('input[data-semantics-role="text-field"][type="text"]').last();
        if (await captchaField.isVisible({ timeout: 500 }).catch(() => false)) {
          return captchaField;
        }
      }
    }

    return null;
  }

  async fillDeductorLoginFields(page, { tracesUserId, password, captchaValue }) {
    const userIdField = await this.resolveDeductorInputLocator(page, 'userId');
    const passwordField = await this.resolveDeductorInputLocator(page, 'password');
    const captchaField = await this.resolveDeductorInputLocator(page, 'captcha');
    if (!userIdField || !passwordField || !captchaField) {
      throw new Error('Unable to locate one or more DEDUCTOR login input fields.');
    }

    await this.clearAndTypeLocatorValue(page, userIdField, tracesUserId, 'DEDUCTOR user id/TAN');
    await this.clearAndTypeLocatorValue(page, passwordField, password, 'DEDUCTOR password', {
      extraBackspaces: LOGIN_PASSWORD_BACKSPACE_COUNT
    });
    await this.clearAndTypeLocatorValue(page, captchaField, captchaValue, 'DEDUCTOR captcha', {
      extraBackspaces: LOGIN_CAPTCHA_BACKSPACE_COUNT
    });
  }

  async clickTaxpayerLoginButton(page) {
    const buttonCandidates = [
      page.locator('flt-semantics[role="button"]').filter({ hasText: /^login$/i }).first(),
      page.getByRole('button', { name: /^login$/i }).first(),
      page.locator('button:has-text("Login"), input[value="Login"]').first()
    ];

    for (const candidate of buttonCandidates) {
      const visible = await candidate.isVisible({ timeout: 1500 }).catch(() => false);
      if (!visible) {
        continue;
      }
      try {
        await this.clickWithRedMarker(page, candidate, 'taxpayer-login');
        return true;
      } catch {
        // Try next candidate.
      }
    }

    const clicked = await page.evaluate(() => {
      const normalize = (value = '') => value.replace(/\s+/g, ' ').trim().toLowerCase();
      const nodes = Array.from(document.querySelectorAll('flt-semantics[role="button"], [role="button"], button, input[type="submit"], input[type="button"]'));
      const loginNode = nodes.find((node) => normalize(node.textContent || node.getAttribute?.('value') || '') === 'login');
      if (!loginNode) {
        return false;
      }
      loginNode.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      if (typeof loginNode.click === 'function') {
        loginNode.click();
      }
      return true;
    }).catch(() => false);
    return Boolean(clicked);
  }

  async clickDeductorLoginButton(page) {
    return this.clickTaxpayerLoginButton(page);
  }

  async waitForTaxpayerLoginFields(page, timeout = 10000) {
    return page.waitForFunction(() => {
      const fields = Array.from(document.querySelectorAll('input[data-semantics-role="text-field"], input[type="password"], input[type="text"]'));
      const visibleCount = fields.filter((node) => {
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      }).length;
      return visibleCount >= 2;
    }, null, { timeout }).then(() => true).catch(() => false);
  }

  async waitForDeductorLoginFields(page, timeout = 10000) {
    return this.waitForTaxpayerLoginFields(page, timeout);
  }

  async prepareTaxpayerLoginMode(page, session, options = {}) {
    const force = Boolean(options?.force);
    if (session?.taxpayerInitialNavigationComplete && !force) {
      const fieldsReady = await this.waitForTaxpayerLoginFields(page, 1200);
      if (fieldsReady) {
        return;
      }
    }

    await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
    await this.enableAccessibilityIfPresent(page).catch(() => false);
    const tabSelected = await this.clickTaxpayerTabIfPresent(page);
    if (tabSelected) {
      console.log('[traces][taxpayer-login] TAX PAYER tab selected on TRACES login page');
    } else {
      console.log('[traces][taxpayer-login] TAX PAYER tab selection was not required or not visible');
    }
    const fieldsReady = await this.waitForTaxpayerLoginFields(page, 10000);
    if (!fieldsReady) {
      const pageTitle = await page.title().catch(() => '');
      const pageUrl = page.url();
      const bodyPreview = await page.locator('body').innerText({ timeout: 1000 }).catch(() => '');
      console.log('[traces][taxpayer-login] TAX PAYER login fields not ready', {
        pageTitle,
        pageUrl,
        bodyPreview: String(bodyPreview || '').replace(/\s+/g, ' ').trim().slice(0, 280)
      });
      await this.saveDebugArtifacts(page, 'taxpayer-login-fields-not-ready').catch(() => {});
      throw new Error('Unable to prepare TAX PAYER login fields on TRACES login page.');
    }
    await this.focusFlutterView(page).catch(() => {});
    await page.waitForTimeout(400);
    if (session) {
      session.taxpayerInitialNavigationComplete = true;
    }
  }

  async prepareDeductorLoginMode(page, session, options = {}) {
    const force = Boolean(options?.force);
    if (session?.deductorInitialNavigationComplete && !force) {
      const fieldsReady = await this.waitForDeductorLoginFields(page, 1200);
      if (fieldsReady) {
        return;
      }
    }

    await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
    await this.enableAccessibilityIfPresent(page).catch(() => false);
    const tabSelected = await this.clickDeductorTabIfPresent(page);
    if (tabSelected) {
      console.log('[traces][deductor-login] DEDUCTOR tab selected on TRACES login page');
    } else {
      console.log('[traces][deductor-login] DEDUCTOR tab selection was not required or not visible');
    }

    const fieldsReady = await this.waitForDeductorLoginFields(page, 10000);
    if (!fieldsReady) {
      const pageTitle = await page.title().catch(() => '');
      const pageUrl = page.url();
      const bodyPreview = await page.locator('body').innerText({ timeout: 1000 }).catch(() => '');
      console.log('[traces][deductor-login] DEDUCTOR login fields not ready', {
        pageTitle,
        pageUrl,
        bodyPreview: String(bodyPreview || '').replace(/\s+/g, ' ').trim().slice(0, 280)
      });
      await this.saveDebugArtifacts(page, 'deductor-login-fields-not-ready').catch(() => {});
      throw new Error('Unable to prepare DEDUCTOR login fields on TRACES login page.');
    }

    await this.focusFlutterView(page).catch(() => {});
    await page.waitForTimeout(400);
    if (session) {
      session.deductorInitialNavigationComplete = true;
    }
  }

  async detectPreviousSessionPopup(page, timeout = 3000) {
    return page.waitForFunction(() => {
      const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const semanticsText = Array.from(document.querySelectorAll('flt-semantics, [aria-label], [aria-description], button, [role="button"]'))
        .map((node) => [
          node.textContent,
          node.getAttribute?.('aria-label'),
          node.getAttribute?.('aria-description')
        ].filter(Boolean).join(' '))
        .join(' ');
      const text = clean(`${document.body?.innerText || ''} ${semanticsText}`);

      const hasContinue = text.includes('continue');
      const hasCancel = text.includes('cancel');
      const hasSessionContext = (
        text.includes('previous') && text.includes('session')
      ) || text.includes('already active')
        || text.includes('already logged')
        || text.includes('another tab')
        || text.includes('another browser')
        || text.includes('initiated login')
        || text.includes('login in another');

      return hasContinue && (hasCancel || hasSessionContext);
    }, null, { timeout }).then(() => true).catch(() => false);
  }

  async handlePreviousSessionPopupWithKeyboard(page, options = {}) {
    const timeout = Number.isFinite(options.timeout) ? options.timeout : 3000;
    const popupLikelyVisible = await this.detectPreviousSessionPopup(page, timeout);

    if (!popupLikelyVisible) {
      console.log('[traces][login] No old session popup detected');
      return false;
    }

    console.log('[traces][login] Old session popup detected, continuing previous session');
    try {
      await this.focusFlutterView(page).catch(async () => {
        await page.click('flutter-view', { timeout: 1500 }).catch(() => {});
      });
      await this.pressTabTimes(page, 2);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1000);
      return true;
    } catch (error) {
      throw new Error(`Failed to continue previous TRACES session: ${error?.message || error}`);
    }
  }

  async detectTaxpayerOldSessionPopup(page) {
    const popupTextPatterns = [
      /already.*logged/i,
      /session.*active/i,
      /previous.*session/i,
      /continue/i,
      /cancel/i
    ];

    const start = Date.now();
    while (Date.now() - start < 3000) {
      const url = page.url();

      if (/\/app\/auth\/welcome\.xhtml|dashboard|\/app\//i.test(url) && !/loginScreen/i.test(url)) {
        return false;
      }

      const continueNode = page.locator('flt-semantics', { hasText: /continue/i }).first();
      const [text, continueVisible] = await Promise.all([
        page.locator('body').innerText({ timeout: 500 }).catch(() => ''),
        continueNode.isVisible({ timeout: 300 }).catch(() => false)
      ]);

      if (popupTextPatterns.some((pattern) => pattern.test(text)) || continueVisible) {
        return true;
      }

      await page.waitForTimeout(200);
    }

    return false;
  }

  async detectTaxpayerPreviousSessionPopup(page) {
    return this.detectTaxpayerOldSessionPopup(page);
  }

  async handleTaxpayerPreviousSessionPopupAfterSubmit(page) {
    console.log('[traces][taxpayer-login] Checking TAX PAYER previous-session popup');
    let previousSessionHandled = false;
    try {
      previousSessionHandled = await this.handlePreviousSessionPopupWithKeyboard(page, { timeout: 1200 });
    } catch (error) {
      throw new Error(`Failed to continue TAX PAYER previous TRACES session: ${error?.message || error}`);
    }

    if (previousSessionHandled) {
      console.log('[traces][taxpayer-login] TAX PAYER previous-session popup detected');
      console.log('[traces][taxpayer-login] TAX PAYER Continue clicked or keyboard fallback used');
    }

    let optionalContinueHandled = false;
    try {
      optionalContinueHandled = await this.handleOptionalContinueDialog(page);
    } catch (error) {
      console.log('[traces][taxpayer-login] Optional Continue dialog check failed for TAX PAYER flow:', error?.message || error);
    }

    if (optionalContinueHandled) {
      console.log('[traces][taxpayer-login] TAX PAYER optional continue dialog handled');
    }

    return Boolean(previousSessionHandled || optionalContinueHandled);
  }

  async waitForLoginDashboard(page, timeout = 120000) {
    await page.waitForFunction(() => {
      const url = window.location.href;
      const bodyText = document?.body?.innerText || '';
      const urlLower = url.toLowerCase();
      const bodyLower = bodyText.toLowerCase();
      const onLoginUrl = urlLower.includes('/auth/login/loginscreen');
      const stillOnLogin = (
        onLoginUrl
        || (
          bodyText.includes('User Id')
          && bodyText.includes('Password')
          && bodyText.includes('Captcha')
        )
      );
      const dashboardLoaded = (
        url.includes('/auth/deductor-dashboard/deductorDashboard')
        || url.includes('/deductor-dashboard')
        || url.includes('/auth/taxpayer-dashboard/taxpayerDashboard')
        || url.includes('/taxpayer-dashboard')
        || url.includes('/app/ded/dashboard.xhtml')
        || url.includes('/app/taxpayer/dashboard.xhtml')
        || url.includes('/app/auth/welcome.xhtml')
        || url.includes('/app/tap/view26AS.xhtml')
        || Boolean(document.querySelector('#imageModel'))
        || bodyText.includes('View/ Verify Tax Credit')
        || bodyText.includes('View Form 26AS/Annual Tax Statement')
        || bodyText.includes('Welcome to TRACES')
        || bodyText.includes('Compliance under Income-tax Act')
      );

      return dashboardLoaded && (!stillOnLogin || !onLoginUrl || bodyLower.includes('view/ verify tax credit'));
    }, null, { timeout });
  }

  async hasLoginDashboardSignal(page) {
    return page.evaluate(() => {
      const url = window.location.href;
      const bodyText = document?.body?.innerText || '';
      const urlLower = url.toLowerCase();
      const bodyLower = bodyText.toLowerCase();
      const onLoginUrl = urlLower.includes('/auth/login/loginscreen');
      const stillOnLoginForm = (
        onLoginUrl
        || (
          bodyText.includes('User Id')
          && bodyText.includes('Password')
          && bodyText.includes('Captcha')
        )
      );
      const dashboardLoaded = (
        url.includes('/auth/deductor-dashboard/deductorDashboard')
        || url.includes('/deductor-dashboard')
        || url.includes('/auth/taxpayer-dashboard/taxpayerDashboard')
        || url.includes('/taxpayer-dashboard')
        || url.includes('/app/ded/dashboard.xhtml')
        || url.includes('/app/taxpayer/dashboard.xhtml')
        || url.includes('/app/auth/welcome.xhtml')
        || url.includes('/app/tap/view26AS.xhtml')
        || Boolean(document.querySelector('#imageModel'))
        || bodyText.includes('View/ Verify Tax Credit')
        || bodyText.includes('View Form 26AS/Annual Tax Statement')
        || bodyText.includes('Welcome to TRACES')
        || bodyText.includes('Compliance under Income-tax Act')
      );

      return dashboardLoaded && (!stillOnLoginForm || !onLoginUrl || bodyLower.includes('view/ verify tax credit'));
    }).catch(() => false);
  }

  async hasTaxpayerLoginSuccessSignal(page) {
    return page.evaluate(() => {
      const url = String(window.location.href || '');
      const bodyText = String(document?.body?.innerText || '');
      const urlLower = url.toLowerCase();
      const bodyLower = bodyText.toLowerCase();
      const onLoginScreen = urlLower.includes('/auth/login/loginscreen')
        || urlLower.includes('/auth/login')
        || urlLower.includes('/login/loginscreen');
      const loginFieldsVisible = bodyText.includes('User Id')
        && bodyText.includes('Password')
        && bodyText.includes('Captcha');
      const loadingLike = bodyLower.includes('loading') || bodyLower.includes('please wait') || bodyLower.includes('processing');
      const loggedInSignal = (
        urlLower.includes('/auth/taxpayer-dashboard')
        || urlLower.includes('/taxpayer-dashboard')
        || urlLower.includes('/app/taxpayer/dashboard.xhtml')
        || urlLower.includes('/app/auth/welcome.xhtml')
        || urlLower.includes('/app/tap/view26as.xhtml')
        || Boolean(document.querySelector('#imageModel'))
        || bodyLower.includes('compliance under income-tax act')
        || bodyLower.includes('view/ verify tax credit')
        || bodyLower.includes('view form 26as')
        || bodyLower.includes('welcome to traces')
      );
      const leftLoginScreen = urlLower.includes('tdscpc.gov.in')
        && !onLoginScreen
        && !loginFieldsVisible
        && !loadingLike
        && bodyText.trim().length > 20;

      return loggedInSignal || leftLoginScreen;
    }).catch(() => false);
  }

  async getLoginFailureFromPage(page) {
    const invalidCaptchaDetected = await page.evaluate((selectors) => {
      const hasInvalidCaptcha = (value = '') => {
        const text = String(value || '').toLowerCase();
        return text.includes('verification code entered does not match with image data')
          || text.includes('invalid captcha')
          || text.includes('captcha is incorrect')
          || text.includes('captcha entered');
      };
      for (const selector of selectors) {
        const node = document.querySelector(selector);
        if (node && hasInvalidCaptcha(node.textContent || '')) {
          return true;
        }
      }

      return Array.from(document.querySelectorAll('flt-semantics, span, div'))
        .some((node) => hasInvalidCaptcha(node.textContent || ''));
    }, INVALID_CAPTCHA_DOM_SELECTORS).catch(() => false);

    if (invalidCaptchaDetected) {
      return { code: 'INVALID_CAPTCHA', error: INVALID_CAPTCHA_FRONTEND_MESSAGE };
    }

    const invalidPasswordDetected = await page.evaluate((selectors) => {
      const hasInvalidPassword = (value = '') => String(value || '').toLowerCase().includes('invalid password');
      for (const selector of selectors) {
        const node = document.querySelector(selector);
        if (node && hasInvalidPassword(node.textContent || '')) {
          return true;
        }
      }

      return Array.from(document.querySelectorAll('flt-semantics, span, div'))
        .some((node) => hasInvalidPassword(node.textContent || ''));
    }, INVALID_PASSWORD_DOM_SELECTORS).catch(() => false);

    if (invalidPasswordDetected) {
      return { code: 'INVALID_PASSWORD', error: INVALID_PASSWORD_FRONTEND_MESSAGE };
    }

    const text = await page.evaluate(() => String(document.body?.innerText || '')).catch(() => '');
    const lowerText = text.toLowerCase();
    if (
      lowerText.includes('invalid captcha')
      || lowerText.includes('valid captcha')
      || lowerText.includes('captcha is incorrect')
      || lowerText.includes('captcha entered')
      || lowerText.includes('verification code entered does not match with image data')
    ) {
      return { code: 'INVALID_CAPTCHA', error: INVALID_CAPTCHA_FRONTEND_MESSAGE };
    }
    if (lowerText.includes('invalid password')) {
      return { code: 'INVALID_PASSWORD', error: INVALID_PASSWORD_FRONTEND_MESSAGE };
    }
    if (lowerText.includes('invalid user') || lowerText.includes('invalid pan')) {
      return { code: 'INVALID_CREDENTIALS', error: 'Invalid TRACES login credentials.' };
    }
    return null;
  }

  normalizeProfileVerificationMessage(rawMessage = '') {
    const clean = String(rawMessage || '').replace(/\s+/g, ' ').trim();
    if (clean) {
      return clean;
    }
    return "Go to original TRACES website and verify & update your profile before continuing.";
  }

  async detectProfileVerificationPopup(page, timeout = 1200) {
    const profileDialog = page.locator('.ui-dialog:visible').filter({
      hasText: /verify\s*(?:&|and)\s*update profile|welcome to traces portal|otp will be sent to email/i
    }).first();

    const dialogVisible = await profileDialog.isVisible({ timeout }).catch(() => false);
    if (!dialogVisible) {
      return { required: false, title: null, message: null };
    }

    const title = await profileDialog.locator('.ui-dialog-title').first().innerText({ timeout: 1000 })
      .catch(() => 'Verify and Update Profile');

    const dialogContent = await profileDialog.locator('.ui-dialog-content').first().innerText({ timeout: 1000 })
      .catch(() => '');

    const alertText = await profileDialog.locator('.ui-dialog-content').locator('text=/verify\\s*(?:&|and)\\s*update profile/i').first()
      .innerText({ timeout: 1000 })
      .catch(() => '');

    const combinedMessage = [dialogContent, alertText]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(' ');

    const message = this.normalizeProfileVerificationMessage(combinedMessage);
    return {
      required: true,
      title: String(title || 'Verify and Update Profile').replace(/\s+/g, ' ').trim(),
      message
    };
  }

  async detectTaxpayerProfileVerificationAlert(page, timeout = 5000) {
    console.log('[traces][taxpayer-login] TAX PAYER profile verification alert check started.');
    const profileAlert = page
      .locator('flt-semantics, span, div')
      .filter({
        hasText: /Verify and Update Profile|avoid any inconvenience|TRACES Portal/i
      })
      .first();

    const isProfileAlertVisible = await profileAlert
      .isVisible({ timeout })
      .catch(() => false);

    if (!isProfileAlertVisible) {
      console.log('[traces][taxpayer-login] TAX PAYER profile verification alert not present.');
      return {
        profileVerificationAlert: false
      };
    }

    console.log('[traces][taxpayer-login] TAX PAYER profile verification alert detected.');
    const extracted = await profileAlert.innerText().catch(() => TAXPAYER_PROFILE_ALERT_MESSAGE_SAFE);
    const profileVerificationMessage = String(extracted || TAXPAYER_PROFILE_ALERT_MESSAGE_SAFE).replace(/\s+/g, ' ').trim()
      || TAXPAYER_PROFILE_ALERT_MESSAGE_SAFE;
    console.log('[traces][taxpayer-login] TAX PAYER profile verification alert message extracted.');
    console.log('[traces][taxpayer-login] TAX PAYER profile verification alert sent to frontend.');

    return {
      profileVerificationAlert: true,
      profileVerificationMessage,
      frontendAlertMessage: TAXPAYER_PROFILE_ALERT_FRONTEND_MESSAGE_SAFE
    };
  }

  async waitForLoginSuccessAfterSubmit(page, timeout = 120000) {
    const deadline = Date.now() + timeout;
    let previousSessionHandled = false;

    while (Date.now() < deadline) {
      if (await this.hasLoginDashboardSignal(page)) {
        const profileVerification = await this.detectProfileVerificationPopup(page, 1800);
        if (profileVerification.required) {
          console.log('[traces][login] Verify & Update Profile popup detected after login submit.');
          return {
            success: true,
            previousSessionHandled,
            requiresProfileVerification: true,
            profileVerificationTitle: profileVerification.title,
            profileVerificationMessage: profileVerification.message
          };
        }
        return { success: true, previousSessionHandled };
      }

      let handled = false;
      try {
        handled = await this.handlePreviousSessionPopupWithKeyboard(page, { timeout: 1000 });
      } catch (error) {
        return {
          success: false,
          status_code: 400,
          error: error?.message || 'Failed to continue previous TRACES session.'
        };
      }
      previousSessionHandled = handled || previousSessionHandled;

      if (await this.hasLoginDashboardSignal(page)) {
        const profileVerification = await this.detectProfileVerificationPopup(page, 1800);
        if (profileVerification.required) {
          console.log('[traces][login] Verify & Update Profile popup detected after login submit.');
          return {
            success: true,
            previousSessionHandled,
            requiresProfileVerification: true,
            profileVerificationTitle: profileVerification.title,
            profileVerificationMessage: profileVerification.message
          };
        }
        return { success: true, previousSessionHandled };
      }

      const failure = await this.getLoginFailureFromPage(page);
      if (failure) {
        return { success: false, status_code: 400, ...failure };
      }

      await page.waitForTimeout(750);
    }

    return { success: false, status_code: 400, error: 'TRACES login failed.' };
  }

  async waitForTaxpayerLoginSuccessAfterSubmit(page, timeout = 15000) {
    let previousSessionHandled = false;
    const maxWait = Math.max(5000, Number.isFinite(timeout) ? timeout : 15000);
    const deadline = Date.now() + maxWait;
    console.time('[taxpayer-login] wait-success');
    try {
      while (Date.now() < deadline) {
        if (await this.hasTaxpayerLoginSuccessSignal(page)) {
          console.log('[traces][taxpayer-login] TAX PAYER login success detected');
          return { success: true, previousSessionHandled };
        }

        if (await this.isTaxpayerOtpModeSelectionVisible(page, 800)) {
          console.log('[traces][taxpayer-login] TAX PAYER OTP mode selection detected');
          return {
            success: true,
            previousSessionHandled,
            requiresOtpModeSelection: true
          };
        }

        try {
          const handled = await this.handleTaxpayerPreviousSessionPopupAfterSubmit(page);
          previousSessionHandled = handled || previousSessionHandled;
        } catch (error) {
          return {
            success: false,
            status_code: 400,
            error: error?.message || 'Failed to continue TAX PAYER previous TRACES session.'
          };
        }

        if (await this.hasTaxpayerLoginSuccessSignal(page)) {
          console.log('[traces][taxpayer-login] TAX PAYER login success detected');
          return { success: true, previousSessionHandled };
        }

        if (await this.isTaxpayerOtpModeSelectionVisible(page, 800)) {
          console.log('[traces][taxpayer-login] TAX PAYER OTP mode selection detected after Continue');
          return {
            success: true,
            previousSessionHandled,
            requiresOtpModeSelection: true
          };
        }

        const failure = await this.getLoginFailureFromPage(page);
        if (failure) {
          return { success: false, status_code: 400, ...failure };
        }

        await page.waitForTimeout(700);
      }

      await this.saveDebugArtifacts(page, 'taxpayer-login-success-timeout').catch(() => {});
      return {
        success: false,
        status_code: 400,
        error: 'TAX PAYER TRACES login failed.'
      };
    } catch (error) {
      const failure = await this.getLoginFailureFromPage(page);
      if (failure) {
        return { success: false, status_code: 400, ...failure };
      }
      await this.saveDebugArtifacts(page, 'taxpayer-login-success-timeout').catch(() => {});
      return {
        success: false,
        status_code: 400,
        error: error?.message || 'TAX PAYER TRACES login failed.'
      };
    } finally {
      console.timeEnd('[taxpayer-login] wait-success');
    }
  }

  async waitForTaxpayerPostLoginPage(page, timeout = 120000) {
    await page.waitForFunction(() => {
      const url = window.location.href.toLowerCase();
      const bodyText = String(document.body?.innerText || '').toLowerCase();
      return url.includes('/app/auth/welcome.xhtml')
        || url.includes('/app/tap/view26as.xhtml')
        || Boolean(document.querySelector('#imageModel'))
        || bodyText.includes('view/ verify tax credit')
        || bodyText.includes('view form 26as');
    }, null, { timeout });
  }

  async markLocatorRed(locator) {
    await locator.evaluate((el) => {
      el.style.outline = '3px solid red';
      el.style.backgroundColor = '#ffe5e5';
    });
  }

  async markLocatorRedSafely(locator) {
    await locator.evaluate((el) => {
      el.style.outline = '3px solid red';
      el.style.backgroundColor = '#ffe5e5';
    }).catch(() => {});
  }

  taxpayerOtpModeResponse(extra = {}) {
    return {
      ...TAXPAYER_OTP_MODE_SELECTION_RESPONSE,
      ...extra,
      otpModes: [...TAXPAYER_OTP_MODE_SELECTION_RESPONSE.otpModes]
    };
  }

  taxpayerOtpMobileOption(page) {
    return page
      .locator('flt-semantics[role="button"]')
      .filter({ hasText: /Registered Mobile Number/i })
      .first();
  }

  taxpayerOtpEmailOption(page) {
    return page
      .locator('flt-semantics[role="button"]')
      .filter({ hasText: /Registered Email Address/i })
      .first();
  }

  taxpayerSendOtpButton(page) {
    return page
      .locator('flt-semantics[role="button"]')
      .filter({ hasText: /^Send OTP$/i })
      .first();
  }

  taxpayerOtpInput(page) {
    return page
      .locator('input[data-semantics-role="text-field"][aria-label*="Enter OTP"]')
      .first();
  }

  taxpayerOtpInputFallback(page) {
    return page.locator('input[aria-label*="Enter OTP"]').first();
  }

  taxpayerResendOtpLink(page) {
    return page
      .locator('a[flt-tappable]', { hasText: /^Resend OTP$/i })
      .first();
  }

  taxpayerOtpSubmitButton(page) {
    return this.taxpayerOtpSubmitButtonLocators(page)[0].first();
  }

  taxpayerOtpSubmitButtonLocators(page) {
    return [
      page
        .locator('flt-semantics[role="button"][flt-tappable][tabindex="0"]')
        .filter({ hasText: /^\s*Submit\s*$/i }),
      page.locator('flt-semantics[role="button"][aria-label="Submit"]'),
      page
        .locator('flt-semantics[role="button"]')
        .filter({ hasText: /^\s*Submit\s*$/i }),
      page.getByRole('button', { name: /^Submit$/i })
    ];
  }

  taxpayerOtpSubmitButtons(page) {
    return this.taxpayerOtpSubmitButtonLocators(page)[0];
  }

  taxpayerInvalidOtpMessage(page) {
    return page
      .locator('span, flt-semantics, div')
      .filter({ hasText: /Invalid OTP/i })
      .first();
  }

  normalizeTaxpayerInvalidOtpMessage(message) {
    const clean = String(message || '').replace(/\s+/g, ' ').trim();
    const match = clean.match(/Invalid OTP(?:\.\s*\d+\s*attempts?\s*remaining\.)?/i);
    return match?.[0] || clean || 'Invalid OTP.';
  }

  async clickTaxpayerOtpLocator(page, locator, label, { allowKeyboardFallback = true } = {}) {
    await this.markLocatorRedSafely(locator);
    try {
      await locator.click({ timeout: 4000 });
      await page.waitForTimeout(500);
      return true;
    } catch {
      // Fall through to Flutter-friendly fallbacks.
    }

    const box = await locator.boundingBox().catch(() => null);
    if (box) {
      await this.drawRedMarker(page, box.x + (box.width / 2), box.y + (box.height / 2), label).catch(() => {});
      await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2)).catch(() => {});
      await page.waitForTimeout(500);
      return true;
    }

    if (!allowKeyboardFallback) {
      return false;
    }

    await this.focusFlutterView(page).catch(() => {});
    await locator.focus().catch(() => {});
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(500);
    return true;
  }

  async enableTaxpayerOtpAccessibilityIfPresent(page) {
    await page.evaluate(() => {
      const placeholder = document.querySelector('flt-semantics-placeholder[role="button"][aria-label="Enable accessibility"]');
      if (!placeholder) return false;
      placeholder.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      placeholder.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
      placeholder.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      placeholder.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      placeholder.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      if (typeof placeholder.click === 'function') {
        placeholder.click();
      }
      return true;
    }).catch(() => false);
    await page.waitForTimeout(250).catch(() => {});
  }

  async isTaxpayerOtpModeSelectionVisible(page, timeout = 1500) {
    await this.enableTaxpayerOtpAccessibilityIfPresent(page).catch(() => false);
    const mobileVisible = await this.taxpayerOtpMobileOption(page)
      .isVisible({ timeout })
      .catch(() => false);
    const emailVisible = await this.taxpayerOtpEmailOption(page)
      .isVisible({ timeout: 500 })
      .catch(() => false);
    const sendVisible = await this.taxpayerSendOtpButton(page)
      .isVisible({ timeout: 500 })
      .catch(() => false);
    return Boolean((mobileVisible || emailVisible) && sendVisible);
  }

  async waitForTaxpayerOtpInput(page, timeout = 20000) {
    const primary = this.taxpayerOtpInput(page);
    if (await primary.isVisible({ timeout }).catch(() => false)) {
      return primary;
    }
    const aria = this.taxpayerOtpInputFallback(page);
    if (await aria.isVisible({ timeout: 2000 }).catch(() => false)) {
      return aria;
    }
    const passwordFallback = page.locator('input[type="password"]').first();
    if (await passwordFallback.isVisible({ timeout: 2000 }).catch(() => false)) {
      return passwordFallback;
    }
    return null;
  }

  async readTaxpayerOtpInputValue(otpInput) {
    return otpInput.inputValue({ timeout: 1000 }).catch(async () => {
      return otpInput.evaluate((el) => String(el?.value || '')).catch(() => '');
    });
  }

  async typeTaxpayerOtpValue(page, otpInput, safeOtp) {
    await this.markLocatorRedSafely(otpInput);
    await otpInput.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await otpInput.click({ timeout: 5000 }).catch(async () => {
      const box = await otpInput.boundingBox().catch(() => null);
      if (box) {
        await this.drawRedMarker(page, box.x + (box.width / 2), box.y + (box.height / 2), 'taxpayer-otp-input').catch(() => {});
        await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2)).catch(() => {});
      } else {
        await otpInput.evaluate((el) => {
          el.focus?.();
          el.click?.();
        }).catch(() => {});
      }
    });

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Backspace');
    }
    await otpInput.fill('').catch(() => {});
    await otpInput.type(safeOtp, { delay: 50 }).catch(async () => {
      await page.keyboard.type(safeOtp, { delay: 50 });
    });

    let enteredValue = await this.readTaxpayerOtpInputValue(otpInput);
    if (enteredValue === safeOtp) {
      return true;
    }

    await otpInput.click({ force: true, timeout: 3000 }).catch(() => {});
    await page.keyboard.press('Control+A').catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.type(safeOtp, { delay: 50 }).catch(() => {});
    enteredValue = await this.readTaxpayerOtpInputValue(otpInput);
    if (enteredValue === safeOtp) {
      return true;
    }

    await otpInput.evaluate((el, value) => {
      el.focus?.();
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, safeOtp).catch(() => {});

    enteredValue = await this.readTaxpayerOtpInputValue(otpInput);
    return enteredValue === safeOtp;
  }

  async waitForTaxpayerOtpSubmitButton(page, timeout = 8000) {
    const buttonLocators = this.taxpayerOtpSubmitButtonLocators(page);
    const deadline = Date.now() + timeout;
    let visibleFallback = null;
    while (Date.now() < deadline) {
      for (const buttons of buttonLocators) {
        const count = await buttons.count().catch(() => 0);
        for (let index = 0; index < count; index += 1) {
          const candidate = buttons.nth(index);
          const visible = await candidate.isVisible({ timeout: 500 }).catch(() => false);
          if (!visible) continue;
          visibleFallback = candidate;
          const ariaDisabled = await candidate.getAttribute('aria-disabled').catch(() => null);
          if (String(ariaDisabled || '').toLowerCase() !== 'true') {
            return { button: candidate, disabled: false };
          }
        }
      }
      await page.waitForTimeout(300);
    }
    if (visibleFallback) {
      return { button: visibleFallback, disabled: true };
    }
    return { button: null, disabled: false };
  }

  async requireTaxpayerOtpSession(userId) {
    const session = await this.requireSession(userId);
    if (this.normalizeSessionType(session.sessionType) !== SESSION_TYPES.TAXPAYER) {
      throw new Error('Only TAX PAYER session can use OTP verification.');
    }
    if (!session.page || session.page.isClosed?.()) {
      throw new Error('TAX PAYER TRACES page is not active.');
    }
    return session;
  }

  async sendTaxpayerOtp({ userId, otpMode }) {
    const session = await this.requireTaxpayerOtpSession(userId);
    const { page } = session;
    const normalizedMode = String(otpMode || '').trim().toLowerCase();
    if (!['mobile', 'email'].includes(normalizedMode)) {
      return { success: false, status_code: 400, error: 'otpMode must be mobile or email.' };
    }

    const otpModeVisible = await this.isTaxpayerOtpModeSelectionVisible(page, 5000);
    if (!otpModeVisible) {
      return { success: false, status_code: 400, error: 'TAX PAYER OTP mode selection screen is not visible.' };
    }

    const option = normalizedMode === 'mobile'
      ? this.taxpayerOtpMobileOption(page)
      : this.taxpayerOtpEmailOption(page);
    const optionVisible = await option.isVisible({ timeout: 5000 }).catch(() => false);
    if (!optionVisible) {
      return { success: false, status_code: 400, error: 'Selected OTP mode option is not visible on TRACES page.' };
    }

    await this.clickTaxpayerOtpLocator(page, option, `taxpayer-otp-${normalizedMode}`);

    const sendOtpButton = this.taxpayerSendOtpButton(page);
    const sendVisible = await sendOtpButton.isVisible({ timeout: 8000 }).catch(() => false);
    if (!sendVisible) {
      return { success: false, status_code: 400, error: 'Send OTP button is not visible on TRACES page.' };
    }
    await this.clickTaxpayerOtpLocator(page, sendOtpButton, 'taxpayer-send-otp');

    const otpInput = await this.waitForTaxpayerOtpInput(page, 25000);
    if (!otpInput) {
      return { success: false, status_code: 400, error: 'OTP input screen did not appear after Send OTP.' };
    }

    session.taxpayerOtpMode = normalizedMode;
    session.taxpayerOtpPending = true;
    session.lastActiveAt = new Date().toISOString();
    this.sessions.set(userId, session);

    return {
      success: true,
      sessionType: SESSION_TYPES.TAXPAYER,
      requiresOtpSubmit: true,
      otpMode: normalizedMode,
      message: 'OTP sent successfully.'
    };
  }

  async detectInvalidTaxpayerOtp(page, timeout = 5000) {
    const invalidOtpMessage = this.taxpayerInvalidOtpMessage(page);
    const isInvalidOtp = await invalidOtpMessage
      .isVisible({ timeout })
      .catch(() => false);
    if (isInvalidOtp) {
      const tracesMessage = await invalidOtpMessage
        .innerText({ timeout: 1000 })
        .catch(() => 'Invalid OTP.');
      return {
        success: false,
        otpInvalid: true,
        requiresOtpSubmit: true,
        message: 'Entered OTP is Incorrect',
        tracesMessage: this.normalizeTaxpayerInvalidOtpMessage(tracesMessage)
      };
    }

    const textMessage = await page.evaluate(() => {
      const text = String(document.body?.innerText || document.body?.textContent || '').replace(/\s+/g, ' ').trim();
      const match = text.match(/(?:Error Icon:\s*)?Invalid OTP(?:\.\s*\d+\s*attempts?\s*remaining\.)?/i)
        || text.match(/OTP\s+(?:entered\s+)?(?:is\s+)?invalid/i);
      return match?.[0] || null;
    }).catch(() => null);

    if (!textMessage) {
      return null;
    }

    return {
      success: false,
      otpInvalid: true,
      requiresOtpSubmit: true,
      message: 'Entered OTP is Incorrect',
      tracesMessage: this.normalizeTaxpayerInvalidOtpMessage(textMessage)
    };
  }

  async hasTaxpayerOtpSubmitReaction(page) {
    const invalidOtp = await this.detectInvalidTaxpayerOtp(page, 800);
    if (invalidOtp) {
      return true;
    }
    if (await this.hasTaxpayerLoginSuccessSignal(page)) {
      return true;
    }
    const otpInput = await this.waitForTaxpayerOtpInput(page, 500);
    return !otpInput;
  }

  async clickTaxpayerOtpSubmitButtonWithFallback(page) {
    const buttonLocators = this.taxpayerOtpSubmitButtonLocators(page);
    let sawDisabled = false;
    for (const buttons of buttonLocators) {
      const count = await buttons.count().catch(() => 0);
      for (let index = 0; index < count; index += 1) {
        const candidate = buttons.nth(index);
        const visible = await candidate.isVisible({ timeout: 1000 }).catch(() => false);
        if (!visible) continue;

        const ariaDisabled = await candidate.getAttribute('aria-disabled').catch(() => null);
        const disabled = String(ariaDisabled || '').toLowerCase() === 'true';
        sawDisabled = sawDisabled || disabled;
        if (disabled) continue;

        await this.markLocatorRedSafely(candidate);
        await candidate.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(1200);
        if (await this.hasTaxpayerOtpSubmitReaction(page)) {
          return { clicked: true, disabled: false };
        }

        const box = await candidate.boundingBox().catch(() => null);
        if (box) {
          await this.drawRedMarker(page, box.x + (box.width / 2), box.y + (box.height / 2), 'taxpayer-submit-otp').catch(() => {});
          await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2)).catch(() => {});
          await page.waitForTimeout(1200);
          if (await this.hasTaxpayerOtpSubmitReaction(page)) {
            return { clicked: true, disabled: false };
          }
        }

        await candidate.focus().catch(() => {});
        await page.keyboard.press('Enter').catch(() => {});
        await page.waitForTimeout(1200);
        if (await this.hasTaxpayerOtpSubmitReaction(page)) {
          return { clicked: true, disabled: false };
        }
      }
    }
    return { clicked: false, disabled: sawDisabled };
  }

  async submitTaxpayerOtp({ userId, otp }) {
    const session = await this.requireTaxpayerOtpSession(userId);
    const { page } = session;
    const safeOtp = String(otp || '').replace(/\D/g, '').slice(0, 6);
    if (safeOtp.length !== 6) {
      return { success: false, status_code: 400, error: 'OTP must be 6 digits.' };
    }

    const otpInput = await this.waitForTaxpayerOtpInput(page, 10000);
    if (!otpInput) {
      return { success: false, status_code: 400, error: 'OTP input field is not visible on TRACES page.' };
    }

    const otpEntered = await this.typeTaxpayerOtpValue(page, otpInput, safeOtp);
    if (!otpEntered) {
      return { success: false, status_code: 400, error: 'Unable to enter OTP in TRACES page. Please try again.' };
    }

    const { button: otpSubmitButton, disabled: submitDisabled } = await this.waitForTaxpayerOtpSubmitButton(page, 8000);
    if (!otpSubmitButton) {
      await this.saveDebugArtifacts(page, 'taxpayer-otp-submit-not-visible').catch(() => {});
      return { success: false, status_code: 400, error: 'OTP Submit button is not visible on TRACES page.' };
    }
    if (submitDisabled) {
      await this.saveDebugArtifacts(page, 'taxpayer-otp-submit-disabled').catch(() => {});
      return { success: false, status_code: 400, error: 'OTP Submit button is disabled after entering OTP on TRACES page.' };
    }
    const submitClick = await this.clickTaxpayerOtpSubmitButtonWithFallback(page);
    if (!submitClick.clicked) {
      await this.saveDebugArtifacts(page, 'taxpayer-otp-submit-no-reaction').catch(() => {});
      return {
        success: false,
        status_code: 400,
        error: submitClick.disabled
          ? 'OTP Submit button is disabled after entering OTP on TRACES page.'
          : 'OTP Submit button did not respond on TRACES page.'
      };
    }

    const invalidOtp = await this.detectInvalidTaxpayerOtp(page, 12000);
    if (invalidOtp) {
      return invalidOtp;
    }

    const result = await this.completeTaxpayerPostSubmitLoginFlow({
      userId,
      page,
      previousSessionHandled: false,
      successMessage: 'TAX PAYER login successful.'
    }).catch((error) => ({
      success: false,
      status_code: 400,
      requiresOtpSubmit: true,
      error: error?.message || 'TAX PAYER OTP submit failed.'
    }));

    const invalidOtpAfterWait = await this.detectInvalidTaxpayerOtp(page, 2000);
    if (invalidOtpAfterWait) {
      return invalidOtpAfterWait;
    }

    if (!result) {
      return {
        success: false,
        status_code: 400,
        requiresOtpSubmit: true,
        error: 'TAX PAYER OTP submit did not return a response. Please try again.'
      };
    }

    if (!result.success && await this.waitForTaxpayerOtpInput(page, 1000)) {
      return {
        ...result,
        requiresOtpSubmit: true,
        error: result.error || result.message || 'TAX PAYER OTP verification is still pending.'
      };
    }

    if (result?.success) {
      const latest = this.getSessionByUser(userId);
      if (latest) {
        latest.taxpayerOtpPending = false;
        latest.lastActiveAt = new Date().toISOString();
        this.sessions.set(userId, latest);
      }
    }
    return result;
  }

  async resendTaxpayerOtp({ userId, otpMode }) {
    const session = await this.requireTaxpayerOtpSession(userId);
    const { page } = session;
    const resendOtpLink = this.taxpayerResendOtpLink(page);
    const resendVisible = await resendOtpLink.isVisible({ timeout: 8000 }).catch(() => false);
    if (!resendVisible) {
      return { success: false, status_code: 400, error: 'Resend OTP link is not visible on TRACES page.' };
    }

    const clicked = await this.clickTaxpayerOtpLocator(page, resendOtpLink, 'taxpayer-resend-otp', {
      allowKeyboardFallback: false
    });
    if (!clicked) {
      return { success: false, status_code: 400, error: 'Unable to click exact Resend OTP link on TRACES page.' };
    }
    session.taxpayerOtpMode = String(otpMode || session.taxpayerOtpMode || '').trim().toLowerCase() || null;
    session.taxpayerOtpPending = true;
    session.lastActiveAt = new Date().toISOString();
    this.sessions.set(userId, session);

    return {
      success: true,
      sessionType: SESSION_TYPES.TAXPAYER,
      requiresOtpSubmit: true,
      otpMode: session.taxpayerOtpMode,
      message: 'OTP resent successfully.'
    };
  }

  async completeTaxpayerWelcomePopup(page) {
    try {
      const modal = page.locator('#imageModel').first();
      await modal.waitFor({ state: 'visible', timeout: 10000 });

      const checkbox = page.locator('#Details').first();
      await this.markLocatorRed(checkbox);
      await checkbox.click({ force: true });

      await page.waitForFunction(() => {
        const btn = document.querySelector('#btn');
        return btn && !btn.disabled;
      }, null, { timeout: 10000 });

      const proceedButton = page.locator('#btn').first();
      await this.markLocatorRed(proceedButton);
      await proceedButton.click({ force: true });
      await page.waitForTimeout(300);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: `Failed to complete TAX PAYER welcome popup. ${error?.message || error}`
      };
    }
  }

  async completeTaxpayerWelcomePopupIfPresent(page, timeout = 1500) {
    const modalVisible = await page.locator('#imageModel').first().isVisible({ timeout }).catch(() => false);
    if (!modalVisible) {
      return { success: true, skipped: true };
    }
    return this.completeTaxpayerWelcomePopup(page);
  }

  async openTaxpayerTaxCreditPage(page) {
    try {
      if (page.url().toLowerCase().includes('/app/tap/view26as.xhtml')) {
        return { success: true, alreadyOpen: true };
      }

      const clickTaxCreditMenu = async () => {
        const menuCandidates = [
          page.locator('xpath=//li[contains(@class,"mainitems")][.//span[contains(@class,"menutext") and normalize-space(.)="View/ Verify Tax Credit"]]//a[.//span[contains(@class,"menutext")]][1]').first(),
          page.locator('xpath=//span[contains(@class,"menutext") and contains(normalize-space(.),"View/ Verify Tax Credit")]/ancestor::a[1]').first(),
          page.locator('a, span, li, div').filter({ hasText: 'View/ Verify Tax Credit' }).first()
        ];

        for (const candidate of menuCandidates) {
          if (await candidate.isVisible({ timeout: 2500 }).catch(() => false)) {
            await this.clickWithRedMarker(page, candidate, 'taxpayer-tax-credit-menu');
            return true;
          }
        }
        return false;
      };

      let menuOpened = await clickTaxCreditMenu();
      if (!menuOpened) {
        menuOpened = await page.evaluate(() => {
          const normalize = (value = '') => value.replace(/\s+/g, ' ').trim().toLowerCase();
          const label = Array.from(document.querySelectorAll('span.menutext'))
            .find((node) => normalize(node.textContent || '') === 'view/ verify tax credit');
          const anchor = label ? label.closest('a') : null;
          if (anchor && typeof anchor.click === 'function') {
            anchor.click();
            return true;
          }
          return false;
        }).catch(() => false);
      }

      if (!menuOpened) {
        throw new Error('View/ Verify Tax Credit menu not found');
      }
      await page.waitForTimeout(400);

      const form26AsCandidates = [
        page.locator('a[href*="/app/tap/view26AS.xhtml"]').filter({ hasText: 'View Form 26AS/Annual Tax Statement' }).first(),
        page.locator('xpath=//a[contains(@href,"/app/tap/view26AS.xhtml") and contains(normalize-space(.),"View Form 26AS/Annual Tax Statement")]').first(),
        page.locator('xpath=//li[contains(@class,"mainitems")][.//span[contains(@class,"menutext") and contains(normalize-space(.),"View/ Verify Tax Credit")]]//a[contains(@href,"/app/tap/view26AS.xhtml")]').first()
      ];

      let form26AsOpened = false;
      for (let attempt = 0; attempt < 3 && !form26AsOpened; attempt += 1) {
        for (const candidate of form26AsCandidates) {
          if (await candidate.isVisible({ timeout: 1000 }).catch(() => false)) {
            await this.clickWithRedMarker(page, candidate, 'taxpayer-view26as');
            form26AsOpened = true;
            break;
          }
        }

        if (!form26AsOpened && attempt < 2) {
          await clickTaxCreditMenu().catch(() => false);
          await page.waitForTimeout(350);
        }
      }

      if (!form26AsOpened) {
        form26AsOpened = await page.evaluate(() => {
          const normalize = (value = '') => value.replace(/\s+/g, ' ').trim().toLowerCase();
          const link = Array.from(document.querySelectorAll('a[href*="/app/tap/view26AS.xhtml"]'))
            .find((node) => normalize(node.textContent || '').includes('view form 26as/annual tax statement'));
          if (!link) return false;
          const menuRoot = link.closest('li.mainitems');
          const menuAnchor = menuRoot ? menuRoot.querySelector('a') : null;
          if (menuAnchor && typeof menuAnchor.click === 'function') {
            menuAnchor.click();
          }
          if (typeof link.click === 'function') {
            link.click();
            return true;
          }
          link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          return true;
        }).catch(() => false);
      }

      if (!form26AsOpened) {
        throw new Error('View Form 26AS/Annual Tax Statement link not found');
      }

      await page.waitForURL(/\/app\/tap\/view26AS\.xhtml/i, { timeout: 30000 }).catch(() => {});
      await page.waitForSelector('#AssessmentYearDropDown, #viewType, #btnSubmit', { timeout: 30000 });
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: `Failed to open View/Verify Tax Credit page. ${error?.message || error}`
      };
    }
  }

  async completeTaxpayerPostLogin(userId) {
    return this.ensureComplianceAndProceed(userId);
  }

  async ensureTaxpayerSessionReadyAfterLogin(userId, timeout = 180000) {
    const session = await this.requireSession(userId);

    if (!session.postLoginInFlight && !(session.complianceReady && session.status === 'ACTIVE')) {
      this.kickoffPostLoginAutomation(userId);
    }

    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const latest = this.getSessionByUser(userId);
      if (latest?.complianceReady && latest.status === 'ACTIVE') {
        const state = await this.getSessionState(userId);
        if (state?.active && state?.loggedIn && state?.complianceReady && String(state?.status || '').toUpperCase() === 'ACTIVE') {
          return {
            success: true,
            welcomeCompleted: Boolean(latest.taxpayerWelcomeCompleted),
            taxCreditPageOpened: Boolean(latest.taxCreditPageOpened),
            sessionState: state
          };
        }

        return {
          success: false,
          status_code: 400,
          error: 'TAX PAYER session inactive. Please login again.',
          sessionState: state
        };
      }

      if (!latest?.postLoginInFlight) {
        break;
      }

      await session.page.waitForTimeout(500);
    }

    const compliance = await this.ensureComplianceAndProceed(userId);
    if (!compliance.success) {
      return {
        success: false,
        status_code: 400,
        error: compliance.error || 'Failed to complete TAX PAYER post-login flow.'
      };
    }

    const state = await this.getSessionState(userId);
    if (!state?.active || !state?.loggedIn || !state?.complianceReady || String(state?.status || '').toUpperCase() !== 'ACTIVE') {
      return {
        success: false,
        status_code: 400,
        error: 'TAX PAYER session inactive. Please login again.',
        sessionState: state
      };
    }

    const latest = this.getSessionByUser(userId);
    return {
      success: true,
      welcomeCompleted: Boolean(latest?.taxpayerWelcomeCompleted || compliance.welcomeCompleted),
      taxCreditPageOpened: Boolean(latest?.taxCreditPageOpened || compliance.taxCreditPageOpened),
      sessionState: state
    };
  }

  async verifyLoginSessionReadyState(userId) {
    const state = await this.getSessionState(userId);
    const ready = Boolean(
      state?.active
      && state?.loggedIn
      && state?.pageAlive !== false
      && state?.complianceReady
      && String(state?.status || '').toUpperCase() === 'ACTIVE'
    );

    return {
      success: ready,
      sessionState: state,
      error: ready ? null : 'TRACES session inactive. Please login again.'
    };
  }

  async completePostSubmitLoginFlow({
    userId,
    page,
    previousSessionHandled = false,
    successMessage = 'TRACES login successful.'
  }) {
    const loginReady = await this.waitForLoginSuccessAfterSubmit(page, 120000);
    const popupHandled = Boolean(previousSessionHandled || loginReady.previousSessionHandled);
    if (!loginReady.success) {
      return {
        success: false,
        status_code: loginReady.status_code || 400,
        code: loginReady.code,
        error: loginReady.error || 'TRACES login failed.'
      };
    }

    if (loginReady.requiresProfileVerification) {
      const session = this.getSessionByUser(userId);
      if (session) {
        session.complianceReady = false;
        session.status = 'INACTIVE';
        session.hasValidSession = false;
        session.lastActiveAt = new Date().toISOString();
        this.sessions.set(userId, session);
      }
      const sessionState = await this.getSessionState(userId).catch(() => null);
      const message = this.normalizeProfileVerificationMessage(loginReady.profileVerificationMessage);
      console.log('[traces][login] Returning profile verification required response to frontend.');
      return {
        success: true,
        requiresProfileVerification: true,
        dialogType: 'TRACES_PROFILE_UPDATE_REQUIRED',
        title: loginReady.profileVerificationTitle || 'Verify and Update Profile',
        message,
        previousSessionHandled: popupHandled,
        hasValidSession: false,
        complianceReady: false,
        status: 'PROFILE_UPDATE_REQUIRED',
        sessionState
      };
    }

    const session = this.getSessionByUser(userId);
    if (session && !session.postLoginInFlight && !(session.complianceReady && session.status === 'ACTIVE')) {
      this.kickoffPostLoginAutomation(userId);
    }

    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      const latest = this.getSessionByUser(userId);
      if (latest?.complianceReady && latest.status === 'ACTIVE') {
        const state = await this.verifyLoginSessionReadyState(userId);
        if (!state.success) {
          return {
            success: false,
            status_code: 400,
            error: state.error,
            sessionState: state.sessionState
          };
        }

        return {
          success: true,
          previousSessionHandled: popupHandled,
          welcomeCompleted: Boolean(latest.taxpayerWelcomeCompleted),
          taxCreditPageOpened: Boolean(latest.taxCreditPageOpened),
          sessionState: state.sessionState,
          message: popupHandled ? 'Previous session continued successfully.' : successMessage
        };
      }

      if (!latest?.postLoginInFlight) {
        break;
      }

      await page.waitForTimeout(500);
    }

    const compliance = await this.ensureComplianceAndProceed(userId);
    if (!compliance.success) {
      return {
        success: false,
        status_code: 400,
        error: compliance.error || 'TRACES login failed.'
      };
    }

    const state = await this.verifyLoginSessionReadyState(userId);
    if (!state.success) {
      return {
        success: false,
        status_code: 400,
        error: state.error,
        sessionState: state.sessionState
      };
    }

    return {
      success: true,
      previousSessionHandled: popupHandled,
      welcomeCompleted: Boolean(compliance.welcomeCompleted),
      taxCreditPageOpened: Boolean(compliance.taxCreditPageOpened),
      sessionState: state.sessionState,
      message: popupHandled ? 'Previous session continued successfully.' : successMessage
    };
  }

  async completeTaxpayerPostSubmitLoginFlow({
    userId,
    page,
    previousSessionHandled = false,
    successMessage = 'TAX PAYER login successful.'
  }) {
    const loginReady = await this.waitForTaxpayerLoginSuccessAfterSubmit(page, 15000);
    const popupHandled = Boolean(previousSessionHandled || loginReady.previousSessionHandled);
    if (!loginReady.success) {
      return {
        success: false,
        status_code: loginReady.status_code || 400,
        code: loginReady.code,
        error: loginReady.error || 'TAX PAYER TRACES login failed.'
      };
    }

    if (loginReady.requiresOtpModeSelection) {
      const session = this.getSessionByUser(userId);
      if (session) {
        session.status = 'OTP_MODE_REQUIRED';
        session.hasValidSession = false;
        session.complianceReady = false;
        session.taxpayerOtpPending = true;
        session.lastActiveAt = new Date().toISOString();
        this.sessions.set(userId, session);
      }
      return this.taxpayerOtpModeResponse({
        previousSessionHandled: popupHandled,
        hasValidSession: false,
        complianceReady: false,
        status: 'OTP_MODE_REQUIRED'
      });
    }

    const compliance = await this.ensureComplianceAndProceed(userId);
    if (!compliance.success) {
      return {
        success: false,
        status_code: 400,
        error: compliance.error || 'Failed to complete TAX PAYER Compliance + Proceed flow.'
      };
    }

    const state = await this.verifyLoginSessionReadyState(userId);
    if (!state.success) {
      return {
        success: false,
        status_code: 400,
        error: state.error,
        sessionState: state.sessionState
      };
    }

    const profileAlert = await this.detectTaxpayerProfileVerificationAlert(page, 5000);
    const profileAlertResponse = profileAlert.profileVerificationAlert
      ? {
          profileVerificationAlert: true,
          profileVerificationMessage: profileAlert.profileVerificationMessage || TAXPAYER_PROFILE_ALERT_MESSAGE_SAFE,
          frontendAlertMessage: profileAlert.frontendAlertMessage || TAXPAYER_PROFILE_ALERT_FRONTEND_MESSAGE_SAFE
        }
      : {
          profileVerificationAlert: false
        };

    return {
      success: true,
      status: 'ACTIVE',
      hasValidSession: true,
      complianceReady: true,
      sessionType: SESSION_TYPES.TAXPAYER,
      previousSessionHandled: popupHandled,
      welcomeCompleted: Boolean(compliance.welcomeCompleted),
      taxCreditPageOpened: Boolean(compliance.taxCreditPageOpened),
      sessionState: state.sessionState,
      message: popupHandled ? 'Previous session continued successfully.' : successMessage,
      ...profileAlertResponse
    };
  }

  async submitTaxpayerAssistedLogin({ userId, panNumber, password, captchaValue }) {
    const session = await this.requireSession(userId);
    const { page } = session;
    const safePan = String(panNumber || '').trim().toUpperCase();
    const safePassword = String(password || '');
    const safeCaptcha = String(captchaValue || '').trim();
    if (!safePan || !safePassword || !safeCaptcha) {
      return { success: false, status_code: 400, error: 'PAN, password, and CAPTCHA are required.' };
    }

    session.sessionType = SESSION_TYPES.TAXPAYER;
    session.panNumber = safePan;
    session.tracesUserId = safePan;
    session.taxCreditPageOpened = false;

    let previousSessionHandled = false;
    const loginDialogHandler = async (dialog) => {
      try {
        console.log('[traces][taxpayer-login] TAX PAYER previous-session browser dialog detected');
        await dialog.accept();
        previousSessionHandled = true;
        console.log('[traces][taxpayer-login] TAX PAYER previous-session dialog accepted if present');
      } catch {
        // The dialog can be accepted by another login watcher.
      }
    };

    page.on('dialog', loginDialogHandler);
    try {
      await page.waitForSelector('flutter-view', { state: 'visible', timeout: 10000 });
      await this.prepareTaxpayerLoginMode(page, session, { force: true });
      await this.fillTaxpayerLoginFields(page, {
        panNumber: safePan,
        password: safePassword,
        captchaValue: safeCaptcha
      });
      console.log('[traces][taxpayer-login] TAX PAYER login fields filled via Playwright locators after clearing previous values');

      console.log('[traces][taxpayer-login] Checking TAX PAYER previous-session browser dialog');
      const loginClicked = await this.clickTaxpayerLoginButton(page);
      if (!loginClicked) {
        throw new Error('Failed to click TAX PAYER Login button on TRACES page.');
      }
      console.log('[traces][taxpayer-login] TAX PAYER login submitted via Login button click');

      return this.completeTaxpayerPostSubmitLoginFlow({
        userId,
        page,
        previousSessionHandled,
        successMessage: 'TAX PAYER login successful.'
      });
    } finally {
      page.off('dialog', loginDialogHandler);
    }
  }

  async submitAssistedLogin({ userId, tracesUserId, panNumber, password, captchaValue, sessionType = SESSION_TYPES.DEDUCTOR }) {
    if (this.normalizeSessionType(sessionType) === SESSION_TYPES.TAXPAYER) {
      return this.submitTaxpayerAssistedLogin({ userId, panNumber: panNumber || tracesUserId, password, captchaValue });
    }

    const session = await this.requireSession(userId);
    const { page } = session;
    const safeTan = String(tracesUserId || '').trim().toUpperCase();
    const safePassword = String(password || '');
    const safeCaptcha = String(captchaValue || '').trim();
    if (!safeTan || !safePassword || !safeCaptcha) {
      return { success: false, status_code: 400, error: 'TAN, password, and CAPTCHA are required.' };
    }
    session.tracesUserId = safeTan;

    let previousSessionHandled = false;
    const loginDialogHandler = async (dialog) => {
      try {
        await dialog.accept();
        previousSessionHandled = true;
      } catch {
        // The dialog can be accepted by another login watcher.
      }
    };

    page.on('dialog', loginDialogHandler);
    try {
      await page.waitForSelector('flutter-view', { state: 'visible', timeout: 10000 });
      await this.prepareDeductorLoginMode(page, session, { force: true });
      await this.fillDeductorLoginFields(page, {
        tracesUserId: safeTan,
        password: safePassword,
        captchaValue: safeCaptcha
      });
      console.log('[traces][deductor-login] DEDUCTOR login fields filled via Playwright locators after clearing previous values');

      const loginClicked = await this.clickDeductorLoginButton(page);
      if (!loginClicked) {
        throw new Error('Failed to click DEDUCTOR Login button on TRACES page.');
      }
      console.log('[traces][deductor-login] DEDUCTOR login submitted via Login button click');

      return this.completePostSubmitLoginFlow({
        userId,
        page,
        previousSessionHandled,
        successMessage: 'TRACES login successful.'
      });
    } finally {
      page.off('dialog', loginDialogHandler);
    }
  }

  async openLoginSession({ userId, tracesUserId, panNumber, sessionType = SESSION_TYPES.DEDUCTOR }) {
    const normalizedSessionType = this.normalizeSessionType(sessionType);
    const safeTracesUserId = String(tracesUserId || '').trim().toUpperCase();
    const safePanNumber = String(panNumber || '').trim().toUpperCase();
    const safeIdentifier = normalizedSessionType === SESSION_TYPES.TAXPAYER ? safePanNumber : safeTracesUserId;
    const existingSession = this.getSessionByUser(userId);

    if (existingSession) {
      try {
        const alive = await this.isSessionAlive(existingSession);
        if (!alive) {
          throw new Error('Existing session is stale or disconnected');
        }

        existingSession.sessionType = normalizedSessionType;
        existingSession.tracesUserId = safeIdentifier || existingSession.tracesUserId || null;
        existingSession.panNumber = normalizedSessionType === SESSION_TYPES.TAXPAYER
          ? (safePanNumber || existingSession.panNumber || null)
          : null;
        existingSession.taxpayerInitialNavigationComplete = false;
        existingSession.complianceReady = false;
        existingSession.status = 'INACTIVE';
        existingSession.postLoginInFlight = false;
        existingSession.taxpayerWelcomeCompleted = false;
        existingSession.taxCreditPageOpened = false;
        existingSession.lastActiveAt = new Date().toISOString();
        await existingSession.page.goto(process.env.TRACES_LOGIN_URL || DEFAULT_TRACES_LOGIN_URL, { waitUntil: 'domcontentloaded' });
        if (normalizedSessionType === SESSION_TYPES.TAXPAYER) {
          await this.prepareTaxpayerLoginMode(existingSession.page, existingSession);
        } else if (safeTracesUserId) {
          await this.prefillTracesUserId(existingSession.page, safeTracesUserId);
        }
        const captcha = await this.captureCaptchaImage(userId);
        if (normalizedSessionType === SESSION_TYPES.DEDUCTOR) {
          this.kickoffPostLoginAutomation(userId);
        }
        return {
          sessionId: existingSession.sessionId,
          captchaImage: captcha.captchaImage,
          captureMode: captcha.captureMode || null,
          captchaPath: captcha.captchaPath || null,
          message: 'Reused existing Playwright session. Complete password and captcha manually in the launched browser.'
        };
      } catch (error) {
        await this.disposeSession(userId, existingSession, `Open login recovery: ${error.message}`);
      }
    }

    const downloadDir = await this.ensureDownloadDir(userId);
    const { browser, context, page } = await this.buildContext(downloadDir);

    const session = {
      sessionId: uuidv4(),
      userId,
      tracesUserId: safeIdentifier || null,
      panNumber: normalizedSessionType === SESSION_TYPES.TAXPAYER ? (safePanNumber || null) : null,
      sessionType: normalizedSessionType,
      taxpayerInitialNavigationComplete: false,
      downloadDir,
      browser,
      context,
      page,
      complianceReady: false,
      status: 'INACTIVE',
      taxpayerWelcomeCompleted: false,
      taxCreditPageOpened: false,
      lastActiveAt: new Date().toISOString(),
      postLoginInFlight: false,
      createdAt: new Date().toISOString()
    };

    this.sessions.set(userId, session);

    await safeStep('Open TRACES login page', async () => {
      await page.goto(process.env.TRACES_LOGIN_URL || DEFAULT_TRACES_LOGIN_URL, { waitUntil: 'domcontentloaded' });
    });

    if (normalizedSessionType === SESSION_TYPES.TAXPAYER) {
      await this.prepareTaxpayerLoginMode(page, session);
    } else if (safeTracesUserId) {
      await this.prefillTracesUserId(page, safeTracesUserId);
    }
    const captcha = await this.captureCaptchaImage(userId);

    if (normalizedSessionType === SESSION_TYPES.DEDUCTOR) {
      this.kickoffPostLoginAutomation(userId);
    }

    return {
      sessionId: session.sessionId,
      captchaImage: captcha.captchaImage,
      captureMode: captcha.captureMode || null,
      captchaPath: captcha.captchaPath || null,
      message: 'TRACES login session opened. Complete password and captcha manually in the launched browser.'
    };
  }

  kickoffPostLoginAutomation(userId) {
    const session = this.getSessionByUser(userId);
    if (!session || session.postLoginInFlight || session.complianceReady) {
      return;
    }

    session.postLoginInFlight = true;
    (async () => {
      try {
        const result = await this.ensureComplianceAndProceed(userId);
        if (!result?.success) {
          console.error('[traces] Post-login automation failed', { userId, result });
        } else {
          console.log('[traces] Post-login automation completed', { userId });
        }
      } catch (error) {
        console.error('[traces] Post-login automation crashed', { userId, error: error?.message || String(error) });
      } finally {
        const latest = this.getSessionByUser(userId);
        if (latest) {
          latest.postLoginInFlight = false;
        }
      }
    })();
  }

  async requireSession(userId) {
    const session = this.getSessionByUser(userId);
    if (!session) {
      throw {
        step: 'Session validation',
        message: 'No Playwright session found for this user. Open TRACES login first.'
      };
    }

    const alive = await this.isSessionAlive(session);
    if (!alive) {
      await this.disposeSession(userId, session, 'requireSession found stale session');
      throw {
        step: 'Session validation',
        message: 'No active Playwright session found for this user. Open TRACES login first.'
      };
    }

    return session;
  }

  async waitForManualLogin(userId) {
    const { page } = await this.requireSession(userId);

    // Handle the TRACES confirmation dialog (e.g. "You've initiated login in another tab/browser window.")
    // This must be registered before the user clicks Login on the TRACES page.
    const loginDialogHandler = async (dialog) => {
      try {
        console.log('[traces] Login dialog message:', dialog.message());
        // Accept = Continue
        await dialog.accept();
      } catch (error) {
        const message = String(error?.message || '').toLowerCase();
        if (!message.includes('already handled')) {
          console.warn('[traces] Failed to handle login dialog', error.message);
        }
      }
    };
    page.on('dialog', loginDialogHandler);
    try {
      await safeStep('Wait for manual TRACES login completion', async () => {
        console.log('[traces] Waiting for manual TRACES login completion');
        await page.waitForFunction(() => {
          const url = window.location.href;
          const bodyText = document?.body?.innerText || '';
          const stillOnLogin = (
            url.includes('/auth/login/loginScreen')
            || bodyText.includes('User Id')
            || bodyText.includes('Password')
            || bodyText.includes('Captcha')
          );
          const dashboardLoaded = (
            url.includes('/auth/deductor-dashboard/deductorDashboard')
            || url.includes('/deductor-dashboard')
            || url.includes('/auth/taxpayer-dashboard/taxpayerDashboard')
            || url.includes('/taxpayer-dashboard')
            || url.includes('/app/ded/dashboard.xhtml')
            || url.includes('/app/taxpayer/dashboard.xhtml')
            || url.includes('/app/auth/welcome.xhtml')
            || url.includes('/app/tap/view26AS.xhtml')
            || Boolean(document.querySelector('#imageModel'))
            || bodyText.includes('View/ Verify Tax Credit')
            || bodyText.includes('View Form 26AS/Annual Tax Statement')
            || bodyText.includes('Welcome to TRACES')
            || bodyText.includes('Compliance under Income-tax Act')
          );

          return (
            dashboardLoaded && !stillOnLogin
          );
        }, null, { timeout: 10 * 60 * 1000 });
        console.log('[traces] Manual TRACES login completed and dashboard detected');
      }, 0);
    } finally {
      // Prevent this login-specific handler from interfering with post-login dialog steps.
      page.off('dialog', loginDialogHandler);
    }
  }

  async handleOptionalContinueDialog(page) {
    console.log('[traces] Checking optional login Continue dialog');
    const continueCandidates = [
      page.getByRole('button', { name: /continue/i }),
      page.getByLabel(/continue/i),
      page.getByText(/^Continue$/i),
      page.locator('button:has-text("Continue")'),
      page.locator('input[value="Continue"]'),
      page.locator('[aria-label*="Continue"], [aria-description*="Continue"]'),
      page.locator('flt-semantics').filter({ hasText: /continue/i }),
      page.locator('[role="button"]').filter({ hasText: /continue/i })
    ];

    for (const locator of continueCandidates) {
      try {
        const first = locator.first();
        if (await first.isVisible({ timeout: 2000 })) {
          await this.clickWithRedMarker(page, first, 'login-continue');
          console.log('[traces] Continue dialog clicked');
          await page.waitForTimeout(1500);
          return true;
        }
      } catch {
        // try next candidate
      }
    }

    const semanticsTarget = await page.evaluate(() => {
      const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const nodes = Array.from(document.querySelectorAll(
        'flt-semantics, flt-semantics-host *, [aria-label], [aria-description], [role], [tabindex], button, input, a, span, div'
      ));

      const candidates = nodes.map((node) => {
        const text = clean([
          node.textContent,
          node.innerText,
          node.getAttribute?.('aria-label'),
          node.getAttribute?.('aria-description'),
          node.getAttribute?.('value'),
          node.getAttribute?.('title')
        ].filter(Boolean).join(' '));

        if (!text.includes('continue')) {
          return null;
        }

        const rect = node.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) {
          return null;
        }

        const tag = clean(node.tagName);
        const role = clean(node.getAttribute?.('role'));
        const buttonish = tag === 'button'
          || tag === 'input'
          || tag === 'a'
          || tag === 'flt-semantics'
          || role.includes('button')
          || node.getAttribute?.('tabindex') !== null
          || typeof node.onclick === 'function';
        const exactContinue = text === 'continue';
        const area = rect.width * rect.height;

        return {
          x: Math.round(rect.left + (rect.width / 2)),
          y: Math.round(rect.top + (rect.height / 2)),
          text: text.slice(0, 120),
          tag,
          score: (exactContinue ? 0 : 10) + (buttonish ? 0 : 5) + Math.min(area / 10000, 25)
        };
      }).filter(Boolean).sort((a, b) => a.score - b.score);

      return candidates[0] || null;
    }).catch(() => null);

    if (semanticsTarget) {
      console.log('[traces] Continue dialog Flutter/semantics target found', {
        tag: semanticsTarget.tag,
        text: semanticsTarget.text
      });
      await this.drawRedMarker(page, semanticsTarget.x, semanticsTarget.y, 'login-continue');
      await page.mouse.click(semanticsTarget.x, semanticsTarget.y);
      await page.waitForTimeout(1500);
      return true;
    }

    const oldSessionPopupVisible = await this.detectPreviousSessionPopup(page, 1000);
    if (oldSessionPopupVisible) {
      console.log('[traces] Continue dialog found via Flutter old-session text, using keyboard fallback');
      await this.focusFlutterView(page).catch(async () => {
        await page.click('flutter-view', { timeout: 1500 }).catch(() => {});
      });
      await this.pressTabTimes(page, 2);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1500);
      return true;
    }

    console.log('[traces] No Continue dialog found');
    return false;
  }

  async clickComplianceMenu(page) {
    console.log('[traces] Clicking Compliance menu');
    await page.waitForLoadState('domcontentloaded');
    const debugDir = path.resolve(process.cwd(), 'downloads', 'debug');
    await fs.promises.mkdir(debugDir, { recursive: true });

    const locators = [
      page.getByText('Compliance under Income-tax Act, 1961', { exact: true }),
      page.locator('text=Compliance under Income-tax Act, 1961'),
      page.locator('a, button, div, span').filter({ hasText: 'Compliance under Income-tax Act, 1961' }),
      page.locator('a, button, div, span').filter({ hasText: 'Compliance' }),
      page.locator('flt-semantics').filter({ hasText: 'Compliance under Income-tax Act, 1961' }),
      page.locator('flt-semantics').filter({ hasText: 'Compliance' })
    ];

    for (const locator of locators) {
      try {
        const first = locator.first();
        if (await first.isVisible({ timeout: 5000 })) {
          await this.clickWithRedMarker(page, first, 'Compliance');
          await page.waitForTimeout(1500);
          return true;
        }
      } catch {
        // try next locator
      }
    }

    // Flutter fallback: scan semantics/DOM nodes and click center with red marker.
    const semanticsTarget = await page.evaluate(() => {
      const normalize = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const nodes = Array.from(document.querySelectorAll(
        'flt-semantics-host *, flt-semantics, [aria-label], [role], [tabindex], a, button, span, div'
      ));

      const exact = nodes.find((el) => normalize(el.textContent || el.innerText || el.getAttribute('aria-label'))
        .includes('compliance under income-tax act, 1961'));
      const soft = nodes.find((el) => normalize(el.textContent || el.innerText || el.getAttribute('aria-label'))
        .includes('compliance'));
      const target = exact || soft;
      if (!target) return null;

      target.scrollIntoView({ block: 'center', inline: 'center' });
      const r = target.getBoundingClientRect();
      return {
        x: Math.round(r.left + (r.width / 2)),
        y: Math.round(r.top + (r.height / 2)),
        w: Math.round(r.width),
        h: Math.round(r.height),
        tag: target.tagName,
        text: (target.textContent || target.innerText || '').trim().slice(0, 140)
      };
    });

    if (semanticsTarget) {
      console.log('[traces] Compliance fallback node found:', semanticsTarget);
      await this.drawRedMarker(page, semanticsTarget.x, semanticsTarget.y, 'Compliance');
      await page.mouse.click(semanticsTarget.x, semanticsTarget.y);
      await page.waitForTimeout(1500);
      return true;
    }

    // Last fallback: known nav bar click zones near top-middle/right.
    const viewport = page.viewportSize() || { width: 1366, height: 768 };
    const clickPoints = [
      { x: Math.round(viewport.width * 0.58), y: Math.round(viewport.height * 0.11), label: 'Compliance-F1' },
      { x: Math.round(viewport.width * 0.62), y: Math.round(viewport.height * 0.11), label: 'Compliance-F2' },
      { x: Math.round(viewport.width * 0.54), y: Math.round(viewport.height * 0.11), label: 'Compliance-F3' }
    ];

    for (const point of clickPoints) {
      console.log('[traces] Compliance coordinate fallback point:', point);
      await this.drawRedMarker(page, point.x, point.y, point.label);
      await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(1500);

      const proceedLikelyVisible = await page.evaluate(() => {
        const text = (document.body?.innerText || '').toLowerCase();
        return text.includes('proceed') || text.includes('compliance');
      });
      if (proceedLikelyVisible) {
        return true;
      }
    }

    await page.screenshot({
      path: path.join(debugDir, 'compliance-not-found.png'),
      fullPage: true
    });
    const pageSource = await page.content();
    await fs.promises.writeFile(path.join(debugDir, 'compliance-not-found.html'), pageSource, 'utf8');

    throw new Error('Compliance menu not found');
  }

  async clickTaxpayerComplianceMenu(page) {
    console.log('[traces][taxpayer-login] TAX PAYER compliance automation started');
    const clicked = await this.clickComplianceMenu(page);
    if (clicked) {
      console.log('[traces][taxpayer-login] TAX PAYER Compliance menu clicked');
    }
    return clicked;
  }

  async acceptTaxpayerComplianceProceedPopup(page) {
    console.log('[traces][taxpayer-login] TAX PAYER compliance Proceed clicked using Tab x2 + Enter');
    console.time('[taxpayer-login] proceed-popup');
    try {
      await page.waitForTimeout(300);
      await page.locator('flutter-view').click({ timeout: 3000 }).catch(() => {});
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');

      await page.waitForFunction(() => {
        return !document.body.innerText.match(/Proceed/i) || window.location.href.includes('/app/');
      }, null, { timeout: 5000 }).catch(() => {});

      return true;
    } finally {
      console.timeEnd('[taxpayer-login] proceed-popup');
    }
  }

  async acceptTaxpayerOldWebsitePermissionPopupIfPresent(page, timeout = 10000) {
    const detected = await page.waitForFunction(() => {
      const url = String(window.location.href || '').toLowerCase();
      const checkbox = document.querySelector('input#Details[name="Details"]');
      const modal = document.querySelector('#imageModel');
      return url.includes('/app/auth/welcome.xhtml') || Boolean(checkbox) || Boolean(modal);
    }, null, { timeout }).then(() => true).catch(() => false);

    if (!detected) {
      return { success: true, skipped: true };
    }

    const checkboxAttached = await page
      .waitForSelector('input#Details[name="Details"]', { state: 'attached', timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    if (!checkboxAttached) {
      return { success: true, skipped: true };
    }
    await page.waitForSelector('input#btn', { state: 'attached', timeout: 10000 });

    console.log('[traces][taxpayer-login] TAX PAYER old website permission popup detected');
    console.log('[traces][taxpayer-login] TAX PAYER old website permission checkbox click started');
    const checkbox = page.locator('input#Details[name="Details"]').first();
    await checkbox.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await this.markLocatorRedSafely(checkbox);

    let checked = await checkbox.isChecked({ timeout: 1000 }).catch(async () => {
      return checkbox.evaluate((el) => Boolean(el?.checked)).catch(() => false);
    });

    if (!checked) {
      await checkbox.click({ force: true });
      await page.waitForTimeout(250);
      checked = await checkbox.isChecked({ timeout: 1000 }).catch(async () => {
        return checkbox.evaluate((el) => Boolean(el?.checked)).catch(() => false);
      });
    }

    if (!checked) {
      checked = await page.evaluate(() => {
        const details = document.querySelector('input#Details[name="Details"]');
        if (!details) return false;
        if (!details.checked) {
          details.click?.();
          details.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          details.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        }
        return Boolean(details.checked);
      }).catch(() => false);
      await page.waitForTimeout(250);
    }

    if (!checked) {
      throw new Error('TAX PAYER old website permission checkbox did not get checked.');
    }

    await page.waitForFunction(() => {
      const details = document.querySelector('input#Details[name="Details"]');
      const proceed = document.querySelector('input#btn[type="button"][value="Proceed"], input#btn[type="button"], input#btn');
      if (!details || !proceed) return false;
      const style = window.getComputedStyle(proceed);
      return Boolean(details.checked)
        && !proceed.disabled
        && !proceed.hasAttribute('disabled')
        && style.display !== 'none'
        && style.visibility !== 'hidden';
    }, null, { timeout: 10000 });

    const proceedButton = page.locator('input#btn[type="button"][value="Proceed"], input#btn[type="button"], input#btn').first();
    await proceedButton.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await this.markLocatorRedSafely(proceedButton);
    console.log('[traces][taxpayer-login] TAX PAYER old website permission Proceed click started');
    const waitForPermissionPopupClosed = async (waitTimeout = 2000) => {
      return page.waitForFunction(() => {
        const url = String(window.location.href || '').toLowerCase();
        const modal = document.querySelector('#imageModel');
        const dialog = modal?.closest('[role="dialog"], .ui-dialog');
        const visibleTarget = dialog || modal;
        if (!visibleTarget) return true;
        const rect = visibleTarget.getBoundingClientRect();
        const style = window.getComputedStyle(visibleTarget);
        const visible = rect.width > 0
          && rect.height > 0
          && style.display !== 'none'
          && style.visibility !== 'hidden'
          && style.opacity !== '0';
        return !url.includes('/app/auth/welcome.xhtml') || !visible;
      }, null, { timeout: waitTimeout }).then(() => true).catch(() => false);
    };

    const proceedClickWorked = async (methodName) => {
      const closed = await waitForPermissionPopupClosed(2200);
      if (closed) {
        console.log(`[traces][taxpayer-login] TAX PAYER old website permission Proceed accepted via ${methodName}`);
      }
      return closed;
    };

    let lastProceedError = null;

    try {
      await proceedButton.click({ force: true, timeout: 3000 });
    } catch (error) {
      lastProceedError = error;
    }
    let proceedAccepted = await proceedClickWorked('Playwright click');

    if (!proceedAccepted) {
      const buttonBox = await proceedButton.boundingBox().catch(() => null);
      if (buttonBox) {
        const centerX = buttonBox.x + (buttonBox.width / 2);
        const centerY = buttonBox.y + (buttonBox.height / 2);
        await page.mouse.move(centerX, centerY).catch(() => {});
        await page.mouse.down().catch(() => {});
        await page.waitForTimeout(80);
        await page.mouse.up().catch((error) => {
          lastProceedError = error;
        });
      }
      proceedAccepted = await proceedClickWorked('mouse coordinates');
    }

    if (!proceedAccepted) {
      await proceedButton.focus().catch(() => {});
      await page.keyboard.press('Enter').catch((error) => {
        lastProceedError = error;
      });
      proceedAccepted = await proceedClickWorked('keyboard Enter');
    }

    if (!proceedAccepted) {
      await proceedButton.focus().catch(() => {});
      await page.keyboard.press('Space').catch((error) => {
        lastProceedError = error;
      });
      proceedAccepted = await proceedClickWorked('keyboard Space');
    }

    if (!proceedAccepted) {
      await page.evaluate(() => {
        const proceed = document.querySelector('input#btn[type="button"][value="Proceed"], input#btn[type="button"], input#btn');
        if (!proceed) return;
        const rect = proceed.getBoundingClientRect();
        const clientX = rect.left + (rect.width / 2);
        const clientY = rect.top + (rect.height / 2);
        for (const eventName of ['mouseover', 'mousedown', 'mouseup', 'click']) {
          proceed.dispatchEvent(new MouseEvent(eventName, {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0,
            buttons: eventName === 'mousedown' ? 1 : 0,
            clientX,
            clientY
          }));
        }
      }).catch((error) => {
        lastProceedError = error;
      });
      proceedAccepted = await proceedClickWorked('DOM mouse events');
    }

    if (!proceedAccepted) {
      const directMethod = await page.evaluate(() => {
        const proceed = document.querySelector('input#btn[type="button"][value="Proceed"], input#btn[type="button"], input#btn');
        if (!proceed) return 'missing-button';
        if (typeof window.goCancel === 'function') {
          window.goCancel();
          return 'goCancel';
        }
        if (typeof proceed.onclick === 'function') {
          proceed.onclick.call(proceed, new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          return 'onclick';
        }
        proceed.click?.();
        return 'dom-click';
      }).catch((error) => {
        lastProceedError = error;
        return 'failed';
      });

      proceedAccepted = await proceedClickWorked(directMethod);
      if (!proceedAccepted) {
        await this.saveDebugArtifacts(page, 'taxpayer-old-website-proceed-still-open').catch(() => {});
        throw new Error(`TAX PAYER old website permission Proceed did not close popup. Last error: ${lastProceedError?.message || lastProceedError || 'none'}`);
      }
    }

    await page.waitForTimeout(700);
    console.log('[traces][taxpayer-login] TAX PAYER old website permission popup Proceed clicked');
    return { success: true, skipped: false };
  }

  async acceptAlerts(page) {
    await safeStep('Accept compliance confirmation alert', async () => {
      await this.acceptCompliancePopupWithKeyboard(page);
    });

    await safeStep('Handle optional browser dialog after Proceed', async () => {
      try {
        const dialog = await page.waitForEvent('dialog', { timeout: 3000 });
        await dialog.accept();
        console.log('[traces] Browser dialog accepted');
      } catch {
        console.log('[traces] No browser dialog after Proceed');
      }
    });
  }

  async clearTracesBlockers(page) {
    if (!page || (typeof page.isClosed === 'function' && page.isClosed())) {
      throw new Error('TRACES page is not available. Please login again.');
    }

    await page.waitForEvent('dialog', { timeout: 100 }).then(async (dialog) => {
      try {
        await dialog.accept();
      } catch {
        // Dialog may already be gone.
      }
    }).catch(() => {});

    await page.evaluate(() => {
      const isVisible = (el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };
      const closeSelectors = [
        '.ui-dialog-titlebar-close',
        '.ui-dialog .ui-icon-closethick',
        'button[aria-label="Close"]',
        '[data-dismiss="modal"]'
      ];
      for (const selector of closeSelectors) {
        const target = Array.from(document.querySelectorAll(selector)).find(isVisible);
        if (target) {
          target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        }
      }
    }).catch(() => {});

    await page.waitForFunction(() => {
      const selectors = ['.blockUI', '.blockOverlay', '.ui-widget-overlay', '.loading', '#loader', '#ajaxLoader'];
      return selectors.every((selector) => {
        const nodes = Array.from(document.querySelectorAll(selector));
        return nodes.every((node) => {
          const style = window.getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0;
        });
      });
    }, null, { timeout: 1500 }).catch(() => {});

    const sessionTimedOut = await page.evaluate(() => {
      const url = String(location.href || '').toLowerCase();
      const text = String(document.body?.innerText || '').toLowerCase();
      return url.includes('login') || url.includes('loginscreen') || text.includes('session timed out');
    }).catch(() => false);

    if (sessionTimedOut) {
      throw new Error('TRACES session timed out. Please login again.');
    }
  }

  async acceptCompliancePopupWithKeyboard(page) {
    console.log('[traces] Accepting Flutter compliance popup');

    await page.waitForSelector('flutter-view', { timeout: 15000 });
    await page.waitForTimeout(1500);

    const flutterView = page.locator('flutter-view').first();
    await flutterView.evaluate((el) => {
      el.setAttribute('tabindex', '0');
      el.focus();
    });

    const box = await flutterView.boundingBox();
    if (box) {
      const centerX = box.x + (box.width / 2);
      const centerY = box.y + (box.height / 2);
      await this.drawRedMarker(page, centerX, centerY, 'Focus Flutter');
      await page.mouse.click(centerX, centerY);
    }

    await page.waitForTimeout(500);

    console.log('[traces] Pressing Tab 1 inside Flutter popup');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(500);

    console.log('[traces] Pressing Tab 2 inside Flutter popup');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(500);

    console.log('[traces] Pressing Enter for Proceed');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2000);

    const reachedDashboard = await page.waitForFunction(
      () => {
        const url = window.location.href.toLowerCase();
        return url.includes('/app/ded/dashboard.xhtml')
          || url.includes('/app/taxpayer/dashboard.xhtml')
          || url.includes('/auth/deductor-dashboard')
          || url.includes('/auth/taxpayer-dashboard')
          || url.includes('/deductor-dashboard')
          || url.includes('/taxpayer-dashboard');
      },
      null,
      { timeout: 30000 }
    ).then(() => true).catch(() => false);

    if (reachedDashboard) {
      console.log('[traces] TRACES dashboard reached after Proceed');
      return true;
    }

    // Fallback only if keyboard did not complete navigation.
    return this.clickFlutterProceedPopup(page);
  }

  async clickFlutterProceedPopup(page) {
    const dashboardUrlPart = '/app/ded/dashboard.xhtml';
    const taxpayerDashboardUrlPart = '/app/taxpayer/dashboard.xhtml';
    const filedownloadUrlPart = '/app/ded/filedownload.xhtml';
    console.log('[traces] Flutter Web Proceed popup handling started');
    const currentUrl = page.url().toLowerCase();
    if (
      currentUrl.includes(dashboardUrlPart)
      || currentUrl.includes(taxpayerDashboardUrlPart)
      || currentUrl.includes('/auth/deductor-dashboard')
      || currentUrl.includes('/auth/taxpayer-dashboard')
      || currentUrl.includes('/deductor-dashboard')
      || currentUrl.includes('/taxpayer-dashboard')
      || currentUrl.includes(filedownloadUrlPart)
    ) {
      return true;
    }

    await page.waitForTimeout(1500);
    const debugDir = path.resolve(process.cwd(), 'downloads', 'debug');
    await fs.promises.mkdir(debugDir, { recursive: true });
    await page.screenshot({
      path: path.join(debugDir, 'flutter-proceed-before.png'),
      fullPage: true
    });

    console.log('[traces] Using Flutter coordinate fallback for Proceed popup');
    const viewport = page.viewportSize();
    if (!viewport) {
      throw new Error('Viewport size not available');
    }
    const centerX = Math.floor(viewport.width / 2);
    const centerY = Math.floor(viewport.height / 2);
    const clickPoints = [
      { x: centerX + 160, y: centerY + 105, label: 'Proceed-1' },
      { x: centerX + 170, y: centerY + 110, label: 'Proceed-2' },
      { x: centerX + 150, y: centerY + 100, label: 'Proceed-3' },
      { x: centerX + 180, y: centerY + 115, label: 'Proceed-4' }
    ];

    for (const point of clickPoints) {
      console.log('[traces] Clicking Flutter Proceed fallback point:', point);
      await this.drawRedMarker(page, point.x, point.y, point.label);
      await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(1500);

      const nextUrl = page.url().toLowerCase();
      if (
        nextUrl.includes(dashboardUrlPart)
        || nextUrl.includes(taxpayerDashboardUrlPart)
        || nextUrl.includes('/auth/deductor-dashboard')
        || nextUrl.includes('/auth/taxpayer-dashboard')
        || nextUrl.includes('/deductor-dashboard')
        || nextUrl.includes('/taxpayer-dashboard')
        || nextUrl.includes(filedownloadUrlPart)
      ) {
        console.log('[traces] Reached file download page after Flutter Proceed click');
        return true;
      }
    }

    await page.screenshot({
      path: path.join(debugDir, 'flutter-proceed-after-failed.png'),
      fullPage: true
    });
    throw new Error('Failed to click Flutter Proceed popup');
  }

  async isRequestedDownloadsPage(page, sessionType = SESSION_TYPES.DEDUCTOR) {
    const normalizedSessionType = this.normalizeSessionType(sessionType);
    const requestedDownloadsDomReady = await page.locator('#reqList, #requestTable').count().catch(() => 0);
    const url = page.url().toLowerCase();
    if (normalizedSessionType === SESSION_TYPES.TAXPAYER) {
      return url.includes('/app/tap/tpfiledwnld.xhtml') && requestedDownloadsDomReady > 0;
    }
    return url.includes('filedownload') && requestedDownloadsDomReady > 0;
  }

  async navigateToTaxpayerRequestedDownloads(page) {
    if (await this.isRequestedDownloadsPage(page, SESSION_TYPES.TAXPAYER)) {
      return;
    }

    await safeStep('Open TAX PAYER Downloads menu', async () => {
      const candidates = [
        page.locator('xpath=//li[contains(@class,"mainitems")][.//span[contains(@class,"menutext") and normalize-space(.)="Downloads"]]//a[.//span[contains(@class,"menutext")]][1]').first(),
        page.locator('xpath=//span[contains(@class,"menutext") and normalize-space(.)="Downloads"]/ancestor::a[1]').first(),
        page.locator(`xpath=${tracesSelectors.downloadsMenu}`).first()
      ];

      let clicked = false;
      for (const candidate of candidates) {
        if (await candidate.isVisible({ timeout: 5000 }).catch(() => false)) {
          await this.clickWithRedMarker(page, candidate, 'taxpayer-downloads-menu');
          clicked = true;
          break;
        }
      }

      if (!clicked) {
        throw new Error('TAX PAYER Downloads menu not found');
      }
      await page.waitForTimeout(700);
    });

    await safeStep('Open TAX PAYER Requested Downloads', async () => {
      const candidates = [
        page.locator('a[href*="/app/tap/tpfiledwnld.xhtml"]').filter({ hasText: 'Requested Downloads' }).first(),
        page.locator('xpath=//a[contains(@href,"/app/tap/tpfiledwnld.xhtml") and contains(normalize-space(.),"Requested Downloads")]').first(),
        page.locator('xpath=//li[contains(@class,"mainitems")][.//span[contains(normalize-space(.),"Downloads")]]//a[contains(normalize-space(.),"Requested Downloads")]').first()
      ];

      let clicked = false;
      for (const candidate of candidates) {
        if (await candidate.isVisible({ timeout: 3000 }).catch(() => false)) {
          await this.clickWithRedMarker(page, candidate, 'taxpayer-requested-downloads');
          clicked = true;
          break;
        }
      }

      if (!clicked) {
        throw new Error('TAX PAYER Requested Downloads link not found');
      }

      await page.waitForURL(/\/app\/tap\/tpfiledwnld\.xhtml/i, { timeout: 30000 }).catch(() => {});
      await page.waitForSelector('#reqList, #requestTable', { timeout: 30000 });
    });
  }

  async navigateToDeductorRequestedDownloads(page) {
    if (await this.isRequestedDownloadsPage(page, SESSION_TYPES.DEDUCTOR)) {
      return;
    }

    await safeStep('Open Downloads menu', async () => {
      const downloads = page.locator(`xpath=${tracesSelectors.downloadsMenu}`);
      const downloadsTarget = downloads.first();
      await downloadsTarget.waitFor({ timeout: 10000 });
      const downloadsBox = await downloadsTarget.boundingBox();
      if (downloadsBox) {
        const x = Math.round(downloadsBox.x + (downloadsBox.width / 2));
        const y = Math.round(downloadsBox.y + (downloadsBox.height / 2));
        await this.highlightClickTarget(page, { x, y });
      }
      await downloadsTarget.click();
    });

    await safeStep('Open Requested Downloads', async () => {
      const requestedDownloads = page.locator(`xpath=${tracesSelectors.requestedDownloadsLink}`);
      const requestedTarget = requestedDownloads.first();
      await requestedTarget.waitFor({ timeout: 10000 });
      const requestedBox = await requestedTarget.boundingBox();
      if (requestedBox) {
        const x = Math.round(requestedBox.x + (requestedBox.width / 2));
        const y = Math.round(requestedBox.y + (requestedBox.height / 2));
        await this.highlightClickTarget(page, { x, y });
      }
      await requestedTarget.click();
    });
  }

  async navigateToRequestedDownloads(page, sessionType = SESSION_TYPES.DEDUCTOR) {
    const normalizedSessionType = this.normalizeSessionType(sessionType);
    if (normalizedSessionType === SESSION_TYPES.TAXPAYER) {
      await this.navigateToTaxpayerRequestedDownloads(page);
      return;
    }

    await this.navigateToDeductorRequestedDownloads(page);
  }

  async openStatementsPayments(page) {
    await safeStep('Open Statements / Payments menu', async () => {
      const menu = page.locator(`xpath=${tracesSelectors.statementsPaymentsMenu}`).first();
      if (await menu.count()) {
        await menu.scrollIntoViewIfNeeded();
        const box = await menu.boundingBox();
        if (box) {
          await this.highlightClickTarget(page, {
            x: Math.round(box.x + (box.width / 2)),
            y: Math.round(box.y + (box.height / 2))
          });
        }
        await menu.click({ force: true });
        await page.waitForTimeout(300);
        return;
      }

      const clicked = await page.evaluate(() => {
        const findByText = (needle) => {
          const nodes = Array.from(document.querySelectorAll('a, span, li, div, button'));
          return nodes.find((node) => (node.textContent || '').toLowerCase().includes(needle));
        };
        const target = findByText('statements / payments') || findByText('statements');
        if (!target) return false;
        target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
      });

      if (!clicked) {
        throw new Error('Unable to open Statements / Payments menu');
      }
    });
  }

  async openStatementStatus(page) {
    const statusFormReady = await page.locator('#search3').count().catch(() => 0);
    const statusSubmitReady = await page.locator('#statusClick').count().catch(() => 0);
    if (statusFormReady > 0 && statusSubmitReady > 0) {
      return;
    }

    await safeStep('Open Statement Status', async () => {
      const link = page.locator(`xpath=${tracesSelectors.statementStatusLink}`).first();
      if (await link.count()) {
        await link.scrollIntoViewIfNeeded();
        const box = await link.boundingBox();
        if (box) {
          await this.highlightClickTarget(page, {
            x: Math.round(box.x + (box.width / 2)),
            y: Math.round(box.y + (box.height / 2))
          });
        }
        await link.click({ force: true });
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(300);
        return;
      }

      const clicked = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll('a, span, li, div, button'));
        const target = nodes.find((node) => (node.textContent || '').toLowerCase().includes('statement status'));
        if (!target) return false;
        target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
      });

      if (!clicked) {
        throw new Error('Unable to open Statement Status');
      }
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(300);
    });
  }

  normalizeStatementStatusFilters(filters = {}) {
    const rawMode = String(filters.mode || 'statementStatus').trim();
    const normalizedMode = rawMode
      .replace(/[\s_-]+/g, '')
      .toLowerCase();
    const mode = normalizedMode === 'statementstatus'
      ? 'statementStatus'
      : rawMode;
    return {
      mode,
      finYear: String(filters.finYear || filters.financialYear || '').trim(),
      qrtr: String(filters.qrtr || filters.quarter || '').trim(),
      frmType: String(filters.frmType || filters.formType || '').trim(),
      status: String(filters.status || '').trim()
    };
  }

  async applyStatementStatusFilters(page, rawFilters = {}) {
    const filters = this.normalizeStatementStatusFilters(rawFilters);
    const tryActivateMode = async ({ ids = [], jsFns = [], textHints = [] }) => {
      for (const id of ids) {
        const radio = page.locator(`#${id}`).first();
        if (!(await radio.count())) continue;
        const visible = await radio.isVisible().catch(() => false);
        if (!visible) continue;
        await radio.click({ force: true });
        await page.waitForTimeout(300);
        return true;
      }

      for (const fnName of jsFns) {
        const invoked = await page.evaluate((name) => {
          try {
            const fn = window[name];
            if (typeof fn === 'function') {
              fn();
              return true;
            }
          } catch {}
          return false;
        }, fnName).catch(() => false);
        if (invoked) {
          await page.waitForTimeout(350);
          return true;
        }
      }

      for (const hint of textHints) {
        const node = page.locator('label, span, div, a').filter({ hasText: hint }).first();
        if (!(await node.count())) continue;
        const visible = await node.isVisible().catch(() => false);
        if (!visible) continue;
        await node.click({ force: true }).catch(() => {});
        await page.waitForTimeout(350);
        return true;
      }

      return false;
    };
    if (filters.mode === 'statementStatus') {
      if (!filters.finYear || !filters.qrtr || !filters.frmType || !filters.status) {
        throw new Error('Financial Year, Quarter, Form Type, and Statement Status are required.');
      }

      await safeStep('Select Statement Status mode', async () => {
        await page.waitForSelector('#search3', { state: 'visible', timeout: 10000 });
        const radio = page.locator('#search3').first();
        await radio.check({ force: true, timeout: 5000 }).catch(async () => {
          await radio.click({ force: true, timeout: 5000 });
        });
        await page.evaluate(() => {
          if (typeof window.showSearchOption3 === 'function') {
            window.showSearchOption3();
          }
        }).catch(() => {});
        await page.waitForSelector('#finYear', { state: 'visible', timeout: 10000 });
        await page.waitForSelector('#qrtr', { state: 'visible', timeout: 10000 });
        await page.waitForSelector('#frmType', { state: 'visible', timeout: 10000 });
        await page.waitForSelector('#status', { state: 'visible', timeout: 10000 });
      }, 0);

      await safeStep('Set Statement Status Financial Year', async () => {
        const select = page.locator('#finYear').first();
        await select.waitFor({ state: 'visible', timeout: 10000 });
        await select.selectOption(filters.finYear);
      }, 0);

      await safeStep('Set Statement Status Quarter', async () => {
        const select = page.locator('#qrtr').first();
        await select.waitFor({ state: 'visible', timeout: 10000 });
        await select.selectOption(filters.qrtr);
      }, 0);

      await safeStep('Set Statement Status Form Type', async () => {
        const select = page.locator('#frmType').first();
        await select.waitFor({ state: 'visible', timeout: 10000 });
        await select.selectOption(filters.frmType);
      }, 0);

      if (filters.status) {
        await safeStep('Set Statement Status value', async () => {
          const select = page.locator('#status').first();
          await select.waitFor({ state: 'visible', timeout: 10000 });
          await select.selectOption(filters.status);
        }, 0);
      }

      await safeStep('Submit Statement Status filters', async () => {
        const submit = page.locator('#statusClick').first();
        await submit.waitFor({ state: 'visible', timeout: 10000 });
        const box = await submit.boundingBox();
        if (box) {
          await this.highlightClickTarget(page, {
            x: Math.round(box.x + (box.width / 2)),
            y: Math.round(box.y + (box.height / 2))
          });
        }
        await submit.click({ force: true });
        await page.waitForTimeout(500);
      }, 0);
      return;
    }

    if (filters.mode === 'last3Months') {
      await safeStep('Select During Last 3 Months mode', async () => {
        const activated = await tryActivateMode({
          ids: ['search4', 'search5'],
          jsFns: ['showSearchOption4', 'showSearchOption5'],
          textHints: ['During Last 3 Months', 'Last 3 Months']
        });
        if (!activated) {
          throw new Error('Unable to activate During Last 3 Months mode');
        }
        await page.waitForTimeout(350);
      }, 0);

      await safeStep('Submit During Last 3 Months filters (optional)', async () => {
        const submit = page.locator('#statusClick').first();
        if (!(await submit.count())) {
          return;
        }
        const visible = await submit.isVisible().catch(() => false);
        if (!visible) {
          return;
        }
        await submit.click({ force: true });
        await page.waitForTimeout(500);
      }, 0);
      return;
    }

    if (filters.mode === 'viewAll') {
      await safeStep('Select View All mode', async () => {
        const activated = await tryActivateMode({
          ids: ['search5', 'search4', 'search3'],
          jsFns: ['showSearchOption5', 'showSearchOption4', 'showSearchOption3'],
          textHints: ['View All', 'All']
        });
        if (!activated) {
          throw new Error('Unable to activate View All mode');
        }
        await page.waitForTimeout(350);
      }, 0);

      await safeStep('Submit View All filters (optional)', async () => {
        const submit = page.locator('#statusClick').first();
        if (!(await submit.count())) {
          return;
        }
        const visible = await submit.isVisible().catch(() => false);
        if (!visible) {
          return;
        }
        await submit.click({ force: true });
        await page.waitForTimeout(500);
      }, 0);
      return;
    }

    throw new Error(`Unsupported Statement Status mode: ${filters.mode}`);
  }

  async getStatementStatusGridSnapshot(page) {
    return page.evaluate(() => {
      const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && Number(style.opacity || '1') > 0;
      };
      const expectedHeaders = [
        'token number',
        'statement type',
        'financial year',
        'quarter',
        'form type',
        'date of filing',
        'status',
        'status as on date',
        'remarks'
      ];

      const tableStats = Array.from(document.querySelectorAll('table')).map((table, index) => {
        const thHeaders = Array.from(table.querySelectorAll('th')).map((node) => clean(node.textContent).toLowerCase());
        const firstRowCells = Array.from(table.querySelectorAll('tr:first-child td')).map((node) => clean(node.textContent).toLowerCase());
        const rowCount = table.querySelectorAll('tbody tr').length || table.querySelectorAll('tr').length;
        const text = clean(table.textContent || '').toLowerCase();
        const score = expectedHeaders.filter((header) => thHeaders.includes(header) || firstRowCells.includes(header) || text.includes(header)).length;
        return {
          index,
          score,
          rowCount,
          thHeaders,
          firstRowCells,
          preview: clean((table.querySelector('tbody tr') || table.querySelector('tr'))?.textContent || '')
        };
      });

      const best = tableStats.sort((a, b) => b.score - a.score || b.rowCount - a.rowCount)[0] || null;
      const hasBackLink = Array.from(document.querySelectorAll('a, button, span, div'))
        .some((node) => clean(node.textContent).toLowerCase().includes('back to status of statement filed'));

      const loaderCandidates = [
        document.getElementById('load_filedStatusTab'),
        document.getElementById('load_stmtFiledStatusTab'),
        document.getElementById('lui_filedStatusTab'),
        document.getElementById('lui_stmtFiledStatusTab')
      ].filter(Boolean);
      const visibleLoader = loaderCandidates.find((loader) => isVisible(loader)) || null;
      const hasLoadingText = Boolean(visibleLoader && clean(visibleLoader.textContent || '').toLowerCase().includes('loading'));

      const pagingInfoNode = document.querySelector('#statuspagernav .ui-paging-info')
        || document.querySelector('#pagernav .ui-paging-info')
        || document.querySelector('.ui-paging-info');
      const pagingInfoText = clean(pagingInfoNode?.textContent || '').toLowerCase();

      const gridTable = document.getElementById('filedStatusTab')
        || document.getElementById('stmtFiledStatusTab')
        || document.querySelector("table[id$='filedStatusTab']");
      const gridText = clean(gridTable?.textContent || '').toLowerCase();
      const hasNoDataText = (
        gridText.includes('no record')
        || gridText.includes('no data')
        || pagingInfoText.includes('view 0')
        || pagingInfoText.includes('0 of 0')
      );

      return {
        url: window.location.href,
        hasBackLink,
        tableCount: tableStats.length,
        bestTable: best,
        hasNoDataText,
        hasLoadingText,
        loaderVisible: Boolean(visibleLoader),
        pagingInfoText
      };
    });
  }

  async waitForStatementStatusGrid(page) {
    await safeStep('Wait for statement status grid to load', async () => {
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(500);

      const deadline = Date.now() + 10000;
      let ready = false;
      while (Date.now() < deadline) {
        const snapshot = await this.getStatementStatusGridSnapshot(page);
        const extracted = await this.extractStatementStatusRows(page);
        const hasDataRows = (extracted.rows || []).length > 0;
        const noDataState = snapshot.hasNoDataText && !snapshot.loaderVisible;

        if (hasDataRows || noDataState) {
          ready = true;
          break;
        }

        await page.waitForTimeout(300);
      }

      if (!ready) {
        const snapshot = await this.getStatementStatusGridSnapshot(page);
        console.error('[traces] Statement status grid wait diagnostics', snapshot);
        await this.saveDebugArtifacts(page, 'statement-status-grid-wait-timeout');
        throw new Error(
          `Statement status grid did not load. tableCount=${snapshot.tableCount}, bestScore=${snapshot.bestTable?.score ?? 0}, rowCount=${snapshot.bestTable?.rowCount ?? 0}, url="${snapshot.url}"`
        );
      }
    }, 0);
  }

  async extractStatementStatusRows(page) {
    return page.evaluate((expectedHeaders) => {
      const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && Number(style.opacity || '1') > 0;
      };

      const table = document.getElementById('filedStatusTab')
        || document.getElementById('stmtFiledStatusTab')
        || (() => {
        const tables = Array.from(document.querySelectorAll('table'));
        const best = tables
          .map((candidate) => {
            const headerCells = Array.from(candidate.querySelectorAll('th')).map((cell) => clean(cell.textContent).toLowerCase());
            const dataRows = candidate.querySelectorAll('tr.jqgrow, tr.ui-row-ltr, tbody tr').length;
            const visibleBonus = isVisible(candidate) ? 20 : 0;
            const headerScore = expectedHeaders.filter((header) => (
              headerCells.some((cell) => cell.includes(header.toLowerCase()))
            )).length;
            const score = visibleBonus + (headerScore * 10) + Math.min(dataRows, 9);
            return { candidate, score };
          })
          .sort((left, right) => right.score - left.score)[0];
        return best?.candidate || null;
      })();

      if (!table) {
        return { headers: expectedHeaders, rows: [], pager: { current: 1, total: 1, hasNext: false, nextButton: null } };
      }

      const dataRows = Array.from(table.querySelectorAll('tr.jqgrow, tr.ui-row-ltr, tbody tr'))
        .filter((row) => {
          const cells = Array.from(row.querySelectorAll('td')).map((cell) => clean(cell.textContent));
          if (cells.length < 8) {
            return false;
          }
          const token = cells[0] || '';
          const looksLikeToken = /\d/.test(token) && token.length >= 5;
          const rowId = (row.getAttribute('id') || '').toLowerCase();
          const isGridFirst = row.classList.contains('jqgfirstrow') || rowId === '0';
          const hidden = row.style.display === 'none';
          return looksLikeToken && !isGridFirst && !hidden;
        });

      const headerTexts = Array.from(table.closest('.ui-jqgrid-view')?.querySelectorAll('th') || [])
        .map((node) => clean(node.textContent).toLowerCase());
      const hasExplicitStatusColumn = headerTexts.some((text) => text === 'status');

      const rows = dataRows
        .map((row, index) => {
          const cells = Array.from(row.querySelectorAll('td')).map((cell) => clean(cell.textContent));
          if (cells.length === 0) {
            return null;
          }

          const values = {
            'Token Number': cells[0] || '',
            'Statement Type': cells[1] || '',
            'Financial Year': cells[2] || '',
            Quarter: cells[3] || '',
            'Form Type': cells[4] || '',
            'Date of Filing': cells[5] || '',
            Status: hasExplicitStatusColumn ? (cells[6] || '') : '',
            'Status As On Date': hasExplicitStatusColumn ? (cells[7] || '') : (cells[6] || ''),
            Remarks: hasExplicitStatusColumn ? (cells[8] || '') : (cells[7] || '')
          };

          const tokenNumber = values['Token Number'] || '';
          if (!tokenNumber) {
            return null;
          }

          return {
            pageRowIndex: index,
            text: clean(row.textContent),
            values,
            tokenNumber
          };
        })
        .filter(Boolean);

      let pager = { current: 1, total: 1, hasNext: false, nextButton: null };
      const pagerContainer = document.getElementById('pagernav') || document.querySelector('.ui-jqgrid-pager');
      if (pagerContainer) {
        const pgInput = pagerContainer.querySelector('input.ui-pg-input');
        const pgTotal = pagerContainer.querySelector("span[id^='sp_'][id*='pager']");
        const pagerText = clean(pagerContainer.textContent);
        const match = pagerText.match(/page\s+(\d+)\s+of\s+(\d+)/i);
        const current = pgInput ? Number((pgInput.value || '').trim()) : (match ? Number(match[1]) : 1);
        const total = pgTotal ? Number(clean(pgTotal.textContent)) : (match ? Number(match[2]) : 1);

        const nextButton = document.getElementById('next_pagernav')
          || document.getElementById('next_pager')
          || pagerContainer.querySelector('#next_pagernav')
          || pagerContainer.querySelector('#next_pager')
          || pagerContainer.querySelector("[id*='next_'][id*='pager']");
        const nextEnabled = Boolean(
          nextButton
          && !nextButton.classList.contains('ui-state-disabled')
          && !nextButton.className.toLowerCase().includes('disabled')
        );

        pager = {
          current,
          total,
          hasNext: current < total && nextEnabled,
          nextButton: nextButton
            ? {
                x: nextButton.getBoundingClientRect().left + (nextButton.getBoundingClientRect().width / 2),
                y: nextButton.getBoundingClientRect().top + (nextButton.getBoundingClientRect().height / 2)
              }
            : null
        };
      }

      return { headers: expectedHeaders, rows, pager };
    }, statementStatusColumns);
  }

  async collectStatementStatusRows(page) {
    const allRows = [];
    let headers = statementStatusColumns;
    let pageNumber = 1;
    let safetyCounter = 0;

    while (safetyCounter < 20) {
      safetyCounter += 1;
      const snapshot = await this.extractStatementStatusRows(page);

      if (snapshot.headers.length > 0) {
        headers = snapshot.headers;
      }

      const taggedRows = snapshot.rows.map((row) => ({
        ...row,
        pageNumber,
        globalIndex: allRows.length
      }));

      for (const row of taggedRows) {
        const rowKey = `${row.values?.['Token Number'] || ''}|${row.values?.['Date of Filing'] || ''}|${row.values?.Quarter || ''}`;
        const duplicate = allRows.some((existing) => (
          `${existing.values?.['Token Number'] || ''}|${existing.values?.['Date of Filing'] || ''}|${existing.values?.Quarter || ''}` === rowKey
        ));
        if (!duplicate) {
          allRows.push(row);
        }
      }

      if (!snapshot.pager?.hasNext || !snapshot.pager?.nextButton) {
        break;
      }

      const previousFirstToken = taggedRows[0]?.values?.['Token Number'] || taggedRows[0]?.text || '';
      const previousPage = Number(snapshot.pager.current || pageNumber);
      const x = Math.round(snapshot.pager.nextButton.x);
      const y = Math.round(snapshot.pager.nextButton.y);
      await this.highlightClickTarget(page, { x, y });
      await page.mouse.click(x, y, { delay: 50 });
      await page.waitForTimeout(1400);

      await page.waitForFunction(({ firstToken, previousPage }) => {
        const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
        const pager = document.getElementById('pagernav') || document.querySelector('.ui-jqgrid-pager');
        if (pager) {
          const pgInput = pager.querySelector('input.ui-pg-input');
          if (pgInput) {
            const current = Number((pgInput.value || '').trim());
            if (Number.isFinite(current) && current !== previousPage) {
              return true;
            }
          }
        }

        const candidate = document.getElementById('stmtFiledStatusTab')
          || Array.from(document.querySelectorAll('table')).find((table) => {
            const headers = Array.from(table.querySelectorAll('th')).map((cell) => clean(cell.textContent).toLowerCase());
            return headers.some((header) => header.includes('token number'));
          });
        if (!candidate) return false;
        const firstRow = candidate.querySelector('tr.jqgrow, tr.ui-row-ltr, tbody tr');
        if (!firstRow) return false;
        const tokenCell = firstRow.querySelector('td');
        const tokenText = clean(tokenCell?.textContent || firstRow.textContent);
        return tokenText && tokenText !== firstToken;
      }, { firstToken: previousFirstToken, previousPage }, { timeout: 15000 }).catch(() => {});

      pageNumber += 1;
    }

    return { headers, rows: allRows };
  }

  async extractRequestedDownloadsPage(page) {
    return page.evaluate(() => {
      const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
      const expectedHeaders = [
        'Request Date',
        'Request Number',
        'Financial Year',
        'Quarter',
        'Form Type',
        'File Processed',
        'Status'
      ];

      const reqListTable = document.getElementById('reqList');
      const table = reqListTable || (() => {
        const tables = Array.from(document.querySelectorAll('table'));
        const best = tables
          .map((candidate) => {
            const bodyRows = Array.from(candidate.querySelectorAll('tbody tr'));
            const likelyDataRowCount = bodyRows.filter((row) => {
              const cells = Array.from(row.querySelectorAll('td')).map((cell) => clean(cell.textContent));
              const requestNumber = cells[1] || '';
              return cells.length >= 7 && /\d/.test(requestNumber);
            }).length;
            return { candidate, likelyDataRowCount };
          })
          .sort((left, right) => right.likelyDataRowCount - left.likelyDataRowCount)[0];
        return best?.candidate || null;
      })();

      if (!table) {
        return {
          headers: expectedHeaders,
          rows: [],
          pager: { current: 1, total: 1, hasNext: false, nextButton: null }
        };
      }

      const candidateRows = Array.from(table.querySelectorAll('tbody tr'))
        .filter((row) => row.querySelectorAll('td').length >= 7);

      const rows = candidateRows
        .map((row, index) => {
          const cells = Array.from(row.querySelectorAll('td')).map((cell) => clean(cell.textContent));

          if (cells.length < 7) {
            return null;
          }

          const requestNumber = cells[1] || '';
          const looksLikeDataRow = Boolean(
            requestNumber
            && /\d/.test(requestNumber)
            && clean(row.textContent).toLowerCase() !== 'requested downloads'
          );

          if (!looksLikeDataRow) {
            return null;
          }

          const values = {
            'Request Date': cells[0] || '',
            'Request Number': cells[1] || '',
            'Financial Year': cells[2] || '',
            Quarter: cells[3] || '',
            'Form Type': cells[4] || '',
            'File Processed': cells[5] || '',
            Status: cells[6] || ''
          };

          return {
            pageRowIndex: index,
            text: clean(row.textContent),
            values,
            requestNumber
          };
        })
        .filter(Boolean);

      const pagerElement = Array.from(document.querySelectorAll('td, div, span'))
        .find((element) => /page\s+\d+\s+of\s+\d+/i.test(clean(element.textContent)));

      let pager = { current: 1, total: 1, hasNext: false, nextButton: null };

      if (pagerElement) {
        const text = clean(pagerElement.textContent);
        const match = text.match(/page\s+(\d+)\s+of\s+(\d+)/i);
        const pagerRect = pagerElement.getBoundingClientRect();
        const current = match ? Number(match[1]) : 1;
        const total = match ? Number(match[2]) : 1;

        const candidates = Array.from(document.querySelectorAll('a, button, input, img, span, td'))
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            const title = clean(
              element.getAttribute('title')
              || element.getAttribute('aria-label')
              || element.getAttribute('alt')
              || element.textContent
            ).toLowerCase();

            if (rect.width === 0 || rect.height === 0) {
              return false;
            }

            if (rect.left <= pagerRect.right - 5) {
              return false;
            }

            const verticallyAligned = Math.abs((rect.top + rect.height / 2) - (pagerRect.top + pagerRect.height / 2)) < 30;
            if (!verticallyAligned) {
              return false;
            }

            return (
              title.includes('next')
              || title === '>'
              || title === '>>'
              || rect.width <= 40
            );
          })
          .sort((left, right) => left.getBoundingClientRect().left - right.getBoundingClientRect().left);

        const nextButton = candidates[0];
        pager = {
          current,
          total,
          hasNext: current < total && Boolean(nextButton),
          nextButton: nextButton
            ? {
                x: nextButton.getBoundingClientRect().left + (nextButton.getBoundingClientRect().width / 2),
                y: nextButton.getBoundingClientRect().top + (nextButton.getBoundingClientRect().height / 2)
              }
            : null
        };
      }

      return { headers: expectedHeaders, rows, pager };
    });
  }

  async collectRequestedDownloadRows(page, sessionType = SESSION_TYPES.DEDUCTOR) {
    const normalizedSessionType = this.normalizeSessionType(sessionType);
    const allRows = [];
    let headers = normalizedSessionType === SESSION_TYPES.TAXPAYER ? taxpayerRequestedDownloadColumns : requestedDownloadColumns;
    let pageNumber = 1;
    let stoppedEarly = false;
    let stopReason = '';

    const getPagerState = async () => page.evaluate(() => {
      const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();

      // Primary jqGrid pager shape used by TRACES:
      // Page <input class="ui-pg-input" ... value="X"> of <span id="sp_1_pager">Y</span>
      const pgInput = document.querySelector('input.ui-pg-input');
      const pgTotal = document.querySelector('#sp_1_pager');
      if (pgInput && pgTotal) {
        const current = Number((pgInput.value || '').trim());
        const total = Number(clean(pgTotal.textContent));
        if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
          return {
            current,
            total,
            text: `Page ${current} of ${total}`
          };
        }
      }

      const nodes = Array.from(document.querySelectorAll('td, div, span, p, li'));
      for (const node of nodes) {
        const text = clean(node.textContent);
        const match = text.match(/page\s+(\d+)\s+of\s+(\d+)/i);
        if (match) {
          return {
            current: Number(match[1]),
            total: Number(match[2]),
            text
          };
        }
      }
      return { current: 1, total: 1, text: '' };
    });

    const resolveNextButton = async () => {
      const candidates = [
        // Exact TRACES pager node provided by user.
        page.locator('#next_pager').first(),
        page.locator("text='>'").last(),
        page.locator('#next_reqList').first(),
        page.locator("[id*='next_reqList']").first(),
        page.locator("[id*='reqList_next']").first(),
        page.locator("a[title*='Next' i], span[title*='Next' i], td[title*='Next' i]").first(),
        page.locator("a[aria-label*='next' i], span[aria-label*='next' i], td[aria-label*='next' i]").first()
      ];

      for (const candidate of candidates) {
        try {
          if (!(await candidate.count())) continue;
          const visible = await candidate.isVisible().catch(() => false);
          if (!visible) continue;
          const classAttr = ((await candidate.getAttribute('class')) || '').toLowerCase();
          const ariaDisabled = ((await candidate.getAttribute('aria-disabled')) || '').toLowerCase();
          const disabledAttr = ((await candidate.getAttribute('disabled')) || '').toLowerCase();
          const titleAttr = ((await candidate.getAttribute('title')) || '').toLowerCase();
          const disabled = classAttr.includes('disabled')
            || classAttr.includes('ui-state-disabled')
            || ariaDisabled === 'true'
            || disabledAttr === 'true'
            || titleAttr.includes('disabled');
          if (disabled) continue;
          return candidate;
        } catch {
          // try next candidate
        }
      }

      return null;
    };

    for (let guard = 0; guard < 30; guard += 1) {
      const extractedRows = await this.extractRequestedDownloadRows(page, normalizedSessionType);
      const snapshot = {
        headers,
        rows: extractedRows
      };

      if (snapshot.headers.length > 0) {
        headers = snapshot.headers;
      }

      const taggedRows = snapshot.rows.map((row) => ({
        ...row,
        pageNumber,
        globalIndex: allRows.length
      }));

      for (const row of taggedRows) {
        const duplicate = allRows.some((existing) => (
          existing.requestNumber
          && row.requestNumber
          && existing.requestNumber === row.requestNumber
        ));
        if (!duplicate) {
          allRows.push(row);
        }
      }

      const pagerBefore = await getPagerState();
      if (pagerBefore.current >= pagerBefore.total) {
        break;
      }

      // Step 2: Next button detection (with fallbacks).
      const nextButton = await resolveNextButton();
      if (!nextButton) {
        stoppedEarly = true;
        stopReason = `Next button not found/usable at page ${pagerBefore.current} of ${pagerBefore.total}`;
        break;
      }

      const box = await nextButton.boundingBox();
      if (box) {
        await this.highlightClickTarget(page, {
          x: Math.round(box.x + (box.width / 2)),
          y: Math.round(box.y + (box.height / 2))
        });
      }

      // Step 4: Click next and wait for AJAX table refresh/page number change.
      // For TRACES jqGrid, click the exact td/span node to trigger pager action.
      const clicked = await nextButton.click({ force: true }).then(() => true).catch(() => false);
      if (!clicked) {
        await page.evaluate(() => {
          const td = document.getElementById('next_pager');
          if (td) {
            td.click();
            const icon = td.querySelector('span');
            if (icon) icon.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          }
        });
      }

      const pageChanged = await page.waitForFunction((oldPage) => {
        const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
        const nodes = Array.from(document.querySelectorAll('td, div, span, p, li'));
        for (const node of nodes) {
          const text = clean(node.textContent);
          const match = text.match(/page\s+(\d+)\s+of\s+(\d+)/i);
          if (match) {
            return Number(match[1]) !== oldPage;
          }
        }
        return false;
      }, pagerBefore.current, { timeout: 5000 }).then(() => true).catch(() => false);

      if (!pageChanged) {
        await page.waitForTimeout(2000);
        const pagerAfterFallback = await getPagerState();
        if (pagerAfterFallback.current === pagerBefore.current) {
          stoppedEarly = pagerBefore.current < pagerBefore.total;
          stopReason = `Pager did not advance from page ${pagerBefore.current} of ${pagerBefore.total}`;
          break;
        }
      }

      pageNumber += 1;
    }

    if (stoppedEarly) {
      console.error('[traces] Requested Downloads pagination stopped early', { stopReason });
      try {
        await this.saveDebugArtifacts(page, 'requested-downloads-pagination-stop');
      } catch (artifactError) {
        console.warn('[traces] Failed to save pagination-stop debug artifacts', artifactError.message);
      }
    }

    return { headers, rows: allRows };
  }

  async saveDebugArtifacts(page, baseName) {
    const pageSource = await page.content();
    const screenshot = await page.screenshot({ fullPage: true });
    const debugDir = path.resolve(process.cwd(), 'downloads', 'debug');
    await fs.promises.mkdir(debugDir, { recursive: true });
    await fs.promises.writeFile(path.join(debugDir, `${baseName}.html`), pageSource, 'utf8');
    await fs.promises.writeFile(path.join(debugDir, `${baseName}.png`), screenshot);
  }

  async extractRequestedDownloadRows(page, sessionType = SESSION_TYPES.DEDUCTOR) {
    const normalizedSessionType = this.normalizeSessionType(sessionType);
    console.log('[traces] Extracting Requested Download rows');

    await page.waitForSelector('#reqList', {
      state: 'visible',
      timeout: 30000
    });

    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('#reqList tbody tr.ui-widget-content.jqgrow, #reqList tbody tr.jqgrow');
      return rows.length > 0;
    }, null, {
      timeout: 30000
    });

    await page.waitForTimeout(1000);

    const debugDir = path.resolve(process.cwd(), 'downloads', 'debug');
    await fs.promises.mkdir(debugDir, { recursive: true });

    const requestTableHtml = await page.locator('#requestTable').evaluate((el) => el.outerHTML).catch(() => '');
    const requestTableText = await page.locator('#requestTable').innerText().catch(() => '');
    console.log('[traces] requestTable html length:', requestTableHtml.length);
    console.log('[traces] requestTable text:', requestTableText);
    await fs.promises.writeFile(path.join(debugDir, 'requestTable.html'), requestTableHtml || '', 'utf8');
    await page.screenshot({
      path: path.join(debugDir, 'requested-downloads-table.png'),
      fullPage: true
    });

    const rows = await page.evaluate(({ isTaxpayer }) => {
      const normalize = (value) => String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const trs = Array.from(document.querySelectorAll('#reqList tbody tr.ui-widget-content.jqgrow, #reqList tbody tr.jqgrow'))
        .filter((tr) => !tr.classList.contains('jqgfirstrow'));

      return trs.map((tr, index) => {
        const tds = Array.from(tr.querySelectorAll('td[role="gridcell"], td'));
        const values = tds.map((td) => normalize(td.innerText || td.textContent || td.getAttribute('title') || ''));
        const byField = {};
        for (const td of tds) {
          const key = normalize(td.getAttribute('aria-describedby') || '');
          if (key) {
            byField[key] = normalize(td.innerText || td.textContent || td.getAttribute('title') || '');
          }
        }

        if (isTaxpayer) {
          return {
            rowId: tr.id || String(index + 1),
            requestDate: byField.reqList_reqDate || values[0] || null,
            requestNumber: byField.reqList_reqNo || values[1] || null,
            assessmentYear: byField.reqList_finYr || values[2] || null,
            formType: byField.reqList_frmType || values[3] || null,
            ackNo: byField.reqList_ackNum || values[4] || null,
            fileProcessed: byField.reqList_dntype || values[5] || null,
            status: byField.reqList_status || values[6] || null,
            remarks: byField.reqList_remarks || values[7] || null,
            rawValues: values,
            rawPayload: byField
          };
        }

        return {
          rowId: tr.id || String(index + 1),
          requestDate: byField.reqList_reqDate || values[0] || null,
          requestNumber: byField.reqList_reqNo || values[1] || null,
          financialYear: byField.reqList_finYr || values[2] || null,
          quarter: byField.reqList_qrtr || values[3] || null,
          formType: byField.reqList_frmType || values[4] || null,
          fileProcessed: byField.reqList_dntype || values[5] || null,
          status: byField.reqList_status || values[6] || null,
          remarks: byField.reqList_remarks || values[7] || null,
          hiddenFile: byField.reqList_file || values[8] || null,
          hiddenDisableDownload: byField.reqList_disable_downld || values[9] || null,
          hiddenFinYear: byField.reqList_fin || values[10] || null,
          hiddenQuarter: byField.reqList_qtr || values[11] || null,
          hiddenList: byField.reqList_list || values[12] || null,
          rawValues: values,
          rawPayload: byField
        };
      }).filter((row) => row.requestNumber);
    }, { isTaxpayer: normalizedSessionType === SESSION_TYPES.TAXPAYER });

    console.log('[traces] Extracted rows count:', rows.length);
    console.log('[traces] Extracted rows:', rows);

    return rows.map((row, index) => {
      if (normalizedSessionType === SESSION_TYPES.TAXPAYER) {
        return {
          pageRowIndex: index,
          text: (row.rawValues || []).join(' '),
          requestNumber: row.requestNumber,
          requestDate: row.requestDate,
          assessmentYear: row.assessmentYear,
          formType: row.formType,
          ackNo: row.ackNo,
          fileProcessed: row.fileProcessed,
          status: row.status,
          remarks: row.remarks,
          rawPayload: row.rawPayload || {},
          values: {
            'Request Date': row.requestDate || '',
            'Request Number': row.requestNumber || '',
            'Assessment Year': row.assessmentYear || '',
            'Form Type': row.formType || '',
            'Ack No.': row.ackNo || '',
            'File Processed': row.fileProcessed || '',
            Status: row.status || '',
            Remarks: row.remarks || ''
          }
        };
      }

      return {
      pageRowIndex: index,
      text: (row.rawValues || []).join(' '),
      requestNumber: row.requestNumber,
      requestDate: row.requestDate,
      financialYear: row.financialYear,
      quarter: row.quarter,
      formType: row.formType,
      fileProcessed: row.fileProcessed,
      status: row.status,
      remarks: row.remarks,
      hiddenFile: row.hiddenFile,
      hiddenDisableDownload: row.hiddenDisableDownload,
      hiddenFinYear: row.hiddenFinYear,
      hiddenQuarter: row.hiddenQuarter,
      hiddenList: row.hiddenList,
      values: {
        'Request Date': row.requestDate || '',
        'Request Number': row.requestNumber || '',
        'Financial Year': row.financialYear || '',
        Quarter: row.quarter || '',
        'Form Type': row.formType || '',
        'File Processed': row.fileProcessed || '',
        Status: row.status || '',
        Remarks: row.remarks || ''
      }
      };
    });
  }

  async getRequestedDownloadsGridSnapshot(page) {
    return page.evaluate(() => {
      const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
      const table = document.getElementById('reqList');
      const loader = document.getElementById('load_reqList');
      const firstRow = table?.querySelector('tbody tr');
      const headerCells = table
        ? Array.from(table.querySelectorAll('thead th')).map((cell) => clean(cell.textContent))
        : [];
      const bodyRows = table ? Array.from(table.querySelectorAll('tbody tr')) : [];
      const rowTexts = bodyRows.map((row) => clean(row.textContent));

      const loaderStyle = loader ? window.getComputedStyle(loader) : null;
      const loaderVisible = Boolean(loader
        && loaderStyle
        && loaderStyle.display !== 'none'
        && loaderStyle.visibility !== 'hidden'
        && Number(loaderStyle.opacity || '1') > 0
      );

      return {
        url: window.location.href,
        tablePresent: Boolean(table),
        headerCount: headerCells.length,
        rowCount: bodyRows.length,
        firstRowText: firstRow ? clean(firstRow.textContent) : '',
        rowTextsPreview: rowTexts.slice(0, 3),
        loaderPresent: Boolean(loader),
        loaderVisible,
        loaderText: clean(loader?.textContent || ''),
        hasLoadingText: clean(loader?.textContent || '').toLowerCase().includes('loading')
      };
    });
  }

  async waitForRequestedDownloadsGrid(page) {
    await safeStep('Wait for requested downloads grid to load', async () => {
      await page.waitForSelector('#reqList', { timeout: 10000 });

      await page.waitForFunction(() => {
        const loader = document.getElementById('load_reqList');
        if (!loader) {
          return true;
        }

        const style = window.getComputedStyle(loader);
        const hidden = style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') === 0;
        const text = (loader.textContent || '').toLowerCase();
        return hidden || !text.includes('loading');
      }, null, { timeout: 10000 });

      const terminalStateFound = await page.waitForFunction(() => {
        const table = document.getElementById('reqList');
        if (!table) return false;

        const clean = (value) => (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const loader = document.getElementById('load_reqList');
        const loaderStyle = loader ? window.getComputedStyle(loader) : null;
        const loaderHidden = !loader || loaderStyle.display === 'none' || loaderStyle.visibility === 'hidden' || Number(loaderStyle.opacity || '1') === 0;

        const hasRows = table.querySelectorAll('tbody tr.ui-widget-content.jqgrow').length >= 1;
        const tableText = clean(table.textContent || '');
        const noData = tableText.includes('no record')
          || tableText.includes('no data')
          || tableText.includes('view 0')
          || tableText.includes('0 of 0');
        const hasHeader = table.querySelectorAll('thead th').length > 0;
        const loadingText = clean(loader?.textContent || '');
        const spinnerGone = !loadingText.includes('loading');

        return loaderHidden && (hasRows || noData || (hasHeader && spinnerGone));
      }, null, { timeout: 10000 }).then(() => true).catch(() => false);

      if (!terminalStateFound) {
        const snapshot = await this.getRequestedDownloadsGridSnapshot(page);
        console.error('[traces] Requested downloads grid wait diagnostics', snapshot);
        throw new Error(
          `Requested downloads grid did not reach terminal state. loaderPresent=${snapshot.loaderPresent}, loaderVisible=${snapshot.loaderVisible}, rowCount=${snapshot.rowCount}, firstRow="${snapshot.firstRowText}", url="${snapshot.url}"`
        );
      }

      const snapshot = await this.getRequestedDownloadsGridSnapshot(page);
      console.log('[traces] Requested downloads grid ready', snapshot);
    });
  }

  async applyFilters(page, filters) {
    const { mode, requestNumber, fromDate, toDate } = filters;

    if (mode === 'viewAll') {
      await safeStep('Select View All', async () => {
        const radio = page.locator("input[type='radio']#search3");
        await radio.waitFor({ timeout: 10000 });
        await radio.click();
      });
    }

    if (mode === 'requestNumber' && requestNumber) {
      await safeStep('Select Request Number', async () => {
        const radio = page.locator('#search1');
        await radio.waitFor({ timeout: 10000 });
        await radio.click();

        // TRACES sometimes delays the UI mode toggle; invoke page script fallback if available.
        await page.evaluate(() => {
          if (typeof window.showSearchOption1 === 'function') {
            window.showSearchOption1();
          }
        }).catch(() => {});
      });

      await safeStep('Enter request number filter', async () => {
        const input = page.locator('#reqNo');

        const isVisible = await input.first().isVisible().catch(() => false);
        if (isVisible) {
          await input.first().fill(requestNumber);
        } else {
          // Fallback: fill directly if UI toggle is delayed.
          const filled = await page.evaluate((value) => {
            const radio = document.getElementById('search1');
            if (radio && !radio.checked) radio.click();
            if (typeof window.showSearchOption1 === 'function') window.showSearchOption1();
            const field = document.getElementById('reqNo');
            if (!field) return false;
            field.value = value;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }, requestNumber);

          if (!filled) {
            throw new Error('Request number input field (#reqNo) is not available on Requested Downloads page');
          }
        }
      });

      await safeStep('Click Go for Request Number', async () => {
        const goButton = page.locator('#getListByReqId');
        await goButton.waitFor({ state: 'visible', timeout: 10000 });
        await goButton.click({ force: true });
      });

      await safeStep('Wait for request number result rows', async () => {
        await page.waitForSelector('#reqList', { timeout: 10000 });
      });

      return;
    }

    if (mode === 'dateRange' && fromDate && toDate) {
      await safeStep('Select Date Range', async () => {
        const radio = page.locator('#search2');
        await radio.waitFor({ timeout: 10000 });
        await radio.click();

        await page.evaluate(() => {
          if (typeof window.showSearchOption2 === 'function') {
            window.showSearchOption2();
          }
        }).catch(() => {});
      });

      await safeStep('Enter from date filter', async () => {
        const input = page.locator('#frmDate');
        await input.waitFor({ timeout: 10000 });
        await input.fill(fromDate);
      });

      await safeStep('Enter to date filter', async () => {
        const input = page.locator('#toDate');
        await input.waitFor({ timeout: 10000 });
        await input.fill(toDate);
      });

      await safeStep('Click Go for Date Range', async () => {
        const goButton = page.locator('#getListByDate');
        await goButton.waitFor({ state: 'visible', timeout: 10000 });
        await goButton.click({ force: true });
      });

      await safeStep('Wait for date range result rows', async () => {
        await page.waitForSelector('#reqList', { timeout: 10000 });
      });

      return;
    }

    await safeStep('Submit download filters', async () => {
      const button = page.locator(`#${tracesSelectors.searchButtonId}`);
      if (await button.count()) {
        await button.first().click();
      }
    }, 0);
  }

  async fetchRows(userId, filters) {
    return this.queueSessionAction(userId, 'downloads.fetchRows', async () => {
    const session = await this.requireSession(userId);
    const { page } = session;
    const isTaxpayerSession = this.normalizeSessionType(session.sessionType) === SESSION_TYPES.TAXPAYER;

    try {
      const compliance = await this.ensureComplianceAndProceed(userId);
      if (!compliance.success) {
        throw {
          step: compliance.step || 'Compliance automation',
          message: compliance.error || 'Failed to complete compliance automation'
        };
      }
      await this.clearTracesBlockers(page);
      await this.navigateToRequestedDownloads(page, session.sessionType);
      session.currentModule = isTaxpayerSession ? 'downloads-pan' : 'downloads';
      await this.applyFilters(page, filters);
      await this.waitForRequestedDownloadsGrid(page);

      const tableData = await safeStep('Fetch requested download rows', async () => {
        const data = await this.collectRequestedDownloadRows(page, session.sessionType);

        if (data.rows.length === 0) {
          await this.saveDebugArtifacts(page, 'requested-downloads-empty');
        }

        return data;
      });

      return {
        success: true,
        headers: tableData.headers,
        rows: tableData.rows,
        count: (tableData.rows || []).length,
        source: 'TRACES_LIVE',
        message: (tableData.rows || []).length ? undefined : 'No requested download rows found'
      };
    } catch (error) {
      return {
        success: false,
        step: error.step,
        error: error.message
      };
    }
    });
  }

  async fetchStatementStatus(userId, filters = {}) {
    return this.queueSessionAction(userId, 'statements.fetchStatus', async () => {
    const session = await this.requireSession(userId);
    const { page } = session;

    try {
      const currentUrl = page.url().toLowerCase();
      if (currentUrl.includes('login') || currentUrl.includes('loginscreen')) {
        await this.waitForManualLogin(userId);
      }
      await this.clearTracesBlockers(page);
      const statusFormReady = await page.locator('#search3').count().catch(() => 0);
      const statusSubmitReady = await page.locator('#statusClick').count().catch(() => 0);
      if (!(statusFormReady > 0 && statusSubmitReady > 0)) {
        await this.openStatementsPayments(page);
        await this.openStatementStatus(page);
      }
      session.currentModule = 'statements';
      await this.applyStatementStatusFilters(page, filters);
      await this.waitForStatementStatusGrid(page);

      const tableData = await safeStep('Fetch statement status rows', async () => {
        const data = await this.collectStatementStatusRows(page);
        if (data.rows.length === 0) {
          await this.saveDebugArtifacts(page, 'statement-status-empty');
        }
        return data;
      });

      return {
        success: true,
        headers: tableData.headers,
        rows: tableData.rows
      };
    } catch (error) {
      return {
        success: false,
        step: error.step,
        error: error.message
      };
    }
    });
  }

  async ensureComplianceAndProceed(userId) {
    const session = await this.requireSession(userId);
    const { page } = session;
    const isTaxpayerSession = this.normalizeSessionType(session.sessionType) === SESSION_TYPES.TAXPAYER;

    try {
      if (isTaxpayerSession) {
        const loginReady = await this.waitForTaxpayerLoginSuccessAfterSubmit(page, 15000);
        if (!loginReady.success) {
          return {
            success: false,
            step: 'TAX PAYER login success wait',
            error: loginReady.error || 'TAX PAYER TRACES login failed.'
          };
        }
      } else {
        await this.waitForManualLogin(userId);
      }

      if (!isTaxpayerSession) {
        const profileVerification = await this.detectProfileVerificationPopup(page, 1800);
        if (profileVerification.required) {
          const message = this.normalizeProfileVerificationMessage(profileVerification.message);
          console.log('[traces][login] Verify & Update Profile popup detected during compliance step.');
          return {
            success: false,
            code: 'PROFILE_UPDATE_REQUIRED',
            requiresProfileVerification: true,
            dialogType: 'TRACES_PROFILE_UPDATE_REQUIRED',
            title: profileVerification.title || 'Verify and Update Profile',
            message,
            error: message
          };
        }
      }

      if (session.complianceReady) {
        return {
          success: true,
          skipped: true,
          ...(isTaxpayerSession ? {
            status: 'ACTIVE',
            hasValidSession: true,
            complianceReady: true,
            sessionType: SESSION_TYPES.TAXPAYER
          } : {}),
          welcomeCompleted: Boolean(session.taxpayerWelcomeCompleted),
          taxCreditPageOpened: Boolean(session.taxCreditPageOpened)
        };
      }

      if (isTaxpayerSession) {
        console.log('[traces][taxpayer-login] TAX PAYER compliance automation started');
        const welcome = await this.completeTaxpayerWelcomePopupIfPresent(page, 3000);
        if (!welcome.success) {
          return {
            success: false,
            step: 'TAX PAYER welcome popup',
            error: welcome.error || 'Failed to complete TAX PAYER welcome popup.'
          };
        }
        session.taxpayerWelcomeCompleted = Boolean(session.taxpayerWelcomeCompleted || !welcome.skipped);
        await safeStep('Handle TAX PAYER post-login Continue dialog if present', async () => {
          const handled = await this.handleOptionalContinueDialog(page);
          if (handled) {
            console.log('[traces][taxpayer-login] TAX PAYER optional continue dialog handled');
          }
        });
      } else {
        await safeStep('Handle post-login Continue dialog if present', async () => {
          await this.handleOptionalContinueDialog(page);
        });
      }

      if (isTaxpayerSession) {
        await safeStep('Click TAX PAYER Compliance', async () => {
          await this.clickTaxpayerComplianceMenu(page);
        });

        await safeStep('Accept TAX PAYER Compliance Proceed popup', async () => {
          await this.acceptTaxpayerComplianceProceedPopup(page);
        });

        await safeStep('Handle optional TAX PAYER browser dialog after Proceed', async () => {
          try {
            const dialog = await page.waitForEvent('dialog', { timeout: 3000 });
            await dialog.accept();
            console.log('[traces][taxpayer-login] TAX PAYER post-compliance browser dialog accepted if present');
          } catch {
            // No dialog after proceed.
          }
        });

        await safeStep('Accept TAX PAYER old website permission popup if present', async () => {
          const permission = await this.acceptTaxpayerOldWebsitePermissionPopupIfPresent(page, 12000);
          if (!permission.skipped) {
            session.taxpayerOldWebsitePermissionAccepted = true;
          }
        });
      } else {
        await safeStep('Click Compliance', async () => {
          await this.clickComplianceMenu(page);
        });

        await this.acceptAlerts(page);
      }

      session.complianceReady = true;
      session.status = 'ACTIVE';
      session.hasValidSession = true;
      session.lastActiveAt = new Date().toISOString();
      this.sessions.set(userId, session);
      const [resolvedUserId, resolvedEntityId] = String(userId).includes(':')
        ? String(userId).split(':')
        : [String(userId), null];
      console.log('[traces] Dashboard reached. Marking session ACTIVE');
      console.log('[traces] ACTIVE session created', {
        sessionKey: userId,
        userId: resolvedUserId,
        entityId: resolvedEntityId,
        complianceReady: session.complianceReady,
        pageClosed: session.page?.isClosed?.()
      });
      if (isTaxpayerSession) {
        console.log('[traces][taxpayer-login] TAX PAYER session marked ACTIVE');
      }

      if (isTaxpayerSession) {
        return {
          success: true,
          status: 'ACTIVE',
          hasValidSession: true,
          complianceReady: true,
          sessionType: SESSION_TYPES.TAXPAYER,
          welcomeCompleted: Boolean(session.taxpayerWelcomeCompleted),
          taxCreditPageOpened: Boolean(session.taxCreditPageOpened)
        };
      }

      return {
        success: true,
        welcomeCompleted: Boolean(session.taxpayerWelcomeCompleted),
        taxCreditPageOpened: Boolean(session.taxCreditPageOpened)
      };
    } catch (error) {
      return {
        success: false,
        step: error.step,
        error: error.message
      };
    }
  }

  async openRequestedDownloadsPage(userId) {
    const session = await this.requireSession(userId);
    const { page } = session;
    const isTaxpayerSession = this.normalizeSessionType(session.sessionType) === SESSION_TYPES.TAXPAYER;

    try {
      const compliance = await this.ensureComplianceAndProceed(userId);
      if (!compliance.success) {
        throw {
          step: compliance.step || 'Compliance automation',
          message: compliance.error || 'Failed to complete compliance automation'
        };
      }

      await this.navigateToRequestedDownloads(page, session.sessionType);
      session.currentModule = isTaxpayerSession ? 'downloads-pan' : 'downloads';
      return { success: true };
    } catch (error) {
      return {
        success: false,
        step: error.step,
        error: error.message
      };
    }
  }

  async clickRequestedDownloadRow(page, selection = {}) {
    const { rowIndex, matchText, requestNumber, row } = selection;
    const normalizedRequestNo = String(requestNumber || row?.requestNumber || row?.request_number || '').trim();

    await page.waitForSelector('tr.jqgrow', { timeout: 10000 });
    const tableRowLocator = page.locator('tr.jqgrow');
    if (!(await tableRowLocator.count())) {
      throw new Error('Requested Downloads rows are not visible yet');
    }

    if (normalizedRequestNo) {
      const rowByRequest = page.locator('tr.jqgrow').filter({
        has: page.locator('td[aria-describedby="reqList_reqNo"]', { hasText: normalizedRequestNo })
      }).first();
      if (!(await rowByRequest.count())) {
        throw new Error(`No matching requested download row found for request number ${normalizedRequestNo}`);
      }
      await rowByRequest.scrollIntoViewIfNeeded();
      await rowByRequest.evaluate((rowElement) => {
        rowElement.style.outline = '3px solid red';
        rowElement.style.backgroundColor = '#ffe5e5';
      });
      await rowByRequest.click({ timeout: 5000, force: true });
      const selected = await rowByRequest.evaluate((rowElement) => String(rowElement.getAttribute('aria-selected') || '').toLowerCase() === 'true'
        || String(rowElement.className || '').includes('ui-state-highlight'));
      if (!selected) {
        throw new Error(`Failed to select requested download row ${normalizedRequestNo}`);
      }
      return;
    }

    let rowLocator = null;
    if (normalizedRequestNo) {
      const byRequest = page
        .locator('#reqList td[aria-describedby="reqList_reqNo"]', { hasText: normalizedRequestNo })
        .first()
        .locator('xpath=ancestor::tr[contains(@class,"jqgrow")]');
      if (await byRequest.count()) {
        rowLocator = byRequest.first();
      }
    }

    if (!rowLocator && matchText) {
      const byText = tableRowLocator.filter({ hasText: matchText.slice(0, 80) }).first();
      if (await byText.count()) {
        rowLocator = byText;
      }
    }

    if (!rowLocator && Number.isInteger(rowIndex) && rowIndex >= 0) {
      const byIndex = tableRowLocator.nth(rowIndex);
      if (await byIndex.count()) {
        rowLocator = byIndex;
      }
    }

    if (!rowLocator) {
      throw new Error('No matching requested download row found');
    }

    const box = await rowLocator.boundingBox();
    if (box) {
      await this.highlightClickTarget(page, {
        x: Math.round(box.x + (box.width / 2)),
        y: Math.round(box.y + (box.height / 2))
      });
    }

    await rowLocator.evaluate((rowElement) => {
      rowElement.style.outline = '3px solid red';
      rowElement.style.backgroundColor = '#ffe5e5';
    });
    await rowLocator.click({ force: true });
    const selected = await rowLocator.evaluate((rowElement) => String(rowElement.getAttribute('aria-selected') || '').toLowerCase() === 'true'
      || String(rowElement.className || '').includes('ui-state-highlight'));
    if (!selected) {
      throw new Error('Failed to select requested download row');
    }
  }

  async selectRequestedDownloadRow(userId, selection = {}) {
    return this.queueSessionAction(userId, 'downloads.selectRow', async () => {
    const session = await this.requireSession(userId);
    const { page } = session;
    const isTaxpayerSession = this.normalizeSessionType(session.sessionType) === SESSION_TYPES.TAXPAYER;

    try {
      const currentUrl = page.url().toLowerCase();
      if (currentUrl.includes('login') || currentUrl.includes('loginscreen')) {
        await this.waitForManualLogin(userId);
      }

      await this.clearTracesBlockers(page);
      if (!(await this.isRequestedDownloadsPage(page, session.sessionType))) {
        await this.navigateToRequestedDownloads(page, session.sessionType);
      }
      session.currentModule = isTaxpayerSession ? 'downloads-pan' : 'downloads';

      if (!(await page.locator('tr.jqgrow').count().catch(() => 0))) {
        await this.waitForRequestedDownloadsGrid(page);
      }
      await safeStep('Select requested download row', async () => {
        await this.clickRequestedDownloadRow(page, selection);
      });

      return { success: true };
    } catch (error) {
      return {
        success: false,
        step: error.step,
        error: error.message
      };
    }
    });
  }

  async selectRowAndDownload(userId, selection = {}) {
    return this.queueSessionAction(userId, 'downloads.download', async () => {
    const session = await this.requireSession(userId);
    const { page, downloadDir } = session;
    const { rowIndex, matchText, requestNumber } = selection;
    const isTaxpayerSession = this.normalizeSessionType(session.sessionType) === SESSION_TYPES.TAXPAYER;

    try {
      const currentUrl = page.url().toLowerCase();
      if (currentUrl.includes('login') || currentUrl.includes('loginscreen')) {
        await this.waitForManualLogin(userId);
      }

      await this.clearTracesBlockers(page);
      if (!(await this.isRequestedDownloadsPage(page, session.sessionType))) {
        await this.navigateToRequestedDownloads(page, session.sessionType);
      }
      session.currentModule = isTaxpayerSession ? 'downloads-pan' : 'downloads';

      if (!(await page.locator('tr.jqgrow').count().catch(() => 0))) {
        await this.waitForRequestedDownloadsGrid(page);
      }

      await safeStep('Select requested download row', async () => {
        await this.clickRequestedDownloadRow(page, { rowIndex, matchText, requestNumber });
      });

      await safeStep('Click HTTP Download', async () => {
        const downloadButton = page.locator(`#${tracesSelectors.downloadHttpButtonId}`).first();
        await downloadButton.waitFor({ state: 'visible', timeout: 10000 });
        await downloadButton.scrollIntoViewIfNeeded();
        const box = await downloadButton.boundingBox();
        if (box) {
          await this.highlightClickTarget(page, {
            x: Math.round(box.x + (box.width / 2)),
            y: Math.round(box.y + (box.height / 2))
          });
        }
      });

      const download = await safeStep('Wait for ZIP download', async () => {
        const downloadButton = page.locator(`#${tracesSelectors.downloadHttpButtonId}`).first();
        const [downloadEvent] = await Promise.all([
          page.waitForEvent('download', { timeout: 60000 }),
          downloadButton.click({ force: true })
        ]);
        return downloadEvent;
      }, 0);

      const suggested = download.suggestedFilename();
      const ext = path.extname(suggested) || '.zip';
      const safeBase = path.basename(suggested, ext).replace(/[^a-zA-Z0-9._-]/g, '_');
      const tempName = `${safeBase}-${Date.now()}-${uuidv4()}${ext}`;
      const filePath = path.join(downloadDir, tempName);
      await download.saveAs(filePath);

      return {
        success: true,
        rowIndex,
        filePath,
        originalFileName: suggested
      };
    } catch (error) {
      return {
        success: false,
        step: error.step,
        error: error.message
      };
    }
    });
  }

  async collectTaxCreditHtmlPayload(page) {
    return page.evaluate(() => {
      const tables = Array.from(document.querySelectorAll('table')).map((table) => {
        const headers = Array.from(table.querySelectorAll('th')).map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim());
        const rows = Array.from(table.querySelectorAll('tr')).map((row) => (
          Array.from(row.querySelectorAll('th, td')).map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
        )).filter((row) => row.length > 0);
        return { headers, rows };
      });

      return {
        url: window.location.href,
        title: document.title || '',
        text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 20000),
        tables
      };
    });
  }

  getTaxCreditMimeType(viewType, fileName = '') {
    const normalized = String(viewType || '').trim().toLowerCase();
    const ext = path.extname(fileName).toLowerCase();
    if (normalized === 'pdf' || ext === '.pdf') return 'application/pdf';
    if (normalized === 'excel' || ['.xls', '.xlsx'].includes(ext)) return 'application/vnd.ms-excel';
    if (normalized === 'text' || ext === '.txt') return 'text/plain';
    return 'text/html';
  }

  async getTaxpayerForm26asRequestDialogPayload(page, assessmentYear, viewType) {
    const dialog = page.locator('.ui-dialog:visible').filter({
      has: page.locator('#sbmt_modalExcel')
    }).first();
    await dialog.waitFor({ state: 'visible', timeout: 10000 });
    const title = await dialog.locator('.ui-dialog-title').first().innerText({ timeout: 2000 })
      .catch(() => 'Submit Form 26AS/Annual Tax Statement Download Request');
    const message = await dialog.locator('#sbmt_modalExcel, .ui-dialog-content').first().innerText({ timeout: 2000 })
      .catch(() => "This request can only be processed on-demand. Please submit download request for Form 26AS/Annual Tax Statement which would be made available to you in Excel format. Click on Proceed to submit download request for the selected Assessment Year.");
    console.log(`[traces][taxpayer-tax-credit] request dialog detected for AY=${assessmentYear}, viewType=${viewType}`);
    console.log('[traces][taxpayer-tax-credit] frontend confirmation required before clicking Proceed.');
    return {
      success: true,
      requiresConfirmation: true,
      dialogType: 'FORM_26AS_ON_DEMAND_REQUEST',
      title,
      message: message.replace(/\s+/g, ' ').trim(),
      assessmentYear,
      viewType
    };
  }

  async waitForTaxCreditSubmitOutcome(page, options = {}) {
    const downloadTimeout = Number.isFinite(options.downloadTimeout) ? options.downloadTimeout : 15000;
    const dialogTimeout = Number.isFinite(options.dialogTimeout) ? options.dialogTimeout : 15000;
    const downloadPromise = page.waitForEvent('download', { timeout: downloadTimeout })
      .catch(() => null);
    const requestDialogPromise = page.locator('#sbmt_modalExcel').waitFor({ state: 'visible', timeout: dialogTimeout })
      .then(() => 'REQUEST_DIALOG')
      .catch(() => null);
    const errorDialogPromise = page.locator('.ui-dialog:visible').filter({ hasText: /error|no data|not available|failed|invalid|try again/i })
      .waitFor({ state: 'visible', timeout: dialogTimeout })
      .then(() => 'ERROR_DIALOG')
      .catch(() => null);

    const firstResult = await Promise.race([
      downloadPromise,
      requestDialogPromise,
      errorDialogPromise
    ]);
    if (firstResult && typeof firstResult === 'object') {
      return { kind: 'download', download: firstResult };
    }
    if (firstResult === 'REQUEST_DIALOG') {
      return { kind: 'REQUEST_DIALOG' };
    }
    if (firstResult === 'ERROR_DIALOG') {
      return { kind: 'ERROR_DIALOG' };
    }

    const settledResults = await Promise.all([
      downloadPromise,
      requestDialogPromise,
      errorDialogPromise
    ]);
    for (const settledResult of settledResults) {
      if (settledResult && typeof settledResult === 'object') {
        return { kind: 'download', download: settledResult };
      }
      if (settledResult === 'REQUEST_DIALOG') {
        return { kind: 'REQUEST_DIALOG' };
      }
      if (settledResult === 'ERROR_DIALOG') {
        return { kind: 'ERROR_DIALOG' };
      }
    }

    return null;
  }

  async confirmTaxpayerForm26asRequest(userId, payload = {}) {
    return this.queueSessionAction(userId, 'taxpayer.form26as.confirmRequest', async () => {
      const session = await this.requireSession(userId);
      const { page } = session;
      const assessmentYear = String(payload.assessmentYear || payload.assessment_year || '').trim();
      const viewType = String(payload.viewType || payload.view_type || 'Excel').trim();
      const requestedSessionType = this.normalizeSessionType(payload.sessionType || payload.session_type || SESSION_TYPES.TAXPAYER);

      if (this.normalizeSessionType(session.sessionType) !== SESSION_TYPES.TAXPAYER || session.status !== 'ACTIVE') {
        return { success: false, status_code: 400, error: 'TAX PAYER session inactive. Please login again.' };
      }
      if (requestedSessionType !== SESSION_TYPES.TAXPAYER) {
        return { success: false, status_code: 400, error: 'Only TAX PAYER session can confirm Form 26AS request.' };
      }

      const requestDialog = page.locator('.ui-dialog:visible').filter({
        has: page.locator('#sbmt_modalExcel')
      }).first();
      const hasRequestDialog = await requestDialog.isVisible({ timeout: 10000 }).catch(() => false);
      if (!hasRequestDialog) {
        return {
          success: false,
          status_code: 400,
          error: 'Form 26AS on-demand dialog is not visible. Please click View / Download again.',
        };
      }

      const proceedButton = page
        .locator('.ui-dialog:visible')
        .filter({ has: page.locator('#sbmt_modalExcel') })
        .locator('.ui-dialog-buttonset button')
        .filter({ hasText: /^Proceed$/ })
        .first();

      await proceedButton.waitFor({ state: 'visible', timeout: 10000 });
      await proceedButton.evaluate((el) => {
        el.style.outline = '3px solid red';
        el.style.backgroundColor = '#ffe5e5';
      }).catch(() => {});
      await proceedButton.click();
      console.log(`[traces][taxpayer-tax-credit] Proceed clicked after frontend confirmation for AY=${assessmentYear}, viewType=${viewType}`);

      const secondDialog = page.locator('.ui-dialog:visible').filter({
        hasText: /Submit Form 26AS\/Annual Tax Statement Request/i
      }).first();
      await secondDialog.waitFor({ state: 'visible', timeout: 10000 });

      const message = await secondDialog.locator('.ui-dialog-content').innerText();
      console.log(`[traces][taxpayer-tax-credit] second dialog message extracted: ${message.replace(/\s+/g, ' ').trim()}`);
      const requestNumberMatch = message.match(/Request Number is\s+(\d+)/i);
      const requestNumber = requestNumberMatch ? requestNumberMatch[1] : null;
      console.log(`[traces][taxpayer-tax-credit] request number extracted: ${requestNumber || 'null'}`);

      const okButton = secondDialog
        .locator('.ui-dialog-buttonset button')
        .filter({ hasText: /^Ok$/i })
        .first();
      await okButton.waitFor({ state: 'visible', timeout: 10000 });
      await okButton.evaluate((el) => {
        el.style.outline = '3px solid red';
        el.style.backgroundColor = '#ffe5e5';
      }).catch(() => {});
      await okButton.click();
      console.log('[traces][taxpayer-tax-credit] OK clicked on second Form 26AS request dialog.');

      session.currentModule = 'taxpayer-tax-credit';
      session.lastActiveAt = new Date().toISOString();
      return {
        success: true,
        source: 'TRACES_REQUEST_SUBMITTED',
        requestSubmitted: true,
        assessmentYear,
        viewType,
        requestNumber,
        message: message.replace(/\s+/g, ' ').trim(),
        nextStep: 'File will be available in Downloads PAN section.'
      };
    });
  }

  async cancelTaxpayerForm26asRequest(userId) {
    return this.queueSessionAction(userId, 'taxpayer.form26as.cancelRequest', async () => {
      const session = await this.requireSession(userId);
      const { page } = session;

      if (this.normalizeSessionType(session.sessionType) !== SESSION_TYPES.TAXPAYER || session.status !== 'ACTIVE') {
        return { success: false, status_code: 400, error: 'TAX PAYER session inactive. Please login again.' };
      }

      const cancelButton = page
        .locator('.ui-dialog:visible')
        .filter({ has: page.locator('#sbmt_modalExcel') })
        .locator('.ui-dialog-buttonset button')
        .filter({ hasText: /^Cancel$/i })
        .first();

      const isVisible = await cancelButton.isVisible({ timeout: 3000 }).catch(() => false);
      if (!isVisible) {
        return { success: true, message: 'No pending Form 26AS request dialog.' };
      }

      await cancelButton.evaluate((el) => {
        el.style.outline = '3px solid red';
        el.style.backgroundColor = '#ffe5e5';
      }).catch(() => {});
      await cancelButton.click();

      session.currentModule = 'taxpayer-tax-credit';
      session.lastActiveAt = new Date().toISOString();
      return { success: true, cancelled: true, message: 'Form 26AS request cancelled.' };
    });
  }

  async submitTaxpayerTaxCreditRequest(userId, payload = {}) {
    return this.queueSessionAction(userId, 'taxpayer.taxCredit.viewDownload', async () => {
      const session = await this.requireSession(userId);
      const { page, downloadDir } = session;
      const assessmentYear = String(payload.assessmentYear || payload.assessment_year || '').trim();
      const viewType = String(payload.viewType || payload.view_type || 'HTML').trim();

      if (!assessmentYear) {
        return { success: false, status_code: 400, error: 'Please select Assessment Year.' };
      }

      if (this.normalizeSessionType(session.sessionType) !== SESSION_TYPES.TAXPAYER || session.status !== 'ACTIVE') {
        return { success: false, status_code: 400, error: 'TAX PAYER session inactive. Please login again.' };
      }

      const pageResult = await this.openTaxpayerTaxCreditPage(page);
      if (!pageResult.success) {
        return { success: false, status_code: 400, error: pageResult.error || 'Failed to open View/Verify Tax Credit page.' };
      }

      await page.selectOption('#AssessmentYearDropDown', assessmentYear);
      await page.selectOption('#viewType', viewType);

      const submitButton = page.locator('#btnSubmit').first();
      await submitButton.waitFor({ state: 'visible', timeout: 10000 });
      await this.markLocatorRed(submitButton);
      console.log(`[traces][taxpayer-tax-credit] prepared #btnSubmit for AY=${assessmentYear}, viewType=${viewType}`);

      const normalizedViewType = viewType.toLowerCase();
      const outcomePromise = this.waitForTaxCreditSubmitOutcome(page, { downloadTimeout: 15000, dialogTimeout: 15000 });
      await submitButton.click({ force: true });
      console.log('[traces][taxpayer-tax-credit] #btnSubmit clicked.');
      const result = await outcomePromise;

      if (result?.kind === 'REQUEST_DIALOG') {
        console.log('[traces][taxpayer-tax-credit] on-demand request dialog detected.');
        session.currentModule = 'taxpayer-tax-credit';
        session.lastActiveAt = new Date().toISOString();
        return this.getTaxpayerForm26asRequestDialogPayload(page, assessmentYear, viewType);
      }

      if (result?.kind === 'ERROR_DIALOG') {
        console.log('[traces][taxpayer-tax-credit] TRACES error/no-data dialog detected.');
        const dialog = page.locator('.ui-dialog:visible').first();
        const message = await dialog.locator('.ui-dialog-content').innerText({ timeout: 2000 }).catch(() => 'Failed to fetch/download Form 26AS.');
        return { success: false, status_code: 400, error: message.replace(/\s+/g, ' ').trim() };
      }

      if (result?.kind === 'download') {
        console.log('[traces][taxpayer-tax-credit] direct download detected.');
        const download = result.download;
        const suggested = download.suggestedFilename();
        const ext = path.extname(suggested) || (normalizedViewType === 'pdf' ? '.pdf' : normalizedViewType === 'excel' ? '.xls' : '.txt');
        const safeBase = path.basename(suggested || `form-26as-${assessmentYear}`, ext).replace(/[^a-zA-Z0-9._-]/g, '_');
        const tempName = `${safeBase}-${Date.now()}-${uuidv4()}${ext}`;
        const filePath = path.join(downloadDir, tempName);
        await download.saveAs(filePath);
        session.currentModule = 'taxpayer-tax-credit';
        session.lastActiveAt = new Date().toISOString();
        return {
          success: true,
          assessmentYear,
          viewType,
          panNumber: session.panNumber || session.tracesUserId || null,
          filePath,
          originalFileName: suggested || tempName,
          mimeType: this.getTaxCreditMimeType(viewType, suggested || tempName),
          message: 'Tax credit file downloaded successfully.'
        };
      }

      if (normalizedViewType === 'html') {
        await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(1500);
        const rawPayload = await this.collectTaxCreditHtmlPayload(page);
        session.currentModule = 'taxpayer-tax-credit';
        session.lastActiveAt = new Date().toISOString();
        return {
          success: true,
          assessmentYear,
          viewType,
          panNumber: session.panNumber || session.tracesUserId || null,
          rawPayload,
          message: 'Form 26AS request completed successfully.'
        };
      }

      return {
        success: false,
        status_code: 408,
        error: 'TRACES did not start a download and no confirmation dialog appeared. Please try again.',
      };
    });
  }

  async closeSession(userId) {
    const session = this.sessions.get(userId);
    if (!session) {
      return;
    }

    await this.disposeSession(userId, session, 'closeSession requested');
  }
}

export const tracesPlaywrightService = new TracesPlaywrightService();






