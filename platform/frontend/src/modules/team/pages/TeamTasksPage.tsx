import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Archive, CheckCircle2, Eye, LayoutGrid, List, Pencil, Plus, RefreshCw, Table2, Trash2, XCircle } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { useToast } from "../../../contexts/ToastContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import ExportButtons from "../../../components/ExportButtons";
import SearchableSelect from "../../../components/SearchableSelect";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { cn, formatDate, formatDateTime, formatNumber } from "../../../lib/utils";
import {
  addTeamTaskCollaborator,
  archiveTeamTask,
  approveTeamApproval,
  bulkUpdateTeamTasks,
  createTeamTask,
  deleteTeamTask,
  getTeamClientDropdown,
  getTeamMentionables,
  getTeamProjectDetail,
  getTeamProjects,
  getTeamTaskDetail,
  getTeamTasks,
  linkTeamTaskProject,
  removeTeamTaskCollaborator,
  rejectTeamApproval,
  teamErrorMessage,
  unlinkTeamTaskProject,
  updateTeamTask,
  type TeamActivity,
  type TeamApproval,
  type TeamAttachmentRow,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamProjectDetail,
  type TeamTask,
  type TeamTaskBulkUpdatePayload,
  type TeamTaskCollaborator,
  type TeamTaskDetail,
  type TeamTaskLinkedProject,
  type TeamUserOption,
} from "../api";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamAttachments from "../components/TeamAttachments";
import TeamDataTable from "../components/TeamDataTable";
import TeamFormModal from "../components/TeamFormModal";
import TeamPermissionGate from "../components/TeamPermissionGate";
import TeamPriorityChip from "../components/TeamPriorityChip";
import TeamStatusChip from "../components/TeamStatusChip";
import {
  TeamEmptyState,
  TeamPageHeader,
  TeamPanel,
  TeamStatCard,
  TeamStatGrid,
  teamInputClass,
  teamPrimaryButtonClass,
  teamSecondaryButtonClass,
  teamTextareaClass,
} from "../components/TeamScaffold";
import { useTeamContext } from "../TeamContext";
import { useTeamSelectedClientId } from "../teamSelection";

const TASK_STAGE_OPTIONS = ["planned", "in_process", "completed", "on_hold", "dropped"];
const TASK_STATUS_OPTIONS = ["open", "in_progress", "pending_approval", "approved", "rejected", "closed", "blocked"];
const TASK_PRIORITY_OPTIONS = ["low", "medium", "high", "urgent"];
const TASK_VIEW_OPTIONS = [
  { value: "table", label: "Table", icon: Table2 },
  { value: "list", label: "List", icon: List },
  { value: "board", label: "Board", icon: LayoutGrid },
] as const;
const TASK_GROUP_OPTIONS = [
  { value: "", label: "No Group" },
  { value: "status", label: "Status" },
  { value: "stage", label: "Stage" },
  { value: "project", label: "Project" },
  { value: "client", label: "Client" },
  { value: "assignee", label: "Assignee" },
  { value: "priority", label: "Priority" },
] as const;
const TASK_SORT_OPTIONS = [
  { value: "created_at", label: "Created Date" },
  { value: "due_date", label: "Due Date" },
  { value: "target_date", label: "Target Date" },
  { value: "priority", label: "Priority" },
  { value: "status", label: "Status" },
  { value: "assignee", label: "Assignee" },
  { value: "project", label: "Project" },
] as const;
const DETAIL_TABS = ["overview", "description", "activity", "approvals", "attachments", "collaborators", "linked_projects"] as const;

type ViewMode = (typeof TASK_VIEW_OPTIONS)[number]["value"];
type GroupBy = (typeof TASK_GROUP_OPTIONS)[number]["value"];
type DetailTab = (typeof DETAIL_TABS)[number];
type ConfirmAction =
  | { type: "archive" | "delete"; task: TeamTask }
  | null;
type ApprovalDecisionAction = { type: "approve" | "reject"; approval: TeamApproval } | null;
type TaskFormState = {
  client_id: number | "";
  project_id: number | "";
  title: string;
  description: string;
  assignee_id: number | "";
  stage: string;
  status: string;
  priority: string;
  start_date: string;
  due_date: string;
  target_date: string;
  category: string;
  section: string;
  estimated_hours: string;
  actual_hours: string;
  completion_percentage: string;
  tags: string;
  external_id: string;
  notes: string;
  collaborator_ids: number[];
  linked_project_ids: number[];
  attachments: string;
};
type BulkFormState = {
  assignee_id: number | "";
  status: string;
  stage: string;
  priority: string;
  due_date: string;
  target_date: string;
  project_id: number | "";
  archive: boolean;
  delete_soft: boolean;
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-semibold text-slate-600">{label}</label>
      {children}
    </div>
  );
}

function pageError(message: string) {
  return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{message}</div>;
}

function loadingMessage(label: string) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
      Loading {label}...
    </div>
  );
}

function formatKeyLabel(value: string | null | undefined) {
  return String(value || "")
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ") || "-";
}

const PENDING_APPROVAL_STATUSES = new Set(["pending", "pending_approval", "awaiting_approval", "escalated"]);

function approvalStatusKey(value: string | null | undefined) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function isApprovalPending(row: TeamApproval) {
  return Boolean(row.is_pending || row.is_escalated || PENDING_APPROVAL_STATUSES.has(approvalStatusKey(row.status)));
}

function canApproveApproval(row: TeamApproval) {
  return Boolean(isApprovalPending(row) && (row.can_approve ?? row.can_decide));
}

function canRejectApproval(row: TeamApproval) {
  return Boolean(isApprovalPending(row) && (row.can_reject ?? row.can_decide));
}

function parseListInput(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function numericValue(value: string) {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function emptyTaskForm(selectedClientId?: number | null): TaskFormState {
  return {
    client_id: selectedClientId ?? "",
    project_id: "",
    title: "",
    description: "",
    assignee_id: "",
    stage: "planned",
    status: "open",
    priority: "medium",
    start_date: "",
    due_date: "",
    target_date: "",
    category: "",
    section: "",
    estimated_hours: "",
    actual_hours: "",
    completion_percentage: "0",
    tags: "",
    external_id: "",
    notes: "",
    collaborator_ids: [],
    linked_project_ids: [],
    attachments: "",
  };
}

function emptyBulkForm(): BulkFormState {
  return {
    assignee_id: "",
    status: "",
    stage: "",
    priority: "",
    due_date: "",
    target_date: "",
    project_id: "",
    archive: false,
    delete_soft: false,
  };
}

function buildTaskForm(detail: TeamTaskDetail): TaskFormState {
  return {
    client_id: detail.client_id ?? "",
    project_id: detail.project_id ?? "",
    title: detail.title || "",
    description: detail.description || "",
    assignee_id: detail.assignee_id ?? "",
    stage: detail.stage || "planned",
    status: detail.status || "open",
    priority: detail.priority || "medium",
    start_date: detail.start_date || "",
    due_date: detail.due_date || "",
    target_date: detail.target_date || "",
    category: detail.category || "",
    section: detail.section || "",
    estimated_hours: detail.estimated_hours != null ? String(detail.estimated_hours) : "",
    actual_hours: detail.actual_hours != null ? String(detail.actual_hours) : "",
    completion_percentage: detail.completion_percentage != null ? String(detail.completion_percentage) : "0",
    tags: Array.isArray(detail.tags) ? detail.tags.join(", ") : "",
    external_id: detail.external_id || "",
    notes: detail.notes || "",
    collaborator_ids: (detail.collaborators || []).map((item) => item.user_id),
    linked_project_ids: (detail.linked_projects || []).map((item) => item.project_id),
    attachments: (detail.attachments || []).map((item) => item.file_name).join(", "),
  };
}

function taskLoadErrorMessage(error: unknown, fallback = "Task details are temporarily unavailable. Please try again.") {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown; message?: unknown } } })?.response;
  const status = response?.status;
  if (status === 400 || status === 422) return "The selected task id is invalid.";
  if (status === 401 || status === 403) return "You do not have permission to view or edit this task.";
  if (status === 404) return "Task not found or no longer available.";
  if (status === 409 || status === 410) {
    const detail = response?.data?.detail ?? response?.data?.message;
    return typeof detail === "string" && detail.trim() ? detail.trim() : "This task cannot be edited in its current state.";
  }
  return teamErrorMessage(error, fallback);
}

