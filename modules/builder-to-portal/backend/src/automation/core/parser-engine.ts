import type { Frame, Page } from "playwright";

import { extractTableFromLocator } from "../parsers/tableParser.js";

function locatorTarget(page: Page, frame: Frame | null, selector: string) {
  return frame ? frame.locator(selector) : page.locator(selector);
}

export const parserEngine = {
  async extractText(page: Page, frame: Frame | null, selector: string): Promise<string> {
    const locator = locatorTarget(page, frame, selector);
    const text = await locator.first().innerText();
    return text.trim();
  },

  async extractTable(page: Page, frame: Frame | null, selector: string): Promise<{ headers: string[]; rows: string[][] }> {
    const locator = locatorTarget(page, frame, selector);
    return extractTableFromLocator(locator.first());
  },
};

