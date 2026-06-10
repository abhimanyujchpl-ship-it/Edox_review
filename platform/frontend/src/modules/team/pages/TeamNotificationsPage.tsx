import { useEffect, useMemo, useState } from "react";
import { Bell, CheckCheck, RefreshCw, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useToast } from "../../../contexts/ToastContext";
import { formatDateTime } from "../../../lib/utils";
import {
  clearReadTeamNotifications,
  deleteTeamNotification,
  getTeamClientDropdown,
  getTeamNotificationPreferences,
  getTeamNotificationUnreadCount,
  getTeamNotifications,
  markAllTeamNotificationsRead,
  teamErrorMessage,
  updateTeamNotification,
  updateTeamNotificationPreferences,
  type TeamClientDropdownOption,
  type TeamNotification,
  type TeamNotificationPreferences,
} from "../api";
import { useTeamSelectedClientId } from "../teamSelection";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamStatusChip from "../components/TeamStatusChip";
import { TeamBadge, TeamEmptyState, TeamErrorState, TeamLoadingState, TeamPageHeader, TeamPanel, TeamStatCard, TeamStatGrid, teamInputClass, teamPrimaryButtonClass, teamSecondaryButtonClass } from "../components/TeamScaffold";

function labelize(value: string | null | undefined) {
  return String(value || "-").replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

const PREF_KEYS: Array<keyof TeamNotificationPreferences> = ["tasks", "approvals", "chat", "clients", "checklist", "mentions", "daily_summary", "email_digest"];
type NotificationConfirmAction = { type: "delete"; row: TeamNotification } | { type: "clearRead" } | null;

export default function TeamNotificationsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [clientId, setClientId] = useState<number | "">(selectedClientId ?? "");
  const [rows, setRows] = useState<TeamNotification[]>([]);
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [preferences, setPreferences] = useState<TeamNotificationPreferences | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState<"all" | "unread" | "read">("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmAction, setConfirmAction] = useState<NotificationConfirmAction>(null);

  useEffect(() => setClientId(selectedClientId ?? ""), [selectedClientId]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [clientRows, notificationRows, count, prefs] = await Promise.all([
        getTeamClientDropdown(),
        getTeamNotifications(clientId || null),
        getTeamNotificationUnreadCount(),
        getTeamNotificationPreferences(),
      ]);
      setClients(clientRows);
      setRows(notificationRows);
      setUnreadCount(count);
      setPreferences(prefs);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM notifications."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const visibleRows = useMemo(() => rows.filter((row) => filter === "all" || (filter === "unread" ? !row.is_read : row.is_read)), [filter, rows]);

  async function toggleRead(row: TeamNotification) {
    await updateTeamNotification(row.id, !row.is_read);
    toast.success(!row.is_read ? "Notification marked read." : "Notification marked unread.");
    await load();
  }

  async function savePreferences() {
    if (!preferences) return;
    setBusy(true);
    try {
      await updateTeamNotificationPreferences(preferences);
      toast.success("Notification preferences saved.");
      await load();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not save preferences."));
    } finally {
      setBusy(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction.type === "delete") {
        await deleteTeamNotification(confirmAction.row.id);
        toast.success("Notification deleted.");
      } else {
        await clearReadTeamNotifications();
        toast.success("Read notifications cleared.");
      }
      await load();
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, "Could not update notifications."));
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  }

  return (
    <div className="space-y-5">
      <TeamPageHeader
        title="Notifications"
        description="Workspace alerts for tasks, approvals, chat, clients, checklist, and TEAM activity."
        actions={<><select value={clientId} onChange={(event) => setClientId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}><option value="">All TEAM Clients</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}</select><button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" />Refresh</button></>}
      />
      <TeamErrorState message={error} />
      <TeamStatGrid>
        <TeamStatCard label="Unread" value={unreadCount} helper="Across accessible clients" />
        <TeamStatCard label="Visible" value={visibleRows.length} helper={`Filter: ${labelize(filter)}`} />
        <TeamStatCard label="Total Loaded" value={rows.length} helper="Latest 100 notifications" />
      </TeamStatGrid>

      <TeamPanel
        title="Notification Center"
        actions={<><button onClick={async () => { await markAllTeamNotificationsRead(); toast.success("All notifications marked read."); await load(); }} className={teamSecondaryButtonClass}><CheckCheck className="mr-2 h-4 w-4" />Mark All Read</button><button onClick={() => setConfirmAction({ type: "clearRead" })} className={teamSecondaryButtonClass}><Trash2 className="mr-2 h-4 w-4" />Clear Read</button></>}
      >
        <div className="mb-4 flex flex-wrap gap-2">{(["all", "unread", "read"] as const).map((item) => <button key={item} onClick={() => setFilter(item)} className={filter === item ? teamPrimaryButtonClass : teamSecondaryButtonClass}>{labelize(item)}</button>)}</div>
        {loading ? <TeamLoadingState message="Loading notifications..." /> : visibleRows.length ? (
          <div className="space-y-3">
            {visibleRows.map((row) => (
              <div key={row.id} className={`rounded-2xl border p-4 ${row.is_read ? "border-slate-200 bg-white" : "border-slate-300 bg-slate-50"}`}>
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2"><Bell className="h-4 w-4 text-slate-600" /><p className="font-semibold text-slate-900">{row.title}</p><TeamStatusChip value={row.is_read ? "read" : "unread"} /><TeamBadge label={labelize(row.type || row.category)} tone="sky" /></div>
                    <p className="mt-2 text-sm text-slate-600">{row.message}</p>
                    <p className="mt-2 text-xs text-slate-400">{row.client_name || "Workspace"} · {formatDateTime(row.created_at)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {row.action_url ? <button onClick={() => navigate(row.action_url || "/team/notifications")} className={teamSecondaryButtonClass}>Open</button> : null}
                    <button onClick={() => toggleRead(row)} className={teamSecondaryButtonClass}>{row.is_read ? "Mark Unread" : "Mark Read"}</button>
                    <button onClick={() => setConfirmAction({ type: "delete", row })} className={teamSecondaryButtonClass}>Delete</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : <TeamEmptyState message="No notifications match this filter." />}
      </TeamPanel>
      <TeamConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "clearRead" ? "Clear Read Notifications" : "Delete Notification"}
        message={confirmAction?.type === "clearRead" ? "Clear all read TEAM notifications from this view?" : `Delete "${confirmAction?.row.title || "this notification"}"?`}
        confirmLabel={confirmAction?.type === "clearRead" ? "Clear" : "Delete"}
        destructive
        busy={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void runConfirmedAction()}
      />

      <TeamPanel title="Notification Preferences" description="Configure which TEAM events should notify you.">
        {preferences ? (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              {PREF_KEYS.map((key) => <label key={key} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600"><input type="checkbox" checked={Boolean(preferences[key])} onChange={(event) => setPreferences({ ...preferences, [key]: event.target.checked })} />{labelize(key)}</label>)}
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <label><span className="mb-1 block text-xs font-semibold text-slate-600">Quiet hours start</span><input value={preferences.quiet_hours_start || ""} onChange={(event) => setPreferences({ ...preferences, quiet_hours_start: event.target.value })} className={teamInputClass} placeholder="22:00" /></label>
              <label><span className="mb-1 block text-xs font-semibold text-slate-600">Quiet hours end</span><input value={preferences.quiet_hours_end || ""} onChange={(event) => setPreferences({ ...preferences, quiet_hours_end: event.target.value })} className={teamInputClass} placeholder="08:00" /></label>
              <button onClick={savePreferences} disabled={busy} className={`${teamPrimaryButtonClass} mt-6`}>Save Preferences</button>
            </div>
          </div>
        ) : <TeamEmptyState message="Preferences are not available." />}
      </TeamPanel>
    </div>
  );
}
