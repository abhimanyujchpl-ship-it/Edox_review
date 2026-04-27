import fs from "fs";
import path from "path";

type PlaywrightBaseArgs = {
  loginUrl: string;
  userId: string;
  password: string;
  financialYear: string;
  headless: boolean;
  timeoutMs: number;
};

type PlaywrightDownloadArgs = PlaywrightBaseArgs;

type PaymentHistoryDownloadArgs = PlaywrightBaseArgs & {
  cin?: string | null;
  bankReferenceNumber?: string | null;
};

export type PortalPaymentHistoryRow = {
  cin: string | null;
  bankReferenceNumber: string | null;
  assessmentYear: string | null;
  paymentType: string | null;
  amountText: string | null;
  amount: number | null;
  paymentDateTimeText: string | null;
  paymentDateTimeIso: string | null;
  actionAvailable: boolean;
  rowKey: string;
};

type DownloadedPortalFile = {
  buffer: Buffer;
  filename: string;
  mimeType: string | null;
};

function logInfo(message: string, meta?: Record<string, unknown>) {
  // eslint-disable-next-line no-console
  console.log(`[challan-playwright] ${message}`, meta ?? {});
}

function logError(message: string, meta?: Record<string, unknown>) {
  // eslint-disable-next-line no-console
  console.error(`[challan-playwright] ${message}`, meta ?? {});
}

function normalizeText(value: string | null | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeAmount(value: string | null | undefined): number | null {
  const cleaned = (value ?? "").replace(/[^0-9.\-]/g, "").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parsePortalDateTime(text: string | null | undefined): string | null {
  const normalized = normalizeText(text);
  if (!normalized) return null;

  const monthMap: Record<string, number> = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11
  };

  const match = normalized.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = monthMap[match[2].toLowerCase()];
  const year = Number(match[3]);
  const hours = Number(match[4] ?? "0");
  const minutes = Number(match[5] ?? "0");
  const seconds = Number(match[6] ?? "0");

  if (!Number.isInteger(month)) return null;

  const parsed = new Date(year, month, day, hours, minutes, seconds);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function buildRowKey(row: {
  cin: string | null;
  bankReferenceNumber: string | null;
  assessmentYear: string | null;
  paymentType: string | null;
  amountText: string | null;
  paymentDateTimeText: string | null;
}) {
  return [
    normalizeText(row.cin),
    normalizeText(row.bankReferenceNumber),
    normalizeText(row.assessmentYear),
    normalizeText(row.paymentType),
    normalizeText(row.amountText),
    normalizeText(row.paymentDateTimeText)
  ]
    .join("|")
    .toUpperCase();
}

async function clickFirstAvailable(page: any, selectors: string[], timeoutMs: number) {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count();
    if (!count) continue;
    const first = locator.first();
    if (!(await first.isVisible().catch(() => false))) continue;
    await first.click({ timeout: timeoutMs });
    return true;
  }
  return false;
}

async function clickAnyWithFallback(page: any, selectors: string[], timeoutMs: number) {
  await ensureNoDualLoginBlock(page, Math.min(timeoutMs, 4000)).catch(() => undefined);
  if (await clickFirstAvailable(page, selectors, timeoutMs)) return true;
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count();
    if (!count) continue;
    const first = locator.first();
    try {
      await first.click({ timeout: Math.min(timeoutMs, 4000), force: true });
      return true;
    } catch {
      // Try next selector
    }
  }
  return false;
}

async function waitForPortalToSettle(page: any, waitMs = 1200) {
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(waitMs);
}

async function waitForAnyVisible(page: any, selectors: string[], timeoutMs: number) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await handleDualLoginPopup(page, 1200).catch(() => false);
    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      if (await locator.isVisible().catch(() => false)) return locator;
    }
    await page.waitForTimeout(250);
  }
  return null;
}

