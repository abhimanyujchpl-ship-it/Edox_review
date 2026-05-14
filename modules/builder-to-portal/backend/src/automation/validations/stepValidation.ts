import type { Frame, Page } from "playwright";

import type { WorkflowStepRecord } from "../../modules/builder-to-portal/dto/models.js";

type ValidationResult = {
  passed: boolean;
  message: string;
};

function targetLocator(page: Page, frame: Frame | null, selector: string) {
  return frame ? frame.locator(selector) : page.locator(selector);
}

export async function validateStepResult(input: {
  page: Page;
  frame: Frame | null;
  step: WorkflowStepRecord;
  selector: string | null;
  actionOutput: Record<string, unknown> | undefined;
}): Promise<ValidationResult> {
  const ruleType = input.step.validation_rule?.type || "none";
  if (ruleType === "none") {
    return { passed: true, message: "No validation configured." };
  }

  if (ruleType === "selector_visible" && input.selector) {
    const visible = await targetLocator(input.page, input.frame, input.selector).first().isVisible();
    return { passed: visible, message: visible ? "Selector is visible." : "Selector not visible." };
  }
  if (ruleType === "selector_hidden" && input.selector) {
    const visible = await targetLocator(input.page, input.frame, input.selector).first().isVisible();
    return { passed: !visible, message: !visible ? "Selector is hidden." : "Selector still visible." };
  }
  if (ruleType === "text_visible") {
    const expected = input.step.validation_rule?.expected || "";
    const locator = input.frame ? input.frame.getByText(expected) : input.page.getByText(expected);
    const count = await locator.count();
    return { passed: count > 0, message: count > 0 ? "Expected text found." : "Expected text not found." };
  }
  if (ruleType === "url_contains") {
    const expected = input.step.validation_rule?.expected || "";
    const currentUrl = input.page.url();
    const passed = currentUrl.includes(expected);
    return { passed, message: passed ? "URL validation passed." : `URL does not contain "${expected}".` };
  }
  if (ruleType === "table_has_rows") {
    const rows = input.actionOutput?.rows;
    const passed = Array.isArray(rows) && rows.length > 0;
    return { passed, message: passed ? "Table rows found." : "No table rows found." };
  }
  if (ruleType === "download_started") {
    const passed = Boolean(input.actionOutput?.download_started);
    return { passed, message: passed ? "Download started." : "Download did not start." };
  }
  if (ruleType === "manual_confirmed") {
    const confirmed = input.actionOutput?.manual_confirmed === true;
    return { passed: confirmed, message: confirmed ? "Manual check confirmed." : "Manual confirmation missing." };
  }
  return { passed: true, message: "Validation rule not recognized, skipped." };
}