function groupValue(task: TeamTask, groupBy: GroupBy) {
  if (!groupBy) return "";
  if (groupBy === "status") return task.status || "unassigned";
  if (groupBy === "stage") return task.stage || "unassigned";
  if (groupBy === "project") return task.project_name || "No Project";
  if (groupBy === "client") return task.client_name || "No Client";
  if (groupBy === "assignee") return task.assignee_name || "Unassigned";
  if (groupBy === "priority") return task.priority || "unassigned";
  return "";
}

function orderedGroupLabels(tasks: TeamTask[], groupBy: GroupBy, viewMode: ViewMode) {
  const effectiveGroup = viewMode === "board" && !groupBy ? "status" : groupBy;
  if (!effectiveGroup) return [{ key: "__all__", label: "All Tasks", rows: tasks }];
  const buckets = new Map<string, TeamTask[]>();
  for (const task of tasks) {
    const key = groupValue(task, effectiveGroup) || "unassigned";
    const current = buckets.get(key) || [];
    current.push(task);
    buckets.set(key, current);
  }
  const preferredOrder =
    effectiveGroup === "status"
      ? TASK_STATUS_OPTIONS
      : effectiveGroup === "stage"
        ? TASK_STAGE_OPTIONS
        : effectiveGroup === "priority"
          ? TASK_PRIORITY_OPTIONS
          : [];
  const keys = preferredOrder.length
    ? [...preferredOrder.filter((item) => buckets.has(item)), ...Array.from(buckets.keys()).filter((item) => !preferredOrder.includes(item))]
    : Array.from(buckets.keys());
  return keys.map((key) => ({ key, label: formatKeyLabel(key), rows: buckets.get(key) || [] }));
}

const taskExportColumns: ExportColumn<TeamTask>[] = [
  { header: "Task Code", value: (row) => row.task_code || `Task #${row.id}` },
  { header: "Task Name", value: (row) => row.title },
  { header: "Project", value: (row) => row.project_name || "" },
  { header: "Client", value: (row) => row.client_name || "" },
  { header: "Assignee", value: (row) => row.assignee_name || "" },
  { header: "Stage", value: (row) => row.stage || "" },
  { header: "Status", value: (row) => row.status || "" },
  { header: "Priority", value: (row) => row.priority || "" },
  { header: "Due Date", value: (row) => formatDate(row.due_date) },
  { header: "Target Date", value: (row) => formatDate(row.target_date) },
  { header: "Completion %", value: (row) => Math.max(0, Math.min(100, Number(row.completion_percentage || 0))) },
  { header: "Category", value: (row) => row.category || "" },
  { header: "Section", value: (row) => row.section || "" },
  { header: "Tags", value: (row) => Array.isArray(row.tags) ? row.tags.join(" | ") : "" },
  { header: "Created By", value: (row) => row.created_by_name || "" },
  { header: "Created At", value: (row) => formatDateTime(row.created_at) },
];

function TaskMiniMeta({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <div className="mt-1 text-sm text-slate-700">{value}</div>
    </div>
  );
}

function TaskRowActions({
  onView,
  onEdit,
  onArchive,
  onDelete,
  editLoading = false,
}: {
  onView: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
  editLoading?: boolean;
}) {
  const { canPerformAction } = useTeamContext();
  return (
    <EdoxActionMenu
      actions={[
        { key: "view", label: "View", icon: <Eye className="h-4 w-4" />, onClick: onView },
        { key: "edit", label: editLoading ? "Loading..." : "Edit", icon: <Pencil className="h-4 w-4" />, hidden: !canPerformAction("tasks.edit"), disabled: editLoading, onClick: onEdit },
        {
          key: "archive",
          label: "Archive",
          icon: <Archive className="h-4 w-4" />,
          variant: "warning",
          hidden: !canPerformAction("tasks.archive"),
          onClick: onArchive,
        },
        {
          key: "delete",
          label: "Delete",
          icon: <Trash2 className="h-4 w-4" />,
          variant: "danger",
          hidden: !canPerformAction("tasks.delete"),
          onClick: onDelete,
        },
      ]}
    />
  );
}

