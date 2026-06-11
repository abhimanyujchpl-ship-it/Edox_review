import { expect, test, type Page, type Route } from "@playwright/test";

type AuditRoute = {
  label: string;
  path: string;
};

const MODULES = [
  "admin",
  "external_connectors",
  "connectors",
  "compliance",
  "gst_portal",
  "tracker",
  "team",
  "debtors_followup",
  "finance_reporting",
  "books_closure",
  "books",
  "builder_to_portal",
  "builder-to-portal",
];

const ENTITIES: Record<string, string[]> = {
  admin: ["financial_years", "license_access"],
  external_connectors: ["traces", "income_tax", "gst"],
  compliance: ["tds", "26as", "gst_returns", "gst"],
  gst_portal: ["workspace", "clients", "returns", "payments", "downloads"],
  tracker: ["masters", "fixed_assets"],
  team: [
    "dashboard",
    "saved_views",
    "global_search",
    "projects",
    "tasks",
    "attachments",
    "task_calendar",
    "approvals",
    "clients",
    "client_checklist",
    "recurring_tasks",
    "chat",
    "activity_log",
    "notifications",
    "admin_analytics",
    "team_settings",
    "share_links",
  ],
  debtors_followup: [
    "dashboard",
    "debtors_master",
    "sales_rep_mapping",
    "data_upload",
    "followup_queue",
    "followup_execution",
    "aging_report",
    "calendar_view",
    "exclusion_rules",
    "manual_followups",
    "settings",
  ],
};

const AUDIT_ROUTES: AuditRoute[] = [
  { label: "Home", path: "/" },
  { label: "Admin Access", path: "/module/admin/masters/license-access" },
  { label: "External Connectors", path: "/module/external-connectors/traces/dashboard" },
  { label: "Income Tax", path: "/module/external-connectors/income-tax/session-manager" },
  { label: "Compliance GST", path: "/module/compliance/gst/dashboard" },
  { label: "GST Portal", path: "/module/gst-portal/workspace/companies-branches" },
  { label: "Tracker", path: "/module/tracker/masters/dashboard" },
  { label: "TEAM Dashboard", path: "/team/dashboard" },
  { label: "TEAM Projects", path: "/team/projects" },
  { label: "TEAM Tasks", path: "/team/tasks" },
  { label: "TEAM Calendar", path: "/team/calendar" },
  { label: "TEAM Approvals", path: "/team/approvals" },
  { label: "TEAM Checklist", path: "/team/checklist" },
  { label: "TEAM Chat", path: "/team/chat" },
  { label: "Finance Reporting", path: "/module/finance-reporting/general-mis-fin/balance-sheet" },
  { label: "Books Closure", path: "/module/books-closure" },
  { label: "Books", path: "/module/books" },
  { label: "Builder To Portal", path: "/module/builder-to-portal/dashboard" },
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 768, height: 1000 },
  { name: "mobile", width: 390, height: 900 },
];

const mockUser = {
  id: 999,
  username: "ui_auditor",
  email: "ui_auditor@example.test",
  phone: null,
  full_name: "UI Auditor",
  role: "admin",
  is_active: true,
  has_license_access: true,
  license_count: 1,
  primary_license_name: "Audit Workspace",
  active_license_id: 1,
  accessible_licenses: [{ id: 1, license_name: "Audit Workspace", owner_username: "ui_auditor" }],
  permissions: MODULES.flatMap((moduleKey) => [`${moduleKey}.open`, `${moduleKey}.view`, `${moduleKey}.create`, `${moduleKey}.edit`, `${moduleKey}.delete`, `${moduleKey}.export`, `${moduleKey}.approve`]),
  modules: MODULES,
  allowed_features: [],
  allowed_access: { modules: MODULES, entities: ENTITIES },
  effective_features: [],
  effective_access: { modules: MODULES, entities: ENTITIES },
  license_id: 1,
  workspace_id: 1,
  is_business_owner: true,
  license_status: "active",
  license_expiry: "2027-12-31",
  license_is_active: true,
  license_is_expired: false,
  license_is_read_only: false,
};

