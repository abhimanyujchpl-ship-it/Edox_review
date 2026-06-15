import { useEffect, useMemo, useState } from "react";
import { Bell, CheckCheck, Grid3X3, RefreshCw, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

import NotificationBell from "../components/NotificationBell";
import { useNotifications } from "../contexts/NotificationsContext";
import { useAuth } from "../contexts/AuthContext";
import { hasEntityAccess } from "../lib/permissions";
import { cn, formatDateTime } from "../lib/utils";
import {
  deleteTeamNotification,
  getTeamNotificationUnreadCount,
  getTeamNotifications,
  markAllTeamNotificationsRead,
  teamErrorMessage,
  updateTeamNotification,
  type TeamNotification,
} from "../modules/team/api";

type ReadFilter = "all" | "unread" | "read";

function labelize(value: string | null | undefined) {
  return String(value || "-").replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { refreshUnreadCount } = useNotifications();
  const hasTeamNotifications = hasEntityAccess(user, "team", "notifications");
  const [rows, setRows] = useState<TeamNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [readFilter, setReadFilter] = useState<ReadFilter>("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [visibleCount, setVisibleCount] = useState(20);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    if (!hasTeamNotifications) {
      setRows([]);
      setUnreadCount(0);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [notificationRows, count] = await Promise.all([
        getTeamNotifications(),
        getTeamNotificationUnreadCount(),
      ]);
      setRows(notificationRows);
      setUnreadCount(count);
      await refreshUnreadCount();
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load notifications."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTeamNotifications]);

  useEffect(() => {
    const handleRefresh = () => {
      void load();
    };
    window.addEventListener("edox-notifications-changed", handleRefresh);
    window.addEventListener("selected-license-id-change", handleRefresh);
    window.addEventListener("selected-company-id-change", handleRefresh);
    return () => {
      window.removeEventListener("edox-notifications-changed", handleRefresh);
      window.removeEventListener("selected-license-id-change", handleRefresh);
      window.removeEventListener("selected-company-id-change", handleRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTeamNotifications]);

  const typeOptions = useMemo(() => {
    const values = new Set<string>();
    rows.forEach((row) => {
      const value = row.type || row.category;
      if (value) values.add(value);
    });
    return Array.from(values).sort((a, b) => labelize(a).localeCompare(labelize(b)));
  }, [rows]);

  const filteredRows = useMemo(
    () =>
      rows.filter((row) => {
        if (readFilter === "unread" && row.is_read) return false;
        if (readFilter === "read" && !row.is_read) return false;
        if (typeFilter !== "all" && (row.type || row.category) !== typeFilter) return false;
        return true;
      }),
    [readFilter, rows, typeFilter]
  );

  const visibleRows = filteredRows.slice(0, visibleCount);

  async function markRead(row: TeamNotification) {
    if (row.is_read) return;
    setBusyId(row.id);
    try {
      await updateTeamNotification(row.id, true);
      await load();
    } catch (markError) {
      setError(teamErrorMessage(markError, "Could not mark notification read."));
    } finally {
      setBusyId(null);
    }
  }

  async function openNotification(row: TeamNotification) {
    await markRead(row);
    if (row.action_url) {
      navigate(row.action_url);
    }
  }

  async function markAllRead() {
    setBusyAll(true);
    try {
      await markAllTeamNotificationsRead();
      await load();
    } catch (markError) {
      setError(teamErrorMessage(markError, "Could not mark all notifications read."));
    } finally {
      setBusyAll(false);
    }
  }

  async function deleteNotification(row: TeamNotification) {
    setBusyId(row.id);
    try {
      await deleteTeamNotification(row.id);
      await load();
    } catch (deleteError) {
      setError(teamErrorMessage(deleteError, "Could not delete notification."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 p-6 md:p-10">
      <div className="mx-auto max-w-7xl space-y-5">
        <header className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition-colors hover:bg-slate-800"
              title="Top-Level Modules"
            >
              <Grid3X3 className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-900">Notifications</h1>
              <p className="truncate text-xs text-slate-500">
                {unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}` : "You are all caught up."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <NotificationBell />
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void markAllRead()}
              disabled={unreadCount === 0 || busyAll}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-white"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          </div>
        </header>

        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap gap-2">
              {(["all", "unread", "read"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setReadFilter(item);
                    setVisibleCount(20);
                  }}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                    readFilter === item ? "bg-slate-900 text-white" : "border border-slate-200 text-slate-600 hover:bg-slate-50"
                  )}
                >
                  {labelize(item)}
                </button>
              ))}
            </div>
            <select
              value={typeFilter}
              onChange={(event) => {
                setTypeFilter(event.target.value);
                setVisibleCount(20);
              }}
              className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-600 outline-none focus:border-slate-400"
            >
              <option value="all">All Types</option>
              {typeOptions.map((item) => (
                <option key={item} value={item}>
                  {labelize(item)}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="flex min-h-60 items-center justify-center text-xs text-slate-500">
              <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              Loading notifications...
            </div>
          ) : error ? (
            <div className="min-h-60 py-12 text-center">
              <p className="text-sm font-semibold text-red-600">Could not load notifications</p>
              <p className="mt-1 text-xs text-slate-500">{error}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-4 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Retry
              </button>
            </div>
          ) : !hasTeamNotifications ? (
            <div className="min-h-60 py-12 text-center">
              <p className="text-sm font-semibold text-slate-700">No notifications yet</p>
              <p className="mt-1 text-xs text-slate-500">Notifications are not available for your current access.</p>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="min-h-60 py-12 text-center">
              <p className="text-sm font-semibold text-slate-700">No notifications yet</p>
              <p className="mt-1 text-xs text-slate-500">You are all caught up.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {visibleRows.map((row) => (
                <div
                  key={row.id}
                  className={cn(
                    "rounded-xl border p-4 transition-colors",
                    row.is_read ? "border-slate-200 bg-white" : "border-red-100 bg-red-50/60"
                  )}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <button
                      type="button"
                      onClick={() => void openNotification(row)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className={cn("h-2 w-2 rounded-full", row.is_read ? "bg-slate-300" : "bg-red-600")} />
                        <Bell className="h-4 w-4 text-slate-500" />
                        <p className={cn("truncate text-sm text-slate-900", row.is_read ? "font-medium" : "font-bold")}>{row.title}</p>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">TEAM</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                          {labelize(row.type || row.category)}
                        </span>
                      </div>
                      <p className="mt-2 text-sm text-slate-600">{row.message}</p>
                      <p className="mt-2 text-xs text-slate-400">
                        {row.client_name || "Workspace"} | {formatDateTime(row.created_at)}
                      </p>
                    </button>
                    <div className="flex flex-wrap gap-2">
                      {!row.is_read ? (
                        <button
                          type="button"
                          onClick={() => void markRead(row)}
                          disabled={busyId === row.id}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
                        >
                          Mark Read
                        </button>
                      ) : null}
                      {row.action_url ? (
                        <button
                          type="button"
                          onClick={() => void openNotification(row)}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50"
                        >
                          Open
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void deleteNotification(row)}
                        disabled={busyId === row.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:text-slate-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {visibleRows.length < filteredRows.length ? (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((count) => count + 20)}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50"
                  >
                    Load more
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
