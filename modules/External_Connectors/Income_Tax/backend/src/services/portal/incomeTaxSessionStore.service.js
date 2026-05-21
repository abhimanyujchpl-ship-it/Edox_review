import { randomUUID } from "crypto";

export const INCOME_TAX_SESSION_STATUS = Object.freeze({
  INACTIVE: "inactive",
  STARTING: "starting",
  LOGGING_IN: "logging_in",
  WAITING_FOR_USER: "waiting_for_user",
  ACTIVE: "active",
  BUSY: "busy",
  EXPIRED: "expired",
  FAILED: "failed",
  CLOSING: "closing",
});

const SESSIONS = new Map();
const DEFAULT_WORKFLOW_TYPE = "deductor";
const WORKFLOW_TYPES = new Set(["deductor", "tax_payer"]);

function nowIso() {
  return new Date().toISOString();
}

function workflowTypeFromSessionKey(sessionKey = "") {
  const parts = String(sessionKey || "").split(":").filter(Boolean);
  if (!parts.length) return DEFAULT_WORKFLOW_TYPE;
  return normalizeIncomeTaxWorkflowType(parts[parts.length - 1]);
}

export function normalizeIncomeTaxWorkflowType(value = "") {
  const token = String(value || "").trim().toLowerCase();
  return WORKFLOW_TYPES.has(token) ? token : DEFAULT_WORKFLOW_TYPE;
}

export function buildIncomeTaxSessionKey(edoxUserId, companyId, workflowType) {
  return `${String(edoxUserId || "").trim()}:${String(companyId || "").trim()}:${normalizeIncomeTaxWorkflowType(workflowType)}`;
}

export function maskPortalUserId(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length <= 3) return "***";
  return `${raw.slice(0, 2)}${"*".repeat(Math.max(1, raw.length - 4))}${raw.slice(-2)}`;
}

export function getIncomeTaxSession(sessionKey) {
  const key = String(sessionKey || "").trim();
  if (!key) return null;
  return SESSIONS.get(key) || null;
}

export function listIncomeTaxSessions() {
  return Array.from(SESSIONS.entries()).map(([sessionKey, session]) => ({ sessionKey, ...session }));
}

export function upsertIncomeTaxSession(sessionKey, patch = {}) {
  const key = String(sessionKey || "").trim();
  if (!key) return null;

  const existing = getIncomeTaxSession(key);
  const createdAt = existing?.createdAt || nowIso();
  const portalSessionTime = Object.prototype.hasOwnProperty.call(patch, "portalSessionTime")
    ? String(patch.portalSessionTime ?? "").trim()
    : String(existing?.portalSessionTime ?? "").trim();

  const next = {
    sessionId: existing?.sessionId || String(patch.sessionId || randomUUID()),
    edoxUserId: String(patch.edoxUserId || existing?.edoxUserId || "").trim(),
    companyId: String(patch.companyId || existing?.companyId || "").trim(),
    workflowType: normalizeIncomeTaxWorkflowType(patch.workflowType || existing?.workflowType || DEFAULT_WORKFLOW_TYPE),
    portalUserIdMasked: String(patch.portalUserIdMasked ?? existing?.portalUserIdMasked ?? "").trim(),
    status: String(patch.status || existing?.status || INCOME_TAX_SESSION_STATUS.INACTIVE),
    context: Object.prototype.hasOwnProperty.call(patch, "context") ? (patch.context || null) : (existing?.context || null),
    page: Object.prototype.hasOwnProperty.call(patch, "page") ? (patch.page || null) : (existing?.page || null),
    profileDir: String(patch.profileDir ?? existing?.profileDir ?? "").trim(),
    portalSessionTime: portalSessionTime || null,
    createdAt,
    lastActiveAt: String(patch.lastActiveAt || existing?.lastActiveAt || createdAt),
    currentJobId: String(patch.currentJobId ?? existing?.currentJobId ?? "").trim() || null,
    error: String(patch.error ?? existing?.error ?? "").trim() || null,
    challengeType: String(patch.challengeType ?? existing?.challengeType ?? "").trim() || null,
  };

  SESSIONS.set(key, next);
  return next;
}

export function clearIncomeTaxSession(sessionKey) {
  const key = String(sessionKey || "").trim();
  if (!key) return false;
  return SESSIONS.delete(key);
}

export function touchIncomeTaxSession(sessionKey) {
  return upsertIncomeTaxSession(sessionKey, { lastActiveAt: nowIso() });
}

export function isOpenIncomeTaxPlaywrightSession(session = null) {
  if (!session) return false;
  if (!session.context || !session.page) return false;
  return true;
}

export function toPublicIncomeTaxSession(session = null, sessionKey = "") {
  if (!session) {
    return {
      sessionKey: String(sessionKey || ""),
      status: INCOME_TAX_SESSION_STATUS.INACTIVE,
      workflowType: workflowTypeFromSessionKey(sessionKey),
      active: false,
    };
  }

  return {
    sessionKey: String(sessionKey || ""),
    sessionId: session.sessionId,
    edoxUserId: session.edoxUserId,
    companyId: session.companyId,
    workflowType: normalizeIncomeTaxWorkflowType(session.workflowType || DEFAULT_WORKFLOW_TYPE),
    portalUserIdMasked: session.portalUserIdMasked || "",
    portalSessionTime: session.portalSessionTime || null,
    status: String(session.status || INCOME_TAX_SESSION_STATUS.INACTIVE),
    createdAt: session.createdAt || null,
    lastActiveAt: session.lastActiveAt || null,
    currentJobId: session.currentJobId || null,
    error: session.error || null,
    challengeType: session.challengeType || null,
    active: isOpenIncomeTaxPlaywrightSession(session),
  };
}
