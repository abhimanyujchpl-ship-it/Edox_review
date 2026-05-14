import { AppError } from "./appError.js";
import { ERROR_CODES } from "../constants/errorCodes.js";

export function parsePositiveInt(input: string, label: string): number {
  const parsed = Number(input);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError(`${label} must be a positive integer.`, {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
      details: { input, label },
    });
  }
  return parsed;
}