async function fillFirstVisible(page: any, selectors: string[], value: string, timeoutMs: number) {
  const locator = await waitForAnyVisible(page, selectors, timeoutMs);
  if (!locator) return false;
  await locator.fill(value);
  return true;
}

async function openEPayTax(page: any, timeoutMs: number) {
  const directEPay = await clickAnyWithFallback(
    page,
    [
      "mat-list-item:has-text('e-Pay Tax')",
      "a:has-text('e-Pay Tax')",
      "button:has-text('e-Pay Tax')"
    ],
    timeoutMs
  );
  if (directEPay) return;

  await clickAnyWithFallback(page, ["#menuIcons1", "mat-icon[aria-label='Toggle navigation']"], timeoutMs);
  await page.waitForTimeout(400);

  const hasMenuIcon = await page.locator("#menuIcons1").count();
  if (hasMenuIcon) {
    await page.evaluate(() => {
      const el = (globalThis as any).document?.querySelector?.("#menuIcons1") as { click?: () => void } | null;
      if (el?.click) el.click();
    });
    await page.waitForTimeout(300);
  }

  await clickAnyWithFallback(
    page,
    [
      "mat-list-item:has-text('e-File')",
      "a:has-text('e-File')"
    ],
    timeoutMs
  );
  await clickAnyWithFallback(
    page,
    [
      "mat-list-item:has-text('e-Pay Tax')",
      "a:has-text('e-Pay Tax')",
      "button:has-text('e-Pay Tax')"
    ],
    timeoutMs
  );
}

async function handleDualLoginPopup(page: any, timeoutMs: number) {
  const maxWindowMs = Math.max(250, Math.min(timeoutMs, 2200));
  const deadline = Date.now() + maxWindowMs;

  for (let attempt = 1; Date.now() < deadline && attempt <= 4; attempt += 1) {
    const dualLoginDialog = page
      .locator(".cdk-overlay-pane mat-dialog-container, mat-dialog-container, .mat-mdc-dialog-container")
      .filter({ hasText: /Dual Login Detected/i })
      .first();

    const dialogVisible = await dualLoginDialog.isVisible().catch(() => false);
    if (!dialogVisible) {
      if (attempt === 1) return false;
      await page.waitForTimeout(110);
      continue;
    }

    const roleButton = dualLoginDialog.getByRole("button", { name: /^\s*Login Here\s*$/i }).first();
    const localButton = dualLoginDialog.locator("button:has-text('Login Here'), .mdc-button:has-text('Login Here')").first();
    const globalButton = page.getByRole("button", { name: /^\s*Login Here\s*$/i }).first();

    let clicked = false;
    for (const candidate of [roleButton, localButton, globalButton]) {
      if (!(await candidate.isVisible().catch(() => false))) continue;
      try {
        await candidate.click({ timeout: 900 });
        clicked = true;
        break;
      } catch {
        try {
          await candidate.click({ timeout: 900, force: true });
          clicked = true;
          break;
        } catch {
          // Try next selector.
        }
      }
    }

    if (!clicked) {
      clicked = await page
        .evaluate(() => {
          const doc = (globalThis as any).document as any;
          if (!doc?.querySelectorAll) return false;
          const overlays = Array.from(doc.querySelectorAll(".cdk-overlay-pane, mat-dialog-container, .mat-mdc-dialog-container")) as any[];
          const dual = overlays.find((el: any) => /dual login detected/i.test(String(el?.textContent || "")));
          if (!dual) return false;
          const button = Array.from(dual.querySelectorAll("button, .mdc-button")).find(
            (node: any) => String(node?.textContent || "").trim().toLowerCase() === "login here"
          ) as any;
          if (!button || typeof button.click !== "function") return false;
          button.click();
          return true;
        })
        .catch(() => false);
    }

    if (clicked) {
      logInfo("Handled dual-login popup by clicking 'Login Here'", { attempt });
      await dualLoginDialog.waitFor({ state: "hidden", timeout: 900 }).catch(() => undefined);
      await page.waitForTimeout(220);
      return true;
    }

    await page.waitForTimeout(110);
  }

  return false;
}

