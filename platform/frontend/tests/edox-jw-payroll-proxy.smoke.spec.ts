import { expect, test } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

test("Payroll stays behind the platform backend API", async ({ request }) => {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }

  const loginResponse = await request.post("/api/auth/login", {
    data: {
      username: LOGIN_USERNAME,
      password: LOGIN_PASSWORD,
    },
  });
  expect(loginResponse.ok()).toBeTruthy();

  const loginPayload = await loginResponse.json();
  const token = loginPayload.access_token || loginPayload.token;
  expect(token).toBeTruthy();

  const firstLicense = loginPayload.user?.accessible_licenses?.[0];
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    ...(firstLicense?.id ? { "x-license-id": String(firstLicense.id) } : {}),
  };

  const platformHealthResponse = await request.get("/api/payroll/health", {
    headers: authHeaders,
  });

  if (platformHealthResponse.status() === 403) {
    await expect(await platformHealthResponse.json()).toMatchObject({
      detail: "You do not have access to this module.",
    });
    return;
  }

  await expect(platformHealthResponse).toBeOK();
  await expect(await platformHealthResponse.json()).toMatchObject({
    module: "Payroll",
    status: "ready",
    backend: "platform",
  });

  const directSidecarResponse = await request.get("http://127.0.0.1:5106/api/payroll/menu");
  expect(directSidecarResponse.status()).toBe(401);
  await expect(await directSidecarResponse.json()).toMatchObject({
    detail: "Unauthorized gateway token",
  });
});
