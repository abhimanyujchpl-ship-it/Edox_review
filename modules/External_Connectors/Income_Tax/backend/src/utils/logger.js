import { SENSITIVE_KEYS } from "./constants.js";

function redactSensitive(value) {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value && typeof value === "object") {
    const clone = {};
    for (const [key, nested] of Object.entries(value)) {
      const lowered = String(key || "").toLowerCase();
      clone[key] = SENSITIVE_KEYS.has(lowered) ? "***REDACTED***" : redactSensitive(nested);
    }
    return clone;
  }
  return value;
}

function log(level, message, extra = {}) {
  const now = new Date().toISOString();
  const safeExtra = redactSensitive(extra);
  const line = `[income-tax][${level}] ${now} ${message}`;
  if (level === "error") {
    console.error(line, safeExtra);
    return;
  }
  if (level === "warn") {
    console.warn(line, safeExtra);
    return;
  }
  console.log(line, safeExtra);
}

export function logInfo(message, extra = {}) {
  log("info", message, extra);
}

export function logWarn(message, extra = {}) {
  log("warn", message, extra);
}

export function logError(message, extra = {}) {
  log("error", message, extra);
}

export function redactForLog(payload) {
  return redactSensitive(payload);
}
