import { expect, test } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

test("Compliance GST is reachable through the platform backend API", async ({ request }) => {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }

  const directSidecarResponse = await request.get("http://127.0.0.1:5102/api/platform/entities");
  expect(directSidecarResponse.status()).toBe(401);
  await expect(await directSidecarResponse.json()).toMatchObject({
    success: false,
    message: "Access denied. No token provided.",
  });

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
  expect(firstLicense?.id).toBeTruthy();

  const platformResponse = await request.get("/api/compliance/gst/platform/entities", {
    headers: {
      Authorization: `Bearer ${token}`,
      "x-license-id": String(firstLicense.id),
    },
  });

  await expect(platformResponse).toBeOK();
  await expect(await platformResponse.json()).toMatchObject({
    success: true,
    data: {
      workspaceId: expect.any(Number),
      entities: expect.any(Array),
    },
  });
});
