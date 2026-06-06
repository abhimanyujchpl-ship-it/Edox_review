const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');
const JSZip = require('jszip');
const XLSX = require('xlsx');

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

function buildMockImsExcelWorkbookBuffer(returnPeriod = '112025') {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    [
      'GSTIN of Supplier',
      'Trade/Legal Name',
      'Invoice Number',
      'Invoice Date',
      'Taxable Value',
      'Integrated Tax',
      'Central Tax',
      'State/UT Tax',
      'Cess',
      'IMS Status',
      'Return Period',
      'Document Type',
    ],
    ['29ABCDE1234F1Z5', 'Demo Supplier', 'INV-XLSX-001', '01-11-2025', 1000, 180, 0, 0, 0, 'Accepted', returnPeriod, 'B2B'],
  ]);
  XLSX.utils.book_append_sheet(workbook, worksheet, 'IMS');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

async function buildMockGroupedImsExcelWorkbookBuffer() {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    ['Goods and Services Tax  - IMS', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['Taxable inward supplies received from registered persons', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    [
      'GSTIN of supplier',
      'Trade/Legal name',
      'Invoice Details',
      '',
      '',
      '',
      'Status',
      'Place of supply',
      'Taxable Value (₹)',
      'Tax Amount',
      '',
      '',
      '',
      'Remarks',
      'Source',
      'Source Return Period',
      'Source Filing Status',
    ],
    [
      '',
      '',
      'Invoice number',
      'Invoice type',
      'Invoice Date',
      'Invoice Value(₹)',
      '',
      '',
      '',
      'Integrated Tax(₹)',
      'Central Tax(₹)',
      'State/UT Tax(₹)',
      'Cess(₹)',
      '',
      '',
      '',
      '',
    ],
    [
      '29ABCDE1234F1Z5',
      'Grouped Supplier One',
      'INV-GROUP-001',
      'Regular',
      '03-04-2026',
      '1180.00',
      'No Action Taken',
      'Karnataka',
      '1000.00',
      '180.00',
      '0.00',
      '0.00',
      '0.00',
      '',
      'GSTR-1/IFF',
      "Apr'26",
      'Filed',
    ],
    [
      '29ABCDE1234F1Z5',
      'Grouped Supplier One',
      'INV-GROUP-002',
      'Regular',
      '04-04-2026',
      '590.00',
      'Pending',
      'Karnataka',
      '500.00',
      '90.00',
      '0.00',
      '0.00',
      '0.00',
      'No remarks available',
      'GSTR-1/IFF',
      "Apr'26",
      'Filed',
    ],
  ]);
  XLSX.utils.book_append_sheet(workbook, worksheet, 'B2B');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file('xl/worksheets/sheet1.xml');
  const xml = await entry.async('string');
  zip.file('xl/worksheets/sheet1.xml', xml.replace(/<dimension ref="[^"]+"\s*\/>/, '<dimension ref="A1:Q5"/>'));
  return zip.generateAsync({ type: 'nodebuffer' });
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
    const informationPopup = options.servicesInfoPopup
      ? `
          <div
            id="gstInfoPopup"
            class="modal show"
            role="dialog"
            aria-modal="true"
            style="display:block; position:fixed; inset:0; z-index:9999; background:rgba(0,0,0,0.25);"
          >
            <div class="modal-dialog" style="background:white; padding:16px; margin:80px auto; width:360px;">
              <h2>Information</h2>
              <p>Please click OK to continue to GST returns.</p>
              <button id="gstInfoOk" type="button" onclick="document.body.setAttribute('data-info-dismissed', '1'); document.getElementById('gstInfoPopup').remove();">OK</button>
            </div>
          </div>
        `
      : '';
    const returnBridgeClick = options.servicesInfoPopup
      ? `if (document.body.getAttribute('data-info-dismissed') !== '1') return false; document.cookie='ReturnBridge=ok; Path=/';`
      : `document.cookie='ReturnBridge=ok; Path=/';`;
    return res.status(200).send(`<!doctype html>
      <html>
        <body>
          ${informationPopup}
          <div>GST services dashboard</div>
          <a style="display:none" href="/imsweb/auth/imsDashboard">Hidden IMS Dashboard</a>
          <a
            id="imsDashboardLink"
            href="/imsweb/auth/imsDashboard"
            onclick="${returnBridgeClick}"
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
          <a id="onlineInwardSupplies" href="/imsweb/auth/inwardsupplies">Online Inward Supplies</a>
        </body>
      </html>`);
  });

  app.get('/imsweb/auth/inwardsupplies', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok' || cookies.get('ReturnBridge') !== 'ok') {
      return res.redirect(302, '/services/error/accessdenied');
    }
    const periodControls = options.excelReportRequiresPeriodSelection
      ? `
          <label for="financialYear">Financial Year</label>
          <select id="financialYear" name="financialYear">
            <option value="2025-26">2025-26</option>
            <option value="2026-27">2026-27</option>
          </select>
          <label for="returnPeriod">Return Period</label>
          <select id="returnPeriod" name="returnPeriod">
            <option value="052026" selected>MAY 2026</option>
            <option value="042026">APR 2026</option>
          </select>
        `
      : '';
    const reportButton = options.excelReportPending
      ? '<button id="downloadReport" type="button" onclick="window.__imsExcelRequested = true">DOWNLOAD IMS DETAILS (EXCEL)</button>'
      : options.excelReportReadyClickHereFile
        ? `<button id="generateReport" type="button" onclick="document.body.setAttribute('data-generate-clicked', '1')">DOWNLOAD IMS DETAILS (EXCEL)</button>
           <a id="downloadFile1" href="/imsweb/auth/ims-report.xlsx">Click here to download file 1</a>`
      : options.excelReportReadyClickHereFilePlainText
        ? `<button id="generateReport" type="button" onclick="document.body.setAttribute('data-generate-clicked', '1')">DOWNLOAD IMS DETAILS (EXCEL)</button>
           <table><tbody><tr><td id="downloadFile1">Click here to download file 1</td></tr></tbody></table>
           <script>
             document.addEventListener('click', (event) => {
               if (event.target && event.target.id === 'downloadFile1') {
                 const anchor = document.createElement('a');
                 anchor.href = '/imsweb/auth/ims-report.xlsx';
                 anchor.download = 'ims-report.xlsx';
                 document.body.appendChild(anchor);
                 anchor.click();
             }
           });
         </script>`
      : options.excelReportReadyClickHereAfterGenerate
        ? `<button id="generateReport" type="button" onclick="
              document.body.setAttribute('data-generate-clicked', '1');
              if (!document.getElementById('downloadFile1')) {
                const row = document.createElement('div');
                row.id = 'downloadFile1';
                row.textContent = 'Click here to download file 1';
                document.body.appendChild(row);
              }
            ">DOWNLOAD IMS DETAILS (EXCEL)</button>
           <script>
             document.addEventListener('click', (event) => {
               if (event.target && event.target.id === 'downloadFile1') {
                 const anchor = document.createElement('a');
                 anchor.href = '/imsweb/auth/ims-report.xlsx';
                 anchor.download = 'ims-report.xlsx';
                 document.body.appendChild(anchor);
                 anchor.click();
               }
             });
           </script>`
      : options.excelReportReadyAfterGenerateButton
        ? `<button id="generateReport" type="button" onclick="document.body.setAttribute('data-generate-clicked', '1')">DOWNLOAD IMS DETAILS (EXCEL)</button>
           <a id="downloadReport" href="/imsweb/auth/ims-report.xlsx">Download IMS Report</a>`
      : options.excelReportWithUnrelatedDownload
        ? `<a id="tutorialZip" href="https://tutorial.gst.gov.in/downloads/advancerulingtaxpayer.zip">GST ARA 01 - Application for Advance Ruling</a>
           <a id="downloadReport" href="/imsweb/auth/ims-report.xlsx">Download IMS Report</a>`
      : options.excelReportRequiresPeriodSelection
        ? `<button id="downloadReport" type="button" onclick="
              const period = document.getElementById('returnPeriod').value;
              if (period === '042026') {
                const anchor = document.createElement('a');
                anchor.href = '/imsweb/auth/ims-report.xlsx?period=' + encodeURIComponent(period);
                anchor.download = 'ims-report.xlsx';
                document.body.appendChild(anchor);
                anchor.click();
              } else {
                document.getElementById('generationMsg').textContent = 'GST portal accepted IMS Excel report generation. Please retry fetch after some time to download it.';
              }
            ">DOWNLOAD IMS DETAILS (EXCEL)</button>
            <div id="generationMsg"></div>`
        : options.excelReportFetchBlob
          ? `<button id="downloadReport" type="button" onclick="fetch('/imsweb/auth/ims-report.zip', { credentials: 'include' }).then((response) => response.blob()).then(() => { document.body.setAttribute('data-report-fetched', '1'); })">DOWNLOAD IMS DETAILS (EXCEL)</button>`
          : `<a id="downloadReport" href="${options.excelReportZipWrapper ? '/imsweb/auth/ims-report.zip' : '/imsweb/auth/ims-report.xlsx'}">Download IMS Report</a>`;
    return res.status(200).send(`<!doctype html>
      <html>
        <body>
          <div>IMS Online Inward Supplies</div>
          ${periodControls}
          ${reportButton}
        </body>
      </html>`);
  });

  app.get('/imsweb/auth/ims-report.xlsx', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok' || cookies.get('ReturnBridge') !== 'ok') {
      return res.status(401).send('unauthorized');
    }
    const returnPeriod = String(req.query.period || '112025').trim();
    const body = options.excelReportGroupedHeadersBadRef
      ? await buildMockGroupedImsExcelWorkbookBuffer()
      : buildMockImsExcelWorkbookBuffer(returnPeriod);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="ims-report.xlsx"');
    return res.status(200).send(body);
  });

  app.get('/imsweb/auth/ims-report.zip', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies.get('Auth') !== 'ok' || cookies.get('ReturnBridge') !== 'ok') {
      return res.status(401).send('unauthorized');
    }
    const zip = new JSZip();
    const returnPeriod = String(req.query.period || '112025').trim();
    zip.file(
      'reports/ims-report.xlsx',
      options.excelReportGroupedHeadersBadRef
        ? await buildMockGroupedImsExcelWorkbookBuffer()
        : buildMockImsExcelWorkbookBuffer(returnPeriod)
    );
    const body = await zip.generateAsync({ type: 'nodebuffer' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="ims-report.zip"');
    return res.status(200).send(body);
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
    if (options.rejectOfflineDownload) {
      return res.status(403).send('The requested URL was rejected. Please consult with your administrator. Your support ID is: 5507743911949414790');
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
    if (options.rejectImsApi) {
      return res.status(404).json({ errorCode: 'IMS_API_DISABLED' });
    }
    if (options.emptyImsApi) {
      return res.status(200).json({ status: '1', b2b: [] });
    }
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
        options: { timeoutMs: 15000, maxAttempts: 1 },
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

      const excelCaptcha = await createGstPortalCaptchaSession({
        timeoutMs: 15000,
        preferApiContext: false,
        username: 'demo-user',
        password: 'demo-pass',
      });
      const excelResult = await fetchPortalImsRowsViaPlaywright({
        captchaToken: excelCaptcha.token,
        captchaValue: '111111',
        gstin: '29AAJCB6740L1Z6',
        username: 'demo-user',
        password: 'demo-pass',
        returnPeriods: ['112025'],
        options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
      });

      assert.equal(Array.isArray(excelResult.rows), true);
      assert.equal(excelResult.rows.length, 1);
      assert.equal(excelResult.rows[0].invoiceNumber, 'INV-XLSX-001');
      assert.equal(excelResult.rows[0].imsStatus, 'ACCEPTED');
      assert.equal(excelResult.rows[0].returnPeriod, '112025');
      assert.equal(excelResult.basePath, 'ims-online-excel-report');
      assert.equal(excelResult.portalFileType, 'excel');
      assert.equal(excelResult.downloadSource, 'online_excel_report');
      assert.equal(excelResult.downloadFile.filename, 'ims-report.xlsx');
      assert.equal(
        excelResult.downloadFile.contentType,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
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

test('Playwright IMS Excel flow imports workbook nested inside GST ZIP download', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.portalFileType, 'excel');
        assert.equal(result.downloadFile.filename, 'ims-report.xlsx');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some((row) => row.event === 'ims_excel_report_zip_unwrapped' && row.rows === 1),
          true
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
    { excelReportZipWrapper: true }
  );
});

test('Playwright IMS Excel flow imports ready report returned by portal XHR', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.downloadSource, 'online_excel_report_response');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some(
            (row) => row.event === 'ims_excel_report_download_clicked' && row.responseCaptured === true
          ),
          true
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
    { excelReportFetchBlob: true }
  );
});

