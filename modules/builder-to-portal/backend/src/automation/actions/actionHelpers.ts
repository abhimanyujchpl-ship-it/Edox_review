import { AppError } from "../../modules/builder-to-portal/utils/appError.js";
import { ERROR_CODES } from "../../modules/builder-to-portal/constants/errorCodes.js";
import type { ActionExecutionContext } from "../shared/types.js";

export function resolveSelectorOrThrow(ctx: ActionExecutionContext): string {
  if (!ctx.step.selector_id) {
    throw new AppError(`Step "${ctx.step.step_name}" does not have selector reference.`, {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
      details: { stepId: ctx.step.id },
    });
  }
  const record = ctx.selectorMap.get(ctx.step.selector_id);
  if (!record) {
    throw new AppError(`Selector ID ${ctx.step.selector_id} is missing.`, {
      statusCode: 400,
      errorCode: ERROR_CODES.SELECTOR_NOT_FOUND,
      details: { stepId: ctx.step.id },
    });
  }
  return record.selected_selector || record.selector_value;
}

export function pickTarget(ctx: ActionExecutionContext, selector: string) {
  return ctx.frame ? ctx.frame.locator(selector).first() : ctx.page.locator(selector).first();
}

export function requireValue(ctx: ActionExecutionContext): string {
  if (!ctx.resolvedValue) {
    throw new AppError(`Step "${ctx.step.step_name}" requires a value.`, {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
      details: { stepId: ctx.step.id, valueSource: ctx.step.value_source },
    });
  }
  return ctx.resolvedValue;
}

