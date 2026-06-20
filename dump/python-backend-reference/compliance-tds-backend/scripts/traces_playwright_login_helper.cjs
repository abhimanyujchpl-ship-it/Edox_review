const fs = require("fs");
const path = require("path");

function nowIso() {
  return new Date().toISOString();
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJson(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

const SESSION_ID = process.env.EDOX_TRACES_SESSION_ID || "";
const STATUS_FILE = process.env.EDOX_TRACES_STATUS_FILE || "";
const COMMAND_FILE = process.env.EDOX_TRACES_COMMAND_FILE || "";
const USER_ID = process.env.EDOX_TRACES_USER_ID || "";
const PASSWORD = process.env.EDOX_TRACES_PASSWORD || "";
const TRACES_URL = process.env.EDOX_TRACES_URL || "https://traces.tdscpc.gov.in/auth/login/loginScreen";
const PLAYWRIGHT_MODULE_PATH = process.env.EDOX_PLAYWRIGHT_MODULE_PATH || "";
const INPUT_TIMEOUT_MS = Number(process.env.EDOX_TRACES_INPUT_TIMEOUT_MS || 2500);
const VERIFY_TIMEOUT_MS = Number(process.env.EDOX_TRACES_VERIFY_TIMEOUT_MS || 20000);
const POST_FILL_SETTLE_MS = Number(process.env.EDOX_TRACES_POST_FILL_SETTLE_MS || 300);

let status = {
  session_id: SESSION_ID,
  state: "created",
  message: "Session created.",
  current_url: "",
  started_at: nowIso(),
  updated_at: nowIso(),
};

function setStatus(patch) {
  status = {
    ...status,
    ...patch,
    updated_at: nowIso(),
  };
  if (STATUS_FILE) writeJson(STATUS_FILE, status);
}

function loadPlaywright() {
  if (PLAYWRIGHT_MODULE_PATH) {
    try {
      return require(PLAYWRIGHT_MODULE_PATH);
    } catch {
      // fall back to default resolution below
    }
  }
  return require("playwright");
}

async function tryClickDeductorTab(page) {
  const selectors = [
    "button:has-text('Deductor')",
    "[role='tab']:has-text('Deductor')",
    "text=Deductor",
  ];
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: "visible", timeout: INPUT_TIMEOUT_MS });
      await loc.click({ timeout: INPUT_TIMEOUT_MS });
      return true;
    } catch {
      // try next selector
    }
  }
  return false;
}

async function collectInputSnapshot(page) {
  try {
    const rows = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll("input, textarea, [contenteditable='true']"));
      return nodes.map((el, index) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const isVisible =
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden";
        const value = "value" in el ? String(el.value || "") : String(el.textContent || "");
        return {
          index,
          tag: String(el.tagName || "").toLowerCase(),
          type: String(el.getAttribute("type") || "").toLowerCase(),
          placeholder: String(el.getAttribute("placeholder") || ""),
          ariaLabel: String(el.getAttribute("aria-label") || ""),
          name: String(el.getAttribute("name") || ""),
          id: String(el.getAttribute("id") || ""),
          visible: isVisible,
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          valueLength: value.length,
          readOnly: !!el.readOnly,
          disabled: !!el.disabled,
        };
      });
    });
    return Array.isArray(rows) ? rows.slice(0, 30) : [];
  } catch {
    return [];
  }
}

async function fillByLocator(page, locator, value, source) {
  try {
    await locator.waitFor({ state: "visible", timeout: INPUT_TIMEOUT_MS });
    await locator.click({ timeout: INPUT_TIMEOUT_MS, force: true });
    await locator.fill("", { timeout: INPUT_TIMEOUT_MS, force: true });
    await locator.fill(value, { timeout: INPUT_TIMEOUT_MS, force: true });
    await locator.press("ControlOrMeta+a", { timeout: INPUT_TIMEOUT_MS }).catch(() => {});
    await locator.type(value, { delay: 25, timeout: INPUT_TIMEOUT_MS }).catch(() => {});
    await locator.blur({ timeout: INPUT_TIMEOUT_MS }).catch(() => {});
    await locator.click({ timeout: INPUT_TIMEOUT_MS, force: true }).catch(() => {});
    await page.waitForTimeout(POST_FILL_SETTLE_MS);
    const finalValue = await locator.inputValue().catch(() => "");
    return {
      source,
      ok: String(finalValue || "").length > 0,
      valueLength: String(finalValue || "").length,
    };
  } catch {
    return null;
  }
}

