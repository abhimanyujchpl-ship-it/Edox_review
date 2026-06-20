import { expect, test, type Page, type APIResponse, type Request } from "@playwright/test";

type BasisCase = {
  label: string;
  routeKey: "general-mis-fin" | "as-fin" | "ind-as-fin";
  financialBasis: "general_mis_fin" | "as_fin" | "ind_as_fin";
  standard: "schedule_iii" | "ind_as";
};

const BASIS_CASES: BasisCase[] = [
  {
    label: "General MIS Fin",
    routeKey: "general-mis-fin",
    financialBasis: "general_mis_fin",
    standard: "schedule_iii",
  },
  {
    label: "AS Fin",
    routeKey: "as-fin",
    financialBasis: "as_fin",
    standard: "schedule_iii",
  },
  {
    label: "IND AS Fin",
    routeKey: "ind-as-fin",
    financialBasis: "ind_as_fin",
    standard: "ind_as",
  },
];

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME || "admin";
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD || "admin123";

async function waitForApiResponse(
  page: Page,
  pathname: string,
  expectedQuery: Record<string, string>
): Promise<APIResponse> {
  return page.waitForResponse((response) => {
    try {
      const url = new URL(response.url());
      if (url.pathname !== pathname) return false;
      return Object.entries(expectedQuery).every(([key, value]) => url.searchParams.get(key) === value);
    } catch {
      return false;
    }
  });
}

async function waitForApiRequest(
  page: Page,
  pathname: string,
  method: "GET" | "POST",
  financialBasis: BasisCase["financialBasis"]
): Promise<Request> {
  return page.waitForRequest((request) => {
    try {
      const url = new URL(request.url());
      if (url.pathname !== pathname || request.method() !== method) return false;

      if (method === "POST") {
        const body = JSON.parse(request.postData() || "{}") as { financial_basis?: string };
        return body.financial_basis === financialBasis;
      }

      return url.searchParams.get("financial_basis") === financialBasis;
    } catch {
      return false;
    }
  });
}

async function loginIfNeeded(page: Page) {
  const loginResponse = await page.request.post("/api/auth/login", {
    data: {
      username: LOGIN_USERNAME,
      password: LOGIN_PASSWORD,
    },
  });
  expect(loginResponse.ok()).toBeTruthy();

  const loginPayload = await loginResponse.json() as {
    access_token?: string;
    token?: string;
    user?: { active_license_id?: number | null; accessible_licenses?: Array<{ id: number }> };
  };
  const token = loginPayload.access_token || loginPayload.token;
  expect(token).toBeTruthy();
  expect(loginPayload.user).toBeTruthy();

  const selectedLicenseId = loginPayload.user?.active_license_id || loginPayload.user?.accessible_licenses?.[0]?.id || null;
  await page.addInitScript(
    ({ tokenValue, user, licenseId }) => {
      localStorage.setItem("platform_auth_token", tokenValue);
      localStorage.setItem("platform_auth_user", JSON.stringify(user));
      if (licenseId) {
        localStorage.setItem("selected_license_id", String(licenseId));
      }
    },
    { tokenValue: token, user: loginPayload.user, licenseId: selectedLicenseId }
  );

  await page.goto("/module/finance-reporting/general-mis-fin/balance-sheet");

  await expect(page.getByRole("button", { name: "General MIS Fin", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "AS Fin", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "IND AS Fin", exact: true })).toBeVisible();
}

async function openBasis(page: Page, basis: BasisCase) {
  const targetPath = `/module/finance-reporting/${basis.routeKey}/mapping`;
  const basisPrefix = `/module/finance-reporting/${basis.routeKey}/`;
  const currentPath = new URL(page.url()).pathname;

  if (!currentPath.startsWith(basisPrefix)) {
    await Promise.all([
      page.waitForURL((url) => url.pathname.startsWith(basisPrefix)),
      page.getByRole("button", { name: basis.label, exact: true }).click(),
    ]);
  }

  if (new URL(page.url()).pathname !== targetPath) {
    await Promise.all([
      page.waitForURL((url) => url.pathname === targetPath),
      page.getByRole("link", { name: "Mapping" }).click(),
    ]);
  }
}

