import { AppError } from "../../modules/builder-to-portal/utils/appError.js";
import { ERROR_CODES } from "../../modules/builder-to-portal/constants/errorCodes.js";
import { pickTarget, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const switchFrameAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  const frameHandle = await pickTarget(ctx, selector).elementHandle();
  const frame = frameHandle ? await frameHandle.contentFrame() : null;
  if (!frame) {
    throw new AppError("Unable to resolve frame for selector.", {
      statusCode: 400,
      errorCode: ERROR_CODES.SELECTOR_NOT_FOUND,
      details: { selector },
    });
  }
  return {
    switchToFrame: frame,
    message: `Switched to frame: ${selector}`,
  };
};

