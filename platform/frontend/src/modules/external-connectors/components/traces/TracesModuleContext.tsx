import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { fetchTracesSessionStatus } from "../../services/tracesApi";
import { getTracesEntityStore, patchTracesEntityStore } from "../../services/tracesStore";
import { useSelectedCompanyId } from "./useSelectedCompanyId";
import TracesToast from "./TracesToast";
import type { TracesToastState, TracesToastTone } from "./useTracesToast";

type SessionState = {
  apiStatus: string;
  hasValidSession: boolean;
  lastCheckedAt?: string;
  tanNumber?: string | null;
};

type RowsByEntity = Record<string, unknown[]>;

type TracesModuleContextValue = {
  entityId: string;
  apiStatus: string;
  hasValidSession: boolean;
  isTraceActive: boolean;
  refreshStatus: (entityId?: string) => Promise<SessionState>;
  setSessionStatus: (entityId: string, patch: Partial<SessionState>) => void;
  runOperation: <T>(operation: () => Promise<T>) => Promise<T>;
  showToast: (type: TracesToastTone, message: string) => void;
  showSuccess: (message: string) => void;
  showError: (message: string) => void;
  getDownloadsRows: (entityId?: string) => unknown[];
  setDownloadsRows: (entityId: string, rows: unknown[]) => void;
  getStatementRows: (entityId?: string) => unknown[];
  setStatementRows: (entityId: string, rows: unknown[]) => void;
  getDownloadHistory: (entityId?: string) => unknown[];
  setDownloadHistory: (entityId: string, rows: unknown[]) => void;
};

const TracesModuleContext = createContext<TracesModuleContextValue | null>(null);

function normalizeStatus(raw: unknown) {
  return String(raw || "INACTIVE").toUpperCase();
}

function emptySession(): SessionState {
  return {
    apiStatus: "INACTIVE",
    hasValidSession: false,
    lastCheckedAt: new Date().toISOString(),
  };
}

function readEntityRows(entityId: string, key: "rows" | "statementRows" | "downloadHistory") {
  const cached = getTracesEntityStore(entityId);
  const rows = cached[key];
  return Array.isArray(rows) ? rows : [];
}

export function useTracesModuleContext() {
  return useContext(TracesModuleContext);
}

