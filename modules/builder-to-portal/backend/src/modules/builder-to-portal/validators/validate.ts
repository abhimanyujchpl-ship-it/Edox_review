import type { ZodSchema } from "zod";

import { ERROR_CODES } from "../constants/errorCodes.js";
import { AppError } from "../utils/appError.js";

export function validateOrThrow<T>(schema: ZodSchema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const details = result.error.flatten();
  throw new AppError("Validation failed.", {
    statusCode: 400,
    errorCode: ERROR_CODES.VALIDATION_ERROR,
    details,
  });
}

