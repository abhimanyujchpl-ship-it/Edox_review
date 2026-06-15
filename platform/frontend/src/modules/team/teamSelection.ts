import { useEffect, useState } from "react";

export const TEAM_SELECTED_CLIENT_KEY = "team_selected_client_id";
export const TEAM_SELECTED_CLIENT_EVENT = "team-selected-client-change";

function parseClientId(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function getStoredTeamClientId(): number | null {
  return parseClientId(localStorage.getItem(TEAM_SELECTED_CLIENT_KEY));
}

export function setStoredTeamClientId(clientId: number | null) {
  if (clientId && clientId > 0) {
    localStorage.setItem(TEAM_SELECTED_CLIENT_KEY, String(clientId));
  } else {
    localStorage.removeItem(TEAM_SELECTED_CLIENT_KEY);
  }
  window.dispatchEvent(new CustomEvent(TEAM_SELECTED_CLIENT_EVENT, { detail: { clientId } }));
}

export function useTeamSelectedClientId() {
  const [selectedClientId, setSelectedClientId] = useState<number | null>(() => getStoredTeamClientId());

  useEffect(() => {
    const syncFromStorage = () => {
      setSelectedClientId(getStoredTeamClientId());
    };

    const onSelectedClientChange = (event: Event) => {
      const payload = (event as CustomEvent<{ clientId?: number | null }>).detail;
      if (payload && Object.prototype.hasOwnProperty.call(payload, "clientId")) {
        setSelectedClientId(payload.clientId ?? null);
        return;
      }
      syncFromStorage();
    };

    window.addEventListener(TEAM_SELECTED_CLIENT_EVENT, onSelectedClientChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    return () => {
      window.removeEventListener(TEAM_SELECTED_CLIENT_EVENT, onSelectedClientChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
    };
  }, []);

  return { selectedClientId };
}
