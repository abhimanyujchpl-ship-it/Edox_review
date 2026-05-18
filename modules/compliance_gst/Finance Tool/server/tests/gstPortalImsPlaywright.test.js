const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');
const JSZip = require('jszip');

const ONE_BY_ONE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl9l7QAAAAASUVORK5CYII=';
const ONE_BY_ONE_PNG = Buffer.from(ONE_BY_ONE_PNG_BASE64, 'base64');

function parseCookieHeader(raw) {
  const map = new Map();
  const input = String(raw || '').trim();
  if (!input) return map;
  input.split(';').forEach((part) => {
    const [k, ...rest] = part.split('=');
    const key = String(k || '').trim();
    if (!key) return;
    map.set(key, rest.join('=').trim());
  });
  return map;
}

async function withMockPortal(handler, options = {}) {
  const app = express();
  app.use(express.json());
  let generateClicks = 0;

  app.get('/services/login', (_req, res) => {
    res.status(200).send(`<!doctype html>
      <html>
        <body>
          <form name="loginform">
            <input id="username" name="user_name" autocomplete="off" />
            <input id="user_pass" name="user_pass" type="password" autocomplete="off" />
            <input id="captcha" name="captcha" autocomplete="off" />
            <button type="submit">Login</button>
          </form>
          <script>
            document.querySelector('form[name="loginform"]').addEventListener('submit', async (event) => {
              event.preventDefault();
              const response = await fetch('/services/authenticate', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
                body: JSON.stringify({
                  username: document.querySelector('#username').value,
                  password: document.querySelector('#user_pass').value,
                  captcha: document.querySelector('#captcha').value,
                  type: 'username',
                }),
              });
              const payload = await response.json();
              if (payload && payload.message === 'auth') {
                window.location.href = '/services/auth/fowelcome';
              } else {
                document.body.setAttribute('data-login-error', payload.errorCode || 'LOGIN_FAILED');
              }
            });
          </script>
        </body>
      </html>`);
  });

  app.get('/services/captcha', (_req, res) => {
    res.setHeader('Content-Type', 'image/png');
    res.status(200).send(ONE_BY_ONE_PNG);
  });

  app.get(['/services/auth/', '/services/auth/dashboard', '/services/auth/fowelcome'], (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok') {
      return res.status(401).send('access denied');
    }
    return res.status(200).send(`<!doctype html>
      <html>
        <body>
          <div>GST services dashboard</div>
          <a style="display:none" href="/imsweb/auth/imsDashboard">Hidden IMS Dashboard</a>
          <a
            id="imsDashboardLink"
            href="/imsweb/auth/imsDashboard"
            onclick="document.cookie='ReturnBridge=ok; Path=/';"
          >Invoice Management System (IMS) Dashboard</a>
        </body>
      </html>`);
  });

  app.get('/services/error/accessdenied', (_req, res) => {
    return res.status(403).send('Access Denied');
  });

  app.post('/services/authenticate', (req, res) => {
    const body = req.body || {};
    if (body.username !== 'demo-user' || body.password !== 'demo-pass') {
      return res.status(200).json({ errorCode: 'AUTH_9002' });
    }
    if (String(body.captcha || '') !== '111111') {
      return res.status(200).json({ errorCode: 'SWEB_9000' });
    }
    res.setHeader('Set-Cookie', 'Auth=ok; Path=/; HttpOnly');
    return res.status(200).json({ message: 'auth' });
  });

  app.get('/returns/auth/managertnprofile', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok') {
      return res.status(401).send('unauthorized');
    }
    return res.status(200).send('<html><body>manager</body></html>');
  });

  app.get('/imsweb/auth/imsDashboard', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok' || cookies.get('ReturnBridge') !== 'ok') {
      return res.redirect(302, '/services/error/accessdenied');
    }
    return res.status(200).send(`<!doctype html>
      <html>
        <body>
          <div>IMS dashboard</div>
          <a
            id="offlineDownload"
            href="/imsweb/auth/imsoffline/download"
            onclick="document.cookie='OfflineBridge=ok; Path=/';"
          >IMS Offline Download</a>
        </body>
      </html>`);
  });

  app.get('/imsweb/auth/imsoffline/download', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok' || cookies.get('ReturnBridge') !== 'ok' || cookies.get('OfflineBridge') !== 'ok') {
      return res.redirect(302, '/services/error/accessdenied');
    }
    const revealAfterGenerate = Boolean(options.revealDownloadAfterGenerate);
    const downloadLinkStyle = revealAfterGenerate ? 'display:none' : '';
    const generateClickHandler = revealAfterGenerate
      ? `
          window.__imsGenerateClicks = (window.__imsGenerateClicks || 0) + 1;
          fetch('/imsweb/auth/imsoffline/generate-click', { method: 'POST', credentials: 'include', keepalive: true }).catch(() => {});
          if (window.__imsGenerateClicks === 1) {
            document.getElementById('downloadFile').style.display = 'inline';
            document.getElementById('generateMsg').textContent = 'Click here to download file';
          } else {
            document.getElementById('generateMsg').textContent = 'Your request for file generation has been accepted, it may take some time to download.';
          }
        `
      : `document.getElementById('generateMsg').textContent='Your request for file generation has been accepted, it may take some time to download.'`;
    return res.status(200).send(`<!doctype html>
      <html>
        <body>
          <div id="fileInfo">File generated on 14/05/2026 10:12:34 AM</div>
          <a id="returnsTool" href="/download/returns">Returns Offline Tool</a>
          <a id="tutorialZip" href="https://tutorial.gst.gov.in/downloads/advancerulingtaxpayer.zip">GST ARA 01 - Application for Advance Ruling</a>
          <a id="downloadFile" href="/imsweb/auth/imsoffline/file.zip" style="${downloadLinkStyle}">Click here to download file</a>
          <button
            type="button"
            onclick="${generateClickHandler}"
          >Generate Json file to download</button>
          <div id="generateMsg"></div>
        </body>
      </html>`);
  });

  app.post('/imsweb/auth/imsoffline/generate-click', (_req, res) => {
    generateClicks += 1;
    return res.status(204).send('');
  });

  app.get('/imsweb/auth/imsoffline/file.zip', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok' || cookies.get('ReturnBridge') !== 'ok') {
      return res.status(401).send('unauthorized');
    }
    const zip = new JSZip();
    zip.file(
      'ims.json',
      JSON.stringify({
        b2b: [
          {
            ctin: '29ABCDE1234F1Z5',
            inum: 'INV-001',
            idt: '01-11-2025',
            action: 'A',
            rtnprd: '112025',
          },
        ],
      })
    );
    const body = await zip.generateAsync({ type: 'nodebuffer' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="ims.zip"');
    return res.status(200).send(body);
  });

  app.all('/returns/auth/api/ims', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok') {
      return res.status(401).json({ errorCode: 'UNAUTH' });
    }
    const query = req.query || {};
    const body = req.body || {};
    const action = String(query.action || body.action || '').toUpperCase();
    const gstin = String(query.gstin || body.gstin || '').toUpperCase();
    const rtnprd = String(query.rtnprd || body.rtnprd || '').trim();
    if (action === 'GETCNT') {
      const goodsType = String(query.goods_typ || body.goods_typ || '').trim().toUpperCase();
      if (!goodsType) {
        return res.status(400).json({ errorCode: 'IMS_BAD_REQ', message: 'goods_typ is required' });
      }
      return res.status(200).json({ status: '1', data: { total: 1 } });
    }
    if (action === 'GETINV') {
      if (!gstin || !rtnprd) {
        return res.status(400).json({ errorCode: 'IMS_BAD_REQ', message: 'gstin and rtnprd are required' });
      }
      return res.status(200).json({
        status: '1',
        data: {
          b2b: [
            {
              ctin: '29ABCDE1234F1Z5',
              inum: 'INV-001',
              idt: '01-11-2025',
              action: 'A',
              rtnprd,
            },
          ],
        },
      });
    }
    return res.status(400).json({ errorCode: 'IMS_UNKNOWN_ACTION' });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await handler({ baseUrl, getGenerateClicks: () => generateClicks });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Playwright IMS flow fetches rows from authenticated mock portal', async () => {
  await withMockPortal(async ({ baseUrl }) => {
    const previousBaseUrl = process.env.GST_PORTAL_BASE_URL;
    const previousReturnsBaseUrl = process.env.GST_RETURNS_BASE_URL;
    const previousApiFirst = process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST;
    process.env.GST_PORTAL_BASE_URL = baseUrl;
    process.env.GST_RETURNS_BASE_URL = baseUrl;
    process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST = 'true';

    try {
      delete require.cache[require.resolve('../utils/gstPortalImsPlaywright')];
      const {
        createGstPortalCaptchaSession,
        fetchPortalImsRowsViaPlaywright,
        getRecentImsPortalLogs,
      } = require('../utils/gstPortalImsPlaywright');

      const captcha = await createGstPortalCaptchaSession({ timeoutMs: 15000 });
      assert.equal(typeof captcha.token, 'string');
      assert.ok(captcha.token.length > 10);
      assert.match(captcha.imageDataUrl, /^data:image\/png;base64,/);

      const result = await fetchPortalImsRowsViaPlaywright({
        captchaToken: captcha.token,
        captchaValue: '111111',
        gstin: '29AAJCB6740L1Z6',
        username: 'demo-user',
        password: 'demo-pass',
        returnPeriods: ['112025'],
        options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: true },
      });

      assert.equal(Array.isArray(result.rows), true);
      assert.equal(result.rows.length, 1);
      assert.equal(result.rows[0].invoiceNumber, 'INV-001');
      assert.equal(result.rows[0].imsStatus, 'ACCEPTED');
      assert.equal(result.rows[0].documentType, 'B2B');
      assert.equal(result.rows[0].returnPeriod, '112025');
      assert.equal(result.basePath, '/returns/auth/api/ims');

      const browserCaptcha = await createGstPortalCaptchaSession({
        timeoutMs: 15000,
        preferApiContext: false,
        username: 'demo-user',
        password: 'demo-pass',
      });
      const browserResult = await fetchPortalImsRowsViaPlaywright({
        captchaToken: browserCaptcha.token,
        captchaValue: '111111',
        gstin: '29AAJCB6740L1Z6',
        username: 'demo-user',
        password: 'demo-pass',
        returnPeriods: ['112025'],
        options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false },
      });

      assert.equal(Array.isArray(browserResult.rows), true);
      assert.equal(browserResult.rows.length, 1);
      assert.equal(browserResult.rows[0].invoiceNumber, 'INV-001');
      assert.equal(browserResult.rows[0].imsStatus, 'ACCEPTED');
      assert.equal(browserResult.basePath, 'ims-offline-json-download');
      assert.equal(browserResult.downloadMode, 'download_available');
      assert.equal(browserResult.downloadSource, 'available_file');
      assert.equal(browserResult.generatedAtText, '14/05/2026 10:12:34 AM');
      assert.equal(
        getRecentImsPortalLogs({ limit: 50 }).some(
          (row) =>
            row.event === 'ims_services_bootstrap_current' &&
            String(row.currentUrl || '').endsWith('/services/auth/fowelcome')
        ),
        true
      );
      assert.equal(
        getRecentImsPortalLogs({ limit: 50 }).some(
          (row) =>
            (
              row.event === 'ims_offline_download_link_clicked' ||
              row.event === 'ims_offline_download_direct_fetch' ||
              row.event === 'ims_offline_download_page_fetch'
            ) &&
            row.downloadSource === 'available_file' &&
            (row.downloaded === true || row.usable === true)
        ),
        true
      );

      const latestCaptcha = await createGstPortalCaptchaSession({
        timeoutMs: 15000,
        preferApiContext: false,
        username: 'demo-user',
        password: 'demo-pass',
      });
      await assert.rejects(
        () =>
          fetchPortalImsRowsViaPlaywright({
            captchaToken: latestCaptcha.token,
            captchaValue: '111111',
            gstin: '29AAJCB6740L1Z6',
            username: 'demo-user',
            password: 'demo-pass',
            returnPeriods: ['112025'],
            options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, downloadMode: 'generate_latest' },
          }),
        (error) => {
          assert.equal(error.code, 'IMS_OFFLINE_GENERATION_PENDING');
          return true;
        }
      );
    } finally {
      if (typeof previousBaseUrl === 'string') process.env.GST_PORTAL_BASE_URL = previousBaseUrl;
      else delete process.env.GST_PORTAL_BASE_URL;
      if (typeof previousReturnsBaseUrl === 'string') process.env.GST_RETURNS_BASE_URL = previousReturnsBaseUrl;
      else delete process.env.GST_RETURNS_BASE_URL;
      if (typeof previousApiFirst === 'string') process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST = previousApiFirst;
      else delete process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST;
    }
  });
});