async function installAuditMocks(page: Page) {
  await page.addInitScript((user) => {
    window.localStorage.setItem("platform_auth_token", "ui-audit-token");
    window.localStorage.setItem("platform_auth_user", JSON.stringify(user));
    window.localStorage.setItem("selected_license_id", "1");
    window.localStorage.setItem("selected_company_id", "1");
    window.localStorage.setItem("selected_workspace_id", "1");
  }, mockUser);

  await page.route(/^https?:\/\/[^/]+\/api\/auth\/me(?:\?|$)/, (route) => route.fulfill({ status: 200, json: mockUser }));
  await page.route(/^https?:\/\/[^/]+\/api\/companies\/license(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      json: [
        { id: 1, name: "Audit Entity One", company_name: "Audit Entity One", code: "AUD-1", gstin: "27AAAAA0000A1Z5", pan: "AAAAA0000A" },
        { id: 2, name: "Audit Entity Two", company_name: "Audit Entity Two", code: "AUD-2", gstin: "29BBBBB1111B1Z6", pan: "BBBBB1111B" },
      ],
    })
  );
  await page.route(/^https?:\/\/[^/]+\/api\/companies\/groups(?:\?|$)/, (route) =>
    route.fulfill({ status: 200, json: [{ id: 1, name: "Audit Group", code: "GRP" }] })
  );
  await page.route(/^https?:\/\/[^/]+\/api\/companies\/1\/books(?:\?|$)/, (route) =>
    route.fulfill({ status: 200, json: [{ id: 1, name: "Audit Book", financial_year: "2026-27" }] })
  );
  await page.route(/^https?:\/\/[^/]+\/api\/team\/clients(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      json: {
        items: [
          { id: 1, name: "Audit Client One", code: "ACL-1", email: "one@example.test" },
          { id: 2, name: "Audit Client Two", code: "ACL-2", email: "two@example.test" },
        ],
      },
    })
  );
  await page.route(/^https?:\/\/[^/]+\/api\/.+/, fulfillGenericApi);
}

async function fulfillGenericApi(route: Route) {
  const url = new URL(route.request().url());
  const path = url.pathname;

  if (route.request().method() !== "GET") {
    await route.fulfill({ status: 200, json: { ok: true, items: [] } });
    return;
  }

  if (path.includes("/dashboard") || path.includes("/summary") || path.includes("/analytics")) {
    await route.fulfill({ status: 200, json: { items: [], summary: {}, metrics: [], data: [] } });
    return;
  }

  await route.fulfill({ status: 200, json: { items: [], results: [], data: [], rows: [] } });
}

async function waitForUsablePage(page: Page) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(500);
}

async function auditCurrentPage(page: Page, routeLabel: string, viewportName: string) {
  const result = await page.evaluate(() => {
    const clickableSelector = [
      "a[href]",
      "button",
      "[role='button']",
      "[role='menuitem']",
      "[role='tab']",
      "[role='option']",
      "[role='switch']",
      "summary",
      "select",
      "input[type='checkbox']",
      "input[type='radio']",
      "input[type='file']",
      "[onclick]",
      "[tabindex='0']",
    ].join(",");

    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };

    const describe = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const text = (element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
      const role = element.getAttribute("role");
      const tag = element.tagName.toLowerCase();
      const classes = typeof (element as HTMLElement).className === "string" ? (element as HTMLElement).className.split(/\s+/).slice(0, 5).join(".") : "";
      return `${tag}${role ? `[role=${role}]` : ""}${classes ? `.${classes}` : ""}${text ? ` "${text}"` : ""} @ ${Math.round(rect.left)},${Math.round(rect.top)}`;
    };

    const pointerFailures: string[] = [];
    const disabledFailures: string[] = [];
    const textCursorFailures: string[] = [];

    document.querySelectorAll(clickableSelector).forEach((element) => {
      if (!visible(element)) return;
      const style = window.getComputedStyle(element);
      const htmlElement = element as HTMLElement;
      const disabled =
        htmlElement.hasAttribute("disabled") ||
        htmlElement.getAttribute("aria-disabled") === "true" ||
        (htmlElement as HTMLButtonElement).disabled === true;

      if (disabled) {
        if (style.cursor !== "not-allowed") disabledFailures.push(describe(element));
        return;
      }

      if (style.cursor !== "pointer") pointerFailures.push(`${describe(element)} -> ${style.cursor}`);
    });

    document.querySelectorAll("input:not([type='checkbox']):not([type='radio']):not([type='file']), textarea").forEach((element) => {
      if (!visible(element)) return;
      if (window.getComputedStyle(element).cursor !== "text") {
        textCursorFailures.push(describe(element));
      }
    });

    return {
      pointerFailures,
      disabledFailures,
      textCursorFailures,
      horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
      url: window.location.pathname,
    };
  });

  expect(result.pointerFailures, `${routeLabel} ${viewportName} pointer cursor failures at ${result.url}`).toEqual([]);
  expect(result.disabledFailures, `${routeLabel} ${viewportName} disabled cursor failures at ${result.url}`).toEqual([]);
  expect(result.textCursorFailures, `${routeLabel} ${viewportName} text cursor failures at ${result.url}`).toEqual([]);
  expect(result.horizontalOverflow, `${routeLabel} ${viewportName} horizontal page overflow at ${result.url}`).toBeLessThanOrEqual(2);
}

test.describe("EDOX UI interaction audit", () => {
  for (const viewport of VIEWPORTS) {
    test(`clickable cursors and layout stability on ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await installAuditMocks(page);

      const consoleErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });

      for (const auditRoute of AUDIT_ROUTES) {
        await page.goto(auditRoute.path);
        await waitForUsablePage(page);
        await auditCurrentPage(page, auditRoute.label, viewport.name);
      }

      expect(consoleErrors.filter((entry) => !entry.includes("Failed to load resource")), `${viewport.name} console errors`).toEqual([]);
    });
  }
});