function TaskListCards({
  rows,
  selectedTaskIds,
  onToggleTask,
  onView,
  onEdit,
  onArchive,
  onDelete,
  editLoadingTaskId,
}: {
  rows: TeamTask[];
  selectedTaskIds: number[];
  onToggleTask: (taskId: number, checked: boolean) => void;
  onView: (taskId: number) => void;
  onEdit: (taskId: number) => void;
  onArchive: (task: TeamTask) => void;
  onDelete: (task: TeamTask) => void;
  editLoadingTaskId?: number | null;
}) {
  if (!rows.length) {
    return <TeamEmptyState message="No tasks match the selected filters." />;
  }

  return (
    <div className="grid gap-4">
      {rows.map((task) => (
        <div key={task.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={selectedTaskIds.includes(task.id)}
                onChange={(event) => onToggleTask(task.id, event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300"
              />
              <div>
                <button type="button" onClick={() => onView(task.id)} className="text-left text-sm font-semibold text-slate-900 hover:text-slate-950">
                  {task.title}
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{task.task_code || `Task #${task.id}`}</span>
                  <span>{task.project_name || "No Project"}</span>
                  <span>{task.client_name || "No Client"}</span>
                </div>
              </div>
            </div>
            <TaskRowActions
              onView={() => onView(task.id)}
              onEdit={() => onEdit(task.id)}
              onArchive={() => onArchive(task)}
              onDelete={() => onDelete(task)}
              editLoading={editLoadingTaskId === task.id}
            />
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <TaskMiniMeta label="Assignee" value={task.assignee_name || "Unassigned"} />
            <TaskMiniMeta label="Stage" value={<TeamStatusChip value={task.stage} />} />
            <TaskMiniMeta label="Status" value={<TeamStatusChip value={task.status} />} />
            <TaskMiniMeta label="Priority" value={<TeamPriorityChip value={task.priority} />} />
            <TaskMiniMeta label="Due Date" value={formatDate(task.due_date)} />
            <TaskMiniMeta label="Target Date" value={formatDate(task.target_date)} />
            <TaskMiniMeta label="Progress" value={`${Math.max(0, Math.min(100, Number(task.completion_percentage || 0)))}%`} />
            <TaskMiniMeta label="Category / Section" value={`${task.category || "-"} / ${task.section || "-"}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

function TaskBoardView({
  groups,
  selectedTaskIds,
  onToggleTask,
  onView,
  onEdit,
  onArchive,
  onDelete,
  editLoadingTaskId,
}: {
  groups: Array<{ key: string; label: string; rows: TeamTask[] }>;
  selectedTaskIds: number[];
  onToggleTask: (taskId: number, checked: boolean) => void;
  onView: (taskId: number) => void;
  onEdit: (taskId: number) => void;
  onArchive: (task: TeamTask) => void;
  onDelete: (task: TeamTask) => void;
  editLoadingTaskId?: number | null;
}) {
  if (!groups.some((group) => group.rows.length)) {
    return <TeamEmptyState message="No tasks match the selected filters." />;
  }

  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-max gap-4">
        {groups.map((group) => (
          <div key={group.key} className="w-[320px] shrink-0">
            <TeamPanel title={group.label} description={`${group.rows.length} task${group.rows.length === 1 ? "" : "s"}`}>
              <div className="space-y-3">
                {group.rows.length ? (
                  group.rows.map((task) => (
                    <div key={task.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={selectedTaskIds.includes(task.id)}
                          onChange={(event) => onToggleTask(task.id, event.target.checked)}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300"
                        />
                        <div className="min-w-0 flex-1">
                          <button type="button" onClick={() => onView(task.id)} className="text-left text-sm font-semibold text-slate-900 hover:text-slate-950">
                            {task.title}
                          </button>
                          <p className="mt-1 text-xs text-slate-500">{task.project_name || "No Project"} • {task.client_name || "No Client"}</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <TeamStatusChip value={task.status} />
                            <TeamPriorityChip value={task.priority} />
                          </div>
                          <div className="mt-3 text-xs text-slate-500">
                            <div>Assignee: {task.assignee_name || "Unassigned"}</div>
                            <div>Due: {formatDate(task.due_date)}</div>
                          </div>
                        </div>
                        <TaskRowActions
                          onView={() => onView(task.id)}
                          onEdit={() => onEdit(task.id)}
                          onArchive={() => onArchive(task)}
                          onDelete={() => onDelete(task)}
                          editLoading={editLoadingTaskId === task.id}
                        />
                      </div>
                    </div>
                  ))
                ) : (
                  <TeamEmptyState message="No tasks in this lane." />
                )}
              </div>
            </TeamPanel>
          </div>
        ))}
      </div>
    </div>
  );
}

function TaskFormFields({
  form,
  setForm,
  clientOptions,
  projectOptions,
  memberOptions,
  selectedProjectDetail,
}: {
  form: TaskFormState;
  setForm: React.Dispatch<React.SetStateAction<TaskFormState>>;
  clientOptions: TeamClientDropdownOption[];
  projectOptions: TeamProject[];
  memberOptions: TeamUserOption[];
  selectedProjectDetail: TeamProjectDetail | null;
}) {
  const allowMultiProjectLinks = Boolean(selectedProjectDetail?.settings?.allow_multi_project_links);
  const linkedProjectOptions = projectOptions.filter((project) => Number(project.id) !== Number(form.project_id || 0));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Field label="Task Name">
        <input
          value={form.title}
          onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
          className={teamInputClass}
          placeholder="Prepare approval pack"
        />
      </Field>
      <Field label="Project">
        <select
          value={form.project_id}
          onChange={(event) => setForm((current) => ({ ...current, project_id: event.target.value ? Number(event.target.value) : "" }))}
          className={teamInputClass}
        >
          <option value="">Select project</option>
          {projectOptions.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Client (Optional)">
        <SearchableSelect
          options={clientOptions}
          value={form.client_id || null}
          onChange={(value) => setForm((current) => ({ ...current, client_id: value ? Number(value) : "" }))}
          getValue={(client) => client.id}
          getLabel={(client) => client.label || `Client ${client.id}`}
          getSubLabel={(client) => client.client_code || ""}
          getSearchText={(client) => [client.label, client.client_code, client.company_id, client.team_client_id].filter(Boolean).join(" ")}
          showAllOption
          allOptionLabel="Inherit project primary client"
          searchPlaceholder="Search clients..."
          triggerClassName={teamInputClass}
        />
      </Field>
      <Field label="Assignee">
        <select
          value={form.assignee_id}
          onChange={(event) => setForm((current) => ({ ...current, assignee_id: event.target.value ? Number(event.target.value) : "" }))}
          className={teamInputClass}
        >
          <option value="">Unassigned</option>
          {memberOptions.map((user) => (
            <option key={user.id} value={user.id}>
              {user.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Stage">
        <select value={form.stage} onChange={(event) => setForm((current) => ({ ...current, stage: event.target.value }))} className={teamInputClass}>
          {TASK_STAGE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {formatKeyLabel(option)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Status">
        <select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))} className={teamInputClass}>
          {TASK_STATUS_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {formatKeyLabel(option)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Priority">
        <select value={form.priority} onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value }))} className={teamInputClass}>
          {TASK_PRIORITY_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {formatKeyLabel(option)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Start Date">
        <input type="date" value={form.start_date} onChange={(event) => setForm((current) => ({ ...current, start_date: event.target.value }))} className={teamInputClass} />
      </Field>
      <Field label="Due Date">
        <input type="date" value={form.due_date} onChange={(event) => setForm((current) => ({ ...current, due_date: event.target.value }))} className={teamInputClass} />
      </Field>
      <Field label="Target Date">
        <input type="date" value={form.target_date} onChange={(event) => setForm((current) => ({ ...current, target_date: event.target.value }))} className={teamInputClass} />
      </Field>
      <Field label="Category">
        <input value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))} className={teamInputClass} placeholder="Compliance" />
      </Field>
      <Field label="Section">
        <input value={form.section} onChange={(event) => setForm((current) => ({ ...current, section: event.target.value }))} className={teamInputClass} placeholder="Review" />
      </Field>
      <Field label="Estimated Hours">
        <input value={form.estimated_hours} onChange={(event) => setForm((current) => ({ ...current, estimated_hours: event.target.value }))} className={teamInputClass} placeholder="8" />
      </Field>
      <Field label="Actual Hours">
        <input value={form.actual_hours} onChange={(event) => setForm((current) => ({ ...current, actual_hours: event.target.value }))} className={teamInputClass} placeholder="4" />
      </Field>
      <Field label="Completion %">
        <input
          value={form.completion_percentage}
          onChange={(event) => setForm((current) => ({ ...current, completion_percentage: event.target.value }))}
          className={teamInputClass}
          placeholder="0-100"
        />
      </Field>
      <Field label="External ID">
        <input value={form.external_id} onChange={(event) => setForm((current) => ({ ...current, external_id: event.target.value }))} className={teamInputClass} placeholder="ERP-0012" />
      </Field>
      <div className="lg:col-span-2">
        <Field label="Description">
          <textarea
            value={form.description}
            onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
            className={teamTextareaClass}
            placeholder="Add task instructions or context"
          />
        </Field>
      </div>
      <div className="lg:col-span-2">
        <Field label="Tags">
          <input value={form.tags} onChange={(event) => setForm((current) => ({ ...current, tags: event.target.value }))} className={teamInputClass} placeholder="approval, june, urgent" />
        </Field>
      </div>
      <div className="lg:col-span-2">
        <Field label="Collaborators">
          <select
            multiple
            value={form.collaborator_ids.map(String)}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                collaborator_ids: Array.from(event.target.selectedOptions).map((option) => Number(option.value)),
              }))
            }
            className="min-h-[120px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300"
          >
            {memberOptions.map((user) => (
              <option key={user.id} value={user.id}>
                {user.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {allowMultiProjectLinks ? (
        <div className="lg:col-span-2">
          <Field label="Linked Projects">
            <select
              multiple
              value={form.linked_project_ids.map(String)}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  linked_project_ids: Array.from(event.target.selectedOptions).map((option) => Number(option.value)),
                }))
              }
              className="min-h-[120px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300"
            >
              {linkedProjectOptions.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      ) : (
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
          Multi-project linking is disabled for the selected project.
        </div>
      )}
      <div className="lg:col-span-2">
        <Field label="Notes">
          <textarea
            value={form.notes}
            onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
            className={teamTextareaClass}
            placeholder="Add internal notes"
          />
        </Field>
      </div>
      <div className="lg:col-span-2">
        <Field label="Attachments">
          <input value={form.attachments} onChange={(event) => setForm((current) => ({ ...current, attachments: event.target.value }))} className={teamInputClass} placeholder="brief.pdf, checklist.xlsx" />
        </Field>
      </div>
    </div>
  );
}

async function syncCollaborators(taskId: number, existing: TeamTaskCollaborator[], targetUserIds: number[]) {
  const target = new Set(targetUserIds.filter((value) => Number.isInteger(value) && value > 0));
  for (const collaborator of existing) {
    if (!target.has(Number(collaborator.user_id))) {
      await removeTeamTaskCollaborator(taskId, collaborator.id);
    }
  }
  for (const userId of target) {
    const present = existing.some((collaborator) => Number(collaborator.user_id) === Number(userId));
    if (!present) {
      await addTeamTaskCollaborator(taskId, userId);
    }
  }
}

async function syncLinkedProjects(taskId: number, existing: TeamTaskLinkedProject[], targetProjectIds: number[]) {
  const target = new Set(targetProjectIds.filter((value) => Number.isInteger(value) && value > 0));
  for (const link of existing) {
    if (!target.has(Number(link.project_id))) {
      await unlinkTeamTaskProject(taskId, link.id);
    }
  }
  for (const projectId of target) {
    const present = existing.some((link) => Number(link.project_id) === Number(projectId));
    if (!present) {
      await linkTeamTaskProject(taskId, projectId);
    }
  }
}

function TaskListView() {
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedClientId } = useTeamSelectedClientId();
  const { setSelectedProjectId, bumpReloadCounter, reloadCounters } = useTeamContext();
  const [rows, setRows] = useState<TeamTask[]>([]);
  const [projectOptions, setProjectOptions] = useState<TeamProject[]>([]);
  const [clientOptions, setClientOptions] = useState<TeamClientDropdownOption[]>([]);
  const [memberOptions, setMemberOptions] = useState<TeamUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>((searchParams.get("view") as ViewMode) || "table");
  const [groupBy, setGroupBy] = useState<GroupBy>((searchParams.get("group_by") as GroupBy) || "");
  const [search, setSearch] = useState(searchParams.get("search") || "");
  const [projectId, setProjectId] = useState<number | "">(searchParams.get("project_id") ? Number(searchParams.get("project_id")) : "");
  const [assigneeId, setAssigneeId] = useState<number | "">(searchParams.get("assignee_id") ? Number(searchParams.get("assignee_id")) : "");
  const [stage, setStage] = useState(searchParams.get("stage") || "");
  const [status, setStatus] = useState(searchParams.get("status") || "");
  const [priority, setPriority] = useState(searchParams.get("priority") || "");
  const [category, setCategory] = useState(searchParams.get("category") || "");
  const [section, setSection] = useState(searchParams.get("section") || "");
  const [tag, setTag] = useState(searchParams.get("tag") || "");
  const [dueDateFrom, setDueDateFrom] = useState(searchParams.get("due_date_from") || "");
  const [dueDateTo, setDueDateTo] = useState(searchParams.get("due_date_to") || "");
  const [targetDateFrom, setTargetDateFrom] = useState(searchParams.get("target_date_from") || "");
  const [targetDateTo, setTargetDateTo] = useState(searchParams.get("target_date_to") || "");
  const [overdue, setOverdue] = useState(searchParams.get("overdue") === "true");
  const [dueToday, setDueToday] = useState(searchParams.get("due_today") === "true");
  const [dueWeek, setDueWeek] = useState(searchParams.get("due_week") === "true");
  const [includeCompleted, setIncludeCompleted] = useState(searchParams.get("include_completed") !== "false");
  const [includeArchived, setIncludeArchived] = useState(searchParams.get("include_archived") === "true");
  const [sortBy, setSortBy] = useState(searchParams.get("sort_by") || "updated_at");
  const [sortDirection, setSortDirection] = useState(searchParams.get("sort_direction") || "desc");
  const [selectedTaskIds, setSelectedTaskIds] = useState<number[]>([]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TeamTaskDetail | null>(null);
  const [form, setForm] = useState<TaskFormState>(() => emptyTaskForm(selectedClientId));
  const [selectedProjectDetail, setSelectedProjectDetail] = useState<TeamProjectDetail | null>(null);
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState<BulkFormState>(emptyBulkForm());
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [editLoadingTaskId, setEditLoadingTaskId] = useState<number | null>(null);
  const taskIdFilter = searchParams.get("task_id");

  const groupedRows = useMemo(() => orderedGroupLabels(rows, groupBy, viewMode), [groupBy, rows, viewMode]);

  useEffect(() => {
    setForm((current) => {
      if (editingTask) return current;
      return { ...current, client_id: selectedClientId ?? "" };
    });
  }, [editingTask, selectedClientId]);

  useEffect(() => {
    if (!projectId || !Number.isInteger(Number(projectId))) {
      setSelectedProjectId(null);
      return;
    }
    setSelectedProjectId(Number(projectId));
  }, [projectId, setSelectedProjectId]);

  useEffect(() => {
    let disposed = false;
    const nextProjectId = form.project_id ? Number(form.project_id) : null;
    if (!nextProjectId) {
      setSelectedProjectDetail(null);
      return undefined;
    }
    async function loadSelectedProject() {
      const projectIdValue = Number(nextProjectId);
      try {
        const detail = await getTeamProjectDetail(projectIdValue);
        if (!disposed) {
          setSelectedProjectDetail(detail || null);
        }
      } catch {
        if (!disposed) {
          setSelectedProjectDetail(null);
        }
      }
    }
    void loadSelectedProject();
    return () => {
      disposed = true;
    };
  }, [form.project_id]);

  async function loadTasksPage() {
    setLoading(true);
    setError("");
    try {
      const [taskRows, projects, clients, mentionables] = await Promise.all([
        getTeamTasks(selectedClientId, {
          includeCompleted,
          includeArchived,
          taskId: taskIdFilter ? Number(taskIdFilter) : null,
          projectId: projectId ? Number(projectId) : null,
          assigneeId: assigneeId ? Number(assigneeId) : null,
          stage: stage || null,
          status: status || null,
          priority: priority || null,
          category: category || null,
          section: section || null,
          tag: tag || null,
          dueDateFrom: dueDateFrom || null,
          dueDateTo: dueDateTo || null,
          targetDateFrom: targetDateFrom || null,
          targetDateTo: targetDateTo || null,
          sortBy: sortBy || null,
          sortDirection: sortDirection || null,
          search: search || null,
          overdue,
          dueToday,
          dueWeek,
        }),
        getTeamProjects(selectedClientId, { includeArchived: true }),
        getTeamClientDropdown(),
        getTeamMentionables(),
      ]);
      setRows(taskRows);
      setProjectOptions(projects);
      setClientOptions(clients);
      setMemberOptions(mentionables);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM tasks."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTasksPage();
  }, [
    assigneeId,
    category,
    dueDateFrom,
    dueDateTo,
    dueToday,
    dueWeek,
    includeArchived,
    includeCompleted,
    overdue,
    priority,
    projectId,
    reloadCounters.tasks,
    search,
    section,
    selectedClientId,
    sortBy,
    sortDirection,
    stage,
    status,
    tag,
    targetDateFrom,
    targetDateTo,
    taskIdFilter,
  ]);

  function resetFilters() {
    setSearch("");
    setProjectId("");
    setAssigneeId("");
    setStage("");
    setStatus("");
    setPriority("");
    setCategory("");
    setSection("");
    setTag("");
    setDueDateFrom("");
    setDueDateTo("");
    setTargetDateFrom("");
    setTargetDateTo("");
    setOverdue(false);
    setDueToday(false);
    setDueWeek(false);
    setIncludeCompleted(true);
    setIncludeArchived(false);
    setSortBy("updated_at");
    setSortDirection("desc");
    setGroupBy("");
    setViewMode("table");
    setSearchParams({});
  }

  async function openEditModal(taskId: number) {
    const resolvedTaskId = Number(taskId);
    if (!Number.isInteger(resolvedTaskId) || resolvedTaskId <= 0) {
      toast.error("The selected task id is invalid.");
      return;
    }
    setEditLoadingTaskId(resolvedTaskId);
    try {
      const [detail, projects, clients, mentionables] = await Promise.all([
        getTeamTaskDetail(resolvedTaskId),
        getTeamProjects(undefined, { includeArchived: true }),
        clientOptions.length ? Promise.resolve(clientOptions) : getTeamClientDropdown(),
        memberOptions.length ? Promise.resolve(memberOptions) : getTeamMentionables(),
      ]);
      if (!detail) {
        toast.error("Task not found or no longer available.");
        return;
      }
      if (detail.archived_at) {
        toast.error("Archived tasks cannot be edited. Restore the task before editing.");
        return;
      }
      const projectDetail = detail.project_id ? await getTeamProjectDetail(detail.project_id).catch(() => null) : null;
      setProjectOptions(projects);
      setClientOptions(clients);
      setMemberOptions(mentionables);
      setSelectedProjectDetail(projectDetail || null);
      setEditingTask(detail);
      setForm(buildTaskForm(detail));
      setIsFormOpen(true);
    } catch (loadError) {
      toast.error(taskLoadErrorMessage(loadError));
    } finally {
      setEditLoadingTaskId(null);
    }
  }

  function openCreateModal() {
    setEditingTask(null);
    setForm(emptyTaskForm(selectedClientId));
    setIsFormOpen(true);
  }

  function toggleTaskSelection(taskId: number, checked: boolean) {
    setSelectedTaskIds((current) => {
      if (checked) {
        return current.includes(taskId) ? current : [...current, taskId];
      }
      return current.filter((item) => item !== taskId);
    });
  }

  function toggleSelectAll(checked: boolean) {
    if (!checked) {
      setSelectedTaskIds([]);
      return;
    }
    setSelectedTaskIds(rows.map((item) => item.id));
  }

  async function handleSaveTask() {
    if (!form.title.trim()) {
      toast.error("Task name is required.");
      return;
    }
    if (!form.project_id) {
      toast.error("Project is required.");
      return;
    }
    setSaving(true);
    try {
      const assigneeLabel = memberOptions.find((item) => item.id === Number(form.assignee_id || 0))?.label || null;
      const resolvedClientId = form.client_id ? Number(form.client_id) : (selectedProjectDetail?.client_id ?? null);
      const payload = {
        client_id: resolvedClientId,
        project_id: Number(form.project_id),
        title: form.title.trim(),
        description: form.description.trim() || null,
        assignee_id: form.assignee_id ? Number(form.assignee_id) : null,
        assignee_name: assigneeLabel,
        stage: form.stage,
        status: form.status,
        priority: form.priority,
        start_date: form.start_date || null,
        due_date: form.due_date || null,
        target_date: form.target_date || null,
        category: form.category.trim() || null,
        section: form.section.trim() || null,
        estimated_hours: numericValue(form.estimated_hours),
        actual_hours: numericValue(form.actual_hours),
        completion_percentage: numericValue(form.completion_percentage),
        tags: parseListInput(form.tags),
        external_id: form.external_id.trim() || null,
        notes: form.notes.trim() || null,
        task_type: "task",
        approval_status: editingTask?.approval_status || "not_required",
        recurrence_rule: editingTask?.recurrence_rule || null,
        attachments: parseListInput(form.attachments),
      };
      const saved = editingTask ? await updateTeamTask(editingTask.id, payload) : await createTeamTask(payload);
      if (!saved) {
        toast.error("Task could not be saved.");
        return;
      }
      const taskId = saved.id;
      await syncCollaborators(taskId, editingTask?.collaborators || [], form.collaborator_ids);
      if (selectedProjectDetail?.settings?.allow_multi_project_links) {
        await syncLinkedProjects(taskId, editingTask?.linked_projects || [], form.linked_project_ids);
      }
      toast.success(editingTask ? "Task updated." : "Task created.");
      setIsFormOpen(false);
      setEditingTask(null);
      setForm(emptyTaskForm(selectedClientId));
      bumpReloadCounter("tasks");
      await loadTasksPage();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, editingTask ? "Could not update the task." : "Could not create the task."));
    } finally {
      setSaving(false);
    }
  }

  async function handleBulkSave() {
    if (!selectedTaskIds.length) {
      toast.error("Select at least one task for bulk update.");
      return;
    }
    const payload: TeamTaskBulkUpdatePayload = {
      task_ids: selectedTaskIds,
      assignee_id: bulkForm.assignee_id ? Number(bulkForm.assignee_id) : null,
      status: bulkForm.status || null,
      stage: bulkForm.stage || null,
      priority: bulkForm.priority || null,
      due_date: bulkForm.due_date || null,
      target_date: bulkForm.target_date || null,
      project_id: bulkForm.project_id ? Number(bulkForm.project_id) : null,
      archive: bulkForm.archive,
      delete_soft: bulkForm.delete_soft,
    };
    if (
      !payload.assignee_id &&
      !payload.status &&
      !payload.stage &&
      !payload.priority &&
      !payload.due_date &&
      !payload.target_date &&
      !payload.project_id &&
      !payload.archive &&
      !payload.delete_soft
    ) {
      toast.error("Choose at least one bulk action.");
      return;
    }
    setSaving(true);
    try {
      await bulkUpdateTeamTasks(payload);
      toast.success("Tasks updated.");
      setBulkForm(emptyBulkForm());
      setIsBulkOpen(false);
      setSelectedTaskIds([]);
      bumpReloadCounter("tasks");
      await loadTasksPage();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not update the selected tasks."));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmAction() {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction.type === "archive") {
        await archiveTeamTask(confirmAction.task.id);
        toast.success("Task archived.");
      } else {
        await deleteTeamTask(confirmAction.task.id);
        toast.success("Task deleted.");
      }
      setConfirmAction(null);
      setSelectedTaskIds((current) => current.filter((item) => item !== confirmAction.task.id));
      bumpReloadCounter("tasks");
      await loadTasksPage();
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, "Could not complete the task action."));
    } finally {
      setActionBusy(false);
    }
  }

  function exportTasks(format: "csv" | "excel") {
    if (!rows.length) {
      toast.error("No tasks available to export.");
      return;
    }
    if (format === "csv") exportCsv("team-tasks", taskExportColumns, rows);
    else exportExcel("team-tasks", taskExportColumns, rows);
  }

  const columns = [
    {
      key: "select",
      header: (
        <input
          type="checkbox"
          checked={rows.length > 0 && selectedTaskIds.length === rows.length}
          onChange={(event) => toggleSelectAll(event.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300"
        />
      ),
      className: "w-10",
      render: (task: TeamTask) => (
        <input
          type="checkbox"
          checked={selectedTaskIds.includes(task.id)}
          onChange={(event) => toggleTaskSelection(task.id, event.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300"
        />
      ),
    },
    {
      key: "task_code",
      header: "Task Code",
      render: (task: TeamTask) => task.task_code || `Task #${task.id}`,
    },
    {
      key: "title",
      header: "Task Name",
      render: (task: TeamTask) => (
        <button type="button" onClick={() => navigate(`/team/tasks/${task.id}`)} className="text-left font-semibold text-slate-900 hover:text-slate-950">
          {task.title}
        </button>
      ),
    },
    {
      key: "project",
      header: "Project",
      render: (task: TeamTask) => task.project_name || "-",
    },
    {
      key: "client",
      header: "Client",
      render: (task: TeamTask) => task.client_name || "-",
    },
    {
      key: "assignee",
      header: "Assignee",
      render: (task: TeamTask) => task.assignee_name || "-",
    },
    {
      key: "stage",
      header: "Stage",
      render: (task: TeamTask) => <TeamStatusChip value={task.stage} />,
    },
    {
      key: "status",
      header: "Status",
      render: (task: TeamTask) => <TeamStatusChip value={task.status} />,
    },
    {
      key: "priority",
      header: "Priority",
      render: (task: TeamTask) => <TeamPriorityChip value={task.priority} />,
    },
    {
      key: "due_date",
      header: "Due Date",
      render: (task: TeamTask) => formatDate(task.due_date),
    },
    {
      key: "target_date",
      header: "Target Date",
      render: (task: TeamTask) => formatDate(task.target_date),
    },
    {
      key: "completion",
      header: "Completion %",
      render: (task: TeamTask) => `${Math.max(0, Math.min(100, Number(task.completion_percentage || 0)))}%`,
    },
    {
      key: "category",
      header: "Category",
      render: (task: TeamTask) => task.category || "-",
    },
    {
      key: "section",
      header: "Section",
      render: (task: TeamTask) => task.section || "-",
    },
    {
      key: "created_by",
      header: "Created By",
      render: (task: TeamTask) => task.created_by_name || "-",
    },
    {
      key: "created_at",
      header: "Created At",
      render: (task: TeamTask) => formatDateTime(task.created_at),
    },
    {
      key: "actions",
      header: "Actions",
      className: "w-[96px] min-w-[96px] text-right",
      render: (task: TeamTask) => (
        <TaskRowActions
          onView={() => navigate(`/team/tasks/${task.id}`)}
          onEdit={() => void openEditModal(task.id)}
          onArchive={() => setConfirmAction({ type: "archive", task })}
          onDelete={() => setConfirmAction({ type: "delete", task })}
          editLoading={editLoadingTaskId === task.id}
        />
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Tasks"
        description="Manage TEAM work items with project-aware permissions, approvals, due dates, and collaborators."
        actions={
          <>
            <button type="button" onClick={() => void loadTasksPage()} className={teamSecondaryButtonClass}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              Refresh
            </button>
            <ExportButtons onExportCsv={() => exportTasks("csv")} onExportExcel={() => exportTasks("excel")} disabled={!rows.length || loading} />
            {selectedTaskIds.length ? (
              <TeamPermissionGate action="tasks.bulk_update">
              <button type="button" onClick={() => setIsBulkOpen(true)} className={teamSecondaryButtonClass}>
                Bulk Update ({selectedTaskIds.length})
              </button>
              </TeamPermissionGate>
            ) : null}
            <TeamPermissionGate action="tasks.create">
            <button type="button" onClick={openCreateModal} className={teamPrimaryButtonClass}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Create Task
            </button>
            </TeamPermissionGate>
          </>
        }
      />

      {error ? pageError(error) : null}

      {(taskIdFilter || overdue || dueToday || dueWeek) && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          Showing filtered tasks
          {taskIdFilter ? ` • Task #${taskIdFilter}` : ""}
          {overdue ? " • Overdue" : ""}
          {dueToday ? " • Due Today" : ""}
          {dueWeek ? " • Due This Week" : ""}
        </div>
      )}

      <TeamPanel title="Filters" description="Refine task data by project, assignee, dates, status, priority, and categories.">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Search">
            <input value={search} onChange={(event) => setSearch(event.target.value)} className={teamInputClass} placeholder="Search task code or name" />
          </Field>
          <Field label="Project">
            <select value={projectId} onChange={(event) => setProjectId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}>
              <option value="">All Projects</option>
              {projectOptions.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Assignee">
            <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}>
              <option value="">All Assignees</option>
              {memberOptions.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Stage">
            <select value={stage} onChange={(event) => setStage(event.target.value)} className={teamInputClass}>
              <option value="">All Stages</option>
              {TASK_STAGE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select value={status} onChange={(event) => setStatus(event.target.value)} className={teamInputClass}>
              <option value="">All Statuses</option>
              {TASK_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={priority} onChange={(event) => setPriority(event.target.value)} className={teamInputClass}>
              <option value="">All Priorities</option>
              {TASK_PRIORITY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Category">
            <input value={category} onChange={(event) => setCategory(event.target.value)} className={teamInputClass} placeholder="Category" />
          </Field>
          <Field label="Section">
            <input value={section} onChange={(event) => setSection(event.target.value)} className={teamInputClass} placeholder="Section" />
          </Field>
          <Field label="Tag">
            <input value={tag} onChange={(event) => setTag(event.target.value)} className={teamInputClass} placeholder="Tag" />
          </Field>
          <Field label="Due Date From">
            <input type="date" value={dueDateFrom} onChange={(event) => setDueDateFrom(event.target.value)} className={teamInputClass} />
          </Field>
          <Field label="Due Date To">
            <input type="date" value={dueDateTo} onChange={(event) => setDueDateTo(event.target.value)} className={teamInputClass} />
          </Field>
          <Field label="Target Date From">
            <input type="date" value={targetDateFrom} onChange={(event) => setTargetDateFrom(event.target.value)} className={teamInputClass} />
          </Field>
          <Field label="Target Date To">
            <input type="date" value={targetDateTo} onChange={(event) => setTargetDateTo(event.target.value)} className={teamInputClass} />
          </Field>
          <Field label="Sort By">
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} className={teamInputClass}>
              <option value="updated_at">Updated Date</option>
              {TASK_SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Sort Direction">
            <select value={sortDirection} onChange={(event) => setSortDirection(event.target.value)} className={teamInputClass}>
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </Field>
          <Field label="Group By">
            <select value={groupBy} onChange={(event) => setGroupBy(event.target.value as GroupBy)} className={teamInputClass}>
              {TASK_GROUP_OPTIONS.map((option) => (
                <option key={option.value || "none"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={overdue} onChange={(event) => setOverdue(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Overdue
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={dueToday} onChange={(event) => setDueToday(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Due Today
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={dueWeek} onChange={(event) => setDueWeek(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Due This Week
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={includeCompleted} onChange={(event) => setIncludeCompleted(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Include Completed
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Include Archived
          </label>
          <button type="button" onClick={resetFilters} className={teamSecondaryButtonClass}>
            Clear Filters
          </button>
        </div>
      </TeamPanel>

      <TeamPanel
        title="Task Views"
        description={`${formatNumber(rows.length)} tasks loaded${selectedClientId ? " for the selected TEAM client" : ""}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {TASK_VIEW_OPTIONS.map((option) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setViewMode(option.value)}
                  className={cn(viewMode === option.value ? teamPrimaryButtonClass : teamSecondaryButtonClass)}
                >
                  <Icon className="mr-1 h-3.5 w-3.5" />
                  {option.label}
                </button>
              );
            })}
          </div>
        }
      >
        {loading ? (
          loadingMessage("tasks")
        ) : viewMode === "board" ? (
          <TaskBoardView
            groups={groupedRows}
            selectedTaskIds={selectedTaskIds}
            onToggleTask={toggleTaskSelection}
            onView={(taskId) => navigate(`/team/tasks/${taskId}`)}
            onEdit={(taskId) => void openEditModal(taskId)}
            onArchive={(task) => setConfirmAction({ type: "archive", task })}
            onDelete={(task) => setConfirmAction({ type: "delete", task })}
            editLoadingTaskId={editLoadingTaskId}
          />
        ) : groupBy ? (
          <div className="space-y-4">
            {groupedRows.map((group) => (
              <TeamPanel key={group.key} title={group.label} description={`${group.rows.length} task${group.rows.length === 1 ? "" : "s"}`}>
                {viewMode === "table" ? (
                  <TeamDataTable columns={columns} rows={group.rows} emptyMessage="No tasks in this group." rowKey={(task) => task.id} />
                ) : (
                  <TaskListCards
                    rows={group.rows}
                    selectedTaskIds={selectedTaskIds}
                    onToggleTask={toggleTaskSelection}
                    onView={(taskId) => navigate(`/team/tasks/${taskId}`)}
                    onEdit={(taskId) => void openEditModal(taskId)}
                    onArchive={(task) => setConfirmAction({ type: "archive", task })}
                    onDelete={(task) => setConfirmAction({ type: "delete", task })}
                    editLoadingTaskId={editLoadingTaskId}
                  />
                )}
              </TeamPanel>
            ))}
          </div>
        ) : viewMode === "table" ? (
          <TeamDataTable columns={columns} rows={rows} emptyMessage="No tasks match the selected filters." rowKey={(task) => task.id} />
        ) : (
          <TaskListCards
            rows={rows}
            selectedTaskIds={selectedTaskIds}
            onToggleTask={toggleTaskSelection}
            onView={(taskId) => navigate(`/team/tasks/${taskId}`)}
            onEdit={(taskId) => void openEditModal(taskId)}
            onArchive={(task) => setConfirmAction({ type: "archive", task })}
            onDelete={(task) => setConfirmAction({ type: "delete", task })}
            editLoadingTaskId={editLoadingTaskId}
          />
        )}
      </TeamPanel>

      <TeamFormModal
        open={isFormOpen}
        mode="drawer"
        title={editingTask ? "Edit Task" : "Create Task"}
        description="Use the current TEAM workspace, client filter, and project settings while managing task details."
        onClose={() => {
          setIsFormOpen(false);
          setEditingTask(null);
        }}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setIsFormOpen(false)} className={teamSecondaryButtonClass}>
              Cancel
            </button>
            <button type="button" onClick={() => void handleSaveTask()} className={teamPrimaryButtonClass} disabled={saving}>
              {saving ? "Saving..." : editingTask ? "Update Task" : "Create Task"}
            </button>
          </div>
        }
      >
        <TaskFormFields
          form={form}
          setForm={setForm}
          clientOptions={clientOptions}
          projectOptions={projectOptions}
          memberOptions={memberOptions}
          selectedProjectDetail={selectedProjectDetail}
        />
      </TeamFormModal>

      <TeamFormModal
        open={isBulkOpen}
        title="Bulk Update Tasks"
        description={`Apply shared changes to ${selectedTaskIds.length} selected task${selectedTaskIds.length === 1 ? "" : "s"}.`}
        onClose={() => setIsBulkOpen(false)}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setIsBulkOpen(false)} className={teamSecondaryButtonClass}>
              Cancel
            </button>
            <button type="button" onClick={() => void handleBulkSave()} className={teamPrimaryButtonClass} disabled={saving}>
              {saving ? "Updating..." : "Apply Bulk Update"}
            </button>
          </div>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Assignee">
            <select value={bulkForm.assignee_id} onChange={(event) => setBulkForm((current) => ({ ...current, assignee_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">No change</option>
              {memberOptions.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Project">
            <select value={bulkForm.project_id} onChange={(event) => setBulkForm((current) => ({ ...current, project_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">No change</option>
              {projectOptions.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select value={bulkForm.status} onChange={(event) => setBulkForm((current) => ({ ...current, status: event.target.value }))} className={teamInputClass}>
              <option value="">No change</option>
              {TASK_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Stage">
            <select value={bulkForm.stage} onChange={(event) => setBulkForm((current) => ({ ...current, stage: event.target.value }))} className={teamInputClass}>
              <option value="">No change</option>
              {TASK_STAGE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={bulkForm.priority} onChange={(event) => setBulkForm((current) => ({ ...current, priority: event.target.value }))} className={teamInputClass}>
              <option value="">No change</option>
              {TASK_PRIORITY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Due Date">
            <input type="date" value={bulkForm.due_date} onChange={(event) => setBulkForm((current) => ({ ...current, due_date: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Target Date">
            <input type="date" value={bulkForm.target_date} onChange={(event) => setBulkForm((current) => ({ ...current, target_date: event.target.value }))} className={teamInputClass} />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap gap-4">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={bulkForm.archive} onChange={(event) => setBulkForm((current) => ({ ...current, archive: event.target.checked }))} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Archive selected tasks
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={bulkForm.delete_soft} onChange={(event) => setBulkForm((current) => ({ ...current, delete_soft: event.target.checked }))} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-300" />
            Soft delete selected tasks
          </label>
        </div>
      </TeamFormModal>

      <TeamConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "archive" ? "Archive Task?" : "Delete Task?"}
        message={
          confirmAction
            ? confirmAction.type === "archive"
              ? "This task will be moved to archived tasks. You can restore it later if allowed."
              : `Delete "${confirmAction.task.title}"? This task will be hidden from active TEAM views.`
            : ""
        }
        confirmLabel={confirmAction?.type === "archive" ? "Archive Task" : "Delete Task"}
        destructive={confirmAction?.type === "delete"}
        busy={actionBusy}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => setConfirmAction(null)}
      />

    </div>
  );
}

function TaskDetailView({ taskId }: { taskId: number }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { selectedClientId } = useTeamSelectedClientId();
  const { bumpReloadCounter } = useTeamContext();
  const [task, setTask] = useState<TeamTaskDetail | null>(null);
  const [projectOptions, setProjectOptions] = useState<TeamProject[]>([]);
  const [clientOptions, setClientOptions] = useState<TeamClientDropdownOption[]>([]);
  const [memberOptions, setMemberOptions] = useState<TeamUserOption[]>([]);
  const [selectedProjectDetail, setSelectedProjectDetail] = useState<TeamProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<DetailTab>("overview");
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [form, setForm] = useState<TaskFormState>(emptyTaskForm(selectedClientId));
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [approvalDecision, setApprovalDecision] = useState<ApprovalDecisionAction>(null);
  const [approvalReviewNotes, setApprovalReviewNotes] = useState("");
  const [approvalRejectionReason, setApprovalRejectionReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  async function loadTask() {
    setLoading(true);
    setError("");
    try {
      const detail = await getTeamTaskDetail(taskId);
      if (!detail) {
        setError("Task not found or no longer available.");
        return;
      }
      const [projects, clients, mentionables, projectDetail] = await Promise.all([
        getTeamProjects(undefined, { includeArchived: true }),
        getTeamClientDropdown(),
        getTeamMentionables(),
        detail.project_id ? getTeamProjectDetail(detail.project_id) : Promise.resolve(null),
      ]);
      setTask(detail);
      setProjectOptions(projects);
      setClientOptions(clients);
      setMemberOptions(mentionables);
      setSelectedProjectDetail(projectDetail || null);
      setForm(buildTaskForm(detail));
    } catch (loadError) {
      setError(taskLoadErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTask();
  }, [taskId]);

  useEffect(() => {
    let disposed = false;
    const projectId = form.project_id ? Number(form.project_id) : null;
    if (!projectId) {
      setSelectedProjectDetail(null);
      return undefined;
    }
    async function loadSelectedProject() {
      const projectIdValue = Number(projectId);
      try {
        const detail = await getTeamProjectDetail(projectIdValue);
        if (!disposed) {
          setSelectedProjectDetail(detail || null);
        }
      } catch {
        if (!disposed) {
          setSelectedProjectDetail(null);
        }
      }
    }
    void loadSelectedProject();
    return () => {
      disposed = true;
    };
  }, [form.project_id]);

  async function handleSaveTask() {
    if (!task) return;
    if (!form.title.trim()) {
      toast.error("Task name is required.");
      return;
    }
    if (!form.project_id) {
      toast.error("Project is required.");
      return;
    }
    setSaving(true);
    try {
      const assigneeLabel = memberOptions.find((item) => item.id === Number(form.assignee_id || 0))?.label || null;
      const resolvedClientId = form.client_id ? Number(form.client_id) : (selectedProjectDetail?.client_id ?? null);
      const updated = await updateTeamTask(task.id, {
        client_id: resolvedClientId,
        project_id: Number(form.project_id),
        title: form.title.trim(),
        description: form.description.trim() || null,
        assignee_id: form.assignee_id ? Number(form.assignee_id) : null,
        assignee_name: assigneeLabel,
        stage: form.stage,
        status: form.status,
        priority: form.priority,
        start_date: form.start_date || null,
        due_date: form.due_date || null,
        target_date: form.target_date || null,
        category: form.category.trim() || null,
        section: form.section.trim() || null,
        estimated_hours: numericValue(form.estimated_hours),
        actual_hours: numericValue(form.actual_hours),
        completion_percentage: numericValue(form.completion_percentage),
        tags: parseListInput(form.tags),
        external_id: form.external_id.trim() || null,
        notes: form.notes.trim() || null,
        attachments: parseListInput(form.attachments),
      });
      if (!updated) {
        toast.error("Task could not be updated.");
        return;
      }
      await syncCollaborators(task.id, task.collaborators || [], form.collaborator_ids);
      if (selectedProjectDetail?.settings?.allow_multi_project_links) {
        await syncLinkedProjects(task.id, task.linked_projects || [], form.linked_project_ids);
      }
      toast.success("Task updated.");
      setIsEditOpen(false);
      bumpReloadCounter("tasks");
      await loadTask();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not update the task."));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmAction() {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction.type === "archive") {
        await archiveTeamTask(confirmAction.task.id);
        toast.success("Task archived.");
      } else {
        await deleteTeamTask(confirmAction.task.id);
        toast.success("Task deleted.");
      }
      bumpReloadCounter("tasks");
      navigate("/team/tasks");
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, "Could not complete the task action."));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApprovalDecision() {
    if (!approvalDecision) return;
    const requiresReason = Boolean(approvalDecision.approval.require_rejection_reason || task?.project_settings?.require_rejection_reason);
    if (approvalDecision.type === "reject" && requiresReason && !approvalRejectionReason.trim()) {
      toast.error("Rejection reason is required for this project.");
      return;
    }
    setActionBusy(true);
    try {
      if (approvalDecision.type === "approve") {
        await approveTeamApproval(approvalDecision.approval.id, approvalReviewNotes.trim() || null);
        toast.success("Approval approved.");
      } else {
        await rejectTeamApproval(approvalDecision.approval.id, {
          rejection_reason: approvalRejectionReason.trim() || null,
          review_notes: approvalReviewNotes.trim() || null,
        });
        toast.success("Approval rejected.");
      }
      setApprovalDecision(null);
      setApprovalReviewNotes("");
      setApprovalRejectionReason("");
      bumpReloadCounter("tasks");
      await loadTask();
    } catch (decisionError) {
      toast.error(teamErrorMessage(decisionError, "Could not update the approval."));
    } finally {
      setActionBusy(false);
    }
  }

  if (loading) {
    return loadingMessage("task");
  }

  if (error) {
    return pageError(error);
  }

  if (!task) {
    return <TeamEmptyState message="Task not found." />;
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title={task.title}
        description={`${task.task_code || `Task #${task.id}`} • ${task.project_name || "No Project"} • ${task.client_name || "No Client"}`}
        actions={
          <>
            <button type="button" onClick={() => navigate("/team/tasks")} className={teamSecondaryButtonClass}>
              Back to Tasks
            </button>
            <TaskRowActions
              onView={() => navigate(`/team/tasks/${task.id}`)}
              onEdit={() => {
                if (task.archived_at) {
                  toast.error("Archived tasks cannot be edited. Restore the task before editing.");
                  return;
                }
                setIsEditOpen(true);
              }}
              onArchive={() => setConfirmAction({ type: "archive", task })}
              onDelete={() => setConfirmAction({ type: "delete", task })}
            />
          </>
        }
      />

      <TeamStatGrid>
        <TeamStatCard label="Completion" value={`${Math.max(0, Math.min(100, Number(task.completion_percentage || 0)))}%`} helper="Tracked progress" />
        <TeamStatCard label="Due Date" value={formatDate(task.due_date)} helper="Current due commitment" />
        <TeamStatCard label="Target Date" value={formatDate(task.target_date)} helper="Planned finish target" />
      </TeamStatGrid>

      <TeamPanel
        title="Task Details"
        description="Review task context, approvals, collaborators, and related project links."
        actions={
          <div className="flex flex-wrap gap-2">
            {DETAIL_TABS.map((tab) => (
              <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={cn(activeTab === tab ? teamPrimaryButtonClass : teamSecondaryButtonClass)}>
                {formatKeyLabel(tab)}
              </button>
            ))}
          </div>
        }
      >
        {activeTab === "overview" ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <TaskMiniMeta label="Project" value={task.project_name || "-"} />
            <TaskMiniMeta label="Client" value={task.client_name || "-"} />
            <TaskMiniMeta label="Assignee" value={task.assignee_name || "Unassigned"} />
            <TaskMiniMeta label="Created By" value={task.created_by_name || "-"} />
            <TaskMiniMeta label="Stage" value={<TeamStatusChip value={task.stage} />} />
            <TaskMiniMeta label="Status" value={<TeamStatusChip value={task.status} />} />
            <TaskMiniMeta label="Priority" value={<TeamPriorityChip value={task.priority} />} />
            <TaskMiniMeta label="Category / Section" value={`${task.category || "-"} / ${task.section || "-"}`} />
            <TaskMiniMeta label="Start Date" value={formatDate(task.start_date)} />
            <TaskMiniMeta label="Due Date" value={formatDate(task.due_date)} />
            <TaskMiniMeta label="Target Date" value={formatDate(task.target_date)} />
            <TaskMiniMeta label="External ID" value={task.external_id || "-"} />
            <TaskMiniMeta label="Estimated / Actual Hours" value={`${task.estimated_hours ?? "-"} / ${task.actual_hours ?? "-"}`} />
            <TaskMiniMeta label="Tags" value={task.tags?.length ? task.tags.join(", ") : "-"} />
          </div>
        ) : null}

        {activeTab === "description" ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">{task.description || "No description added."}</div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">{task.notes || "No internal notes added."}</div>
          </div>
        ) : null}

        {activeTab === "activity" ? (
          task.activity?.length ? (
            <TeamDataTable
              rows={task.activity}
              rowKey={(row) => row.id}
              columns={[
                { key: "action", header: "Action", render: (row: TeamActivity) => formatKeyLabel(row.action) },
                { key: "detail", header: "Detail", render: (row: TeamActivity) => row.detail || "-" },
                { key: "actor", header: "Actor", render: (row: TeamActivity) => row.actor_name || "-" },
                { key: "date", header: "Created At", render: (row: TeamActivity) => formatDateTime(row.created_at) },
              ]}
            />
          ) : (
            <TeamEmptyState message="No task activity recorded yet." />
          )
        ) : null}

        {activeTab === "approvals" ? (
          task.approvals?.length ? (
            <TeamDataTable
              rows={task.approvals}
              rowKey={(row) => row.id}
              columns={[
                { key: "status", header: "Status", render: (row: TeamApproval) => <TeamStatusChip value={row.status} /> },
                { key: "type", header: "Approval Type", render: (row: TeamApproval) => formatKeyLabel(row.approval_type) },
                { key: "reason", header: "Reason", render: (row: TeamApproval) => row.reason || "-" },
                { key: "review", header: "Review Notes", render: (row: TeamApproval) => row.review_notes || row.rejection_reason || "-" },
                { key: "date", header: "Updated At", render: (row: TeamApproval) => formatDateTime(row.updated_at) },
                {
                  key: "actions",
                  header: "Actions",
                  className: "w-[96px] min-w-[96px] text-right",
                  render: (row: TeamApproval) => (
                    <EdoxActionMenu
                      actions={[
                        { key: "view", label: "View", icon: <Eye className="h-4 w-4" />, onClick: () => navigate(`/team/approvals?approval_id=${row.id}`) },
                        {
                          key: "approve",
                          label: "Approve",
                          icon: <CheckCircle2 className="h-4 w-4" />,
                          variant: "success",
                          hidden: !canApproveApproval(row),
                          onClick: () => setApprovalDecision({ type: "approve", approval: row }),
                        },
                        {
                          key: "reject",
                          label: "Reject",
                          icon: <XCircle className="h-4 w-4" />,
                          variant: "danger",
                          hidden: !canRejectApproval(row),
                          onClick: () => setApprovalDecision({ type: "reject", approval: row }),
                        },
                      ]}
                    />
                  ),
                },
              ]}
            />
          ) : (
            <TeamEmptyState message="No approvals raised for this task." />
          )
        ) : null}

        {activeTab === "attachments" ? <TeamAttachments entityType="task" entityId={task.id} title="Task Attachments" /> : null}

        {activeTab === "collaborators" ? (
          task.collaborators?.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {task.collaborators.map((item) => (
                <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-sm font-semibold text-slate-900">{item.user_name || `User ${item.user_id}`}</p>
                  <p className="mt-1 text-xs text-slate-500">Added {formatDateTime(item.created_at)}</p>
                </div>
              ))}
            </div>
          ) : (
            <TeamEmptyState message="No collaborators added." />
          )
        ) : null}

        {activeTab === "linked_projects" ? (
          task.linked_projects?.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {task.linked_projects.map((item) => (
                <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-sm font-semibold text-slate-900">{item.project_name || `Project ${item.project_id}`}</p>
                  <p className="mt-1 text-xs text-slate-500">Linked {formatDateTime(item.created_at)}</p>
                </div>
              ))}
            </div>
          ) : (
            <TeamEmptyState message="No additional linked projects." />
          )
        ) : null}
      </TeamPanel>

      <TeamFormModal
        open={isEditOpen}
        mode="drawer"
        title="Edit Task"
        description="Update task details while respecting TEAM project settings and workspace access."
        onClose={() => setIsEditOpen(false)}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setIsEditOpen(false)} className={teamSecondaryButtonClass}>
              Cancel
            </button>
            <button type="button" onClick={() => void handleSaveTask()} className={teamPrimaryButtonClass} disabled={saving}>
              {saving ? "Saving..." : "Update Task"}
            </button>
          </div>
        }
      >
        <TaskFormFields
          form={form}
          setForm={setForm}
          clientOptions={clientOptions}
          projectOptions={projectOptions}
          memberOptions={memberOptions}
          selectedProjectDetail={selectedProjectDetail}
        />
      </TeamFormModal>

      <TeamConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "archive" ? "Archive Task?" : "Delete Task?"}
        message={
          confirmAction
            ? confirmAction.type === "archive"
              ? "This task will be moved to archived tasks. You can restore it later if allowed."
              : `Delete "${confirmAction.task.title}"? This task will be hidden from active TEAM views.`
            : ""
        }
        confirmLabel={confirmAction?.type === "archive" ? "Archive Task" : "Delete Task"}
        destructive={confirmAction?.type === "delete"}
        busy={actionBusy}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => setConfirmAction(null)}
      />

      <TeamFormModal
        open={Boolean(approvalDecision)}
        title={approvalDecision?.type === "approve" ? "Approve Request?" : "Reject Request"}
        description={approvalDecision ? `${approvalDecision.approval.approval_id || `APR-${approvalDecision.approval.id}`} | ${approvalDecision.approval.task_name || task.title || "Approval request"}` : ""}
        onClose={() => {
          setApprovalDecision(null);
          setApprovalReviewNotes("");
          setApprovalRejectionReason("");
        }}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={teamSecondaryButtonClass} onClick={() => setApprovalDecision(null)}>Cancel</button>
            <button
              type="button"
              className={approvalDecision?.type === "reject" ? "inline-flex h-9 items-center justify-center rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50" : teamPrimaryButtonClass}
              onClick={() => void handleApprovalDecision()}
              disabled={actionBusy}
            >
              {approvalDecision?.type === "approve" ? "Approve" : "Reject"}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {approvalDecision?.type === "approve" ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              This will approve the request and update the related record.
            </div>
          ) : null}
          {approvalDecision?.type === "reject" ? (
            <Field label={(approvalDecision.approval.require_rejection_reason || task.project_settings?.require_rejection_reason) ? "Rejection Reason *" : "Rejection Reason"}>
              <textarea value={approvalRejectionReason} onChange={(event) => setApprovalRejectionReason(event.target.value)} className={teamTextareaClass} />
            </Field>
          ) : null}
          <Field label="Review Notes">
            <textarea value={approvalReviewNotes} onChange={(event) => setApprovalReviewNotes(event.target.value)} className={teamTextareaClass} />
          </Field>
        </div>
      </TeamFormModal>
    </div>
  );
}

export default function TeamTasksPage() {
  const params = useParams();
  const taskId = params.taskId ? Number(params.taskId) : null;
  if (taskId && Number.isInteger(taskId) && taskId > 0) {
    return <TaskDetailView taskId={taskId} />;
  }
  return <TaskListView />;
}