async function ensureNoDualLoginBlock(page: any, timeoutMs: number) {
  const maxAttempts = 6;
  for (let i = 0; i < maxAttempts; i += 1) {
    await handleDualLoginPopup(page, Math.min(timeoutMs, 2500)).catch(() => false);
    const stillVisible = await page
      .locator("mat-dialog-container, .mat-mdc-dialog-container")
      .filter({ hasText: /Dual Login Detected/i })
      .first()
      .isVisible()
      .catch(() => false);
    if (!stillVisible) return;
    await page.waitForTimeout(450);
  }
}

async function goToNextStandardTablePage(page: any, timeoutMs: number): Promise<boolean> {
  await ensureNoDualLoginBlock(page, Math.min(timeoutMs, 3000)).catch(() => undefined);
  const selectors = [
    "button[aria-label*='Next page' i]",
    "button[title*='Next page' i]",
    ".mat-mdc-paginator-navigation-next",
    ".mat-paginator-navigation-next",
    "button:has-text('Next')"
  ];
  for (const selector of selectors) {
    const button = page.locator(selector).first();
    const visible = await button.isVisible().catch(() => false);
    if (!visible) continue;
    const disabled = await button.isDisabled().catch(() => false);
    if (disabled) continue;
    const ariaDisabled = await button.getAttribute("aria-disabled").catch(() => null);
    if ((ariaDisabled || "").toLowerCase() === "true") continue;
    const cls = (await button.getAttribute("class").catch(() => "")) || "";
    if (/disabled/i.test(cls)) continue;
    await button.click({ timeout: Math.min(timeoutMs, 6000) }).catch(async () => {
      await button.click({ timeout: Math.min(timeoutMs, 3000), force: true });
    });
    await page.waitForTimeout(850);
    await ensureNoDualLoginBlock(page, Math.min(timeoutMs, 3000)).catch(() => undefined);
    return true;
  }
  return false;
}

async function hasPostLoginContext(page: any) {
  const hasMenuIcon = (await page.locator("#menuIcons1").count().catch(() => 0)) > 0;
  const hasEPayNav = (await page.locator("mat-list-item:has-text('e-Pay Tax'), a:has-text('e-Pay Tax')").count().catch(() => 0)) > 0;
  const hasDashboardContinue = (await page.locator("div.float-right button:has-text('Continue')").count().catch(() => 0)) > 0;
  const url = page.url() || "";
  const dashboardUrl = /dashboard|e-pay-tax/i.test(url);
  return hasMenuIcon || hasEPayNav || hasDashboardContinue || dashboardUrl;
}

async function saveDebugScreenshot(page: any, filePrefix: string) {
  const debugDir = path.resolve("uploads", "portal-debug");
  await fs.promises.mkdir(debugDir, { recursive: true });
  const filePath = path.join(debugDir, `${filePrefix}_${Date.now()}.png`);
  await page.screenshot({ path: filePath, fullPage: true }).catch(() => undefined);
  return filePath;
}

