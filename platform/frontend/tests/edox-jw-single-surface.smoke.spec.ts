import { expect, test, type Page } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;
const SIDECAR_PORTS = new Set(["3310", "4105", "5102", "5106", "5201", "5514", "5574", "8117"]);
const MASTER_ADMIN_STORAGE = {
  token: "master_admin_auth_token",
  user: "master_admin_auth_user",
};

async function login(page: Page) {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }

  await page.goto("/login");
  await page.getByPlaceholder("Enter Username").fill(LOGIN_USERNAME);
  await page.getByPlaceholder("Enter Password").fill(LOGIN_PASSWORD);
  await Promise.all([
    page.waitForURL((url) => url.pathname !== "/login"),
    page.getByRole("button", { name: "Login" }).click(),
  ]);
}

test("GST Portal browser traffic stays on the platform surface", async ({ page, baseURL }) => {
  const sidecarRequests: string[] = [];
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (isLoopback && SIDECAR_PORTS.has(url.port)) {
      sidecarRequests.push(request.url());
    }
  });

  await login(page);
  await page.goto("/module/gst-portal/workspace/companies-branches");
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(1_500);

  expect(new URL(page.url()).origin).toBe(expectedOrigin);
  expect(sidecarRequests).toEqual([]);
});

test("Tracker browser traffic stays on the platform surface", async ({ page, baseURL }) => {
  const sidecarRequests: string[] = [];
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (isLoopback && SIDECAR_PORTS.has(url.port)) {
      sidecarRequests.push(request.url());
    }
  });

  await login(page);
  await page.goto("/module/tracker/masters/dashboard");
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(1_500);

  expect(new URL(page.url()).origin).toBe(expectedOrigin);
  expect(sidecarRequests).toEqual([]);
});

test("Compliance GST browser traffic stays on the platform surface", async ({ page, baseURL }) => {
  const sidecarRequests: string[] = [];
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (isLoopback && SIDECAR_PORTS.has(url.port)) {
      sidecarRequests.push(request.url());
    }
  });

  await login(page);
  await page.goto("/module/compliance/gst/dashboard");
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(1_500);

  expect(new URL(page.url()).origin).toBe(expectedOrigin);
  expect(sidecarRequests).toEqual([]);
});

test("Payroll browser traffic stays on the platform surface", async ({ page, baseURL }) => {
  const sidecarRequests: string[] = [];
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (isLoopback && SIDECAR_PORTS.has(url.port)) {
      sidecarRequests.push(request.url());
    }
  });

  await login(page);
  await page.goto("/module/payroll/dashboard");
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(1_500);

  expect(new URL(page.url()).origin).toBe(expectedOrigin);
  expect(sidecarRequests).toEqual([]);
});

test("Master Admin browser traffic stays on the platform surface", async ({ page, baseURL }) => {
  const sidecarRequests: string[] = [];
  const expectedOrigin = new URL(baseURL || "http://127.0.0.1:5513").origin;

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (isLoopback && SIDECAR_PORTS.has(url.port)) {
      sidecarRequests.push(request.url());
    }
  });

  await page.addInitScript((storage) => {
    window.localStorage.setItem(storage.token, "single-surface-smoke-token");
    window.localStorage.setItem(
      storage.user,
      JSON.stringify({
        id: 1,
        username: "single_surface_master_admin",
        email: "single-surface@example.test",
        full_name: "Single Surface Master Admin",
        role: "MASTER_ADMIN",
        is_active: true,
      }),
    );
  }, MASTER_ADMIN_STORAGE);

  await page.goto("/master-admin/dashboard");
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#root")).toBeVisible();
  await page.waitForTimeout(1_500);

  expect(new URL(page.url()).origin).toBe(expectedOrigin);
  expect(sidecarRequests).toEqual([]);
});