test('Playwright IMS Excel flow imports GST grouped-header workbook with bad sheet dimensions', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          returnPeriods: ['042026'],
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 2);
        assert.equal(result.rows[0].invoiceNumber, 'INV-GROUP-001');
        assert.equal(result.rows[0].returnPeriod, '042026');
        assert.equal(result.rows[0].supplierFilingPeriod, '042026');
        assert.equal(result.rows[0].imsStatus, 'NO_ACTION');
        assert.equal(result.rows[0].documentType, 'B2B');
        assert.equal(result.rows[0].igst, 180);
        assert.equal(result.rows[1].invoiceNumber, 'INV-GROUP-002');
        assert.equal(result.rows[1].imsStatus, 'PENDING');
      } finally {
        if (typeof previousBaseUrl === 'string') process.env.GST_PORTAL_BASE_URL = previousBaseUrl;
        else delete process.env.GST_PORTAL_BASE_URL;
        if (typeof previousReturnsBaseUrl === 'string') process.env.GST_RETURNS_BASE_URL = previousReturnsBaseUrl;
        else delete process.env.GST_RETURNS_BASE_URL;
        if (typeof previousApiFirst === 'string') process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST = previousApiFirst;
        else delete process.env.GST_PORTAL_PLAYWRIGHT_API_CONTEXT_FIRST;
      }
    },
    { excelReportGroupedHeadersBadRef: true }
  );
});

