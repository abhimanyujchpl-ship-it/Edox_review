import type { SelectorRecord, WorkflowStepRecord } from "../../modules/builder-to-portal/dto/models.js";
import { AppError } from "../../modules/builder-to-portal/utils/appError.js";
import { ERROR_CODES } from "../../modules/builder-to-portal/constants/errorCodes.js";

export function resolveStepSelector(
  step: WorkflowStepRecord,
  selectorMap: Map<number, SelectorRecord>
): string | null {
  if (!step.selector_id) return null;
  const selector = selectorMap.get(step.selector_id);
  if (!selector) {
    throw new AppError(`Selector not found for step ${step.step_name}.`, {
      statusCode: 400,
      errorCode: ERROR_CODES.SELECTOR_NOT_FOUND,
      details: { selectorId: step.selector_id, stepId: step.id },
    });
  }
  return selector.selected_selector || selector.selector_value;
}