async function fillBySelector(page, selectors, value) {
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first();
      const filled = await fillByLocator(page, loc, value, selector);
      if (filled && filled.ok) {
        return filled;
      }
    } catch {
      // try next selector
    }
  }
  return null;
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function isExpectedEditorFocused(page, expectPassword) {
  try {
    const kind = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return "none";
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const type = String(el.getAttribute("type") || el.type || "").toLowerCase();
        return type === "password" ? "password" : "editable";
      }
      if (el instanceof HTMLElement && el.isContentEditable) return "editable";
      return "other";
    });
    const normalized = String(kind || "").toLowerCase();
    if (expectPassword) return normalized === "password" || normalized === "editable";
    return normalized === "editable" || normalized === "password";
  } catch {
    return false;
  }
}

async function keyboardTypeIntoFocusedEditor(page, value, expectPassword) {
  if (!(await isExpectedEditorFocused(page, expectPassword))) return null;
  try {
    await page.keyboard.press("ControlOrMeta+A").catch(() => {});
    await page.keyboard.press("Backspace").catch(() => {});
    if (value) {
      await page.keyboard.type(value, { delay: 22 });
    }
    await page.waitForTimeout(POST_FILL_SETTLE_MS);
    const valueLength = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return 0;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        return String(el.value || "").length;
      }
      if (el instanceof HTMLElement && el.isContentEditable) {
        return String(el.textContent || "").length;
      }
      return 0;
    });
    return {
      source: "keyboard-active-editor",
      ok: Number(valueLength || 0) > 0 || String(value || "").length === 0,
      valueLength: Number(valueLength || 0),
    };
  } catch {
    return null;
  }
}

async function collectLabelProximityPoints(page, hints) {
  const points = [];
  const seen = new Set();
  const addPoint = (x, y) => {
    const px = Math.max(2, Number(x || 0));
    const py = Math.max(2, Number(y || 0));
    const key = `${Math.round(px)}:${Math.round(py)}`;
    if (seen.has(key)) return;
    seen.add(key);
    points.push([px, py]);
  };

  for (const rawHint of hints) {
    const hint = String(rawHint || "").trim();
    if (!hint) continue;
    const phrasePattern = new RegExp(escapeRegex(hint), "i");
    const tokens = hint.toLowerCase().split(/[^a-z0-9]+/g).filter((token) => token.length >= 3);
    const locators = [
      page.getByText(phrasePattern),
      page.locator(`flt-semantics[aria-label*='${hint}' i]`),
      page.locator(`flt-semantics-placeholder[aria-label*='${hint}' i]`),
    ];
    for (const token of tokens) {
      locators.push(
        page.getByText(new RegExp(escapeRegex(token), "i")),
        page.locator(`[aria-label*='${token}' i]`),
        page.locator(`[title*='${token}' i]`),
        page.locator(`flt-semantics[aria-label*='${token}' i]`),
        page.locator(`flt-semantics-placeholder[aria-label*='${token}' i]`),
      );
    }

    for (const locator of locators) {
      let count = 0;
      try {
        count = await locator.count();
      } catch {
        count = 0;
      }
      if (count < 1) continue;

      for (let i = 0; i < Math.min(count, 4); i += 1) {
        const probe = locator.nth(i);
        let visible = false;
        try {
          visible = await probe.isVisible();
        } catch {
          visible = false;
        }
        if (!visible) continue;
        let box = null;
        try {
          box = await probe.boundingBox();
        } catch {
          box = null;
        }
        if (!box) continue;
        const x = Number(box.x || 0);
        const y = Number(box.y || 0);
        const w = Math.max(1, Number(box.width || 0));
        const h = Math.max(1, Number(box.height || 0));
        addPoint(x + w * 0.5, y + h * 0.5);
        addPoint(x + w + Math.min(Math.max(w * 0.6, 48), 160), y + h * 0.5);
        addPoint(x + w + Math.min(Math.max(w * 0.6, 48), 160), y + h + 16);
        addPoint(x + w * 0.5, y + h + 18);
        if (points.length >= 24) return points;
      }
    }
  }
  return points;
}