test('Playwright IMS Excel flow prefers ready report link over generation button', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.downloadSource, 'online_excel_report');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some((row) => {
            if (row.event !== 'ims_excel_report_download_clicked') return false;
            const selected = Array.isArray(row.candidates) ? row.candidates[0] : null;
            return String(row.text || '').includes('Download IMS Report') && selected?.id === 'downloadReport';
          }),
          true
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
    { excelReportReadyAfterGenerateButton: true }
  );
});

test('Playwright IMS Excel flow prefers click-here ready file over IMS generation button', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.downloadSource, 'online_excel_report');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some((row) => {
            if (row.event !== 'ims_excel_report_download_clicked') return false;
            const selected = Array.isArray(row.candidates) ? row.candidates[0] : null;
            return String(row.text || '').includes('Click here to download file 1') && selected?.id === 'downloadFile1';
          }),
          true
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
    { excelReportReadyClickHereFile: true }
  );
});

test('Playwright IMS Excel flow clicks plain ready-file text over IMS generation button', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.downloadSource, 'online_excel_report');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some((row) => {
            if (row.event !== 'ims_excel_report_download_clicked') return false;
            const selected = Array.isArray(row.candidates) ? row.candidates[0] : null;
            return String(row.text || '').includes('Click here to download file 1') && selected?.id === 'downloadFile1';
          }),
          true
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
    { excelReportReadyClickHereFilePlainText: true }
  );
});

