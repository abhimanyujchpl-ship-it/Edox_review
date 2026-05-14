import { URL } from "node:url";

import { env } from "../../../config/env.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { AppError } from "./appError.js";

const PRIVATE_IPV4_PATTERNS = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

function isPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "localhost") return true;
  if (lower.endsWith(".local")) return true;
  if (PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(lower))) return true;
  if (lower.startsWith("::1") || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80")) {
    return true;
  }
  return false;
}

export function assertSafeUrl(input: string) {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new AppError("Invalid URL.", {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
      details: { input },
    });
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new AppError("Only HTTP/HTTPS URLs are allowed.", {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
      details: { protocol: parsed.protocol },
    });
  }
  if (!env.allowInternalUrls && isPrivateHost(parsed.hostname)) {
    throw new AppError("Internal network URLs are blocked.", {
      statusCode: 403,
      errorCode: ERROR_CODES.FORBIDDEN_URL,
      details: { host: parsed.hostname },
    });
  }
}

export function sanitizeOuterHtml(input: string): string {
  const withoutScript = input.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "");
  const withoutStyle = withoutScript.replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "");
  const trimmed = withoutStyle.trim();
  if (!trimmed) {
    throw new AppError("HTML content is empty after sanitization.", {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
    });
  }
  return trimmed.slice(0, 150000);
}
