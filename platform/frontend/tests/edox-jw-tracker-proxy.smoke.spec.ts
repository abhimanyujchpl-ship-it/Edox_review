import { expect, test } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

test("Tracker is reachable through the platform backend API without requiring the sidecar", async ({ request }) => {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }

  let directSidecarStatus: number | "unreachable" = "unreachable";
  try {
    const directSidecarResponse = await request.get("http://127.0.0.1:5201/api/entities", {
      timeout: 2_000,
    });
    directSidecarStatus = directSidecarResponse.status();
  } catch {
    directSidecarStatus = "unreachable";
  }
  expect(directSidecarStatus === "unreachable" || directSidecarStatus >= 400).toBeTruthy();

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
  const trackerResponse = await request.get("/api/tracker/health", {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(firstLicense?.id ? { "x-license-id": String(firstLicense.id) } : {}),
    },
  });

  await expect(trackerResponse).toBeOK();
  await expect(await trackerResponse.json()).toMatchObject({
    status: "ok",
    module: "tracker",
  });

  const entitiesResponse = await request.get("/api/tracker/entities", {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(firstLicense?.id ? { "x-license-id": String(firstLicense.id) } : {}),
    },
  });

  await expect(entitiesResponse).toBeOK();
  expect(Array.isArray(await entitiesResponse.json())).toBeTruthy();
});