async function verifyMapping(page: Page, basis: BasisCase) {
  const mappingResponsePromise = waitForApiResponse(page, "/api/financials/ledger-mapping", {
    financial_basis: basis.financialBasis,
    standard: basis.standard,
  });

  await Promise.all([
    page.waitForURL((url) => url.pathname === `/module/finance-reporting/${basis.routeKey}/mapping`),
    page.getByRole("link", { name: "Mapping" }).click(),
  ]);

  expect((await mappingResponsePromise).status()).toBe(200);
}

async function verifyTrialBalance(page: Page, basis: BasisCase) {
  const trialBalanceListResponsePromise = waitForApiResponse(page, "/api/trial-balance/list", {
    financial_basis: basis.financialBasis,
  });

  await Promise.all([
    page.waitForURL((url) => url.pathname === `/module/finance-reporting/${basis.routeKey}/trial-balance`),
    page.getByRole("link", { name: "Trial Balance" }).click(),
  ]);

  expect((await trialBalanceListResponsePromise).status()).toBe(200);

  const generateRequestPromise = waitForApiRequest(page, "/api/trial-balance/generate", "POST", basis.financialBasis);
  const generateResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/trial-balance/generate"
  );

  await page.getByRole("button", { name: "Generate" }).click();

  const [request, response] = await Promise.all([generateRequestPromise, generateResponsePromise]);
  expect(response.status()).toBe(200);

  const requestBody = JSON.parse(request.postData() || "{}") as { financial_basis?: string };
  expect(requestBody.financial_basis).toBe(basis.financialBasis);

  const responseBody = (await response.json()) as { financial_basis?: string };
  expect(responseBody.financial_basis).toBe(basis.financialBasis);
}

async function verifyAdjustments(page: Page, basis: BasisCase) {
  const responsePromise = waitForApiResponse(page, "/api/adjustments/list", {
    financial_basis: basis.financialBasis,
  });

  await Promise.all([
    page.waitForURL((url) => url.pathname === `/module/finance-reporting/${basis.routeKey}/adjustments`),
    page.getByRole("link", { name: "Adjustments" }).click(),
  ]);

  expect((await responsePromise).status()).toBe(200);
}

async function verifyDisclosures(page: Page, basis: BasisCase) {
  const checklistPromise = waitForApiResponse(page, "/api/disclosures/checklists", {
    financial_basis: basis.financialBasis,
  });
  const summaryPromise = waitForApiResponse(page, "/api/disclosures/summary", {
    financial_basis: basis.financialBasis,
  });

  await Promise.all([
    page.waitForURL((url) => url.pathname === `/module/finance-reporting/${basis.routeKey}/disclosures`),
    page.getByRole("link", { name: "Disclosures" }).click(),
  ]);

  expect((await checklistPromise).status()).toBe(200);
  expect((await summaryPromise).status()).toBe(200);
}

async function verifySchedules(page: Page, basis: BasisCase) {
  const initialResponsePromise = waitForApiResponse(page, "/api/schedules/generate", {
    financial_basis: basis.financialBasis,
  });

  await Promise.all([
    page.waitForURL((url) => url.pathname === `/module/finance-reporting/${basis.routeKey}/schedules`),
    page.getByRole("link", { name: "Schedules" }).click(),
  ]);

  expect((await initialResponsePromise).status()).toBe(200);

  const regenerateResponsePromise = waitForApiResponse(page, "/api/schedules/generate", {
    financial_basis: basis.financialBasis,
  });

  await page.getByRole("button", { name: "Generate" }).click();
  expect((await regenerateResponsePromise).status()).toBe(200);
}

test.describe("Finance reporting basis smoke", () => {
  test("keeps API basis isolation across General MIS, AS, and IND AS", async ({ page }) => {
    await loginIfNeeded(page);

    for (const basis of BASIS_CASES) {
      await openBasis(page, basis);
      await verifyMapping(page, basis);
      await verifyTrialBalance(page, basis);
      await verifyAdjustments(page, basis);
      await verifyDisclosures(page, basis);
      await verifySchedules(page, basis);
    }
  });

  test("serves favicon without 404", async ({ request }) => {
    const response = await request.get("/favicon.ico");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"] || "").toContain("image");
  });
});
