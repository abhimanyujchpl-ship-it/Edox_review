import type { Buffer } from "node:buffer";
import { expect, type APIResponse, type Page, type Response } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

const SIDECAR_PORTS = new Set(["3310", "4105", "5102", "5106", "5201", "5514", "5574", "8117"]);

export type AuthSession = {
  token: string;
  licenseId: number;
  businessLicenseId?: number | null;
  workspaceId?: number | null;
};

export type ApiMethod = "get" | "post" | "put" | "patch" | "delete";

export type CompanyRow = {
  id: number;
  display_name?: string | null;
  tally_company_name?: string | null;
  pan?: string | null;
  gstin?: string | null;
  is_active?: boolean | null;
};

export type BoundaryContext = {
  runtime: ReturnType<typeof monitorRuntime>;
  marker: string;
  expectedOrigin: string;
  session: AuthSession;
  company: CompanyRow;
  companyQuery: string;
  entityQuery: string;
};

export function requireCredentials() {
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

export function monitorRuntime(page: Page) {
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

export function panFromMarker(marker: string) {
  const suffix = marker.replace(/\D/g, "").slice(-4).padStart(4, "0");
  return `JWUTA${suffix}Z`;
}

export function gstinFromMarker(marker: string) {
  return `29${panFromMarker(marker)}1Z5`;
}

export async function loginAsPlatformUser(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("Enter Username").fill(LOGIN_USERNAME!);
  await page.getByPlaceholder("Enter Password").fill(LOGIN_PASSWORD!);
  await Promise.all([
    page.waitForURL((url) => url.pathname !== "/login"),
    page.getByRole("button", { name: "Login" }).click(),
  ]);
  await expect(page).not.toHaveURL(/\/login$/);
}

export async function getSession(page: Page): Promise<AuthSession> {
  const session = await page.evaluate(() => {
    const user = JSON.parse(localStorage.getItem("platform_auth_user") || "null") as {
      active_license_id?: number | null;
      accessible_licenses?: Array<{ id: number }>;
      license_id?: number | null;
      workspace_id?: number | null;
    } | null;
    const licenseId = Number(
      localStorage.getItem("selected_license_id") ||
      user?.active_license_id ||
      user?.accessible_licenses?.[0]?.id ||
      0,
    );
    return {
      token: localStorage.getItem("platform_auth_token") || "",
      licenseId,
      businessLicenseId: user?.license_id || null,
      workspaceId: user?.workspace_id || null,
    };
  });

  if (!session.token || !session.licenseId) {
    throw new Error("Platform login did not create a usable auth token and selected license.");
  }
  return session;
}

export function authHeaders(session: AuthSession, extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${session.token}`,
    "x-license-id": String(session.licenseId),
    "x-workspace-id": String(session.workspaceId || session.licenseId),
    ...extra,
  };
}

async function parseResponse<T>(response: APIResponse, label: string): Promise<T> {
  const raw = await response.text();
  if (!response.ok()) {
    throw new Error(`${label} failed with HTTP ${response.status()}: ${raw.slice(0, 800)}`);
  }
  if (!raw.trim()) return undefined as T;
  return JSON.parse(raw) as T;
}

export async function apiJson<T>(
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

export async function apiFile(
  page: Page,
  method: "get" | "post",
  path: string,
  session: AuthSession,
  data?: unknown,
) {
  const options = {
    headers: authHeaders(session),
    data,
    failOnStatusCode: false,
  };
  const response = method === "get"
    ? await page.request.get(path, options)
    : await page.request.post(path, options);
  const raw = await response.body();
  if (!response.ok()) {
    throw new Error(`${method.toUpperCase()} ${path} failed with HTTP ${response.status()}: ${raw.toString("utf8").slice(0, 800)}`);
  }
  return { body: raw, headers: response.headers() };
}

export async function apiMultipart<T>(
  page: Page,
  path: string,
  session: AuthSession,
  multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }>,
) {
  const response = await page.request.post(path, {
    headers: authHeaders(session),
    multipart,
    failOnStatusCode: false,
  });
  return parseResponse<T>(response, `POST ${path}`);
}

export async function firstCompanyOrCreate(page: Page, session: AuthSession, marker: string) {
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
    notes: "Automated Java boundary/state UAT seed record",
  });
}

export async function saveGstCredentialsWithStatePreflight(
  page: Page,
  session: AuthSession,
  companyId: number,
  data: { username: string; password: string },
) {
  const path = `/api/gst-portal/automation/credentials?company_id=${encodeURIComponent(String(companyId))}`;
  const response = await page.request.post(path, {
    headers: authHeaders(session),
    data,
    failOnStatusCode: false,
  });
  const body = await response.text();
  if (response.ok()) {
    return JSON.parse(body) as { configured: boolean; username: string };
  }

  if (response.status() === 503) {
    throw new Error(
      [
        "Java state-backed UAT is blocked because the current configured database is missing Flyway-owned state tables.",
        "Required for this test: gst_portal_state, compliance_tds_state, external_connector_state, and workstation_agent_state.",
        "Run the Java backend against an approved Flyway-migrated clone, or explicitly approve applying the Java Flyway state-table migrations to this database.",
        `Probe response: ${body.slice(0, 500)}`,
      ].join(" "),
    );
  }

  throw new Error(`Java state-table preflight failed with HTTP ${response.status()}: ${body.slice(0, 500)}`);
}

export async function setSelectedCompany(page: Page, company: CompanyRow) {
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

export async function expectUsableRoute(page: Page, route: string, expectedOrigin: string) {
  await page.goto(route);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(800);
  const currentUrl = new URL(page.url());
  expect(currentUrl.origin, `${route} stayed on the single frontend origin`).toBe(expectedOrigin);
  expect(currentUrl.pathname, `${route} should not redirect to login`).not.toMatch(/\/login$/);
  expect(currentUrl.pathname, `${route} should not redirect to no-license`).not.toBe("/no-license");
  await expect(page.getByText(/access denied|you do not have access|you do not have .* access/i)).toHaveCount(0);
}

export async function expectTextOnRoute(page: Page, route: string, text: string, expectedOrigin: string) {
  await expectUsableRoute(page, route, expectedOrigin);
  await expect(page.getByText(text, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
}

export async function setupBoundaryContext(page: Page, baseURL: string | undefined, prefix: string): Promise<BoundaryContext> {
  requireCredentials();
  const runtime = monitorRuntime(page);
  const marker = `${prefix}-${Date.now()}`;
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  runtime.setStep("Platform login");
  await loginAsPlatformUser(page);
  const session = await getSession(page);
  const company = await firstCompanyOrCreate(page, session, marker);
  await setSelectedCompany(page, company);

  return {
    runtime,
    marker,
    expectedOrigin,
    session,
    company,
    companyQuery: `company_id=${encodeURIComponent(String(company.id))}`,
    entityQuery: `entity_id=${encodeURIComponent(String(company.id))}`,
  };
}
