import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { useAuth } from "../../contexts/AuthContext";
import { hasEntityAccess } from "../../lib/permissions";
import {
  getStoredTeamClientId,
  setStoredTeamClientId,
  TEAM_SELECTED_CLIENT_EVENT,
} from "./teamSelection";
import { canPerformTeamAction, type TeamActionKey, type TeamPermissionContext } from "./permissions";

const TEAM_SELECTED_PROJECT_KEY = "team_selected_project_id";
const TEAM_SELECTED_PROJECT_EVENT = "team-selected-project-change";

export type TeamFeatureKey =
  | "dashboard"
  | "projects"
  | "tasks"
  | "task_calendar"
  | "approvals"
  | "clients"
  | "client_checklist"
  | "recurring_tasks"
  | "chat"
  | "attachments"
  | "notifications"
  | "activity_log"
  | "admin_analytics"
  | "share_links"
  | "team_settings"
  | "saved_views"
  | "global_search";

type TeamReloadCounters = Record<string, number>;

type TeamContextValue = {
  selectedClientId: number | null;
  setSelectedClientId: (clientId: number | null) => void;
  selectedProjectId: number | null;
  setSelectedProjectId: (projectId: number | null) => void;
  reloadCounters: TeamReloadCounters;
  bumpReload: (scope?: string) => void;
  bumpReloadCounter: (scope?: string) => void;
  permissions: string[];
  visibleFeatures: Record<TeamFeatureKey, boolean>;
  hasFeatureAccess: (featureKey: TeamFeatureKey) => boolean;
  canPerformAction: (actionKey: TeamActionKey, context?: TeamPermissionContext) => boolean;
};

const TeamContext = createContext<TeamContextValue | null>(null);

function parseStoredProjectId(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getStoredTeamProjectId() {
  return parseStoredProjectId(localStorage.getItem(TEAM_SELECTED_PROJECT_KEY));
}

function setStoredTeamProjectId(projectId: number | null) {
  if (projectId && projectId > 0) {
    localStorage.setItem(TEAM_SELECTED_PROJECT_KEY, String(projectId));
  } else {
    localStorage.removeItem(TEAM_SELECTED_PROJECT_KEY);
  }
  window.dispatchEvent(new CustomEvent(TEAM_SELECTED_PROJECT_EVENT, { detail: { projectId } }));
}

const TEAM_FEATURE_KEYS: TeamFeatureKey[] = [
  "dashboard",
  "projects",
  "tasks",
  "task_calendar",
  "approvals",
  "clients",
  "client_checklist",
  "recurring_tasks",
  "chat",
  "attachments",
  "notifications",
  "activity_log",
  "admin_analytics",
  "share_links",
  "team_settings",
  "saved_views",
  "global_search",
];

export function TeamProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [selectedClientId, setSelectedClientIdState] = useState<number | null>(() => getStoredTeamClientId());
  const [selectedProjectId, setSelectedProjectIdState] = useState<number | null>(() => getStoredTeamProjectId());
  const [reloadCounters, setReloadCounters] = useState<TeamReloadCounters>({ global: 0 });

  useEffect(() => {
    const syncClient = (event?: Event) => {
      const detail = (event as CustomEvent<{ clientId?: number | null }> | undefined)?.detail;
      if (detail && Object.prototype.hasOwnProperty.call(detail, "clientId")) {
        setSelectedClientIdState(detail.clientId ?? null);
        return;
      }
      setSelectedClientIdState(getStoredTeamClientId());
    };

    const syncProject = (event?: Event) => {
      const detail = (event as CustomEvent<{ projectId?: number | null }> | undefined)?.detail;
      if (detail && Object.prototype.hasOwnProperty.call(detail, "projectId")) {
        setSelectedProjectIdState(detail.projectId ?? null);
        return;
      }
      setSelectedProjectIdState(getStoredTeamProjectId());
    };

    window.addEventListener(TEAM_SELECTED_CLIENT_EVENT, syncClient as EventListener);
    window.addEventListener(TEAM_SELECTED_PROJECT_EVENT, syncProject as EventListener);
    window.addEventListener("storage", syncClient);
    window.addEventListener("storage", syncProject);
    window.addEventListener("focus", syncClient);
    window.addEventListener("focus", syncProject);
    return () => {
      window.removeEventListener(TEAM_SELECTED_CLIENT_EVENT, syncClient as EventListener);
      window.removeEventListener(TEAM_SELECTED_PROJECT_EVENT, syncProject as EventListener);
      window.removeEventListener("storage", syncClient);
      window.removeEventListener("storage", syncProject);
      window.removeEventListener("focus", syncClient);
      window.removeEventListener("focus", syncProject);
    };
  }, []);

  const setSelectedClientId = useCallback((clientId: number | null) => {
    setStoredTeamClientId(clientId);
    setSelectedClientIdState(clientId);
  }, []);

  const setSelectedProjectId = useCallback((projectId: number | null) => {
    setStoredTeamProjectId(projectId);
    setSelectedProjectIdState(projectId);
  }, []);

  const bumpReloadCounter = useCallback((scope = "global") => {
    setReloadCounters((current) => ({
      ...current,
      [scope]: (current[scope] || 0) + 1,
      global: scope === "global" ? (current.global || 0) + 1 : current.global || 0,
    }));
  }, []);

  const visibleFeatures = useMemo(() => {
    const next = {} as Record<TeamFeatureKey, boolean>;
    for (const featureKey of TEAM_FEATURE_KEYS) {
      next[featureKey] = hasEntityAccess(user, "team", featureKey);
    }
    return next;
  }, [user]);

  const permissions = useMemo(() => user?.permissions || [], [user?.permissions]);

  const hasFeatureAccess = useCallback(
    (featureKey: TeamFeatureKey) => visibleFeatures[featureKey],
    [visibleFeatures],
  );

  const canPerformAction = useCallback(
    (actionKey: TeamActionKey, context: TeamPermissionContext = {}) => canPerformTeamAction(user, actionKey, context),
    [user],
  );

  const value = useMemo<TeamContextValue>(
    () => ({
      selectedClientId,
      setSelectedClientId,
      selectedProjectId,
      setSelectedProjectId,
      reloadCounters,
      bumpReload: bumpReloadCounter,
      bumpReloadCounter,
      permissions,
      visibleFeatures,
      hasFeatureAccess,
      canPerformAction,
    }),
    [
      bumpReloadCounter,
      hasFeatureAccess,
      canPerformAction,
      permissions,
      reloadCounters,
      selectedClientId,
      selectedProjectId,
      setSelectedClientId,
      setSelectedProjectId,
      visibleFeatures,
    ],
  );

  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>;
}

export function useTeamContext() {
  const context = useContext(TeamContext);
  if (!context) {
    throw new Error("useTeamContext must be used within TeamProvider.");
  }
  return context;
}