async function loginToPortal(page: any, args: PlaywrightBaseArgs) {
  logInfo("Opening portal login page");
  await page.goto(args.loginUrl, { waitUntil: "domcontentloaded" });
  await waitForPortalToSettle(page, 1400);
  await ensureNoDualLoginBlock(page, args.timeoutMs);

  const denied = await page
    .locator("text=/Permission Denied/i")
    .first()
    .isVisible()
    .catch(() => false);
  if (denied) {
    throw new Error(
      "Income Tax portal returned 'Permission Denied'. This is a portal-side block (IP/session/security), not a credentials validation error."
    );
  }

  const userIdSelectors = [
    "#panAdhaarUserId",
    "input[formcontrolname='userId']",
    "input[placeholder*='User ID' i]",
    "input[aria-label*='User ID' i]",
    "input[name='userId']",
    "input[type='text']"
  ];
  const usernameContinueSelectors = [
    "button:has-text('Continue')",
    "div.col-md-12 button:has-text('Continue')",
    "button:has-text('Proceed')",
    "button:has-text('Login')"
  ];
  const passwordSelectors = [
    "#loginPasswordField",
    "input[formcontrolname='password']",
    "input[name='password']",
    "input[autocomplete='current-password']",
    "input[placeholder*='Password' i]",
    "input[type='password']"
  ];

  const filledUserId = await fillFirstVisible(page, userIdSelectors, args.userId, args.timeoutMs);
  if (!filledUserId) throw new Error("Could not locate portal user id field.");
  await ensureNoDualLoginBlock(page, args.timeoutMs);

  let passwordField = await waitForAnyVisible(page, passwordSelectors, 2500);
  if (!passwordField) {
    await clickAnyWithFallback(page, usernameContinueSelectors, args.timeoutMs);
    await page.waitForTimeout(700);
    await page.keyboard.press("Enter").catch(() => undefined);
    await page.waitForTimeout(500);
    passwordField = await waitForAnyVisible(page, passwordSelectors, Math.min(args.timeoutMs, 15000));
  }
  await ensureNoDualLoginBlock(page, args.timeoutMs);

  if (!passwordField) {
    throw new Error("Username was entered but password screen did not appear.");
  }

  const secureCheckboxSelectors = [
    "#passwordCheckBox-input",
    "input[id*='passwordCheckBox'][type='checkbox']",
    "mat-checkbox input[type='checkbox']"
  ];
  for (const selector of secureCheckboxSelectors) {
    const checkbox = page.locator(selector).first();
    if (!(await checkbox.isVisible().catch(() => false))) continue;
    const isChecked = await checkbox.isChecked().catch(() => false);
    if (!isChecked) {
      await checkbox.check({ force: true }).catch(async () => {
        await checkbox.click({ force: true }).catch(() => undefined);
      });
    }
    break;
  }
  await passwordField.fill(args.password);

  const loginContinueSelectors = [
    "button:has-text('Login')",
    "button:has-text('Continue')",
    "div button:has-text('Continue')",
    "button:has-text('Proceed')"
  ];
  let didEnterPostLogin = false;
  for (let attempt = 1; attempt <= 4; attempt++) {
    await ensureNoDualLoginBlock(page, args.timeoutMs);
    await clickAnyWithFallback(page, loginContinueSelectors, args.timeoutMs);
    await waitForPortalToSettle(page, 1500);
    await ensureNoDualLoginBlock(page, args.timeoutMs);

    if (await hasPostLoginContext(page)) {
      didEnterPostLogin = true;
      break;
    }

    const requestNotAuth = await page.locator("text=/Request is not authenticated/i").first().isVisible().catch(() => false);
    if (requestNotAuth) {
      logInfo("Login showed 'Request is not authenticated'; retrying continue", { attempt });
    }

    await passwordField.press("Enter").catch(() => undefined);
    await page.waitForTimeout(400);
    await ensureNoDualLoginBlock(page, args.timeoutMs);

    if (await hasPostLoginContext(page)) {
      didEnterPostLogin = true;
      break;
    }
  }

  if (!didEnterPostLogin) {
    throw new Error("Login did not transition to post-authentication context.");
  }
}