test('Playwright IMS Excel flow clicks ready file revealed after IMS generation button', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.downloadSource, 'online_excel_report');
        const logs = getRecentImsPortalLogs({ limit: 120 });
        assert.equal(
          logs.some((row) => row.event === 'ims_excel_ready_file_after_generation_found' && String(row.text || '').includes('Click here to download file 1')),
          true
        );
        assert.equal(
          logs.some((row) => {
            if (row.event !== 'ims_excel_report_download_clicked') return false;
            const selected = Array.isArray(row.candidates) ? row.candidates[0] : null;
            return String(row.text || '').includes('Click here to download file 1') && selected?.id === 'downloadFile1';
          }),
          true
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
    { excelReportReadyClickHereAfterGenerate: true }
  );
});

test('Playwright IMS Excel flow ignores unrelated GST download links', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.downloadSource, 'online_excel_report');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some((row) => {
            if (row.event !== 'ims_excel_report_download_clicked') return false;
            return String(row.text || '').includes('Download IMS Report') && !String(row.text || '').includes('GST ARA 01');
          }),
          true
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
    { excelReportWithUnrelatedDownload: true }
  );
});

test('Playwright IMS Excel flow selects requested return period before downloading report', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          returnPeriods: ['042026'],
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(result.rows[0].returnPeriod, '042026');
        assert.equal(result.downloadSource, 'online_excel_report');
        assert.equal(
          getRecentImsPortalLogs({ limit: 120 }).some(
            (row) =>
              row.event === 'ims_excel_period_select_result' &&
              row.returnPeriod === '042026' &&
              row.period?.selected === true
          ),
          true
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
    { excelReportRequiresPeriodSelection: true }
  );
});

