import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getIncomeTaxSessionStatus, type IncomeTaxWorkflowType } from "../api/incomeTaxApi";

const POLL_INTERVAL_MS = 30_000;
const ACTIVE_STATUS_SET = new Set(["active", "busy", "running"]);
const SESSION_REQUIRED_CODES = new Set([
  "SESSION_REQUIRED",
  "SESSION_INACTIVE",
  "SESSION_EXPIRED",
  "SESSION_NOT_FOUND",
]);

type SessionStoreEntry = {
  key: string;
  companyId: string;
  workflowType: IncomeTaxWorkflowType;
  status: string;
  hasValidSession: boolean;
  sessionActive: boolean;
  sessionId: string | null;
  sessionStartedAt: string | null;
  lastActiveAt: string | null;
  serverNow: string | null;
  sessionTimeSeconds: number;
  sessionTimeLabel: string;
  baseSessionTimeSeconds: number;
  baseCapturedAtMs: number;
  message: string;
  error: string | null;
  stale: boolean;
  updatedAtMs: number;
};

type SessionPatch = Partial<Omit<SessionStoreEntry, "key" | "companyId" | "workflowType">>;

type UseIncomeTaxSessionStatusResult = {
  key: string;
  status: string;
  hasValidSession: boolean;
  sessionActive: boolean;
  sessionId: string | null;
  sessionStartedAt: string | null;
  lastActiveAt: string | null;
  serverNow: string | null;
  sessionTimeSeconds: number;
  sessionTimeLabel: string;
  message: string;
  error: string | null;
  stale: boolean;
  loading: boolean;
  refreshSessionStatus: () => Promise<SessionStoreEntry>;
  patchSessionStatus: (patch: SessionPatch) => SessionStoreEntry;
};

const SESSION_STORE = new Map<string, SessionStoreEntry>();
const SESSION_LISTENERS = new Map<string, Set<() => void>>();

function normalizeWorkflowType(value: IncomeTaxWorkflowType | string | null | undefined): IncomeTaxWorkflowType {
  const token = String(value || "").trim().toLowerCase();
  if (token === "tax_payer") return "tax_payer";
  return "deductor";
}

export function isIncomeTaxSessionActiveStatus(status: unknown, hasValidSession = false) {
  if (hasValidSession) return true;
  const token = String(status || "").trim().toLowerCase();
  return ACTIVE_STATUS_SET.has(token);
}

function buildCacheKey(companyId: string, workflowType: IncomeTaxWorkflowType) {
  return `${String(companyId || "").trim()}:${normalizeWorkflowType(workflowType)}`;
}