async function clickNearVisibleLabelAndType(page, hints, value, expectPassword, sourceTag) {
  const points = await collectLabelProximityPoints(page, hints);
  for (const [x, y] of points) {
    try {
      await page.mouse.click(x, y, { delay: 20 });
    } catch {
      continue;
    }
    await page.waitForTimeout(140);
    const typed = await keyboardTypeIntoFocusedEditor(page, value, expectPassword);
    if (typed && typed.ok) {
      return {
        source: sourceTag,
        ok: true,
        valueLength: typed.valueLength,
      };
    }
  }
  return null;
}

async function fillCredentials(page) {
  await tryClickDeductorTab(page);
  await page.waitForTimeout(600);

  const beforeSnapshot = await collectInputSnapshot(page);

  const userSelector = await fillBySelector(
    page,
    [
      "input[placeholder*='TAN' i]",
      "input[placeholder*='User ID' i]",
      "input[aria-label*='TAN' i]",
      "input[aria-label*='User ID' i]",
      "input[name*='tan' i]",
      "input[id*='tan' i]",
      "input[aria-label*='user' i]",
      "input[name*='user' i]",
      "input[id*='user' i]",
      "flt-semantics input[type='text']",
      "flutter-view input[type='text']",
      "input.flt-text-editing.transparentTextEditing",
      "textarea.flt-text-editing.transparentTextEditing",
      "input[type='text']:visible",
      "input:not([type])",
    ],
    USER_ID,
  );

  const userFallback =
    userSelector
    || (await fillByLocator(page, page.getByPlaceholder("Enter TAN").first(), USER_ID, "getByPlaceholder(Enter TAN)"))
    || (await fillByLocator(page, page.getByLabel("Enter Your User ID").first(), USER_ID, "getByLabel(Enter Your User ID)"))
    || (await fillByLocator(page, page.getByLabel("User ID").first(), USER_ID, "getByLabel(User ID)"))
    || (await clickNearVisibleLabelAndType(page, ["user id", "userid", "tan", "deductor", "collector"], USER_ID, false, "label-proximity-user"));

  const passSelector = await fillBySelector(
    page,
    [
      "input.flt-text-editing.transparentTextEditing[type='password']",
      "textarea.flt-text-editing.transparentTextEditing[type='password']",
      "input[class*='flt-text-editing'][type='password']",
      "textarea[class*='flt-text-editing'][type='password']",
      "input[type='password']",
      "input[placeholder*='password' i]",
      "input[aria-label*='password' i]",
      "input[name*='password' i]",
      "input[id*='password' i]",
      "flt-semantics input[type='password']",
      "flutter-view input[type='password']",
    ],
    PASSWORD,
  );

  const passFallback =
    passSelector
    || (await fillByLocator(page, page.getByPlaceholder("Enter Password").first(), PASSWORD, "getByPlaceholder(Enter Password)"))
    || (await fillByLocator(page, page.getByLabel("Enter Your Password").first(), PASSWORD, "getByLabel(Enter Your Password)"))
    || (await fillByLocator(page, page.getByLabel("Password").first(), PASSWORD, "getByLabel(Password)"))
    || (await clickNearVisibleLabelAndType(page, ["password", "pass code", "passcode"], PASSWORD, true, "label-proximity-password"));

  const afterSnapshot = await collectInputSnapshot(page);
  const userResult = userFallback || null;
  const passResult = passFallback || null;
  return {
    user: userResult,
    password: passResult,
    userFilled: !!(userResult && userResult.ok),
    passwordFilled: !!(passResult && passResult.ok),
    beforeSnapshot,
    afterSnapshot,
  };
}

async function trySubmitLogin(page) {
  const selectors = [
    "button:has-text('Login')",
    "input[type='submit'][value*='Login' i]",
    "[role='button']:has-text('Login')",
  ];
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: "visible", timeout: INPUT_TIMEOUT_MS });
      await loc.click({ timeout: INPUT_TIMEOUT_MS });
      return true;
    } catch {
      // try next
    }
  }
  return false;
}