async function gotoPaymentHistory(page: any, args: PlaywrightBaseArgs) {
  await openEPayTax(page, args.timeoutMs);
  await ensureNoDualLoginBlock(page, args.timeoutMs);

  const didContinueToEPay = await clickAnyWithFallback(
    page,
    [
      "div.float-right button:has-text('Continue')",
      "button:has-text('Continue')"
    ],
    args.timeoutMs
  );
  if (!didContinueToEPay) {
    throw new Error("Could not reach e-Pay Tax dashboard continue step.");
  }

  // Explicit path: Income-tax Act, 1961 -> Payment History
  await ensureNoDualLoginBlock(page, args.timeoutMs);
  await clickAnyWithFallback(
    page,
    [
      "button:has-text('Income-tax Act, 1961')",
      "a:has-text('Income-tax Act, 1961')",
      "span:has-text('Income-tax Act, 1961')",
      "div:has-text('Income-tax Act, 1961')"
    ],
    Math.min(args.timeoutMs, 12000)
  );
  await waitForPortalToSettle(page, 900);

  const openedPaymentHistory = await clickFirstAvailable(
    page,
    [
      "#mat-tab-group-0-label-2",
      "button[role='tab']:has-text('Payment History')",
      "span:has-text('Payment History')",
      "button:has-text('Payment History')",
      "a:has-text('Payment History')"
    ],
    args.timeoutMs
  );
  if (!openedPaymentHistory) {
    throw new Error("Could not open Payment History tab in e-Pay Tax.");
  }

  const historyFySelect = page.locator("mat-select:has-text('Financial Year'), mat-select[aria-label*='Financial Year'], #mat-select-value-8");
  if (await historyFySelect.first().isVisible().catch(() => false)) {
    await historyFySelect.first().click();
    await clickFirstAvailable(
      page,
      [
        `mat-option:has-text('${args.financialYear}')`,
        `span:has-text('${args.financialYear}')`
      ],
      args.timeoutMs
    );
  }

  await waitForAnyVisible(
    page,
    ["ag-grid-angular .ag-body-viewport", "table tbody tr", "table"],
    Math.min(args.timeoutMs, 15000)
  );
  await waitForPortalToSettle(page, 900);
}

async function extractVisiblePaymentHistoryRows(page: any) {
  const rows = await page.$$eval("ag-grid-angular .ag-center-cols-container .ag-row", (nodes: any[]) => {
    return nodes
      .map((row: any) => {
        const cellTexts = Array.from(row.querySelectorAll(".ag-cell")).map((cell: any) => (cell.textContent || "").replace(/\s+/g, " ").trim());
        if (!cellTexts.length) return null;
        return {
          cin: cellTexts[0] || null,
          bankReferenceNumber: cellTexts[1] || null,
          assessmentYear: cellTexts[2] || null,
          paymentType: cellTexts[3] || null,
          amountText: cellTexts[4] || null,
          paymentDateTimeText: cellTexts[5] || null,
          actionAvailable: Boolean(cellTexts[6])
        };
      })
      .filter(Boolean) as Array<{
        cin: string | null;
        bankReferenceNumber: string | null;
        assessmentYear: string | null;
        paymentType: string | null;
        amountText: string | null;
        paymentDateTimeText: string | null;
        actionAvailable: boolean;
      }>;
  });

  return rows.map((row: any) => {
    const normalized = {
      cin: normalizeText(row.cin) || null,
      bankReferenceNumber: normalizeText(row.bankReferenceNumber) || null,
      assessmentYear: normalizeText(row.assessmentYear) || null,
      paymentType: normalizeText(row.paymentType) || null,
      amountText: normalizeText(row.amountText) || null,
      paymentDateTimeText: normalizeText(row.paymentDateTimeText) || null,
      actionAvailable: row.actionAvailable
    };
    const amount = normalizeAmount(normalized.amountText);
    const paymentDateTimeIso = parsePortalDateTime(normalized.paymentDateTimeText);
    const rowKey = buildRowKey(normalized);
    return {
      ...normalized,
      amount,
      paymentDateTimeIso,
      rowKey
    } satisfies PortalPaymentHistoryRow;
  });
}