function toIsoString(value: unknown) {
  const text = String(value || "").trim();
  if (!text) return null;
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function parseDurationLabelToSeconds(value: unknown) {
  const text = String(value || "").trim();
  if (!text) return 0;
  const match = text.match(/(\d{1,2})\s*:\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?/);
  if (!match) return 0;
  const first = Number(match[1] || 0);
  const second = Number(match[2] || 0);
  const third = Number(match[3] || 0);
  if (match[3] != null) {
    return Math.max(0, (first * 3600) + (second * 60) + third);
  }
  return Math.max(0, (first * 60) + second);
}

function formatDurationLabel(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function normalizeStatusToken(value: unknown) {
  const token = String(value || "").trim().toLowerCase();
  if (token === "running") return "busy";
  if (!token) return "inactive";
  return token;
}

function buildInitialEntry(companyId: string, workflowType: IncomeTaxWorkflowType): SessionStoreEntry {
  const key = buildCacheKey(companyId, workflowType);
  return {
    key,
    companyId: String(companyId || "").trim(),
    workflowType: normalizeWorkflowType(workflowType),
    status: "inactive",
    hasValidSession: false,
    sessionActive: false,
    sessionId: null,
    sessionStartedAt: null,
    lastActiveAt: null,
    serverNow: null,
    sessionTimeSeconds: 0,
    sessionTimeLabel: "--:--",
    baseSessionTimeSeconds: 0,
    baseCapturedAtMs: Date.now(),
    message: "",
    error: null,
    stale: false,
    updatedAtMs: Date.now(),
  };
}

function getStoreEntry(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const key = buildCacheKey(companyId, workflowType);
  return SESSION_STORE.get(key) || buildInitialEntry(companyId, workflowType);
}

function emitSessionUpdate(key: string) {
  const listeners = SESSION_LISTENERS.get(key);
  if (!listeners || listeners.size === 0) return;
  listeners.forEach((notify) => {
    try {
      notify();
    } catch {
      // no-op
    }
  });
}

function writeSessionEntry(entry: SessionStoreEntry) {
  SESSION_STORE.set(entry.key, entry);
  emitSessionUpdate(entry.key);
  return entry;
}

function subscribeSessionEntry(key: string, notify: () => void) {
  const listeners = SESSION_LISTENERS.get(key) ?? new Set<() => void>();
  listeners.add(notify);
  SESSION_LISTENERS.set(key, listeners);
  return () => {
    const current = SESSION_LISTENERS.get(key);
    if (!current) return;
    current.delete(notify);
    if (current.size === 0) {
      SESSION_LISTENERS.delete(key);
    }
  };
}

function deriveBaseSessionSeconds(raw: Record<string, any>, prev: SessionStoreEntry) {
  const explicitSeconds = Number(raw?.sessionTimeSeconds);
  if (Number.isFinite(explicitSeconds) && explicitSeconds >= 0) {
    return Math.floor(explicitSeconds);
  }

  const explicitLabel = String(raw?.sessionTimeLabel || raw?.portalSessionTime || raw?.session?.portalSessionTime || "").trim();
  const parsedFromLabel = parseDurationLabelToSeconds(explicitLabel);
  if (parsedFromLabel > 0) return parsedFromLabel;

  const startedAtIso = toIsoString(raw?.sessionStartedAt || raw?.session?.sessionStartedAt || raw?.createdAt || raw?.session?.createdAt);
  const serverNowIso = toIsoString(raw?.serverNow || raw?.session?.serverNow);
  const startedMs = startedAtIso ? Date.parse(startedAtIso) : NaN;
  const serverNowMs = serverNowIso ? Date.parse(serverNowIso) : NaN;
  if (!Number.isNaN(startedMs) && !Number.isNaN(serverNowMs) && serverNowMs >= startedMs) {
    return Math.floor((serverNowMs - startedMs) / 1000);
  }

  if (prev.sessionActive) {
    const elapsed = Math.max(0, Math.floor((Date.now() - prev.baseCapturedAtMs) / 1000));
    return Math.max(0, prev.baseSessionTimeSeconds + elapsed);
  }

  return 0;
}

function normalizeSessionResponse(
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  raw: Record<string, any>,
  prev: SessionStoreEntry,
): SessionStoreEntry {
  const nowMs = Date.now();
  const status = normalizeStatusToken(raw?.status || raw?.session?.status || "inactive");
  const hasValidSession = Boolean(raw?.hasValidSession ?? raw?.session?.hasValidSession ?? false);
  const sessionActive = isIncomeTaxSessionActiveStatus(status, hasValidSession);
  const normalizedStatus = sessionActive && !isIncomeTaxSessionActiveStatus(status, false) ? "active" : status;
  const sessionId = String(raw?.sessionId || raw?.session?.sessionId || "").trim() || null;
  const sessionStartedAt = toIsoString(raw?.sessionStartedAt || raw?.session?.sessionStartedAt || raw?.createdAt || raw?.session?.createdAt);
  const lastActiveAt = toIsoString(raw?.lastActiveAt || raw?.session?.lastActiveAt);
  const serverNow = toIsoString(raw?.serverNow || raw?.session?.serverNow);
  const baseSessionTimeSeconds = sessionActive ? deriveBaseSessionSeconds(raw, prev) : 0;

  return {
    key: buildCacheKey(companyId, workflowType),
    companyId: String(companyId || "").trim(),
    workflowType: normalizeWorkflowType(workflowType),
    status: normalizedStatus,
    hasValidSession,
    sessionActive,
    sessionId,
    sessionStartedAt,
    lastActiveAt,
    serverNow,
    sessionTimeSeconds: sessionActive ? baseSessionTimeSeconds : 0,
    sessionTimeLabel: sessionActive ? formatDurationLabel(baseSessionTimeSeconds) : "--:--",
    baseSessionTimeSeconds,
    baseCapturedAtMs: nowMs,
    message: String(raw?.message || prev.message || "").trim(),
    error: raw?.error ? String(raw.error) : null,
    stale: false,
    updatedAtMs: nowMs,
  };
}

function isSessionRequiredError(error: any) {
  const code = String(error?.response?.data?.code || "").trim().toUpperCase();
  if (SESSION_REQUIRED_CODES.has(code)) return true;
  const detail = String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || "").toLowerCase();
  return detail.includes("session is inactive") || detail.includes("session required") || detail.includes("session expired") || detail.includes("session has expired");
}

function isSessionExpiredError(error: any) {
  const code = String(error?.response?.data?.code || "").trim().toUpperCase();
  if (code === "SESSION_EXPIRED") return true;
  const detail = String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || "").toLowerCase();
  return detail.includes("session expired")
    || detail.includes("session has expired")
    || detail.includes("sessionexpire");
}

