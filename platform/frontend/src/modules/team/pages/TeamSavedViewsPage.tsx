import { useEffect, useState } from "react";
import { Pencil, RefreshCw, Star, Trash2 } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { useAuth } from "../../../contexts/AuthContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import { formatDateTime } from "../../../lib/utils";
import {
  createTeamSavedView,
  deleteTeamSavedView,
  getTeamSavedViews,
  setDefaultTeamSavedView,
  teamErrorMessage,
  updateTeamSavedView,
  type TeamSavedView,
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
  teamTextareaClass,
} from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";
import { useTeamContext } from "../TeamContext";

const MODULES = ["tasks", "projects", "approvals", "checklist_reports", "activity"];

function parseJsonObject(value: string, label: string) {
  const parsed = JSON.parse(value || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`);
  return parsed as Record<string, unknown>;
}

export default function TeamSavedViewsPage() {
  const toast = useToast();
  const { user } = useAuth();
  const { canPerformAction } = useTeamContext();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamSavedView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TeamSavedView | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    feature_key: "tasks",
    name: "",
    filters_json: "{\n  \"status\": \"open\"\n}",
    sorting: "{\n  \"sort_by\": \"due_date\"\n}",
    grouping: "{}",
    columns: "task_code,title,status,priority,due_date",
    is_default: false,
  });

  async function load() {
    setLoading(true);
    try {
      setRows(await getTeamSavedViews(selectedClientId));
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not load saved views."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [selectedClientId]);

  function edit(row: TeamSavedView) {
    setEditingId(row.id);
    setForm({
      feature_key: row.feature_key,
      name: row.name,
      filters_json: JSON.stringify(row.filters_json || {}, null, 2),
      sorting: JSON.stringify(row.sorting || {}, null, 2),
      grouping: JSON.stringify(row.grouping || {}, null, 2),
      columns: (row.columns || []).join(","),
      is_default: Boolean(row.is_default),
    });
  }

  function resetForm() {
    setEditingId(null);
    setFieldErrors({});
    setForm({ feature_key: "tasks", name: "", filters_json: "{\n  \"status\": \"open\"\n}", sorting: "{\n  \"sort_by\": \"due_date\"\n}", grouping: "{}", columns: "task_code,title,status,priority,due_date", is_default: false });
  }

  async function save() {
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.name = "Enter a saved view name.";
    let filters: Record<string, unknown>;
    let sorting: Record<string, unknown>;
    let grouping: Record<string, unknown>;
    try {
      filters = parseJsonObject(form.filters_json, "Filters");
      sorting = parseJsonObject(form.sorting, "Sorting");
      grouping = parseJsonObject(form.grouping, "Grouping");
    } catch (error) {
      errors.json = error instanceof Error ? error.message : "Saved view JSON is invalid.";
      setFieldErrors(errors);
      toast.error("Please fix the highlighted TEAM saved view fields.");
      return;
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) return toast.error("Please fix the highlighted TEAM saved view fields.");
    setSaving(true);
    try {
      const payload = {
        client_id: selectedClientId || null,
        feature_key: form.feature_key,
        name: form.name.trim(),
        filters_json: filters,
        sorting,
        grouping,
        columns: form.columns.split(",").map((item) => item.trim()).filter(Boolean),
        is_default: form.is_default,
      };
      if (editingId) await updateTeamSavedView(editingId, payload);
      else await createTeamSavedView(payload);
      toast.success(editingId ? "Saved view updated." : "Saved view created.");
      setFieldErrors({});
      resetForm();
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not save view."));
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: TeamSavedView) {
    try {
      await deleteTeamSavedView(row.id);
      toast.success("Saved view deleted.");
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not delete saved view."));
    } finally {
      setDeleteTarget(null);
    }
  }

  async function makeDefault(row: TeamSavedView) {
    try {
      await setDefaultTeamSavedView(row.id, true);
      toast.success("Default view updated.");
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not set default view."));
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader title="Saved Views" description="Save and reuse filters, sorting, grouping, and columns across TEAM screens." actions={<button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</button>} />

      <TeamPanel title={editingId ? "Update Saved View" : "Create Saved View"}>
        <TeamValidationSummary errors={fieldErrors} />
        <div className="grid gap-4 lg:grid-cols-3">
          <select value={form.feature_key} onChange={(event) => setForm((current) => ({ ...current, feature_key: event.target.value }))} className={teamInputClass}>
            {MODULES.map((module) => <option key={module} value={module}>{module.replace("_", " ")}</option>)}
          </select>
          <div>
            <input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className={`${teamInputClass} ${teamFieldErrorClass(Boolean(fieldErrors.name))}`} placeholder="My pending task view" />
            <TeamFieldError message={fieldErrors.name} />
          </div>
          <input value={form.columns} onChange={(event) => setForm((current) => ({ ...current, columns: event.target.value }))} className={teamInputClass} placeholder="columns,csv" />
        </div>
        <TeamFieldError message={fieldErrors.json} />
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <textarea value={form.filters_json} onChange={(event) => setForm((current) => ({ ...current, filters_json: event.target.value }))} className={teamTextareaClass} />
          <textarea value={form.sorting} onChange={(event) => setForm((current) => ({ ...current, sorting: event.target.value }))} className={teamTextareaClass} />
          <textarea value={form.grouping} onChange={(event) => setForm((current) => ({ ...current, grouping: event.target.value }))} className={teamTextareaClass} />
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={form.is_default} onChange={(event) => setForm((current) => ({ ...current, is_default: event.target.checked }))} />
          Set as my default for this module
        </label>
        <div className="mt-4 flex justify-end gap-2">
          {editingId ? <button onClick={resetForm} className={teamSecondaryButtonClass}>Cancel</button> : null}
          <TeamPermissionGate action={editingId ? "saved_views.edit_own" : "saved_views.create"} context={{ isOwnRecord: editingId ? rows.some((row) => row.id === editingId && row.user_id === user?.id) : true }}>
            <button onClick={save} disabled={saving} className={teamPrimaryButtonClass}>{saving ? "Saving..." : editingId ? "Update View" : "Save View"}</button>
          </TeamPermissionGate>
        </div>
      </TeamPanel>

      <TeamPanel title="Saved View Register">
        {loading ? <TeamLoadingState message="Loading saved views..." /> : rows.length === 0 ? <TeamEmptyState message="No TEAM saved views found." /> : (
          <TeamDataTable
            rows={rows}
            rowKey={(row) => row.id}
            columns={[
              { key: "name", header: "View", render: (row) => <button onClick={() => edit(row)} className="font-semibold text-slate-800 hover:text-slate-950">{row.name}</button> },
              { key: "module", header: "Module", render: (row) => <TeamBadge label={row.feature_key} tone="sky" /> },
              { key: "client", header: "Client", render: (row) => row.client_name || "All Clients" },
              { key: "default", header: "Default", render: (row) => row.is_default ? <TeamBadge label="Default" tone="emerald" /> : "-" },
              { key: "columns", header: "Columns", render: (row) => row.columns?.join(", ") || "-" },
              { key: "created", header: "Created", render: (row) => formatDateTime(row.created_at) },
              {
                key: "actions",
                header: "Actions",
                className: "w-24 text-right",
                render: (row) => (
                  <EdoxActionMenu
                    actions={[
                      {
                        key: "edit",
                        label: "Edit",
                        icon: <Pencil className="h-4 w-4" />,
                        hidden: !canPerformAction("saved_views.edit_own", { isOwnRecord: row.user_id === user?.id }),
                        onClick: () => edit(row),
                      },
                      {
                        key: "default",
                        label: "Set Default",
                        icon: <Star className="h-4 w-4" />,
                        hidden: !canPerformAction("saved_views.default.set", { isOwnRecord: row.user_id === user?.id }),
                        onClick: () => void makeDefault(row),
                      },
                      {
                        key: "delete",
                        label: "Delete",
                        icon: <Trash2 className="h-4 w-4" />,
                        variant: "danger",
                        hidden: !canPerformAction("saved_views.delete_own", { isOwnRecord: row.user_id === user?.id }),
                        onClick: () => setDeleteTarget(row),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        )}
      </TeamPanel>
      <TeamConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Saved View"
        message={`Delete "${deleteTarget?.name || "this saved view"}"?`}
        confirmLabel="Delete"
        destructive
        busy={saving}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget ? void remove(deleteTarget) : undefined}
      />
    </div>
  );
}
