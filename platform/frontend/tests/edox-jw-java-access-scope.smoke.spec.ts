import { expect, test, type APIResponse, type BrowserContext, type Page } from "@playwright/test";

import {
  apiJson,
  authHeaders,
  getSession,
  gstinFromMarker,
  loginAsPlatformUser,
  monitorRuntime,
  panFromMarker,
  requireCredentials,
  setSelectedCompany,
  type AuthSession,
  type CompanyRow,
} from "./support/java-uat-boundary-helpers";
import { AUTH_TOKEN_KEY, AUTH_USER_KEY, SELECTED_LICENSE_KEY } from "../src/lib/authStorage";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

type AssignableAccess = {
  license_id?: number;
  workspace_id?: number;
  modules?: string[];
  entities?: Record<string, string[]>;
  assignable_access?: {
    modules?: string[];
    entities?: Record<string, string[]>;
  };
};

type AssignmentResponse = {
  id: number;
};

type AssignmentListResponse = {
  assignments?: Array<{
    id?: number;
    email?: string | null;
    name?: string | null;
  }>;
};

type CreatedLicenseResponse = {
  id: number;
  business_license_id?: number | null;
};

type AuthResponse = {
  access_token: string;
  user: {
    id: number;
    username: string;
    email: string;
    role?: string;
    license_id?: number | null;
    active_license_id?: number | null;
    workspace_id?: number | null;
    accessible_licenses?: Array<{ id: number }>;
    effective_access?: {
      modules?: string[];
      entities?: Record<string, string[]>;
    };
    assigned_entity_ids?: number[];
    is_assigned_user?: boolean;
  };
};

type PayrollEntity = {
  id: number;
  display_name?: string | null;
  tally_company_name?: string | null;
  is_active?: boolean | null;
};

function normalizeKey(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/-/g, "_");
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => normalizeKey(item)).filter(Boolean)
    : [];
}

function moduleEntities(assignable: AssignableAccess, moduleKey: string, fallback: string[]) {
  const normalizedModule = normalizeKey(moduleKey);
  const entities = assignable.entities || assignable.assignable_access?.entities || {};
  const allowed = stringList(entities[normalizedModule] || entities[moduleKey]);
  if (!allowed.length) return fallback;
  const selected = fallback.map(normalizeKey).filter((item) => allowed.includes(item));
  return selected.length ? selected : allowed;
}

function activeCompanies(rows: CompanyRow[]) {
  return rows.filter((item) => Number(item.id) > 0 && item.is_active !== false);
}

async function parseApiResponse<T>(response: APIResponse, label: string): Promise<T> {
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`${label} failed with HTTP ${response.status()}: ${body.slice(0, 800)}`);
  }
  return JSON.parse(body) as T;
}

async function createIsolatedUatLicense(page: Page, marker: string) {
  const loginResponse = await page.request.post("/api/auth/master-admin/login", {
    data: {
      email: LOGIN_USERNAME,
      password: LOGIN_PASSWORD,
    },
    failOnStatusCode: false,
  });
  const masterSession = await parseApiResponse<AuthResponse>(loginResponse, "POST /api/auth/master-admin/login");
  const licenseResponse = await page.request.post("/api/master-admin/licenses", {
    headers: {
      Authorization: `Bearer ${masterSession.access_token}`,
    },
    data: {
      license_name: `${marker} License`,
      owner_username: LOGIN_USERNAME,
      plan_name: "UAT",
      plan_type: "uat",
      max_collaborators: 25,
      license_days: 30,
      is_active: true,
    },
    failOnStatusCode: false,
  });
  const created = await parseApiResponse<CreatedLicenseResponse>(licenseResponse, "POST /api/master-admin/licenses");
  return {
    workspaceId: Number(created.id),
    businessLicenseId: Number(created.business_license_id || 0),
  };
}

