import { useEffect, useMemo, useState } from "react";
import { Copy, RefreshCw, RotateCcw } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { formatDateTime } from "../../../lib/utils";
import {
  createTeamShareLink,
  getTeamShareLinks,
  getTeamTasks,
  revokeTeamShareLink,
  teamErrorMessage,
  updateTeamShareLinkExpiry,
  type TeamShareLink,
  type TeamTask,
} from "../api";
import TeamDataTable from "../components/TeamDataTable";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamPermissionGate from "../components/TeamPermissionGate";
import {
  TeamBadge,
  TeamEmptyState,
  TeamFieldError,
  TeamLoadingState,
  TeamPageHeader,
  TeamPanel,
  TeamValidationSummary,
  teamFieldErrorClass,
  teamInputClass,
  teamPrimaryButtonClass,
  teamSecondaryButtonClass,
} from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

const COLUMNS = [
  ["task_code", "Task Code"],
  ["title", "Task Name"],
  ["project", "Project"],
  ["client", "Client"],
  ["assignee_name", "Assignee Name"],
  ["stage", "Stage"],
  ["status", "Status"],
  ["priority", "Priority"],
  ["due_date", "Due Date"],
  ["target_date", "Target Date"],
  ["completion_percentage", "Completion %"],
  ["category", "Category"],
  ["section", "Section"],
  ["tags", "Tags"],
  ["notes", "Notes"],
  ["description", "Description"],
  ["estimated_hours", "Estimated Hours"],
  ["actual_hours", "Actual Hours"],
  ["assignee_email", "Assignee Email"],
  ["external_id", "External ID"],
] as const;

function tone(status: string) {
  if (status === "active") return "emerald" as const;
  if (status === "expired") return "amber" as const;
  if (status === "revoked") return "rose" as const;
  return "slate" as const;
}