async function readBodyText(page) {
  try {
    return (await page.locator("body").innerText({ timeout: 2000 })).toLowerCase();
  } catch {
    return "";
  }
}

async function assessAuthenticationState(page) {
  const url = (page.url() || "").toLowerCase();
  const title = ((await page.title().catch(() => "")) || "").toLowerCase();
  const body = await readBodyText(page);
  const combined = `${url}\n${title}\n${body}`;

  if (combined.includes("permission denied") || combined.includes("access denied") || combined.includes("forbidden")) {
    return { state: "permission_denied", message: "Portal denied access for this session." };
  }
  if (combined.includes("session expired") || combined.includes("page expiry") || combined.includes("timed out")) {
    return { state: "session_expired", message: "Session expired. Login again." };
  }
  const loginLike =
    url.includes("/login") ||
    url.includes("#/login") ||
    combined.includes("enter your user id") ||
    combined.includes("verification code") ||
    combined.includes("captcha");
  if (loginLike) {
    return { state: "still_on_login", message: "Still on login page. Ensure captcha/verification code and login are completed." };
  }
  return { state: "authenticated_session_ready", message: "Login appears complete. Session is ready for manual portal actions." };
}

async function readCommand() {
  const command = readJson(COMMAND_FILE, null);
  if (!command) return null;
  try {
    fs.unlinkSync(COMMAND_FILE);
  } catch {
    // ignore
  }
  return String(command.command || "").trim().toLowerCase();
}

async function commandLoop(page, browser) {
  while (true) {
    if (page.isClosed()) {
      setStatus({
        state: "closed_by_user",
        message: "Browser window was closed by user.",
      });
      break;
    }

    const command = await readCommand();
    if (command === "stop") {
      setStatus({ state: "stopping", message: "Stop command received. Closing session." });
      await browser.close();
      setStatus({ state: "stopped", message: "Session stopped." });
      break;
    }

    if (command === "continue") {
      setStatus({ state: "verifying", message: "Continue command received. Verifying login state." });
      await trySubmitLogin(page);
      await page.waitForTimeout(1500);
      const startedAt = Date.now();
      let assessed = await assessAuthenticationState(page);
      while (
        assessed.state === "still_on_login" &&
        Date.now() - startedAt < VERIFY_TIMEOUT_MS
      ) {
        await page.waitForTimeout(1000);
        assessed = await assessAuthenticationState(page);
      }
      setStatus({
        state: assessed.state,
        message: assessed.message,
        current_url: page.url() || "",
      });
    }

    await wait(800);
  }
}

async function main() {
  if (!SESSION_ID || !STATUS_FILE || !COMMAND_FILE) {
    throw new Error("Missing required session environment variables.");
  }
  if (!USER_ID || !PASSWORD) {
    throw new Error("User ID and password are required.");
  }

  setStatus({ state: "starting", message: "Launching Playwright browser." });
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    setStatus({ state: "navigating", message: "Opening TRACES login page." });
    await page.goto(TRACES_URL, { waitUntil: "domcontentloaded", timeout: 90000 });
    const filled = await fillCredentials(page);
    const canProceed = filled.userFilled && filled.passwordFilled;
    setStatus({
      state: canProceed ? "awaiting_manual_auth" : "input_fill_incomplete",
      message: canProceed
        ? "Credentials filled. Complete captcha/verification code and click Login on portal, then click Continue in EDOX."
        : "Could not reliably fill both User ID and Password. Use manual fallback copy and fill on TRACES window.",
      current_url: page.url() || "",
      filled_result: filled,
    });
    await commandLoop(page, browser);
  } catch (error) {
    setStatus({
      state: "failed",
      message: error instanceof Error ? error.message : "Playwright helper failed.",
      current_url: page.url() || "",
    });
    try {
      await browser.close();
    } catch {
      // ignore close errors
    }
  }
}

main().catch((error) => {
  setStatus({
    state: "failed",
    message: error instanceof Error ? error.message : "Unexpected helper failure.",
  });
  process.exitCode = 1;
});