async function extractStandardTablePaymentHistoryRows(page: any): Promise<PortalPaymentHistoryRow[]> {
  const rows = await page.$$eval("table tbody tr", (nodes: any[]) => {
    return nodes
      .map((row: any) => {
        const cellTexts = Array.from(row.querySelectorAll("td")).map((cell: any) => (cell.textContent || "").replace(/\s+/g, " ").trim());
        if (!cellTexts.length) return null;
        return {
          cin: cellTexts[0] || null,
          bankReferenceNumber: cellTexts[1] || null,
          assessmentYear: cellTexts[2] || null,
          paymentType: cellTexts[3] || null,
          amountText: cellTexts[4] || null,
          paymentDateTimeText: cellTexts[5] || null,
          actionAvailable: Boolean(cellTexts[6])
        };
      })
      .filter(Boolean) as Array<{
        cin: string | null;
        bankReferenceNumber: string | null;
        assessmentYear: string | null;
        paymentType: string | null;
        amountText: string | null;
        paymentDateTimeText: string | null;
        actionAvailable: boolean;
      }>;
  });

  return rows.map((row: any) => {
    const normalized = {
      cin: normalizeText(row.cin) || null,
      bankReferenceNumber: normalizeText(row.bankReferenceNumber) || null,
      assessmentYear: normalizeText(row.assessmentYear) || null,
      paymentType: normalizeText(row.paymentType) || null,
      amountText: normalizeText(row.amountText) || null,
      paymentDateTimeText: normalizeText(row.paymentDateTimeText) || null,
      actionAvailable: row.actionAvailable
    };
    const amount = normalizeAmount(normalized.amountText);
    const paymentDateTimeIso = parsePortalDateTime(normalized.paymentDateTimeText);
    const rowKey = buildRowKey(normalized);
    return {
      ...normalized,
      amount,
      paymentDateTimeIso,
      rowKey
    } satisfies PortalPaymentHistoryRow;
  });
}

async function collectPaymentHistoryRows(page: any, timeoutMs: number): Promise<PortalPaymentHistoryRow[]> {
  await ensureNoDualLoginBlock(page, Math.min(timeoutMs, 6000)).catch(() => undefined);
  const hasStandardTable = (await page.locator("table tbody tr").count().catch(() => 0)) > 0;
  if (hasStandardTable) {
    const dedup = new Map<string, PortalPaymentHistoryRow>();
    let stalePages = 0;
    for (let pageNo = 0; pageNo < 50; pageNo += 1) {
      const rows = await extractStandardTablePaymentHistoryRows(page).catch(() => []);
      const before = dedup.size;
      rows.forEach((row) => {
        if (!row.rowKey) return;
        if (!dedup.has(row.rowKey)) dedup.set(row.rowKey, row);
      });
      const after = dedup.size;
      stalePages = after === before ? stalePages + 1 : 0;
      const moved = await goToNextStandardTablePage(page, timeoutMs);
      if (!moved || stalePages >= 2) break;
    }
    return Array.from(dedup.values());
  }

  const startedAt = Date.now();
  const dedup = new Map<string, PortalPaymentHistoryRow>();

  const viewport = page.locator("ag-grid-angular .ag-body-viewport").first();
  if (!(await viewport.isVisible().catch(() => false))) {
    throw new Error("Payment History grid viewport is not visible.");
  }

  let stableLoops = 0;
  while (Date.now() - startedAt < timeoutMs && stableLoops < 4) {
    const rows = await extractVisiblePaymentHistoryRows(page);
    const before = dedup.size;
    rows.forEach((row: PortalPaymentHistoryRow) => {
      if (!row.rowKey) return;
      if (!dedup.has(row.rowKey)) dedup.set(row.rowKey, row);
    });

    const after = dedup.size;
    if (after === before) stableLoops += 1;
    else stableLoops = 0;

    const scrollState = await viewport
      .evaluate((el: any) => {
        const view = el as any;
        const prevTop = view.scrollTop;
        const step = Math.max(Math.round(view.clientHeight * 0.82), 180);
        view.scrollTop = Math.min(view.scrollTop + step, Math.max(view.scrollHeight - view.clientHeight, 0));
        return {
          prevTop,
          nextTop: view.scrollTop,
          maxTop: Math.max(view.scrollHeight - view.clientHeight, 0)
        };
      })
      .catch(() => null);

    if (!scrollState || scrollState.nextTop === scrollState.prevTop || scrollState.nextTop >= scrollState.maxTop) {
      stableLoops += 1;
    }

    await page.waitForTimeout(380);
  }

  return Array.from(dedup.values());
}

