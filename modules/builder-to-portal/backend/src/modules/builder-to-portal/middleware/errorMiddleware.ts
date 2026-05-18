import type { NextFunction, Request, Response } from "express";

import { ERROR_CODES } from "../constants/errorCodes.js";
import { AppError } from "../utils/appError.js";
import { errorResponse } from "../utils/response.js";

export function errorMiddleware(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof AppError) {
    res.status(error.statusCode).json(
      errorResponse(error.errorCode, error.message, error.details || {})
    );
    return;
  }

  const fallbackMessage = error instanceof Error ? error.message : "Internal server error";
  res.status(500).json(
    errorResponse(ERROR_CODES.INTERNAL_ERROR, fallbackMessage, {})
  );
}

