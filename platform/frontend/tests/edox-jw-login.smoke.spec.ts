import { expect, test } from "@playwright/test";

const LOGIN_USERNAME = process.env.PLAYWRIGHT_USERNAME;
const LOGIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD;

test("Edox_JW login reaches authenticated app", async ({ page }) => {
  if (!LOGIN_USERNAME || !LOGIN_PASSWORD) {
    throw new Error("Set PLAYWRIGHT_USERNAME and PLAYWRIGHT_PASSWORD before running this smoke test.");
  }

  await page.goto("/login");
  await expect(page).toHaveTitle(/Edox_JW/);

  await page.getByPlaceholder("Enter Username").fill(LOGIN_USERNAME);
  await page.getByPlaceholder("Enter Password").fill(LOGIN_PASSWORD);

  await Promise.all([
    page.waitForURL((url) => url.pathname !== "/login"),
    page.getByRole("button", { name: "Login" }).click(),
  ]);

  await expect(page).not.toHaveURL(/\/login$/);
  await expect(page.locator("#root")).toBeVisible();
});
