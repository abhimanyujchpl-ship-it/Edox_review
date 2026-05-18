import type { NextFunction, Request, Response } from "express";

import { env } from "../../../config/env.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { AppError } from "../utils/appError.js";

type JwtPayload = {
  sub?: string | number;
  user_id?: string | number;
  role?: string;
};

function parseNumericHeader(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function decodeJwtPayload(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = parts[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(parts[1].length / 4) * 4, "=");
    const json = Buffer.from(payload, "base64").toString("utf8");
    const parsed = JSON.parse(json) as JwtPayload;
    return parsed;
  } catch {
    return null;
  }
}

function deriveUserId(token: string | null, fallbackHeader: string | undefined): number {
  const headerId = parseNumericHeader(fallbackHeader);
  if (headerId) return headerId;
  if (!token) return 0;
  const payload = decodeJwtPayload(token);
  const value = Number(payload?.user_id ?? payload?.sub);
  if (Number.isInteger(value) && value > 0) return value;
  return 0;
}

export function authMiddleware(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.header("authorization");
  const bearerToken = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice("bearer ".length).trim()
    : null;

  if (env.requireAuth && !bearerToken) {
    next(
      new AppError("Authorization token is required.", {
        statusCode: 401,
        errorCode: ERROR_CODES.UNAUTHORIZED,
      })
    );
    return;
  }

  const licenseId = parseNumericHeader(req.header("x-license-id")) ?? 0;
  if (env.requireAuth && licenseId <= 0) {
    next(
      new AppError("x-license-id header is required.", {
        statusCode: 400,
        errorCode: ERROR_CODES.VALIDATION_ERROR,
      })
    );
    return;
  }

  const userId = deriveUserId(bearerToken, req.header("x-user-id"));
  const companyId = parseNumericHeader(req.header("x-company-id"));
  const payload = bearerToken ? decodeJwtPayload(bearerToken) : null;
  const role = (payload?.role || "").toString().toLowerCase();

  req.authContext = {
    userId: userId || 1,
    licenseId: licenseId || 1,
    companyId,
    isAdmin: role.includes("admin"),
    token: bearerToken,
  };

  next();
}
