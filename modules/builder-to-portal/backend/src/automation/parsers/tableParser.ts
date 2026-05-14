import type { Locator } from "playwright";

export async function extractTableFromLocator(locator: Locator): Promise<{
  headers: string[];
  rows: string[][];
}> {
  const headers = await locator.locator("thead th").allInnerTexts();
  const rowLocators = locator.locator("tbody tr");
  const rowCount = await rowLocators.count();
  const rows: string[][] = [];

  for (let index = 0; index < rowCount; index += 1) {
    const row = rowLocators.nth(index);
    const cols = await row.locator("th,td").allInnerTexts();
    rows.push(cols.map((value) => value.trim()));
  }

  return {
    headers: headers.map((value) => value.trim()),
    rows,
  };
}