async function createCompany(page: Page, session: AuthSession, marker: string, index: number) {
  const code = `${marker}-${index}`.replace(/[^A-Z0-9-]/gi, "").slice(0, 24);
  return apiJson<CompanyRow>(page, "post", "/api/companies", session, {
    display_name: `${marker} Scoped Entity ${index}`,
    tally_company_name: `${marker} Scoped Entity ${index}`,
    entity_code: code,
    pan: panFromMarker(`${marker}${index}`),
    gstin: gstinFromMarker(`${marker}${index}`),
    branch_name: "Main Branch",
    notes: "Automated Java access-scope UAT seed record",
  });
}

async function ensureTwoCompanies(page: Page, session: AuthSession, marker: string) {
  let companies = activeCompanies(await apiJson<CompanyRow[]>(page, "get", "/api/companies", session));
  for (let index = companies.length + 1; companies.length < 2; index += 1) {
    await createCompany(page, session, marker, index);
    companies = activeCompanies(await apiJson<CompanyRow[]>(page, "get", "/api/companies", session));
  }
  return companies;
}

async function registerAssignedUser(page: Page, username: string, email: string, password: string, fullName: string) {
  const response = await page.request.post("/api/auth/register", {
    data: {
      username,
      email,
      full_name: fullName,
      password,
      phone: "9999999999",
    },
    failOnStatusCode: false,
  });
  return parseApiResponse<AuthResponse>(response, "POST /api/auth/register");
}

function sessionFromAuthResponse(response: AuthResponse): AuthSession {
  const user = response.user;
  const workspaceId = Number(user.workspace_id || user.active_license_id || user.accessible_licenses?.[0]?.id || 0);
  if (!response.access_token || !workspaceId) {
    throw new Error("Assigned-user registration did not return a usable Java session.");
  }
  return {
    token: response.access_token,
    licenseId: workspaceId,
    businessLicenseId: user.license_id || null,
    workspaceId,
  };
}

async function seedPayrollUser(
  page: Page,
  session: AuthSession,
  entity: CompanyRow,
  assigned: { username: string; email: string; name: string },
) {
  return apiJson(page, "post", "/api/payroll/business-settings/users", session, {
    entity_id: entity.id,
    user_name: assigned.username,
    email: assigned.email,
    mobile: "9999999999",
    payroll_role: "Payroll Admin",
    entity_access: [String(entity.id)],
    department_access: [],
    status: "Active",
    is_login_enabled: true,
    is_active: true,
    notes: `Automated Java access-scope UAT mapping for ${assigned.name}`,
  });
}

async function cleanupStaleAccessScopeAssignments(page: Page, session: AuthSession) {
  const response = await apiJson<AssignmentListResponse>(page, "get", "/api/admin/assignments", session);
  const staleRows = (response.assignments || []).filter((item) => {
    const email = String(item.email || "").toLowerCase();
    const name = String(item.name || "");
    return email.startsWith("uat.scope.") || name.startsWith("UAT-SCOPE-");
  });

  for (const row of staleRows) {
    if (!row.id) continue;
    await page.request.delete(`/api/admin/assignments/${row.id}`, {
      headers: authHeaders(session),
      failOnStatusCode: false,
      timeout: 15_000,
    });
  }
}

async function openAssignedUserPage(page: Page, baseURL: string | undefined, registered: AuthResponse) {
  const browser = page.context().browser();
  if (!browser) {
    throw new Error("Access-scope UAT requires a browser-backed Playwright context.");
  }
  const assignedSession = sessionFromAuthResponse(registered);
  const assignedContext = await browser.newContext({
    baseURL: baseURL || "http://127.0.0.1:5513",
  });
  await assignedContext.addInitScript(
    ({ tokenKey, userKey, licenseKey, token, user, licenseId }) => {
      localStorage.setItem(tokenKey, token);
      localStorage.setItem(userKey, JSON.stringify(user));
      localStorage.setItem(licenseKey, String(licenseId));
    },
    {
      tokenKey: AUTH_TOKEN_KEY,
      userKey: AUTH_USER_KEY,
      licenseKey: SELECTED_LICENSE_KEY,
      token: registered.access_token,
      user: registered.user,
      licenseId: assignedSession.licenseId,
    },
  );
  return {
    assignedContext,
    assignedPage: await assignedContext.newPage(),
    assignedSession,
  };
}