export default function TeamShareLinksPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [links, setLinks] = useState<TeamShareLink[]>([]);
  const [tasks, setTasks] = useState<TeamTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState("");
  const [selectedTasks, setSelectedTasks] = useState<number[]>([]);
  const [columns, setColumns] = useState<string[]>(["task_code", "title", "project", "client", "status", "priority", "due_date"]);
  const [protection, setProtection] = useState("open");
  const [password, setPassword] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [expiryEdits, setExpiryEdits] = useState<Record<number, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [revokeTarget, setRevokeTarget] = useState<TeamShareLink | null>(null);

  const publicOrigin = useMemo(() => window.location.origin, []);

  async function load() {
    setLoading(true);
    try {
      const [linkRows, taskRows] = await Promise.all([getTeamShareLinks(selectedClientId), getTeamTasks(selectedClientId, true)]);
      setLinks(linkRows);
      setTasks(taskRows);
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not load share links."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [selectedClientId]);

  function toggleTask(taskId: number) {
    setSelectedTasks((current) => current.includes(taskId) ? current.filter((id) => id !== taskId) : [...current, taskId]);
  }

  function toggleColumn(column: string) {
    setColumns((current) => current.includes(column) ? current.filter((item) => item !== column) : [...current, column]);
  }

  async function handleCreate() {
    const errors: Record<string, string> = {};
    if (!label.trim()) errors.label = "Enter a share link name.";
    if (!selectedTasks.length) errors.tasks = "Select at least one task.";
    if (!columns.length) errors.columns = "Select at least one column.";
    if (protection === "password" && password.trim().length < 8) errors.password = "Password must be at least 8 characters.";
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) errors.expiresAt = "Expiry must be a future date.";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return toast.error("Please fix the highlighted TEAM share link fields.");
    setSaving(true);
    try {
      await createTeamShareLink({
        client_id: selectedClientId || null,
        feature_key: "tasks",
        label: label.trim(),
        target_path: "/team/share",
        task_ids: selectedTasks,
        allowed_columns: columns,
        protection,
        password: protection === "password" ? password : null,
        expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
      toast.success("Share link created.");
      setLabel("");
      setSelectedTasks([]);
      setPassword("");
      setExpiresAt("");
      setFieldErrors({});
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not create share link."));
    } finally {
      setSaving(false);
    }
  }

  async function copyLink(row: TeamShareLink) {
    const url = `${publicOrigin}${row.public_url || `/team/share/${row.slug || row.token}`}`;
    await navigator.clipboard.writeText(url);
    toast.success("Share link copied.");
  }

  async function revoke(row: TeamShareLink) {
    try {
      await revokeTeamShareLink(row.id);
      toast.success("Share link revoked.");
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not revoke share link."));
    } finally {
      setRevokeTarget(null);
    }
  }

  async function updateExpiry(row: TeamShareLink) {
    const value = expiryEdits[row.id];
    if (!value || new Date(value).getTime() <= Date.now()) return toast.error("Enter a future expiry date.");
    try {
      await updateTeamShareLinkExpiry(row.id, new Date(value).toISOString());
      toast.success("Expiry updated.");
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not update expiry."));
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader title="Share Links" description="Create public task snapshots with selected columns, optional password protection, and expiry." actions={<button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</button>} />

      <TeamPanel title="Create Share Link">
        <TeamValidationSummary errors={fieldErrors} />
        <div className="grid gap-4 lg:grid-cols-4">
          <div>
            <input value={label} onChange={(event) => setLabel(event.target.value)} className={`${teamInputClass} ${teamFieldErrorClass(Boolean(fieldErrors.label))}`} placeholder="Client task status snapshot" />
            <TeamFieldError message={fieldErrors.label} />
          </div>
          <select value={protection} onChange={(event) => setProtection(event.target.value)} className={teamInputClass}>
            <option value="open">Open link</option>
            <option value="password">Password protected</option>
          </select>
          <div>
            <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" disabled={protection !== "password"} className={`${teamInputClass} ${teamFieldErrorClass(Boolean(fieldErrors.password))}`} placeholder="Password, min 8 chars" />
            <TeamFieldError message={fieldErrors.password} />
          </div>
          <div>
            <input value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} type="datetime-local" className={`${teamInputClass} ${teamFieldErrorClass(Boolean(fieldErrors.expiresAt))}`} />
            <TeamFieldError message={fieldErrors.expiresAt} />
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Tasks</p>
            <TeamFieldError message={fieldErrors.tasks} />
            <div className="max-h-60 space-y-2 overflow-auto">
              {tasks.map((task) => (
                <label key={task.id} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <input type="checkbox" checked={selectedTasks.includes(task.id)} onChange={() => toggleTask(task.id)} />
                  <span className="font-medium text-slate-800">{task.task_code}</span>
                  <span className="text-slate-600">{task.title}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Allowed Columns</p>
            <TeamFieldError message={fieldErrors.columns} />
            <div className="grid gap-2 sm:grid-cols-2">
              {COLUMNS.map(([value, labelText]) => (
                <label key={value} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <input type="checkbox" checked={columns.includes(value)} onChange={() => toggleColumn(value)} />
                  {labelText}
                </label>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <TeamPermissionGate action="share_links.create">
            <button onClick={handleCreate} disabled={saving} className={teamPrimaryButtonClass}>{saving ? "Creating..." : "Create Share Link"}</button>
          </TeamPermissionGate>
        </div>
      </TeamPanel>

      <TeamPanel title="Created Links">
        {loading ? <TeamLoadingState message="Loading share links..." /> : links.length === 0 ? <TeamEmptyState message="No TEAM share links found." /> : (
          <TeamDataTable
            rows={links}
            rowKey={(row) => row.id}
            columns={[
              { key: "label", header: "Link", render: (row) => <span className="font-semibold text-slate-800">{row.label}</span> },
              { key: "status", header: "Status", render: (row) => <TeamBadge label={row.status} tone={tone(row.status)} /> },
              { key: "tasks", header: "Tasks", render: (row) => row.task_ids?.length || 0 },
              { key: "columns", header: "Columns", render: (row) => row.allowed_columns?.join(", ") || "-" },
              { key: "protection", header: "Protection", render: (row) => row.protection || "open" },
              { key: "expiry", header: "Expiry", render: (row) => formatDateTime(row.expires_at || null) },
              { key: "views", header: "Views", render: (row) => row.view_count || 0 },
              { key: "last", header: "Last Accessed", render: (row) => formatDateTime(row.last_accessed_at || null) },
              {
                key: "actions",
                header: "Actions",
                render: (row) => (
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => void copyLink(row)} className={teamSecondaryButtonClass}><Copy className="mr-2 h-4 w-4" /> Copy</button>
                    <input value={expiryEdits[row.id] || ""} onChange={(event) => setExpiryEdits((current) => ({ ...current, [row.id]: event.target.value }))} type="datetime-local" className={`${teamInputClass} w-48`} />
                    <TeamPermissionGate action="share_links.expiry.update">
                      <button onClick={() => void updateExpiry(row)} className={teamSecondaryButtonClass}>Update Expiry</button>
                    </TeamPermissionGate>
                    {row.status !== "revoked" ? (
                      <TeamPermissionGate action="share_links.revoke_all">
                        <button onClick={() => setRevokeTarget(row)} className={teamSecondaryButtonClass}><RotateCcw className="mr-2 h-4 w-4" /> Revoke</button>
                      </TeamPermissionGate>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </TeamPanel>
      <TeamConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Share Link"
        message={`Revoke "${revokeTarget?.label || "this share link"}"? Public viewers will no longer be able to access it.`}
        confirmLabel="Revoke"
        destructive
        busy={saving}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => revokeTarget ? void revoke(revokeTarget) : undefined}
      />
    </div>
  );
}