export function TracesModuleProvider({ children }: { children: ReactNode }) {
  const entityId = useSelectedCompanyId();
  const location = useLocation();
  const isTracesRoute = location.pathname.includes("/module/external-connectors/traces")
    || location.pathname.includes("/module/compliance/tds/portal-session-manager/traces");
  const [sessionsByEntity, setSessionsByEntity] = useState<Record<string, SessionState>>({});
  const [downloadsRowsByEntity, setDownloadsRowsByEntity] = useState<RowsByEntity>({});
  const [statementRowsByEntity, setStatementRowsByEntity] = useState<RowsByEntity>({});
  const [downloadHistoryByEntity, setDownloadHistoryByEntity] = useState<RowsByEntity>({});
  const [activeOperations, setActiveOperations] = useState(0);
  const [toast, setToast] = useState<TracesToastState | null>(null);
  const sessionsRef = useRef<Record<string, SessionState>>({});
  const hideTimerRef = useRef<number | null>(null);
  const removeTimerRef = useRef<number | null>(null);

  const currentSession = sessionsByEntity[entityId] || emptySession();
  const isTraceActive = currentSession.hasValidSession === true || currentSession.apiStatus === "ACTIVE";

  const clearToastTimers = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (removeTimerRef.current) {
      window.clearTimeout(removeTimerRef.current);
      removeTimerRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(() => {
    clearToastTimers();
    setToast((current) => (current ? { ...current, visible: false } : current));
    removeTimerRef.current = window.setTimeout(() => {
      setToast(null);
      removeTimerRef.current = null;
    }, 260);
  }, [clearToastTimers]);

  const showToast = useCallback(
    (tone: TracesToastTone, message: string) => {
      clearToastTimers();
      const id = Date.now();
      setToast({ id, tone, message, visible: false });
      window.setTimeout(() => {
        setToast((current) => (current && current.id === id ? { ...current, visible: true } : current));
      }, 10);
      hideTimerRef.current = window.setTimeout(() => {
        dismissToast();
      }, 5000);
    },
    [clearToastTimers, dismissToast],
  );

  const showSuccess = useCallback((message: string) => showToast("success", message), [showToast]);
  const showError = useCallback((message: string) => showToast("error", message), [showToast]);

  const setSessionStatus = useCallback((targetEntityId: string, patch: Partial<SessionState>) => {
    const key = String(targetEntityId || "").trim();
    if (!key) return;
    setSessionsByEntity((current) => {
      const previous = current[key] || emptySession();
      const next = {
        ...previous,
        ...patch,
        apiStatus: normalizeStatus(patch.apiStatus ?? previous.apiStatus),
        hasValidSession: Boolean(patch.hasValidSession ?? previous.hasValidSession),
        lastCheckedAt: patch.lastCheckedAt || new Date().toISOString(),
      };
      sessionsRef.current = { ...sessionsRef.current, [key]: next };
      return { ...current, [key]: next };
    });
    patchTracesEntityStore(key, {
      apiStatus: normalizeStatus(patch.apiStatus ?? sessionsByEntity[key]?.apiStatus),
      hasValidSession: Boolean(patch.hasValidSession ?? sessionsByEntity[key]?.hasValidSession),
    });
  }, [sessionsByEntity]);

  const refreshStatus = useCallback(
    async (requestedEntityId?: string) => {
      const targetEntityId = String(requestedEntityId || entityId || "").trim();
      if (!targetEntityId) {
        return emptySession();
      }

      try {
        const status = await fetchTracesSessionStatus(targetEntityId);
        const nextStatus = normalizeStatus(status?.apiStatus || status?.sessionStatus);
        const nextSession = {
          apiStatus: nextStatus,
          hasValidSession: Boolean(status?.hasValidSession) || nextStatus === "ACTIVE",
          tanNumber: status?.tanNumber || null,
          lastCheckedAt: new Date().toISOString(),
        };
        const previous = sessionsRef.current[targetEntityId];
        const wasActive = Boolean(previous?.hasValidSession) || previous?.apiStatus === "ACTIVE";
        const isActiveNow = nextSession.hasValidSession || nextSession.apiStatus === "ACTIVE";
        sessionsRef.current = { ...sessionsRef.current, [targetEntityId]: nextSession };
        setSessionsByEntity((current) => ({ ...current, [targetEntityId]: nextSession }));
        patchTracesEntityStore(targetEntityId, {
          apiStatus: nextSession.apiStatus,
          hasValidSession: nextSession.hasValidSession,
        });
        if (previous && wasActive !== isActiveNow) {
          if (isActiveNow) {
            showSuccess("TRACES session is active.");
          } else {
            showError("TRACES session timed out. Please login again.");
          }
        }
        console.log("[traces][frontend-status]", {
          entityId: targetEntityId,
          apiStatus: nextSession.apiStatus,
          hasValidSession: nextSession.hasValidSession,
        });
        return nextSession;
      } catch {
        const inactive = emptySession();
        sessionsRef.current = { ...sessionsRef.current, [targetEntityId]: inactive };
        setSessionsByEntity((current) => ({ ...current, [targetEntityId]: inactive }));
        patchTracesEntityStore(targetEntityId, { apiStatus: "INACTIVE", hasValidSession: false });
        return inactive;
      }
    },
    [entityId, showError, showSuccess],
  );

  const runOperation = useCallback(async <T,>(operation: () => Promise<T>) => {
    setActiveOperations((count) => count + 1);
    try {
      return await operation();
    } finally {
      setActiveOperations((count) => Math.max(0, count - 1));
    }
  }, []);

  const getDownloadsRows = useCallback(
    (requestedEntityId?: string) => {
      const key = String(requestedEntityId || entityId || "").trim();
      if (!key) return [];
      return downloadsRowsByEntity[key] || readEntityRows(key, "rows");
    },
    [downloadsRowsByEntity, entityId],
  );

  const setDownloadsRows = useCallback((targetEntityId: string, rows: unknown[]) => {
    const key = String(targetEntityId || "").trim();
    if (!key) return;
    const nextRows = Array.isArray(rows) ? rows : [];
    setDownloadsRowsByEntity((current) => ({ ...current, [key]: nextRows }));
    patchTracesEntityStore(key, { rows: nextRows });
  }, []);

  const getStatementRows = useCallback(
    (requestedEntityId?: string) => {
      const key = String(requestedEntityId || entityId || "").trim();
      if (!key) return [];
      return statementRowsByEntity[key] || readEntityRows(key, "statementRows");
    },
    [statementRowsByEntity, entityId],
  );

  const setStatementRows = useCallback((targetEntityId: string, rows: unknown[]) => {
    const key = String(targetEntityId || "").trim();
    if (!key) return;
    const nextRows = Array.isArray(rows) ? rows : [];
    setStatementRowsByEntity((current) => ({ ...current, [key]: nextRows }));
    patchTracesEntityStore(key, { statementRows: nextRows });
  }, []);

  const getDownloadHistory = useCallback(
    (requestedEntityId?: string) => {
      const key = String(requestedEntityId || entityId || "").trim();
      if (!key) return [];
      return downloadHistoryByEntity[key] || readEntityRows(key, "downloadHistory");
    },
    [downloadHistoryByEntity, entityId],
  );

  const setDownloadHistory = useCallback((targetEntityId: string, rows: unknown[]) => {
    const key = String(targetEntityId || "").trim();
    if (!key) return;
    const nextRows = Array.isArray(rows) ? rows : [];
    setDownloadHistoryByEntity((current) => ({ ...current, [key]: nextRows }));
    patchTracesEntityStore(key, { downloadHistory: nextRows });
  }, []);

  useEffect(() => {
    if (!isTracesRoute) return;
    if (!entityId) return;
    const cached = getTracesEntityStore(entityId);
    if (cached.apiStatus || cached.hasValidSession) {
      setSessionsByEntity((current) => ({
        ...current,
        [entityId]: {
          apiStatus: normalizeStatus(cached.apiStatus),
          hasValidSession: Boolean(cached.hasValidSession) || normalizeStatus(cached.apiStatus) === "ACTIVE",
          lastCheckedAt: cached.updatedAt,
        },
      }));
      sessionsRef.current = {
        ...sessionsRef.current,
        [entityId]: {
          apiStatus: normalizeStatus(cached.apiStatus),
          hasValidSession: Boolean(cached.hasValidSession) || normalizeStatus(cached.apiStatus) === "ACTIVE",
          lastCheckedAt: cached.updatedAt,
        },
      };
    }
    setDownloadsRowsByEntity((current) => ({ ...current, [entityId]: readEntityRows(entityId, "rows") }));
    setStatementRowsByEntity((current) => ({ ...current, [entityId]: readEntityRows(entityId, "statementRows") }));
    setDownloadHistoryByEntity((current) => ({ ...current, [entityId]: readEntityRows(entityId, "downloadHistory") }));
    void refreshStatus(entityId);
  }, [entityId, isTracesRoute, refreshStatus]);

  useEffect(() => {
    if (!isTracesRoute) return;
    if (!entityId) return;
    const intervalId = window.setInterval(() => {
      if (activeOperations > 0) return;
      void refreshStatus(entityId);
    }, 30000);
    const onFocus = () => {
      if (activeOperations > 0) return;
      void refreshStatus(entityId);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
    };
  }, [activeOperations, entityId, isTracesRoute, refreshStatus]);

  useEffect(() => () => clearToastTimers(), [clearToastTimers]);

  const value = useMemo<TracesModuleContextValue>(
    () => ({
      entityId,
      apiStatus: currentSession.apiStatus,
      hasValidSession: currentSession.hasValidSession,
      isTraceActive,
      refreshStatus,
      setSessionStatus,
      runOperation,
      showToast,
      showSuccess,
      showError,
      getDownloadsRows,
      setDownloadsRows,
      getStatementRows,
      setStatementRows,
      getDownloadHistory,
      setDownloadHistory,
    }),
    [
      entityId,
      currentSession.apiStatus,
      currentSession.hasValidSession,
      isTraceActive,
      refreshStatus,
      setSessionStatus,
      runOperation,
      showToast,
      showSuccess,
      showError,
      getDownloadsRows,
      setDownloadsRows,
      getStatementRows,
      setStatementRows,
      getDownloadHistory,
      setDownloadHistory,
    ],
  );

  return (
    <TracesModuleContext.Provider value={value}>
      {children}
      <TracesToast toast={toast} onClose={dismissToast} />
    </TracesModuleContext.Provider>
  );
}
