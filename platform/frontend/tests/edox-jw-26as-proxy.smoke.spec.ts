import { expect, test } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;
const ALLOW_EXISTING_26AS_SIDECAR = process.env.ALLOW_EXISTING_26AS_SIDECAR === "true";

test("26AS is reachable only through the platform backend API", async ({ request }) => {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }

  let directSidecarReachable = false;
  try {
    await request.get("http://127.0.0.1:3310/api/compliance_26as/dashboard", {
      failOnStatusCode: false,
      timeout: 1000,
    });
    directSidecarReachable = true;
  } catch {
    directSidecarReachable = false;
  }
  if (!ALLOW_EXISTING_26AS_SIDECAR) {
    expect(directSidecarReachable).toBeFalsy();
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

  const dashboardResponse = await request.get("/api/compliance_26as/dashboard", {
    headers: authHeaders,
  });

  await expect(dashboardResponse).toBeOK();
  await expect(await dashboardResponse.json()).toMatchObject({
    totalClients: expect.any(Number),
    total26AS: expect.any(Number),
    totalBooks: expect.any(Number),
  });
});