async function setPayrollEntity(page: Page, entity: CompanyRow) {
  await page.evaluate((row) => {
    const id = String(row.id);
    const name = String(row.display_name || row.tally_company_name || `Payroll Entity #${id}`);
    localStorage.setItem("payroll_selected_entity_id", id);
    localStorage.setItem("selected_company_id", id);
    localStorage.setItem("selected_entity_id", id);
    localStorage.setItem("selected_company_name", name);
    localStorage.setItem("selected_entity_name", name);
    window.dispatchEvent(new CustomEvent("selected-company-id-change", { detail: { companyId: Number(id), companyName: name } }));
  }, entity);
}

async function expectUsableAssignedRoute(page: Page, route: string, expectedOrigin: string) {
  await page.goto(route);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(900);

  const currentUrl = new URL(page.url());
  expect(currentUrl.origin, `${route} stayed on the single frontend origin`).toBe(expectedOrigin);
  expect(currentUrl.pathname, `${route} should not redirect to login`).not.toMatch(/\/login$/);
  expect(currentUrl.pathname, `${route} should not redirect to no-license`).not.toBe("/no-license");
  await expect(page.getByText(/access denied|you do not have access|you do not have .* access/i)).toHaveCount(0);
}

async function expectDeniedAssignedRoute(page: Page, route: string, expectedOrigin: string) {
  await page.goto(route);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(700);

  const currentUrl = new URL(page.url());
  expect(currentUrl.origin, `${route} stayed on the single frontend origin`).toBe(expectedOrigin);
  expect(currentUrl.pathname, `${route} should not redirect to login`).not.toMatch(/\/login$/);
  await expect(page.getByText(/access denied|you do not have access|you do not have .* access/i).first()).toBeVisible();
}