test('Playwright IMS Excel flow dismisses GST information popup before opening IMS', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-XLSX-001');
        assert.equal(
          getRecentImsPortalLogs({ limit: 120 }).some(
            (row) => row.event === 'ims_gst_information_popup_dismissed' && String(row.button || '').toUpperCase() === 'OK'
          ),
          true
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
    { servicesInfoPopup: true }
  );
});

test('Playwright IMS Excel flow treats no immediate report response as generation pending', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
        await assert.rejects(
          () =>
            fetchPortalImsRowsViaPlaywright({
              captchaToken: captcha.token,
              captchaValue: '111111',
              gstin: '29AAJCB6740L1Z6',
              username: 'demo-user',
              password: 'demo-pass',
              returnPeriods: ['112025'],
              options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
            }),
          (error) => {
            assert.equal(error.code, 'IMS_REPORT_GENERATION_PENDING');
            assert.equal(error.portalDetails?.portalFileType, 'excel');
            return true;
          }
        );
        assert.equal(
          getRecentImsPortalLogs({ limit: 80 }).some((row) => row.event === 'ims_excel_report_generation_assumed_pending'),
          true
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
    { excelReportPending: true, rejectImsApi: true }
  );
});

test('Playwright IMS Excel flow does not probe API when report generation is pending', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
        await assert.rejects(
          () =>
            fetchPortalImsRowsViaPlaywright({
              captchaToken: captcha.token,
              captchaValue: '111111',
              gstin: '29AAJCB6740L1Z6',
              username: 'demo-user',
              password: 'demo-pass',
              returnPeriods: ['112025'],
              options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
            }),
          (error) => {
            assert.equal(error.code, 'IMS_REPORT_GENERATION_PENDING');
            return true;
          }
        );
        assert.equal(
          getRecentImsPortalLogs({ limit: 120 }).some((row) => row.event === 'ims_browser_api_fallback_from_excel'),
          false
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
    { excelReportPending: true }
  );
});

test('Playwright IMS Excel flow returns generation pending without empty API fallback', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
        await assert.rejects(
          () =>
            fetchPortalImsRowsViaPlaywright({
              captchaToken: captcha.token,
              captchaValue: '111111',
              gstin: '29AAJCB6740L1Z6',
              username: 'demo-user',
              password: 'demo-pass',
              returnPeriods: ['112025'],
              options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false, portalFileType: 'excel' },
            }),
          (error) => {
            assert.equal(error.code, 'IMS_REPORT_GENERATION_PENDING');
            return true;
          }
        );
        assert.equal(
          getRecentImsPortalLogs({ limit: 140 }).some((row) => row.event === 'ims_browser_api_fallback_empty_pending'),
          false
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
    { excelReportPending: true, emptyImsApi: true }
  );
});

test('Playwright IMS browser flow falls back to API when offline file host rejects ZIP', async () => {
  await withMockPortal(
    async ({ baseUrl }) => {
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
          options: { timeoutMs: 15000, maxAttempts: 1, preferApiContext: false },
        });

        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].invoiceNumber, 'INV-001');
        assert.equal(result.basePath, '/returns/auth/api/ims');
        assert.equal(result.downloadSource, 'browser_api_fallback');
        assert.equal(
          getRecentImsPortalLogs({ limit: 100 }).some((row) => row.event === 'ims_browser_api_fallback_ok' && row.rows === 1),
          true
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
    { rejectOfflineDownload: true }
  );
});
