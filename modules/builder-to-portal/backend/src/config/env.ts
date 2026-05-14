import "dotenv/config";
import path from "node:path";

function toNumber(input: string | undefined, fallback: number): number {
  const parsed = Number(input);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toBoolean(input: string | undefined, fallback: boolean): boolean {
  if (input === undefined) return fallback;
  return input.toLowerCase() === "true" || input === "1";
}

export const env = {
  host: process.env.HOST || "127.0.0.1",
  port: toNumber(process.env.PORT, 5201),
  databaseUrl: process.env.DATABASE_URL || "",
  allowInternalUrls: toBoolean(process.env.BUILDER_ALLOW_INTERNAL_URLS, false),
  maxConcurrentRuns: toNumber(process.env.BUILDER_MAX_CONCURRENT_RUNS, 3),
  maxOpenSessions: toNumber(process.env.BUILDER_MAX_OPEN_SESSIONS, 5),
  defaultTimeoutMs: toNumber(process.env.BUILDER_DEFAULT_TIMEOUT_MS, 300000),
  outputRoot: path.resolve(process.cwd(), process.env.BUILDER_OUTPUT_ROOT || "./runtime-outputs"),
  uploadRoot: path.resolve(process.cwd(), process.env.BUILDER_UPLOAD_ROOT || "./runtime-uploads"),
  requireAuth: toBoolean(process.env.BUILDER_REQUIRE_AUTH, true),
};

export function requireDatabaseUrl(): string {
  if (!env.databaseUrl) {
    throw new Error("DATABASE_URL is required for builder-to-portal backend.");
  }
  return env.databaseUrl;
}
