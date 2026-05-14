import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import { env } from "../../config/env.js";
import { AppError } from "../../modules/builder-to-portal/utils/appError.js";
import { ERROR_CODES } from "../../modules/builder-to-portal/constants/errorCodes.js";

type ContextEntry = {
  context: BrowserContext;
  createdAt: number;
  lastUsedAt: number;
};

class BrowserManager {
  private browser: Browser | null = null;
  private contexts = new Map<string, ContextEntry>();

  private async ensureBrowser(headless: boolean): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) return this.browser;
    this.browser = await chromium.launch({ headless });
    return this.browser;
  }

  async getOrCreateContext(contextKey: string, headless: boolean): Promise<BrowserContext> {
    const existing = this.contexts.get(contextKey);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing.context;
    }
    if (this.contexts.size >= env.maxOpenSessions) {
      throw new AppError("Concurrent session limit reached.", {
        statusCode: 429,
        errorCode: ERROR_CODES.RATE_LIMITED,
        details: { maxOpenSessions: env.maxOpenSessions },
      });
    }
    const browser = await this.ensureBrowser(headless);
    const context = await browser.newContext({
      acceptDownloads: true,
    });
    this.contexts.set(contextKey, {
      context,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    });
    return context;
  }

  async getOrCreatePage(contextKey: string, headless: boolean): Promise<Page> {
    const context = await this.getOrCreateContext(contextKey, headless);
    const pages = context.pages();
    if (pages.length > 0) return pages[0];
    return context.newPage();
  }

  async closeContext(contextKey: string): Promise<void> {
    const entry = this.contexts.get(contextKey);
    if (!entry) return;
    await entry.context.close();
    this.contexts.delete(contextKey);
  }

  async shutdown(): Promise<void> {
    for (const [key, entry] of this.contexts.entries()) {
      await entry.context.close();
      this.contexts.delete(key);
    }
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }
}

export const browserManager = new BrowserManager();

