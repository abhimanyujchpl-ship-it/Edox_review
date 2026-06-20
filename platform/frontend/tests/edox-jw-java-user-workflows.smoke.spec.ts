import { expect, test, type Page, type Response } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

const SIDECAR_PORTS = new Set(["3310", "4105", "5102", "5106", "5201", "5514", "5574", "8117"]);

type WorkflowRoute = {
  label: string;
  path: string;
};

const NORMAL_WORKFLOW_ROUTES: WorkflowRoute[] = [
  { label: "Home", path: "/" },
  { label: "Admin License Access", path: "/module/admin/masters/license-access" },
  { label: "External Connectors TRACES", path: "/module/external-connectors/traces/dashboard" },
  { label: "External Connectors Income Tax", path: "/module/external-connectors/income-tax/session-manager" },
  { label: "Connectors Companies", path: "/module/connectors/companies" },
  { label: "Connectors Sync", path: "/module/connectors/sync" },
  { label: "Compliance TDS", path: "/module/compliance/tds/landing" },
  { label: "Compliance 26AS Tax Hub", path: "/module/compliance/26as/tax-hub" },
  { label: "Compliance 26AS TDS Receivables", path: "/module/compliance/26as/tds-receivables" },
  { label: "Compliance GST Dashboard", path: "/module/compliance/gst/dashboard" },
  { label: "Compliance GST Clients", path: "/module/compliance/gst/clients" },
  { label: "GST Portal Workspace", path: "/module/gst-portal/workspace/companies-branches" },
  { label: "GST Portal Dashboard", path: "/module/gst-portal/dashboard" },
  { label: "Payroll Dashboard", path: "/module/payroll/dashboard" },
  { label: "Payroll Salary Structure", path: "/module/payroll/business-settings/salary-structure" },
  { label: "Payroll Salary Advice", path: "/module/payroll/business-settings/generate-salary-advice" },
  { label: "Tracker Masters Dashboard", path: "/module/tracker/masters/dashboard" },
  { label: "Tracker Fixed Assets Dashboard", path: "/module/tracker/fixed-assets/dashboard" },
  { label: "TEAM Dashboard", path: "/team/dashboard" },
  { label: "TEAM Projects", path: "/team/projects" },
  { label: "TEAM Tasks", path: "/team/tasks" },
  { label: "TEAM Settings", path: "/team/settings" },
  { label: "Finance Reporting Balance Sheet", path: "/module/finance-reporting/general-mis-fin/balance-sheet" },
  { label: "Books Overview", path: "/module/books/overview" },
];

const MASTER_ADMIN_ROUTES: WorkflowRoute[] = [
  { label: "Master Admin Dashboard", path: "/master-admin/dashboard" },
  { label: "Master Admin Licenses", path: "/master-admin/licenses" },
  { label: "Master Admin Users", path: "/master-admin/users" },
  { label: "Master Admin Organizations", path: "/master-admin/organizations" },
  { label: "Master Admin Settings", path: "/master-admin/settings" },
];

function requireCredentials() {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }
}

function isLoopbackSidecar(url: URL) {
  const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return isLoopback && SIDECAR_PORTS.has(url.port);
}

function isIgnoredApiResponse(response: Response) {
  const url = new URL(response.url());
  if (!url.pathname.startsWith("/api/")) return true;
  return url.pathname === "/api/auth/login" || url.pathname === "/api/auth/master-admin/login";
}

async function loginThroughUi(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("Enter Username").fill(LOGIN_USERNAME!);
  await page.getByPlaceholder("Enter Password").fill(LOGIN_PASSWORD!);
  await Promise.all([
    page.waitForURL((url) => url.pathname !== "/login"),
    page.getByRole("button", { name: "Login" }).click(),
  ]);
  await expect(page).not.toHaveURL(/\/login$/);
}

async function seedSelectedCompany(page: Page) {
  const session = await page.evaluate(() => {
    const user = JSON.parse(localStorage.getItem("platform_auth_user") || "null") as {
      active_license_id?: number | null;
      accessible_licenses?: Array<{ id: number }>;
      workspace_id?: number | null;
    } | null;
    return {
      token: localStorage.getItem("platform_auth_token"),
      user,
      selectedLicenseId: Number(localStorage.getItem("selected_license_id") || user?.active_license_id || user?.accessible_licenses?.[0]?.id || 0),
    };
  });

  if (!session.token) return;
  const headers: Record<string, string> = { Authorization: `Bearer ${session.token}` };
  if (session.selectedLicenseId) headers["x-license-id"] = String(session.selectedLicenseId);

  const companiesResponse = await page.request.get("/api/companies", {
    headers,
    failOnStatusCode: false,
  });
  if (!companiesResponse.ok()) return;

  const companies = await companiesResponse.json().catch(() => []) as Array<Record<string, unknown>>;
  const firstCompany = companies.find((item) => Number(item.id) > 0);
  if (!firstCompany) return;

  await page.evaluate((company) => {
    const companyId = String(company.id || "");
    if (!companyId) return;
    const name = String(company.display_name || company.tally_company_name || company.company_name || `Entity #${companyId}`);
    localStorage.setItem("selected_company_id", companyId);
    localStorage.setItem("selected_entity_id", companyId);
    localStorage.setItem("selected_company_name", name);
    localStorage.setItem("selected_entity_name", name);
    if (company.pan) {
      localStorage.setItem("selected_company_pan", String(company.pan));
      localStorage.setItem("selected_entity_pan", String(company.pan));
    }
    window.dispatchEvent(new CustomEvent("selected-company-id-change", { detail: { companyId: Number(companyId) } }));
  }, firstCompany);
}

