import { Buffer } from "node:buffer";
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

async function apiFile(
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

async function apiMultipart<T>(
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
    notes: "Automated Java boundary/state UAT seed record",
  });
}

async function saveGstCredentialsWithStatePreflight(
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

async function expectUsableRoute(page: Page, route: string, expectedOrigin: string) {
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

async function expectTextOnRoute(page: Page, route: string, text: string, expectedOrigin: string) {
  await expectUsableRoute(page, route, expectedOrigin);
  await expect(page.getByText(text, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
}

test("frontend UAT covers Java state, boundary, file, and KYC workflows", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  requireCredentials();

  const runtime = monitorRuntime(page);
  const marker = `UAT-JAVA-BND-${Date.now()}`;
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  runtime.setStep("Platform login");
  await loginAsPlatformUser(page);
  const session = await getSession(page);
  const company = await firstCompanyOrCreate(page, session, marker);
  await setSelectedCompany(page, company);

  const companyQuery = `company_id=${encodeURIComponent(String(company.id))}`;
  const entityQuery = `entity_id=${encodeURIComponent(String(company.id))}`;

  runtime.setStep("GST Portal state and boundary writes");
  const gstContext = await apiJson<{ data: { clientId?: number | null; workspaceId?: number } }>(
    page,
    "get",
    `/api/gst-portal/platform/context?${companyQuery}`,
    session,
  );
  expect(gstContext.data.workspaceId, "GST Portal workspace context").toBeGreaterThan(0);

  const gstUsername = `${marker.toLowerCase()}@gst.example`;
  const savedCredentials = await saveGstCredentialsWithStatePreflight(
    page,
    session,
    company.id,
    { username: gstUsername, password: `pwd-${marker}` },
  );
  expect(savedCredentials).toMatchObject({ configured: true, username: gstUsername });

  const credentialsReadback = await apiJson<{ configured: boolean; username: string }>(
    page,
    "get",
    `/api/gst-portal/automation/credentials?${companyQuery}`,
    session,
  );
  expect(credentialsReadback).toMatchObject({ configured: true, username: gstUsername });

  const captchaSession = await apiJson<{ success: boolean; sessionId: string; status: string }>(
    page,
    "post",
    `/api/gst-portal/session/start-captcha?${companyQuery}`,
    session,
    { workflow: "returns", subWorkflow: marker },
  );
  expect(captchaSession.success).toBe(true);
  expect(captchaSession.status).toBe("boundary_pending");
  expect(captchaSession.sessionId).toBeTruthy();

  const automationRun = await apiJson<{ id: string; status: string; boundary: string }>(
    page,
    "post",
    `/api/gst-portal/automation/fetch?${companyQuery}`,
    session,
    {
      action: "fetch_returns",
      financial_year: "2025-26",
      return_type: "GSTR1",
      selected_periods: ["Apr"],
      marker,
    },
  );
  expect(automationRun.status).toBe("boundary_pending");
  expect(automationRun.boundary).toBe("python_collector_agent");

  const paymentVendor = await apiJson<{ success: boolean; vendor: { vendor_id: string; vendor_name: string } }>(
    page,
    "post",
    `/api/gst-portal/payments/module/vendors/quick-create?${companyQuery}`,
    session,
    {
      vendor_name: `${marker} GST Portal Vendor`,
      ledger_name: `${marker} Ledger`,
      gstn_or_pan: panFromMarker(marker),
      email: `${marker.toLowerCase()}@example.test`,
      bank_name: "UAT Bank",
      account_number: "1234567890",
      ifsc: "UTIB0000001",
    },
  );
  expect(paymentVendor.success).toBe(true);
  expect(paymentVendor.vendor.vendor_name).toContain(marker);

  runtime.setStep("GST Portal shared file upload and download");
  const attachmentContent = `JNB Java UAT attachment ${marker}\n`;
  const attachment = await apiMultipart<{ success: boolean; attachment: { attachment_id: string; file_name: string } }>(
    page,
    `/api/gst-portal/payments/module/attachments/upload?${companyQuery}`,
    session,
    {
      file: {
        name: `${marker}.txt`,
        mimeType: "text/plain",
        buffer: Buffer.from(attachmentContent, "utf8"),
      },
      related_field: "uat",
      attachment_type: "General",
      request_id: marker,
    },
  );
  expect(attachment.success).toBe(true);
  expect(attachment.attachment.file_name).toBe(`${marker}.txt`);

  const downloadedAttachment = await apiFile(
    page,
    "get",
    `/api/gst-portal/payments/module/attachments/${encodeURIComponent(attachment.attachment.attachment_id)}/download?${companyQuery}`,
    session,
  );
  expect(downloadedAttachment.body.toString("utf8")).toBe(attachmentContent);
  expect(downloadedAttachment.headers["content-disposition"]).toContain(`${marker}.txt`);

  runtime.setStep("Compliance TDS state, file, and boundary writes");
  const tdsRecordKey = `${marker}-TDS-001`;
  const tdsRecord = await apiJson<{ success: boolean; row: { record_key: string } }>(
    page,
    "post",
    `/api/compliance/tds/records/upsert?${entityQuery}`,
    session,
    {
      record_type: "transaction",
      record_key: tdsRecordKey,
      payload: {
        party_name: `${marker} Deductee`,
        pan: panFromMarker(marker),
        section: "194C",
        tds_amount: 1250,
      },
    },
  );
  expect(tdsRecord).toMatchObject({ success: true, row: { record_key: tdsRecordKey } });

  const tdsCompute = await apiJson<{ success: boolean; rows: Array<{ record_key?: string; tds_amount?: number }> }>(
    page,
    "post",
    `/api/compliance/tds/compute/run?${entityQuery}`,
    session,
    { marker },
  );
  expect(tdsCompute.success).toBe(true);
  expect(tdsCompute.rows.some((row) => row.record_key === tdsRecordKey)).toBe(true);

  const tdsTemplate = await apiFile(page, "get", "/api/compliance/tds/masters/vendor/template?format=csv", session);
  expect(tdsTemplate.headers["content-disposition"]).toContain("compliance-tds-masters-vendor-template.csv");
  expect(tdsTemplate.body.toString("utf8")).toContain("masters/vendor/template");

  const tdsBoundary = await apiJson<{ success: boolean; status: string; boundary: string }>(
    page,
    "post",
    `/api/compliance/tds/deductees/capture-captcha?${entityQuery}`,
    session,
    { pan: panFromMarker(marker) },
  );
  expect(tdsBoundary.success).toBe(false);
  expect(tdsBoundary.status).toBe("boundary_pending");
  expect(tdsBoundary.boundary).toBe("python_browser_automation_agent");

  runtime.setStep("External Connectors state, file, and boundary writes");
  const connectors = await apiJson<Array<{ slug: string; status: string }>>(page, "get", "/api/external-connectors", session);
  expect(connectors.map((item) => item.slug)).toEqual(expect.arrayContaining(["traces", "income_tax", "gst"]));

  const connectorLogMessage = `${marker} connector log`;
  const connectorLog = await apiJson<{ success: boolean; row: { id: string; message: string } }>(
    page,
    "post",
    `/api/external-connectors/logs?${entityQuery}`,
    session,
    { entity_id: company.id, connector: "traces", level: "info", message: connectorLogMessage },
  );
  expect(connectorLog).toMatchObject({ success: true, row: { message: connectorLogMessage } });

  const connectorLogs = await apiJson<{ rows: Array<{ message?: string }> }>(
    page,
    "get",
    `/api/external-connectors/logs?${entityQuery}`,
    session,
  );
  expect(connectorLogs.rows.some((row) => row.message === connectorLogMessage)).toBe(true);

  const tracesRequestNumber = `${marker}-TRACES`;
  await apiJson<{ success: boolean; row: { request_number: string } }>(
    page,
    "post",
    `/api/external-connectors/traces/select-row?${entityQuery}&sessionType=deductor`,
    session,
    {
      row: {
        request_number: tracesRequestNumber,
        status: "Selected",
        file_name: `${marker}-traces.zip`,
        content: Buffer.from(`TRACES cached file ${marker}`, "utf8").toString("base64"),
      },
    },
  );
  const tracesFile = await apiFile(
    page,
    "get",
    `/api/external-connectors/traces/downloads/history/download?${entityQuery}&sessionType=deductor&document_id=${encodeURIComponent(tracesRequestNumber)}`,
    session,
  );
  expect(tracesFile.body.toString("utf8")).toContain(`TRACES cached file ${marker}`);
  expect(tracesFile.headers["content-disposition"]).toContain(`${marker}-traces.zip`);

  const incomeTaxBoundary = await apiJson<{ success: boolean; data: { status: string; boundary: string; jobId: string } }>(
    page,
    "post",
    `/api/external-connectors/income-tax/session/login?${entityQuery}&workflowType=deductor`,
    session,
    { marker },
  );
  expect(incomeTaxBoundary.success).toBe(true);
  expect(incomeTaxBoundary.data.status).toBe("boundary_pending");
  expect(incomeTaxBoundary.data.boundary).toBe("python_browser_automation_agent");
  expect(incomeTaxBoundary.data.jobId).toBeTruthy();

  runtime.setStep("Sync and automation-agent queued boundary writes");
  const collectorAgentId = `${marker}-collector`;
  const pairStart = await apiJson<{ pair_code: string; status: string }>(
    page,
    "post",
    "/api/sync/collector/pair/start",
    session,
    { agent_id: collectorAgentId, collector_version: "uat", machine_name: "playwright" },
  );
  expect(pairStart.status).toBe("pending");
  expect(pairStart.pair_code).toBeTruthy();

  const pairComplete = await apiJson<{ status: string; agent_id: string }>(
    page,
    "post",
    "/api/sync/collector/pair/complete",
    session,
    { pair_code: pairStart.pair_code, company_id: company.id },
  );
  expect(pairComplete).toMatchObject({ status: "completed", agent_id: collectorAgentId });

  const pairPoll = await apiJson<{ status: string; agent_token: string }>(
    page,
    "post",
    "/api/sync/collector/pair/poll",
    session,
    { pair_code: pairStart.pair_code, agent_id: collectorAgentId },
  );
  expect(pairPoll.status).toBe("paired");
  expect(pairPoll.agent_token).toBeTruthy();

  const syncRun = await apiJson<{ id: number; status: string; progress_note: string }>(
    page,
    "post",
    "/api/sync/trigger",
    session,
    {
      company_id: company.id,
      module: "vouchers",
      sync_type: "manual",
      strategy: "offline_only",
      target_agent_id: collectorAgentId,
    },
  );
  expect(syncRun.status).toBe("queued");
  expect(syncRun.progress_note).toContain("Collector Agent");

  const syncHistory = await apiJson<{ id: number; status: string }>(
    page,
    "get",
    `/api/sync/history/${encodeURIComponent(String(syncRun.id))}`,
    session,
  );
  expect(syncHistory).toMatchObject({ id: syncRun.id, status: "queued" });

  const automationJob = await apiJson<{ job: { id: string; status: string; module: string; action: string } }>(
    page,
    "post",
    "/api/automation-agent/jobs",
    session,
    {
      module: "gst",
      action: "smoke_open_portal",
      entity_id: company.id,
      requires_user: true,
      payload: { marker },
    },
  );
  expect(automationJob.job).toMatchObject({ status: "queued", module: "gst", action: "smoke_open_portal" });

  const automationJobReadback = await apiJson<{ job: { id: string; status: string } }>(
    page,
    "get",
    `/api/automation-agent/jobs/${encodeURIComponent(automationJob.job.id)}`,
    session,
  );
  expect(automationJobReadback.job).toMatchObject({ id: automationJob.job.id, status: "queued" });

  const agentDownload = await apiFile(page, "get", "/api/automation-agent/download", session);
  expect(agentDownload.body.toString("utf8")).toContain("Browser automation agent remains external");

  runtime.setStep("KYC state writes");
  const kycRegistration = await apiJson<{ id: number; registration_type: string }>(
    page,
    "post",
    "/api/kyc/registrations",
    session,
    {
      entity_id: company.id,
      registration_type: "pan",
      display_name: `${marker} Entity PAN`,
      registration_number: panFromMarker(marker),
      issuing_authority: "Income Tax Department",
      remarks: "Automated Java boundary/state UAT.",
    },
  );
  expect(kycRegistration.id).toBeGreaterThan(0);

  const kycPartyName = `${marker} KYC Vendor`;
  const kycParty = await apiJson<{ id: number; legal_name: string }>(
    page,
    "post",
    "/api/kyc/parties",
    session,
    {
      entity_id: company.id,
      party_type: "vendor",
      legal_name: kycPartyName,
      trade_name: `${marker} Trade`,
      pan: panFromMarker(marker),
      gstin: gstinFromMarker(marker),
      email: `${marker.toLowerCase()}@kyc.example`,
      mobile: "9999999999",
      state: "Karnataka",
      address: "Automated Java boundary/state UAT.",
      is_active: true,
    },
  );
  expect(kycParty).toMatchObject({ legal_name: kycPartyName });

  const kycContactName = `${marker} Contact`;
  const kycContact = await apiJson<{ id: number; name: string }>(
    page,
    "post",
    "/api/kyc/contacts",
    session,
    {
      entity_id: company.id,
      linked_party_id: kycParty.id,
      contact_type: "vendor",
      name: kycContactName,
      designation: "UAT Contact",
      email: `${marker.toLowerCase()}@contact.example`,
      mobile: "9999999999",
    },
  );
  expect(kycContact).toMatchObject({ name: kycContactName });

  const kycParties = await apiJson<Array<{ legal_name?: string }>>(
    page,
    "get",
    `/api/kyc/parties?entity_id=${encodeURIComponent(String(company.id))}&party_type=vendor&search=${encodeURIComponent(marker)}`,
    session,
  );
  expect(kycParties.some((row) => row.legal_name === kycPartyName)).toBe(true);

  runtime.setStep("Negative auth check");
  const deniedResponse = await page.request.get("/api/compliance/tds/health", { failOnStatusCode: false });
  expect([401, 403]).toContain(deniedResponse.status());

  runtime.setStep("Frontend route readback");
  await setSelectedCompany(page, company);
  await expectUsableRoute(page, "/module/gst-portal/dashboard", expectedOrigin);
  await expectUsableRoute(page, "/module/compliance/tds/landing", expectedOrigin);
  await expectUsableRoute(page, "/module/external-connectors/traces/dashboard", expectedOrigin);
  await expectUsableRoute(page, "/module/connectors/sync", expectedOrigin);
  await expectTextOnRoute(page, `/module/kyc/vendors?entity_id=${encodeURIComponent(String(company.id))}`, kycPartyName, expectedOrigin);

  runtime.assertClean();
});
