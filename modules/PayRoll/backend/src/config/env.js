import "dotenv/config";

function parseNumber(value, fallback) {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const env = {
  host: process.env.PAYROLL_HOST || "127.0.0.1",
  port: parseNumber(process.env.PORT || process.env.PAYROLL_PORT, 5106),
  gatewayToken: process.env.PAYROLL_GATEWAY_TOKEN || "change-me-payroll-gateway-token",
  databaseUrl: process.env.DATABASE_URL || "",
  dbPoolMax: parseNumber(process.env.PAYROLL_DB_POOL_MAX || process.env.DB_POOL_MAX, 4),
  dbPoolMin: parseNumber(process.env.PAYROLL_DB_POOL_MIN || process.env.DB_POOL_MIN, 0),
  dbIdleTimeoutMs: parseNumber(process.env.PAYROLL_DB_IDLE_TIMEOUT_MS, 30000),
  dbConnectTimeoutMs: parseNumber(process.env.PAYROLL_DB_CONNECT_TIMEOUT_MS, 15000)
};

if (!env.databaseUrl) {
  throw new Error("DATABASE_URL is required for payroll backend.");
}