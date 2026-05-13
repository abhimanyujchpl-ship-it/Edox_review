import { useCallback, useEffect, useState } from "react";
import { fetchTracesSessionStatus } from "../../services/tracesApi";
import { useTracesModuleContext } from "./TracesModuleContext";

export function useTracesSessionStatus(entityId?: string, pollMs = 30000) {
  const shared = useTracesModuleContext();
  const [apiStatus, setApiStatus] = useState<string>("INACTIVE");
  const [hasValidSession, setHasValidSession] = useState(false);

  const refreshStatus = useCallback(async () => {
    const currentEntityId = (entityId || "").trim() || (window.localStorage.getItem("selected_company_id") || "").trim();
    if (!currentEntityId) {
      setApiStatus("INACTIVE");
      setHasValidSession(false);
      return;
    }
    try {
      const status = await fetchTracesSessionStatus(currentEntityId);
      const nextApiStatus = String(status?.apiStatus || status?.sessionStatus || "INACTIVE").toUpperCase();
      const nextHasValidSession = Boolean(status?.hasValidSession);
      setApiStatus(nextApiStatus);
      setHasValidSession(nextHasValidSession);
      console.log("[traces][frontend-status]", {
        entityId: currentEntityId,
        apiStatus: nextApiStatus,
        hasValidSession: nextHasValidSession,
      });
    } catch {
      setApiStatus("INACTIVE");
      setHasValidSession(false);
    }
  }, [entityId]);

  useEffect(() => {
    if (shared) return;
    refreshStatus();
    const intervalId = window.setInterval(refreshStatus, pollMs);
    const onFocus = () => {
      refreshStatus();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
    };
  }, [pollMs, refreshStatus, entityId, shared]);

  if (shared) {
    const currentEntityId = (entityId || shared.entityId || "").trim();
    const sharedRefresh = async () => {
      await shared.refreshStatus(currentEntityId);
    };
    return {
      apiStatus: shared.apiStatus,
      hasValidSession: shared.hasValidSession,
      isTraceActive: shared.isTraceActive,
      refreshStatus: sharedRefresh,
    };
  }

  const isTraceActive = hasValidSession === true || apiStatus === "ACTIVE";
  return { apiStatus, hasValidSession, isTraceActive, refreshStatus };
}
