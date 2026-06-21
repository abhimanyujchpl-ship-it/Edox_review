import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

function readNumber(name, fallback, min = 0) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return parsed;
}

function readBoolean(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "y"].includes(String(raw).trim().toLowerCase());
}

function defaultWorkDir() {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || os.tmpdir();
    return path.join(localAppData, "Edox", "BrowserAutomationAgent");
  }
  return path.join(os.homedir(), ".edox", "browser-automation-agent");
}

export function normalizeApiBase(value) {
  const raw = String(value || "").trim();
  if (!raw) return "http://127.0.0.1:8126/api";
  return raw.replace(/\/+$/, "");
}

const envApiBase = String(process.env.EDOX_AGENT_API_BASE || "").trim();
const envAgentToken = String(process.env.EDOX_AGENT_TOKEN || "").trim();
const envPairingCode = String(process.env.EDOX_AGENT_PAIRING_CODE || "").trim();

export const config = {
  version: "0.1.0",
  apiBase: normalizeApiBase(envApiBase),
  apiBaseFromEnv: Boolean(envApiBase),
  agentId: String(process.env.EDOX_AGENT_ID || `${os.hostname()}-browser-agent`).trim(),
  agentToken: envAgentToken,
  agentTokenFromEnv: Boolean(envAgentToken),
  pairingCode: envPairingCode,
  pairingCodeFromEnv: Boolean(envPairingCode),
  workDir: path.resolve(String(process.env.EDOX_AGENT_WORK_DIR || defaultWorkDir()).trim()),
  pollIntervalMs: readNumber("EDOX_AGENT_POLL_INTERVAL_MS", 5000, 1000),
  requestTimeoutMs: readNumber("EDOX_AGENT_REQUEST_TIMEOUT_MS", 30000, 5000),
  visibleConcurrency: readNumber("EDOX_AGENT_VISIBLE_CONCURRENCY", 1, 1),
  headlessConcurrency: readNumber("EDOX_AGENT_HEADLESS_CONCURRENCY", 2, 1),
  browserChannel: String(process.env.EDOX_AGENT_BROWSER_CHANNEL || "").trim() || null,
  defaultHeadless: readBoolean("EDOX_AGENT_DEFAULT_HEADLESS", false),
  workflowSyncEnabled: readBoolean("EDOX_AGENT_WORKFLOW_SYNC_ENABLED", true),
};
