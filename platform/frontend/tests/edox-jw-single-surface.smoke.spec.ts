import { expect, test, type Page } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;
const SIDECAR_PORTS = new Set(["3310", "5102", "5201", "5514", "5574", "8117"]);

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
