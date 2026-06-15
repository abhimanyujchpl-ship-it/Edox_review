import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { cn, formatDateTime } from "../lib/utils";
import { useNotifications } from "../contexts/NotificationsContext";

function formatBadgeCount(count: number) {
  if (count > 99) return "99+";
  return String(count);
}

export default function NotificationBell() {
  const navigate = useNavigate();
  const {
    enabled,
    unreadCount,
    notifications,
    loading,
    error,
    refreshNotifications,
    markNotificationRead,
    markAllRead,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void refreshNotifications();
  }, [open, refreshNotifications]);

  if (!enabled) return null;

  const ariaLabel = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications";

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((next) => !next)}
        className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
        title={ariaLabel}
        aria-label={ariaLabel}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-white"
          >
            {formatBadgeCount(unreadCount)}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2">
            <div>
              <p className="text-xs font-semibold text-slate-900">Notifications</p>
              <p className="text-[11px] text-slate-500">{unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}</p>
            </div>
            <button
              type="button"
              onClick={() => void markAllRead()}
              disabled={unreadCount === 0 || loading}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto p-2 scrollbar-light">
            {loading ? (
              <div className="px-3 py-8 text-center text-xs text-slate-500">Loading notifications...</div>
            ) : error ? (
              <div className="px-3 py-8 text-center">
                <p className="text-xs text-red-600">Could not load notifications</p>
                <p className="mt-1 text-[11px] text-slate-500">{error}</p>
                <button
                  type="button"
                  onClick={() => void refreshNotifications()}
                  className="mt-3 rounded-lg border border-slate-200 px-3 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50"
                >
                  Retry
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="text-xs font-medium text-slate-700">No notifications yet</p>
                <p className="mt-1 text-[11px] text-slate-500">You are all caught up.</p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {notifications.map((notification) => (
                  <button
                    type="button"
                    key={notification.id}
                    onClick={async () => {
                      await markNotificationRead(notification);
                      setOpen(false);
                      if (notification.action_url) {
                        navigate(notification.action_url);
                      }
                    }}
                    className={cn(
                      "w-full rounded-lg border px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50",
                      notification.is_read ? "border-slate-100 bg-white" : "border-red-100 bg-red-50/60"
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className={cn(
                          "mt-1 h-2 w-2 flex-shrink-0 rounded-full",
                          notification.is_read ? "bg-slate-300" : "bg-red-600"
                        )}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-slate-900">{notification.title}</span>
                        <span className="mt-1 line-clamp-2 block text-[11px] text-slate-600">{notification.message}</span>
                        <span className="mt-1 block truncate text-[10px] text-slate-400">
                          TEAM | {notification.client_name || "Workspace"} | {formatDateTime(notification.created_at)}
                        </span>
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 p-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate("/notifications");
              }}
              className="w-full rounded-lg px-3 py-2 text-center text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              View all notifications
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