export function useIncomeTaxSessionStatus(
  companyId: string | null | undefined,
  workflowType: IncomeTaxWorkflowType,
): UseIncomeTaxSessionStatusResult {
  const normalizedCompanyId = String(companyId || "").trim();
  const normalizedWorkflowType = normalizeWorkflowType(workflowType);
  const key = buildCacheKey(normalizedCompanyId, normalizedWorkflowType);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [entry, setEntry] = useState<SessionStoreEntry>(() => getStoreEntry(normalizedCompanyId, normalizedWorkflowType));
  const sequenceRef = useRef(0);

  useEffect(() => {
    setEntry(getStoreEntry(normalizedCompanyId, normalizedWorkflowType));
    const unsubscribe = subscribeSessionEntry(key, () => {
      setEntry(getStoreEntry(normalizedCompanyId, normalizedWorkflowType));
    });
    return () => unsubscribe();
  }, [key, normalizedCompanyId, normalizedWorkflowType]);

  const refreshSessionStatus = useCallback(async () => {
    const currentSequence = ++sequenceRef.current;
    if (!normalizedCompanyId) {
      const fallback = writeSessionEntry(buildInitialEntry("", normalizedWorkflowType));
      return fallback;
    }
    setLoading(true);
    const previous = getStoreEntry(normalizedCompanyId, normalizedWorkflowType);
    try {
      const response = await getIncomeTaxSessionStatus(normalizedCompanyId, normalizedWorkflowType);
      if (currentSequence !== sequenceRef.current) {
        return getStoreEntry(normalizedCompanyId, normalizedWorkflowType);
      }
      const normalized = normalizeSessionResponse(
        normalizedCompanyId,
        normalizedWorkflowType,
        (response || {}) as Record<string, any>,
        previous,
      );
      return writeSessionEntry(normalized);
    } catch (error: any) {
      if (currentSequence !== sequenceRef.current) {
        return getStoreEntry(normalizedCompanyId, normalizedWorkflowType);
      }
      if (isSessionRequiredError(error)) {
        const expiredSignal = isSessionExpiredError(error);
        const forcedInactive = {
          ...previous,
          status: expiredSignal ? "expired" : "inactive",
          hasValidSession: false,
          sessionActive: false,
          sessionId: null,
          sessionStartedAt: null,
          lastActiveAt: previous.lastActiveAt,
          sessionTimeSeconds: 0,
          sessionTimeLabel: "--:--",
          baseSessionTimeSeconds: 0,
          baseCapturedAtMs: Date.now(),
          stale: false,
          error: String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || "").trim() || null,
          updatedAtMs: Date.now(),
        };
        return writeSessionEntry(forcedInactive);
      }

      const staleEntry = {
        ...previous,
        stale: true,
        error: String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || "").trim() || previous.error,
        updatedAtMs: Date.now(),
      };
      return writeSessionEntry(staleEntry);
    } finally {
      setLoading(false);
    }
  }, [normalizedCompanyId, normalizedWorkflowType]);

  useEffect(() => {
    if (!normalizedCompanyId) return;
    void refreshSessionStatus();
  }, [normalizedCompanyId, normalizedWorkflowType, refreshSessionStatus]);

  useEffect(() => {
    if (!normalizedCompanyId) return;
    const timer = window.setInterval(() => {
      void refreshSessionStatus();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [normalizedCompanyId, normalizedWorkflowType, refreshSessionStatus]);

  useEffect(() => {
    if (!normalizedCompanyId) return;
    const onFocus = () => void refreshSessionStatus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [normalizedCompanyId, normalizedWorkflowType, refreshSessionStatus]);

  useEffect(() => {
    if (!entry.sessionActive) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [entry.key, entry.sessionActive, entry.baseCapturedAtMs]);

  const computedSessionTime = useMemo(() => {
    if (!entry.sessionActive) return { sessionTimeSeconds: 0, sessionTimeLabel: "--:--" };
    const elapsed = Math.max(0, Math.floor((Date.now() - entry.baseCapturedAtMs) / 1000));
    const seconds = Math.max(0, entry.baseSessionTimeSeconds + elapsed);
    return { sessionTimeSeconds: seconds, sessionTimeLabel: formatDurationLabel(seconds) };
  }, [entry, tick]);

  const patchSessionStatus = useCallback((patch: SessionPatch) => {
    const previous = getStoreEntry(normalizedCompanyId, normalizedWorkflowType);
    const nextStatus = normalizeStatusToken(patch.status ?? previous.status);
    const nextHasValidSession = patch.hasValidSession ?? previous.hasValidSession;
    const nextSessionActive = patch.sessionActive ?? isIncomeTaxSessionActiveStatus(nextStatus, Boolean(nextHasValidSession));
    const baseSecondsCandidate = Number(patch.baseSessionTimeSeconds ?? previous.baseSessionTimeSeconds);
    const nextBaseSeconds = Number.isFinite(baseSecondsCandidate) ? Math.max(0, Math.floor(baseSecondsCandidate)) : previous.baseSessionTimeSeconds;
    const next: SessionStoreEntry = {
      ...previous,
      ...patch,
      key: previous.key,
      companyId: previous.companyId,
      workflowType: previous.workflowType,
      status: nextStatus,
      hasValidSession: Boolean(nextHasValidSession),
      sessionActive: nextSessionActive,
      sessionTimeSeconds: nextSessionActive ? nextBaseSeconds : 0,
      sessionTimeLabel: nextSessionActive ? formatDurationLabel(nextBaseSeconds) : "--:--",
      baseSessionTimeSeconds: nextSessionActive ? nextBaseSeconds : 0,
      baseCapturedAtMs: Date.now(),
      updatedAtMs: Date.now(),
      stale: patch.stale ?? false,
    };
    return writeSessionEntry(next);
  }, [normalizedCompanyId, normalizedWorkflowType]);

  return {
    key: entry.key,
    status: entry.status,
    hasValidSession: entry.hasValidSession,
    sessionActive: entry.sessionActive,
    sessionId: entry.sessionId,
    sessionStartedAt: entry.sessionStartedAt,
    lastActiveAt: entry.lastActiveAt,
    serverNow: entry.serverNow,
    sessionTimeSeconds: computedSessionTime.sessionTimeSeconds,
    sessionTimeLabel: computedSessionTime.sessionTimeLabel,
    message: entry.message,
    error: entry.error,
    stale: entry.stale,
    loading,
    refreshSessionStatus,
    patchSessionStatus,
  };
}