async function findPaymentRowAndDownload(page: any, args: { timeoutMs: number; cin?: string | null; bankReferenceNumber?: string | null }) {
  await ensureNoDualLoginBlock(page, Math.min(args.timeoutMs, 6000)).catch(() => undefined);
  const bankNeedle = normalizeText(args.bankReferenceNumber).toLowerCase();
  const cinNeedle = normalizeText(args.cin).toLowerCase();

  const tableRows = page.locator("table tbody tr");
  if ((await tableRows.count().catch(() => 0)) > 0) {
    for (let pageNo = 0; pageNo < 50; pageNo += 1) {
      const count = await tableRows.count();
      for (let index = 0; index < count; index += 1) {
        const row = tableRows.nth(index);
        const rowText = normalizeText(await row.innerText().catch(() => "")).toLowerCase();
        const matchedByBank = bankNeedle ? rowText.includes(bankNeedle) : false;
        const matchedByCin = cinNeedle ? rowText.includes(cinNeedle) : false;
        const matched = !bankNeedle && !cinNeedle ? index === 0 : matchedByBank || matchedByCin;
        if (!matched) continue;

        const actionButton = row.locator("button, [role='button']").last();
        await actionButton.click({ timeout: args.timeoutMs }).catch(async () => {
          await actionButton.click({ timeout: Math.min(args.timeoutMs, 5000), force: true });
        });
        await ensureNoDualLoginBlock(page, Math.min(args.timeoutMs, 6000)).catch(() => undefined);

        const clickedDownload = await clickAnyWithFallback(
          page,
          [
            "button:has-text('Download')",
            "span:has-text('Download')",
            "button:has-text('Challan')",
            "span:has-text('Challan')"
          ],
          args.timeoutMs
        );
        if (!clickedDownload) {
          throw new Error("Action menu opened but download option was not available.");
        }
        return true;
      }

      const moved = await goToNextStandardTablePage(page, args.timeoutMs);
      if (!moved) break;
    }
    return false;
  }

  const viewport = page.locator("ag-grid-angular .ag-body-viewport").first();
  await viewport.waitFor({ state: "visible", timeout: args.timeoutMs });

  await viewport.evaluate((el: any) => {
    (el as any).scrollTop = 0;
  }).catch(() => undefined);
  await page.waitForTimeout(450);

  for (let loop = 0; loop < 30; loop += 1) {
    const rows = page.locator("ag-grid-angular .ag-center-cols-container .ag-row");
    const count = await rows.count();

    for (let index = 0; index < count; index += 1) {
      const row = rows.nth(index);
      if (!(await row.isVisible().catch(() => false))) continue;

      const rowText = normalizeText(await row.innerText().catch(() => "")).toLowerCase();
      const matchedByBank = bankNeedle ? rowText.includes(bankNeedle) : false;
      const matchedByCin = cinNeedle ? rowText.includes(cinNeedle) : false;
      const matched = !bankNeedle && !cinNeedle ? index === 0 : matchedByBank || matchedByCin;
      if (!matched) continue;

      const actionButton = row.locator("app-e-pay-tax-actions button, button").last();
      await actionButton.click({ timeout: args.timeoutMs }).catch(async () => {
        await actionButton.click({ timeout: Math.min(args.timeoutMs, 5000), force: true });
      });
      await ensureNoDualLoginBlock(page, Math.min(args.timeoutMs, 6000)).catch(() => undefined);

      const clickedDownload = await clickAnyWithFallback(
        page,
        [
          "button:has-text('Download')",
          "span:has-text('Download')",
          "button:has-text('Challan')",
          "span:has-text('Challan')"
        ],
        args.timeoutMs
      );
      if (!clickedDownload) {
        throw new Error("Action menu opened but download option was not available.");
      }
      return true;
    }

    const scrollState = await viewport
      .evaluate((el: any) => {
        const view = el as any;
        const prevTop = view.scrollTop;
        const step = Math.max(Math.round(view.clientHeight * 0.82), 180);
        view.scrollTop = Math.min(view.scrollTop + step, Math.max(view.scrollHeight - view.clientHeight, 0));
        return {
          prevTop,
          nextTop: view.scrollTop,
          maxTop: Math.max(view.scrollHeight - view.clientHeight, 0)
        };
      })
      .catch(() => null);

    if (!scrollState || scrollState.nextTop === scrollState.prevTop || scrollState.nextTop >= scrollState.maxTop) {
      break;
    }

    await page.waitForTimeout(380);
  }

  return false;
}

