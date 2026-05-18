import { chromium } from "playwright";

import { generateSelectorFromHtml } from "../../../automation/selectors/selectorGenerator.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import type { AuthContext } from "../dto/authContext.js";
import { portalsRepository } from "../repositories/portals.repository.js";
import { selectorsRepository } from "../repositories/selectors.repository.js";
import { AppError } from "../utils/appError.js";
import { assertSafeUrl, sanitizeOuterHtml } from "../utils/security.js";

type SelectorCreateInput = {
  portal_id: number;
  name: string;
  key: string;
  element_type: string;
  selector_type: string;
  generated_selector?: string | null;
  manual_selector?: string | null;
  selected_selector: string;
  detected_attributes: Record<string, unknown>;
  is_required: boolean;
  timeout_ms: number;
  description?: string | null;
  original_html?: string | null;
};

export const selectorsService = {
  async list(auth: AuthContext, portalId: number) {
    const portal = await portalsRepository.findById(portalId, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Portal not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    return selectorsRepository.listByPortal(portalId);
  },

  async create(auth: AuthContext, payload: SelectorCreateInput) {
    const portal = await portalsRepository.findById(payload.portal_id, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Portal not found for selector creation.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    return selectorsRepository.create({
      ...payload,
      selector_value: payload.selected_selector,
      generated_selector: payload.generated_selector ?? null,
      manual_selector: payload.manual_selector ?? null,
      description: payload.description ?? null,
      original_html: payload.original_html ?? null,
      created_by: auth.userId,
    });
  },

  async update(auth: AuthContext, selectorId: number, payload: Partial<Parameters<typeof selectorsRepository.update>[1]>) {
    const selector = await selectorsRepository.findById(selectorId);
    if (!selector) {
      throw new AppError("Selector not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.SELECTOR_NOT_FOUND,
      });
    }
    const portal = await portalsRepository.findById(selector.portal_id, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Selector out of scope.", {
        statusCode: 403,
        errorCode: ERROR_CODES.UNAUTHORIZED,
      });
    }
    return selectorsRepository.update(selectorId, {
      ...payload,
      selector_value: payload.selected_selector ?? payload.selector_value,
    });
  },

  async remove(auth: AuthContext, selectorId: number) {
    const selector = await selectorsRepository.findById(selectorId);
    if (!selector) {
      throw new AppError("Selector not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.SELECTOR_NOT_FOUND,
      });
    }
    const portal = await portalsRepository.findById(selector.portal_id, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Selector out of scope.", {
        statusCode: 403,
        errorCode: ERROR_CODES.UNAUTHORIZED,
      });
    }
    await selectorsRepository.remove(selectorId);
    return { success: true };
  },

  generate(payload: { outer_html: string }) {
    const cleaned = sanitizeOuterHtml(payload.outer_html);
    return generateSelectorFromHtml(cleaned);
  },

  async testSelector(auth: AuthContext, payload: { portal_id: number; selector: string; timeout_ms?: number; url?: string }) {
    const portal = await portalsRepository.findById(payload.portal_id, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Portal not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    const targetUrl = payload.url || portal.login_url || portal.base_url;
    assertSafeUrl(targetUrl);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: payload.timeout_ms || 30000 });
      const count = await page.locator(payload.selector).count();
      return {
        matched: count > 0,
        count,
        message: count > 0 ? "Selector matched successfully." : "Selector did not match on page.",
      };
    } finally {
      await browser.close();
    }
  },
};
