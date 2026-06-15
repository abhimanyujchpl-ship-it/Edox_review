import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { SELECTED_LICENSE_EVENT } from "../lib/authStorage";
import { hasEntityAccess } from "../lib/permissions";
import { useAuth } from "./AuthContext";
import {
  getTeamNotificationUnreadCount,
  getTeamNotifications,
  markAllTeamNotificationsRead,
  updateTeamNotification,
  type TeamNotification,
} from "../modules/team/api";

export const NOTIFICATIONS_CHANGED_EVENT = "edox-notifications-changed";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const POLL_INTERVAL_MS = 30_000;

type NotificationsContextShape = {
  enabled: boolean;
  unreadCount: number;
  notifications: TeamNotification[];
  loading: boolean;
  error: string;
  refreshUnreadCount: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (notification: TeamNotification) => Promise<void>;
  markAllRead: () => Promise<void>;
};

const NotificationsContext = createContext<NotificationsContextShape | null>(null);

function canUseTeamNotifications(user: ReturnType<typeof useAuth>["user"]) {
  return hasEntityAccess(user, "team", "notifications");
}

function extractMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "response" in error) {
    const response = (error as { response?: { data?: { detail?: unknown } } }).response;
    const detail = response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

export function notifyNotificationsChanged() {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user, selectedLicenseId } = useAuth();
  const enabled = canUseTeamNotifications(user);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<TeamNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const resetState = useCallback(() => {
    setUnreadCount(0);
    setNotifications([]);
    setError("");
    setLoading(false);
  }, []);

  const refreshUnreadCount = useCallback(async () => {
    if (!enabled) {
      resetState();
      return;
    }
    try {
      const count = await getTeamNotificationUnreadCount();
      setUnreadCount(count);
      setError("");
    } catch (refreshError) {
      setUnreadCount(0);
      setError(extractMessage(refreshError, "Could not load notifications."));
    }
  }, [enabled, resetState]);

  const refreshNotifications = useCallback(async () => {
    if (!enabled) {
      resetState();
      return;
    }
    setLoading(true);
    try {
      const [rows, count] = await Promise.all([
        getTeamNotifications(),
        getTeamNotificationUnreadCount(),
      ]);
      setNotifications(rows.slice(0, 8));
      setUnreadCount(count);
      setError("");
    } catch (refreshError) {
      setNotifications([]);
      setUnreadCount(0);
      setError(extractMessage(refreshError, "Could not load notifications."));
    } finally {
      setLoading(false);
    }
  }, [enabled, resetState]);

  const markNotificationRead = useCallback(
    async (notification: TeamNotification) => {
      if (!enabled) return;
      if (!notification.is_read) {
        await updateTeamNotification(notification.id, true);
      }
      await refreshNotifications();
    },
    [enabled, refreshNotifications]
  );

  const markAllRead = useCallback(async () => {
    if (!enabled) return;
    await markAllTeamNotificationsRead();
    await refreshNotifications();
  }, [enabled, refreshNotifications]);

  useEffect(() => {
    if (!enabled) {
      resetState();
      return;
    }
    void refreshUnreadCount();
  }, [enabled, refreshUnreadCount, resetState, selectedLicenseId, user?.id, user?.updated_at, user?.permission_version]);

  useEffect(() => {
    if (!enabled) return;
    const intervalId = window.setInterval(() => {
      void refreshUnreadCount();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [enabled, refreshUnreadCount]);

  useEffect(() => {
    if (!enabled) return;
    const handleRefresh = () => {
      void refreshUnreadCount();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, handleRefresh);
    window.addEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
    window.addEventListener(SELECTED_COMPANY_EVENT, handleRefresh);
    return () => {
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, handleRefresh);
      window.removeEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleRefresh);
    };
  }, [enabled, refreshUnreadCount]);

  const value = useMemo<NotificationsContextShape>(
    () => ({
      enabled,
      unreadCount,
      notifications,
      loading,
      error,
      refreshUnreadCount,
      refreshNotifications,
      markNotificationRead,
      markAllRead,
    }),
    [enabled, error, loading, markAllRead, markNotificationRead, notifications, refreshNotifications, refreshUnreadCount, unreadCount]
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error("useNotifications must be used inside NotificationsProvider");
  }
  return context;
}
