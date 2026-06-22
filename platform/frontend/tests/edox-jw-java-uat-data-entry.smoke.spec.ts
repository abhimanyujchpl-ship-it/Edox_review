import { expect, test, type APIResponse, type Page, type Response } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

const SIDECAR_PORTS = new Set(["3310", "4105", "5102", "5106", "5201", "5514", "5574", "8117"]);

type AuthSession = {
  token: string;
  licenseId: number;
  workspaceId?: number | null;
};

type ApiMethod = "get" | "post" | "put" | "patch" | "delete";

type CompanyRow = {
  id: number;
  display_name?: string | null;
  tally_company_name?: string | null;
  pan?: string | null;
  gstin?: string | null;
  is_active?: boolean | null;
};

type PayrollEntity = {
  id: number;
  display_name?: string | null;
  tally_company_name?: string | null;
  is_active?: boolean | null;
};

function requireCredentials() {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this UAT test.");
  }
}

function isLoopbackSidecar(url: URL) {
  const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return isLoopback && SIDECAR_PORTS.has(url.port);
}

function isIgnoredApiResponse(response: Response) {
  const url = new URL(response.url());
  return url.pathname === "/api/auth/login" || url.pathname === "/api/auth/master-admin/login";
}

function monitorRuntime(page: Page) {
  const badApiResponses: string[] = [];
  const requestFailures: string[] = [];
  const pageErrors: string[] = [];
  const sidecarRequests: string[] = [];
  let currentStep = "startup";

  page.on("request", (request) => {
    const url = new URL(request.url());
    if (isLoopbackSidecar(url)) {
      sidecarRequests.push(`${currentStep}: ${request.url()}`);
    }
  });
  page.on("response", (response) => {
    if (isIgnoredApiResponse(response)) return;
    const url = new URL(response.url());
    const status = response.status();
    if (url.pathname.startsWith("/api/") && (status === 401 || status === 403 || status >= 500)) {
      badApiResponses.push(`${currentStep}: ${status} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    const failureText = request.failure()?.errorText || "failed";
    if (failureText.includes("net::ERR_ABORTED")) return;
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/") || isLoopbackSidecar(url)) {
      requestFailures.push(`${currentStep}: ${request.url()} - ${failureText}`);
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(`${currentStep}: ${error.message}`);
  });

  return {
    setStep(step: string) {
      currentStep = step;
    },
    assertClean() {
      expect(pageErrors, "browser page errors").toEqual([]);
      expect(badApiResponses, "Java API auth/server failures").toEqual([]);
      expect(requestFailures, "API/network request failures").toEqual([]);
      expect(sidecarRequests, "browser traffic must not call retired sidecar ports").toEqual([]);
    },
  };
}

async function loginAsPlatformUser(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("Enter Username").fill(LOGIN_USERNAME!);
  await page.getByPlaceholder("Enter Password").fill(LOGIN_PASSWORD!);
  await Promise.all([
    page.waitForURL((url) => url.pathname !== "/login"),
    page.getByRole("button", { name: "Login" }).click(),
  ]);
  await expect(page).not.toHaveURL(/\/login$/);
}

async function loginAsMasterAdmin(page: Page) {
  await page.goto("/master-admin/login");
  await page.getByPlaceholder("sai or masteradmin@edox.app").fill(LOGIN_USERNAME!);
  await page.getByPlaceholder("Enter your password").fill(LOGIN_PASSWORD!);
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/master-admin/dashboard"),
    page.getByRole("button", { name: "Sign in to Master Admin" }).click(),
  ]);
}

async function createLicenseThroughUi(page: Page, licenseName: string) {
  await page.goto("/master-admin/licenses");
  await expect(page.getByRole("heading", { name: "Licenses" })).toBeVisible();
  await page.getByPlaceholder("License name").fill(licenseName);
  await page.getByPlaceholder("Owner username").fill(LOGIN_USERNAME!);
  await page.getByRole("button", { name: "Create License" }).click();
  await expect(page.getByText(licenseName, { exact: true })).toBeVisible({ timeout: 15_000 });
}

async function getSession(page: Page): Promise<AuthSession> {
  const session = await page.evaluate(() => {
    const user = JSON.parse(localStorage.getItem("platform_auth_user") || "null") as {
      active_license_id?: number | null;
      accessible_licenses?: Array<{ id: number }>;
      workspace_id?: number | null;
    } | null;
    const licenseId = Number(
      localStorage.getItem("selected_license_id") ||
      user?.active_license_id ||
      user?.accessible_licenses?.[0]?.id ||
      0
    );
    return {
      token: localStorage.getItem("platform_auth_token") || "",
      licenseId,
      workspaceId: user?.workspace_id || null,
    };
  });

  if (!session.token || !session.licenseId) {
    throw new Error("Platform login did not create a usable auth token and selected license.");
  }
  return session;
}

function authHeaders(session: AuthSession, extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${session.token}`,
    "x-license-id": String(session.licenseId),
    "x-workspace-id": String(session.workspaceId || session.licenseId),
    ...extra,
  };
}

function panFromMarker(marker: string) {
  const suffix = marker.replace(/\D/g, "").slice(-4).padStart(4, "0");
  return `JWUTA${suffix}Z`;
}

function gstinFromMarker(marker: string) {
  return `29${panFromMarker(marker)}1Z5`;
}

async function parseResponse<T>(response: APIResponse, label: string): Promise<T> {
  const raw = await response.text();
  if (!response.ok()) {
    throw new Error(`${label} failed with HTTP ${response.status()}: ${raw.slice(0, 800)}`);
  }
  if (!raw.trim()) return undefined as T;
  return JSON.parse(raw) as T;
}

async function apiJson<T>(
  page: Page,
  method: ApiMethod,
  path: string,
  session: AuthSession,
  data?: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const options = {
    headers: authHeaders(session, extraHeaders),
    data,
    failOnStatusCode: false,
  };
  const response = method === "get"
    ? await page.request.get(path, options)
    : method === "post"
      ? await page.request.post(path, options)
      : method === "put"
        ? await page.request.put(path, options)
        : method === "patch"
          ? await page.request.patch(path, options)
          : await page.request.delete(path, options);
  return parseResponse<T>(response, `${method.toUpperCase()} ${path}`);
}

async function firstCompanyOrCreate(page: Page, session: AuthSession, marker: string) {
  const companies = await apiJson<CompanyRow[]>(page, "get", "/api/companies", session);
  const existing = companies.find((item) => Number(item.id) > 0 && item.is_active !== false);
  if (existing) return existing;

  const pan = panFromMarker(marker);
  return apiJson<CompanyRow>(page, "post", "/api/companies", session, {
    display_name: `${marker} Entity`,
    tally_company_name: `${marker} Entity`,
    entity_code: marker.replace(/[^A-Z0-9]/gi, "").slice(0, 24),
    pan,
    gstin: gstinFromMarker(marker),
    branch_name: "Main Branch",
    notes: "Automated Java frontend UAT seed record",
  });
}

async function firstPayrollEntity(page: Page, session: AuthSession) {
  const rows = await apiJson<PayrollEntity[]>(page, "get", "/api/payroll/entities", session);
  const entity = rows.find((item) => Number(item.id) > 0 && item.is_active !== false);
  if (!entity) {
    throw new Error("No Payroll entity is available to the logged-in user for Java UAT.");
  }
  return entity;
}

async function setSelectedCompany(page: Page, company: CompanyRow) {
  await page.evaluate((row) => {
    const id = String(row.id);
    const name = String(row.display_name || row.tally_company_name || `Entity #${id}`);
    localStorage.setItem("selected_company_id", id);
    localStorage.setItem("selected_entity_id", id);
    localStorage.setItem("selected_company_name", name);
    localStorage.setItem("selected_entity_name", name);
    if (row.pan) {
      localStorage.setItem("selected_company_pan", String(row.pan));
      localStorage.setItem("selected_entity_pan", String(row.pan));
    }
    window.dispatchEvent(new CustomEvent("selected-company-id-change", { detail: { companyId: Number(id), companyName: name } }));
  }, company);
}

async function setPayrollEntity(page: Page, entity: PayrollEntity) {
  await page.evaluate((row) => {
    const id = String(row.id);
    const name = String(row.display_name || row.tally_company_name || `Payroll Entity #${id}`);
    localStorage.setItem("payroll_selected_entity_id", id);
    localStorage.setItem("selected_company_id", id);
    localStorage.setItem("selected_company_name", name);
    window.dispatchEvent(new CustomEvent("selected-company-id-change", { detail: { companyId: Number(id), companyName: name } }));
  }, entity);
}

async function expectTextOnRoute(page: Page, route: string, text: string) {
  await page.goto(route);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await expect(page.getByText(text, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
}

async function expectSelectOptionOnRoute(page: Page, route: string, text: string) {
  await page.goto(route);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await expect
    .poll(
      async () => page.locator("select option").evaluateAll((options, expected) => (
        options.some((option) => (option.textContent || "").includes(String(expected)))
      ), text),
      { timeout: 20_000 },
    )
    .toBe(true);
}

test("frontend UAT can create and read Java-backed module data", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  requireCredentials();

  const runtime = monitorRuntime(page);
  const marker = `UAT-JAVA-${Date.now()}`;
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  runtime.setStep("Master Admin UI license create");
  await loginAsMasterAdmin(page);
  await createLicenseThroughUi(page, `${marker} License`);

  runtime.setStep("Platform login");
  await loginAsPlatformUser(page);
  const session = await getSession(page);
  const company = await firstCompanyOrCreate(page, session, marker);
  const payrollEntity = await firstPayrollEntity(page, session);
  await setSelectedCompany(page, company);

  runtime.setStep("Team data create");
  const teamClient = await apiJson<{ client: { id: number; client_name: string } }>(page, "post", "/api/team/clients", session, {
    client_name: `${marker} Team Client`,
    client_code: `${marker}-TC`,
    legal_name: `${marker} Team Legal`,
    email: `uat.${Date.now()}@example.test`,
    phone: "9999999999",
    client_group: "Java UAT",
    tags: ["java-uat", marker],
    status: "active",
    notes: "Created by automated Java frontend UAT.",
  });
  const teamProject = await apiJson<{ id: number; name: string }>(page, "post", "/api/team/projects", session, {
    client_id: teamClient.client.id,
    code: `${marker}-PRJ`,
    name: `${marker} Project`,
    description: "Created by automated Java frontend UAT.",
    status: "planned",
    priority: "high",
    start_date: "2026-06-20",
    due_date: "2026-07-20",
  });
  const teamTask = await apiJson<{ id: number; title: string }>(page, "post", "/api/team/tasks", session, {
    client_id: teamClient.client.id,
    project_id: teamProject.id,
    task_code: `${marker}-TASK`,
    title: `${marker} Task`,
    description: "Created by automated Java frontend UAT.",
    status: "todo",
    priority: "high",
    due_date: "2026-07-10",
    task_type: "task",
  });

  runtime.setStep("Tracker data create");
  const trackerEntity = await apiJson<{ id: string; entity_name: string }>(page, "post", "/api/tracker/entities", session, {
    entity_name: `${marker} Tracker Entity`,
    entity_code: `${marker}-TRK`,
    financial_year: "2025-26",
    status: "active",
  });
  const trackerRecord = await apiJson<{ id: string }>(
    page,
    "post",
    `/api/tracker/insurance?entity_id=${encodeURIComponent(trackerEntity.id)}`,
    session,
    {
      policyNumber: `${marker}-POLICY`,
      insurer: "Java UAT Insurer",
      premium: 12500,
      startDate: "2026-04-01",
      endDate: "2027-03-31",
      notes: "Created by automated Java frontend UAT.",
    },
  );
  expect(trackerRecord.id, "tracker insurance record id").toBeTruthy();

  runtime.setStep("Payroll data create");
  const payrollStructureName = `${marker} Salary Structure`;
  await apiJson(page, "post", "/api/payroll/business-settings/company-details", session, {
    entity_id: payrollEntity.id,
    company_name: payrollEntity.display_name || payrollEntity.tally_company_name || `${marker} Payroll Entity`,
    payroll_display_name: `${marker} Payroll`,
    legal_name: `${marker} Payroll Legal`,
    company_code: `${marker}-PAY`,
    company_type: "Private Limited",
    payroll_start_month: "2026-06",
    city: "Bengaluru",
    state: "Karnataka",
    country: "India",
    pin_code: "560001",
    contact_person: LOGIN_USERNAME,
    contact_email: "uat.payroll@example.test",
    contact_mobile: "9999999999",
    pan: panFromMarker(marker),
    is_active: true,
    save_mode: "draft",
  });
  await apiJson(page, "post", "/api/payroll/business-settings/payout-date", session, {
    entity_id: payrollEntity.id,
    configuration_name: `${marker} Payout`,
    payroll_frequency: "monthly",
    effective_from_month: "2026-06",
    is_default: true,
    is_active: true,
    payroll_cycle_type: "calendar_month",
    payout_month: "same_month",
    payout_date_type: "fixed_day",
    fixed_payout_day: 30,
    save_mode: "draft",
  });
  const payrollSalary = await apiJson<{ data: { id: number; structure_name: string } }>(page, "post", "/api/payroll/business-settings/salary-structures", session, {
    entity_id: payrollEntity.id,
    structure_name: payrollStructureName,
    structure_code: `${marker}-SAL`,
    salary_frequency: "monthly",
    salary_input_basis: "monthly",
    fixed_monthly_salary: 50000,
    payable_days_basis: "calendar_days",
    default_monthly_days: 30,
    round_off_rule: "nearest_rupee",
    decimal_precision: 2,
    effective_from_month: "2026-06",
    is_default: false,
    is_active: true,
    components: [
      {
        component_name: "Basic",
        component_code: `${marker}-BASIC`,
        component_type: "earning",
        calculation_method: "fixed_amount",
        calculation_value: 25000,
        taxable: true,
        included_in_gross: true,
        included_in_ctc: true,
        display_order: 1,
        is_active: true,
      },
    ],
    save_mode: "draft",
  });
  expect(payrollSalary.data.id, "payroll salary structure id").toBeGreaterThan(0);

  runtime.setStep("Books data create");
  const invoiceNumber = `${marker}-INV`;
  const salesInvoice = await apiJson<{ id: number; invoice_number: string }>(page, "post", "/api/books/sales-invoices", session, {
    company_id: company.id,
    invoice_number: invoiceNumber,
    invoice_date: "2026-06-20",
    customer_name: `${marker} Customer`,
    description: "Created by automated Java frontend UAT.",
    taxable_value: 10000,
    gst_rate: "18",
    cgst: 900,
    sgst: 900,
    igst: 0,
    total_invoice_value: 11800,
    payment_status: "Unpaid",
    remarks: marker,
  });
  expect(salesInvoice.id, "books sales invoice id").toBeGreaterThan(0);

  runtime.setStep("26AS data create");
  const form26asClient = await apiJson<{ id: string; name?: string }>(page, "post", "/api/compliance_26as/clients", session, {
    name: `${marker} 26AS Client`,
    pan: panFromMarker(marker),
    tan: "BLRJ12345A",
    archived: false,
  });
  const form26asYear = await apiJson<{ id: string; financialYear?: string }>(page, "post", "/api/compliance_26as/years", session, {
    clientId: form26asClient.id,
    financialYear: "2025-26",
    assessmentYear: "2026-27",
    status: "Draft",
  });
  expect(form26asYear.id, "26AS client year id").toBeTruthy();

  runtime.setStep("Compliance GST data create");
  const gstClientName = `${marker} Compliance GST Client`;
  const complianceGst = await apiJson<{ data: { client: { id: number } } }>(page, "post", "/api/compliance/gst/clients", session, {
    name: gstClientName,
    tally_company_name: gstClientName,
    gstin: gstinFromMarker(`${marker}7`),
    branch_name: "Main Branch",
    address: "Automated Java frontend UAT.",
  });
  expect(complianceGst.data.client.id, "compliance GST client id").toBeGreaterThan(0);

  runtime.setStep("Team frontend readback");
  await expectTextOnRoute(page, "/team/clients", `${marker} Team Client`);
  await expectTextOnRoute(page, "/team/projects", `${marker} Project`);
  await expectTextOnRoute(page, "/team/tasks", `${marker} Task`);

  runtime.setStep("Tracker frontend readback");
  await page.evaluate((entityId) => {
    localStorage.setItem("tracker_selected_entity_id", entityId);
  }, trackerEntity.id);
  await expectSelectOptionOnRoute(page, "/module/tracker/masters/dashboard", `${marker} Tracker Entity`);

  runtime.setStep("Payroll frontend readback");
  await setPayrollEntity(page, payrollEntity);
  await expectTextOnRoute(page, `/module/payroll/business-settings/salary-structure?entityId=${payrollEntity.id}`, payrollStructureName);

  runtime.setStep("Books frontend readback");
  await setSelectedCompany(page, company);
  await expectTextOnRoute(page, "/module/books/sales", invoiceNumber);

  runtime.setStep("Route origin check");
  expect(new URL(page.url()).origin, "UAT stayed on the single frontend origin").toBe(expectedOrigin);
  runtime.assertClean();
});