async function withPortalPage<T>(args: PlaywrightBaseArgs, run: (page: any, context: any) => Promise<T>): Promise<T> {
  const playwright = await import("playwright");
  let browser: any;
  let context: any;
  try {
    browser = await playwright.chromium.launch({
      channel: "chrome",
      headless: args.headless,
      args: ["--disable-blink-features=AutomationControlled"]
    });
    context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1280, height: 900 },
      locale: "en-IN",
      timezoneId: "Asia/Kolkata",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    });
  } catch {
    browser = await playwright.chromium.launch({
      headless: args.headless
    });
    context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1280, height: 900 },
      locale: "en-IN",
      timezoneId: "Asia/Kolkata"
    });
  }

  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(args.timeoutMs);
  page.setDefaultNavigationTimeout(args.timeoutMs);

  try {
    return await run(page, context);
  } catch (error) {
    const screenshot = await saveDebugScreenshot(page, "portal_automation_error");
    logError("Portal automation failed", {
      financialYear: args.financialYear,
      screenshot
    });
    const message = error instanceof Error ? error.message : "Portal automation failed";
    throw new Error(`Playwright portal flow failed: ${message}`);
  } finally {
    await context.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

export async function fetchPortalPaymentHistoryViaPlaywright(args: PlaywrightBaseArgs): Promise<PortalPaymentHistoryRow[]> {
  return withPortalPage(args, async (page) => {
    await loginToPortal(page, args);
    await gotoPaymentHistory(page, args);
    const rows = await collectPaymentHistoryRows(page, Math.min(args.timeoutMs, 60000));
    logInfo("Payment history scraped", { rows: rows.length, financialYear: args.financialYear });
    return rows;
  });
}

export async function downloadPortalPaymentHistoryChallanViaPlaywright(args: PaymentHistoryDownloadArgs): Promise<DownloadedPortalFile> {
  return withPortalPage(args, async (page) => {
    await loginToPortal(page, args);
    await gotoPaymentHistory(page, args);

    const downloadPromise = page.waitForEvent("download", { timeout: args.timeoutMs });
    const clicked = await findPaymentRowAndDownload(page, {
      timeoutMs: args.timeoutMs,
      cin: args.cin,
      bankReferenceNumber: args.bankReferenceNumber
    });

    if (!clicked) {
      throw new Error("Could not find matching Payment History row to download challan.");
    }

    const download = await downloadPromise;
    const tempPath = await download.path();
    if (!tempPath) throw new Error("Portal download started but file path was unavailable.");

    const buffer = await fs.promises.readFile(tempPath);
    const suggested =
      download.suggestedFilename() ||
      `challan_${args.financialYear}_${Date.now()}.pdf`;
    const failureMessage = await download.failure();
    const mimeType = failureMessage ? null : "application/pdf";
    logInfo("Payment-history challan download completed", { filename: suggested, bytes: buffer.length });
    return { buffer, filename: suggested, mimeType };
  });
}

export async function downloadChallanFileViaPlaywright(args: PlaywrightDownloadArgs): Promise<DownloadedPortalFile> {
  return downloadPortalPaymentHistoryChallanViaPlaywright(args);
}