test("assigned user access is scoped across Admin, Payroll, Team, and Compliance", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  requireCredentials();

  const runtime = monitorRuntime(page);
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;
  const marker = `UAT-SCOPE-${Date.now()}`;
  const suffix = marker.replace(/\D/g, "").slice(-8);
  const assigned = {
    username: `uat_scope_${suffix}`,
    email: `uat.scope.${suffix}@example.test`,
    name: `${marker} User`,
    password: `Sai2.0Uat!${suffix}`,
  };
  let assignmentId: number | null = null;
  let adminSession: AuthSession | null = null;
  let assignedContext: BrowserContext | null = null;

  try {
    runtime.setStep("Master Admin create isolated UAT license");
    const isolatedLicense = await createIsolatedUatLicense(page, marker);

    runtime.setStep("Admin login and seed scoped entities");
    await loginAsPlatformUser(page);
    await page.evaluate(
      ({ key, workspaceId }) => {
        localStorage.setItem(key, String(workspaceId));
      },
      { key: SELECTED_LICENSE_KEY, workspaceId: isolatedLicense.workspaceId },
    );
    adminSession = {
      ...(await getSession(page)),
      licenseId: isolatedLicense.workspaceId,
      workspaceId: isolatedLicense.workspaceId,
      businessLicenseId: isolatedLicense.businessLicenseId,
    };
    await cleanupStaleAccessScopeAssignments(page, adminSession);
    const companies = await ensureTwoCompanies(page, adminSession, marker);
    const allowedEntity = companies[0];
    const blockedEntity = companies.find((item) => Number(item.id) !== Number(allowedEntity.id));
    if (!blockedEntity) {
      throw new Error("Java access-scope UAT requires two companies to prove entity filtering.");
    }

    runtime.setStep("Admin assignable access and payroll-user seed");
    const assignable = await apiJson<AssignableAccess>(page, "get", "/api/admin/assignable-access", adminSession);
    const assignableModules = stringList(assignable.modules || assignable.assignable_access?.modules);
    expect(assignableModules, "current license can assign Team").toContain("team");
    expect(assignableModules, "current license can assign Payroll").toContain("payroll");

    await seedPayrollUser(page, adminSession, allowedEntity, assigned);

    const teamEntities = moduleEntities(assignable, "team", ["dashboard", "projects", "tasks", "clients"]);
    expect(teamEntities, "Team project access is assignable").toContain("projects");
    const payrollEntities = moduleEntities(assignable, "payroll", ["dashboard"]);
    assignmentId = (await apiJson<AssignmentResponse>(page, "post", "/api/admin/assignments", adminSession, {
      workspace_id: adminSession.workspaceId || adminSession.licenseId,
      license_id: adminSession.businessLicenseId || adminSession.licenseId,
      email: assigned.email,
      name: assigned.name,
      role: "admin",
      module_keys: ["team", "payroll"],
      module_entities: {
        team: teamEntities,
        payroll: payrollEntities,
      },
      group_ids: [],
      entity_ids: [allowedEntity.id],
      permissions: {},
    })).id;
    expect(assignmentId, "business user assignment id").toBeGreaterThan(0);

    runtime.setStep("Assigned user registration and effective-access contract");
    const registered = await registerAssignedUser(page, assigned.username, assigned.email, assigned.password, assigned.name);
    const effectiveModules = stringList(registered.user.effective_access?.modules);
    const effectiveTeamEntities = stringList(registered.user.effective_access?.entities?.team);
    expect((registered.user.role || "").toUpperCase(), "assigned user must not become Master Admin").not.toBe("MASTER_ADMIN");
    expect(effectiveModules, "assigned user has Team module").toContain("team");
    expect(effectiveModules, "assigned user has Payroll module").toContain("payroll");
    expect(effectiveModules, "assigned user does not have Compliance module").not.toContain("compliance");
    expect(effectiveTeamEntities, "assigned user has Team projects entity").toContain("projects");
    expect((registered.user.assigned_entity_ids || []).map(Number), "assigned user entity scope").toContain(Number(allowedEntity.id));
    const assignedRuntimeContext = await openAssignedUserPage(page, baseURL, registered);
    assignedContext = assignedRuntimeContext.assignedContext;
    const assignedPage = assignedRuntimeContext.assignedPage;
    const assignedSession = assignedRuntimeContext.assignedSession;
    const assignedRuntime = monitorRuntime(assignedPage);

    runtime.setStep("Assigned user payroll entity API filtering");
    const payrollEntitiesForUser = await apiJson<PayrollEntity[]>(page, "get", "/api/payroll/entities", assignedSession);
    const payrollEntityIds = payrollEntitiesForUser.map((item) => Number(item.id));
    expect(payrollEntityIds, "assigned user sees allowed payroll entity").toContain(Number(allowedEntity.id));
    expect(payrollEntityIds, "assigned user does not see unassigned payroll entity").not.toContain(Number(blockedEntity.id));

    const blockedAccessResponse = await page.request.get(`/api/payroll/access-context?entity_id=${encodeURIComponent(String(blockedEntity.id))}`, {
      headers: authHeaders(assignedSession),
      failOnStatusCode: false,
    });
    expect(blockedAccessResponse.status(), "unassigned payroll entity is blocked by Java API").toBe(403);

    runtime.setStep("Assigned user frontend route access");
    assignedRuntime.setStep("Assigned user frontend route access");
    await assignedPage.goto("/", { waitUntil: "domcontentloaded" });
    await setSelectedCompany(assignedPage, allowedEntity);
    await setPayrollEntity(assignedPage, allowedEntity);
    await expectUsableAssignedRoute(assignedPage, "/team/projects", expectedOrigin);
    await expectUsableAssignedRoute(assignedPage, `/module/payroll/dashboard?entityId=${allowedEntity.id}`, expectedOrigin);
    await expectDeniedAssignedRoute(assignedPage, "/module/compliance/tds/landing", expectedOrigin);

    runtime.assertClean();
    assignedRuntime.assertClean();
  } finally {
    await assignedContext?.close();
    if (adminSession && assignmentId) {
      await page.request.delete(`/api/admin/assignments/${assignmentId}`, {
        headers: authHeaders(adminSession),
        failOnStatusCode: false,
        timeout: 15_000,
      });
    }
  }
});