test('Playwright IMS flow clicks Generate only once when it reveals an available file', async () => {
  await withMockPortal(
    async ({ baseUrl, getGenerateClicks }) => {
      const previousBaseUrl = process.env.GST_PORTAL_BASE_URL;
      const previousReturnsBaseUrl = process.env.GST_RETURNS_BASE_URL;
      const previousApiFirst = process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST;
      process.env.GST_PORTAL_BASE_URL = baseUrl;
      process.env.GST_RETURNS_BASE_URL = baseUrl;
      process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST = 'false';

      try {
        delete require.cache[require.resolve('../utils/gstPortalImsPlaywright')];
        const {
          createGstPortalCaptchaSession,
          fetchPortalImsRowsViaPlaywright,
          getRecentImsPortalLogs,
        } = require('../utils/gstPortalImsPlaywright');

        const captcha = await createGstPortalCaptchaSession({
          timeoutMs: 15000,
          preferApiContext: false,
          username: 'demo-user',
          password: 'demo-pass',
        });
        const result = await fetchPortalImsRowsViaPlaywright({
          captchaToken: captcha.token,
          captchaValue: '111111',
          gstin: '29AAJCB6740L1Z6',
          username: 'demo-user',
          password: 'demo-pass',
          returnPeriods: ['112025'],
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, downloadMode: 'download_available' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.downloadSource, 'available_after_generate');
        assert.equal(getGenerateClicks(), 1);
        assert.equal(
          getRecentImsPortalLogs({ limit: 80 }).filter((row) => row.event === 'ims_offline_generate_clicked').length,
          1
        );
      } finally {
        if (typeof previousBaseUrl === 'string') process.env.GST_PORTAL_BASE_URL = previousBaseUrl;
        else delete process.env.GST_PORTAL_BASE_URL;
        if (typeof previousReturnsBaseUrl === 'string') process.env.GST_RETURNS_BASE_URL = previousReturnsBaseUrl;
        else delete process.env.GST_RETURNS_BASE_URL;
        if (typeof previousApiFirst === 'string') process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST = previousApiFirst;
        else delete process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST;
      }
    },
    { revealDownloadAfterGenerate: true }
  );
});
