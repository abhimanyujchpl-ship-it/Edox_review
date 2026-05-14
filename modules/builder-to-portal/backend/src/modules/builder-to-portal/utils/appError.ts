import type { ErrorCode } from "../constants/errorCodes.js";
import { ERROR_CODES } from "../constants/errorCodes.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: ErrorCode;
  public readonly details: Record<string, unknown> | null;

  constructor(
    message: string,
    options?: {
      statusCode?: number;
      errorCode?: ErrorCode;
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = options?.statusCode ?? 500;
    this.errorCode = options?.errorCode ?? ERROR_CODES.INTERNAL_ERROR;
    this.details = options?.details ?? null;
  }
}