async function seedMasterAdminSession(page: Page) {
  const platformUser = await page.evaluate(() => JSON.parse(localStorage.getItem("platform_auth_user") || "null") as { email?: string } | null);
  const identifiers = Array.from(new Set([LOGIN_USERNAME, platformUser?.email].filter(Boolean))) as string[];
  const failures: string[] = [];

  for (const identifier of identifiers) {
    const response = await page.request.post("/api/auth/master-admin/login", {
      data: {
        email: identifier,
        password: LOGIN_PASSWORD,
      },
      failOnStatusCode: false,
    });

    if (!response.ok()) {
      const body = await response.text().catch(() => "");
      failures.push(`${identifier}: ${response.status()} ${body.slice(0, 180)}`);
      continue;
    }

    const payload = await response.json() as {
      access_token?: string;
      user?: { role?: string };
    };
    if (!payload.access_token || (payload.user?.role || "").toUpperCase() !== "MASTER_ADMIN") {
      failures.push(`${identifier}: response did not contain MASTER_ADMIN session`);
      continue;
    }

    await page.evaluate((session) => {
      localStorage.setItem("master_admin_auth_token", session.token);
      localStorage.setItem("master_admin_auth_user", JSON.stringify(session.user));
    }, { token: payload.access_token, user: payload.user });
    return;
  }

  throw new Error(`Master Admin login failed for supplied user. ${failures.join(" | ")}`);
}

async function visibleAccessBlocker(page: Page) {
  return page
    .getByText(/access denied|you do not have access|you do not have .* access/i)
    .first()
    .isVisible({ timeout: 500 })
    .catch(() => false);
}

async function visitWorkflowRoute(page: Page, route: WorkflowRoute, expectedOrigin: string) {
  await page.goto(route.path);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(1_200);

  const currentUrl = new URL(page.url());
  expect(currentUrl.origin, `${route.label} stayed on the single frontend origin`).toBe(expectedOrigin);
  expect(currentUrl.pathname, `${route.label} should not redirect to login`).not.toMatch(/\/login$/);
  expect(currentUrl.pathname, `${route.label} should not redirect to no-license`).not.toBe("/no-license");
  expect(await visibleAccessBlocker(page), `${route.label} rendered an access denied blocker`).toBe(false);
}

test("sai can open core Java-backed workflows through the single frontend", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  requireCredentials();

  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;
  const badApiResponses: string[] = [];
  const requestFailures: string[] = [];
  const pageErrors: string[] = [];
  const sidecarRequests: string[] = [];
  const routeFailures: string[] = [];
  let currentRoute = "startup";

  page.on("request", (request) => {
    const url = new URL(request.url());
    if (isLoopbackSidecar(url)) {
      sidecarRequests.push(`${currentRoute}: ${request.url()}`);
    }
  });
  page.on("response", (response) => {
    if (isIgnoredApiResponse(response)) return;
    const status = response.status();
    if (status === 401 || status === 403 || status >= 500) {
      badApiResponses.push(`${currentRoute}: ${status} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    const failureText = request.failure()?.errorText || "failed";
    if (failureText.includes("net::ERR_ABORTED")) return;
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/") || isLoopbackSidecar(url)) {
      requestFailures.push(`${currentRoute}: ${request.url()} - ${failureText}`);
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(`${currentRoute}: ${error.message}`);
  });

  await loginThroughUi(page);
  await seedSelectedCompany(page);

  for (const route of NORMAL_WORKFLOW_ROUTES) {
    currentRoute = route.label;
    try {
      await visitWorkflowRoute(page, route, expectedOrigin);
    } catch (error) {
      routeFailures.push(`${route.label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  currentRoute = "Master Admin Login";
  await seedMasterAdminSession(page);

  for (const route of MASTER_ADMIN_ROUTES) {
    currentRoute = route.label;
    try {
      await visitWorkflowRoute(page, route, expectedOrigin);
    } catch (error) {
      routeFailures.push(`${route.label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  expect(routeFailures, "workflow route failures").toEqual([]);
  expect(pageErrors, "browser page errors").toEqual([]);
  expect(badApiResponses, "Java API auth/server failures").toEqual([]);
  expect(requestFailures, "API/network request failures").toEqual([]);
  expect(sidecarRequests, "browser traffic must not call retired sidecar ports").toEqual([]);
});
