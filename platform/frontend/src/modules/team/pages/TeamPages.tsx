import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Eye, Pencil, Power, Trash2 } from "lucide-react";

import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import ExportButtons from "../../../components/ExportButtons";
import SearchableSelect from "../../../components/SearchableSelect";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { hasEntityAccess } from "../../../lib/permissions";
import { formatDate, formatDateTime, formatNumber } from "../../../lib/utils";
import {
  createTeamChatMessage,
  createTeamClient,
  createTeamProject,
  createTeamSavedView,
  createTeamShareLink,
  createTeamTask,
  addTeamProjectMember,
  archiveTeamProject,
  deleteTeamProject,
  deleteTeamClient,
  getTeamActivity,
  getTeamAnalytics,
  getTeamApprovals,
  getTeamAttachments,
  getTeamCalendar,
  getTeamClientDetail,
  getTeamClientDropdown,
  getTeamChat,
  getTeamMentionables,
  getTeamClientOptions,
  getTeamClients,
  getTeamChecklist,
  getTeamDashboard,
  getTeamNotifications,
  getTeamProjectDetail,
  getTeamProjectSettings,
  getTeamProjects,
  getTeamRecurring,
  getTeamSavedViews,
  getTeamSearch,
  getTeamSettings,
  getTeamShareLinks,
  getTeamTasks,
  linkTeamProjectClient,
  removeTeamProjectMember,
  setTeamProjectPrimaryClient,
  teamErrorMessage,
  transferTeamProjectOwnership,
  unlinkTeamProjectClient,
  unarchiveTeamProject,
  updateTeamProject,
  updateTeamProjectMember,
  updateTeamProjectSettings,
  updateTeamClient,
  updateTeamClientStatus,
  updateTeamNotification,
  updateTeamSettings,
  type TeamActivity,
  type TeamApproval,
  type TeamAnalyticsData,
  type TeamAttachmentRow,
  type TeamChatMessage,
  type TeamClient,
  type TeamClientCreatePayload,
  type TeamClientDropdownOption,
  type TeamDashboardData,
  type TeamNotification,
  type TeamProjectClientLink,
  type TeamProjectDetail,
  type TeamProjectMember,
  type TeamProjectSettings,
  type TeamProject,
  type TeamSavedView,
  type TeamSearchResult,
  type TeamSettings,
  type TeamShareLink,
  type TeamTask,
  type TeamUserOption,
} from "../api";
import TeamAccessDenied from "../components/TeamAccessDenied";
import {
  TeamBadge,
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
import TeamAttachments from "../components/TeamAttachments";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamDataTable from "../components/TeamDataTable";
import TeamFormModal from "../components/TeamFormModal";
import TeamPriorityChip from "../components/TeamPriorityChip";
import TeamStatusChip from "../components/TeamStatusChip";
import { useTeamSelectedClientId } from "../teamSelection";
import { useTeamContext } from "../TeamContext";

const PROJECT_STATUS_OPTIONS = ["planned", "active", "on_hold", "completed"];
const TASK_STATUS_OPTIONS = ["todo", "in_progress", "done", "blocked"];
const PRIORITY_OPTIONS = ["low", "medium", "high", "critical"];
const APPROVAL_STATUS_OPTIONS = ["not_required", "pending", "approved", "rejected"];
const FEATURE_KEY_OPTIONS = [
  "dashboard",
  "projects",
  "tasks",
  "task_calendar",
  "approvals",
  "client_checklist",
  "recurring_tasks",
  "chat",
  "attachments",
  "notifications",
  "activity_log",
  "admin_analytics",
];
const DEFAULT_TEAM_SETTINGS: TeamSettings = {
  default_landing: "dashboard",
  notify_on_due_tasks: true,
  approvals_required: false,
  calendar_start_week: "monday",
};
const TEAM_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEAM_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TEAM_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const TEAM_CLIENT_STATUS_OPTIONS = ["active", "inactive"];
const TEAM_CLIENT_DETAIL_TABS = ["overview", "projects", "tasks", "checklist", "activity", "attachments"] as const;
const TEAM_PROJECT_DETAIL_TABS = ["overview", "tasks", "members", "clients", "approvals", "activity", "attachments", "settings"] as const;
const TEAM_PROJECT_MEMBER_ROLE_OPTIONS = ["owner", "admin", "member", "viewer"] as const;
type TeamClientDetailTab = (typeof TEAM_CLIENT_DETAIL_TABS)[number];
type TeamProjectDetailTab = (typeof TEAM_PROJECT_DETAIL_TABS)[number];
type TeamClientFormState = {
  company_id: number | "";
  client_name: string;
  legal_name: string;
  gstin: string;
  pan: string;
  email: string;
  phone: string;
  billing_address: string;
  shipping_address: string;
  payment_terms: string;
  client_group: string;
  series_no: string;
  tags: string;
  owner_user_id: number | "";
  status: string;
  notes: string;
};
type TeamProjectFormState = {
  name: string;
  description: string;
  icon: string;
  color: string;
  primary_client_company_id: number | "";
  linked_team_client_ids: number[];
  owner_user_id: number | "";
  member_user_ids: number[];
  start_date: string;
  due_date: string;
  target_date: string;
  status: string;
};
type TeamProjectConfirmAction =
  | { type: "archive" | "unarchive" | "delete"; project: TeamProject }
  | null;
type TeamPermissionUser = {
  id: number;
  role?: string;
  workspace_role?: string;
} | null;

function formatKeyLabel(value: string | null | undefined) {
  return String(value || "")
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ") || "-";
}

function parseListInput(value: string) {
  return value
    .split(/[\n,]/g)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeTeamText(value: string | null | undefined) {
  return String(value || "").trim();
}

function normalizeTeamEmail(value: string | null | undefined) {
  return normalizeTeamText(value).toLowerCase();
}

function normalizeTeamPan(value: string | null | undefined) {
  return normalizeTeamText(value).toUpperCase();
}

function normalizeTeamGstin(value: string | null | undefined) {
  return normalizeTeamText(value).toUpperCase();
}

function teamClientLabel(client: Partial<TeamClient> & Partial<TeamClientDropdownOption>) {
  return client.label || client.display_name || client.tally_company_name || `Client ${client.id}`;
}

function teamClientSubLabel(client: Partial<TeamClient> & Partial<TeamClientDropdownOption>) {
  return [client.client_code, client.gstin, client.pan, client.email].filter(Boolean).join(" | ");
}

function teamClientSearchText(client: Partial<TeamClient> & Partial<TeamClientDropdownOption>) {
  return [teamClientLabel(client), teamClientSubLabel(client), client.company_id, client.team_client_id, client.id].filter(Boolean).join(" ");
}

function emptyTeamClientForm(): TeamClientFormState {
  return {
    company_id: "",
    client_name: "",
    legal_name: "",
    gstin: "",
    pan: "",
    email: "",
    phone: "",
    billing_address: "",
    shipping_address: "",
    payment_terms: "",
    client_group: "",
    series_no: "",
    tags: "",
    owner_user_id: "",
    status: "active",
    notes: "",
  };
}

function teamClientFormFromRecord(client: TeamClient): TeamClientFormState {
  return {
    company_id: client.company_id ?? "",
    client_name: normalizeTeamText(client.client_name || client.display_name),
    legal_name: normalizeTeamText(client.legal_name || client.tally_company_name),
    gstin: normalizeTeamGstin(client.gstin),
    pan: normalizeTeamPan(client.pan),
    email: normalizeTeamEmail(client.email),
    phone: normalizeTeamText(client.phone),
    billing_address: normalizeTeamText(client.billing_address),
    shipping_address: normalizeTeamText(client.shipping_address),
    payment_terms: normalizeTeamText(client.payment_terms),
    client_group: normalizeTeamText(client.client_group),
    series_no: client.series_no ? String(client.series_no) : "",
    tags: (client.tags || []).join(", "),
    owner_user_id: client.owner_user_id ?? "",
    status: normalizeTeamText(client.status || (client.is_active ? "active" : "inactive")) || "active",
    notes: normalizeTeamText(client.notes),
  };
}

function emptyTeamProjectForm(selectedClientCompanyId?: number | null): TeamProjectFormState {
  return {
    name: "",
    description: "",
    icon: "",
    color: "",
    primary_client_company_id: selectedClientCompanyId ?? "",
    linked_team_client_ids: [],
    owner_user_id: "",
    member_user_ids: [],
    start_date: "",
    due_date: "",
    target_date: "",
    status: "planned",
  };
}

function normalizeWorkspaceRole(value: string | null | undefined) {
  return normalizeTeamText(value).toLowerCase();
}

function canManageTeamProjectSettings(user: TeamPermissionUser, project: TeamProjectDetail | null) {
  if (!user || !project) return false;
  const globalRole = normalizeTeamText(user.role).toUpperCase();
  const workspaceRole = normalizeWorkspaceRole(user.workspace_role);
  if (globalRole === "MASTER_ADMIN" || workspaceRole === "owner" || workspaceRole === "admin") {
    return true;
  }
  if (project.owner_user_id && Number(project.owner_user_id) === Number(user.id)) {
    return true;
  }
  const currentMember = (project.members || []).find((member) => Number(member.user_id) === Number(user.id));
  return currentMember ? ["owner", "admin"].includes(normalizeWorkspaceRole(currentMember.role)) : false;
}

function buildProjectFormFromDetail(project: TeamProjectDetail, clientOptions: TeamClientDropdownOption[]): TeamProjectFormState {
  const primaryOption =
    clientOptions.find((option) => option.team_client_id === project.primary_client_id) ||
    clientOptions.find((option) => option.company_id === project.client_id) ||
    clientOptions.find((option) => option.id === project.client_id) ||
    null;
  const ownerIsMember = (project.members || []).some((member) => Number(member.user_id) === Number(project.owner_user_id));
  return {
    name: normalizeTeamText(project.name),
    description: normalizeTeamText(project.description),
    icon: normalizeTeamText(project.icon),
    color: normalizeTeamText(project.color),
    primary_client_company_id: primaryOption?.id ?? "",
    linked_team_client_ids: (project.client_links || []).map((link) => Number(link.client_id)).filter((value) => Number.isInteger(value) && value > 0),
    owner_user_id: project.owner_user_id ?? "",
    member_user_ids: (project.members || [])
      .filter((member) => !ownerIsMember || Number(member.user_id) !== Number(project.owner_user_id))
      .map((member) => Number(member.user_id))
      .filter((value) => Number.isInteger(value) && value > 0),
    start_date: project.start_date || "",
    due_date: project.due_date || "",
    target_date: project.target_date || "",
    status: normalizeTeamText(project.status) || "planned",
  };
}

function projectProgressValue(project: TeamProject | TeamProjectDetail | null | undefined) {
  return Math.max(0, Math.min(100, Number(project?.progress_percentage || 0)));
}

function projectOpenTaskCount(project: TeamProject | TeamProjectDetail | null | undefined) {
  return Number(project?.open_tasks_count ?? Math.max(0, Number(project?.task_count || 0) - Number(project?.completed_tasks_count || 0)));
}

function isTeamApprovalRecord(row: TeamApproval | TeamTask): row is TeamApproval {
  return "requester_id" in row && "approval_type" in row;
}

async function syncTeamProjectMembers(
  projectId: number,
  existingMembers: TeamProjectMember[],
  targetMemberUserIds: number[],
  ownerUserId?: number | null,
) {
  const targetIds = new Set(targetMemberUserIds.filter((value) => Number.isInteger(value) && value > 0));
  for (const member of existingMembers) {
    if (ownerUserId && Number(member.user_id) === Number(ownerUserId)) {
      continue;
    }
    if (!targetIds.has(Number(member.user_id))) {
      await removeTeamProjectMember(projectId, member.id);
    }
  }
  for (const userId of targetIds) {
    const existing = existingMembers.find((member) => Number(member.user_id) === Number(userId));
    if (!existing) {
      await addTeamProjectMember(projectId, { user_id: userId, role: "member" });
    }
  }
}

async function syncTeamProjectClients(
  projectId: number,
  existingLinks: TeamProjectClientLink[],
  targetTeamClientIds: number[],
  primaryTeamClientId?: number | null,
) {
  const nextIds = new Set(targetTeamClientIds.filter((value) => Number.isInteger(value) && value > 0));
  if (primaryTeamClientId) {
    nextIds.add(primaryTeamClientId);
  }
  for (const link of existingLinks) {
    if (!nextIds.has(Number(link.client_id))) {
      await unlinkTeamProjectClient(projectId, link.id);
    }
  }
  for (const clientId of nextIds) {
    const existing = existingLinks.find((link) => Number(link.client_id) === Number(clientId));
    if (!existing) {
      await linkTeamProjectClient(projectId, {
        team_client_id: clientId,
        is_primary: primaryTeamClientId ? Number(primaryTeamClientId) === Number(clientId) : false,
      });
    }
  }
  if (primaryTeamClientId) {
    await setTeamProjectPrimaryClient(projectId, primaryTeamClientId);
  }
}

function validateTeamClientForm(form: TeamClientFormState) {
  const errors: string[] = [];
  if (!normalizeTeamText(form.client_name)) {
    errors.push("Client Name is required.");
  }
  const email = normalizeTeamEmail(form.email);
  if (email && !TEAM_EMAIL_REGEX.test(email)) {
    errors.push("Email format is invalid.");
  }
  const gstin = normalizeTeamGstin(form.gstin);
  if (gstin && !TEAM_GSTIN_REGEX.test(gstin)) {
    errors.push("GSTIN format is invalid.");
  }
  const pan = normalizeTeamPan(form.pan);
  if (pan && !TEAM_PAN_REGEX.test(pan)) {
    errors.push("PAN format is invalid.");
  }
  return errors;
}

function dashboardProjectProgressColor(progress: number) {
  if (progress >= 100) return "bg-emerald-500";
  if (progress >= 70) return "bg-sky-500";
  if (progress >= 40) return "bg-amber-500";
  return "bg-slate-400";
}

function badgeTone(value: string | null | undefined): "slate" | "emerald" | "amber" | "rose" | "sky" {
  const normalized = String(value || "").trim().toLowerCase();
  if (["completed", "done", "approved", "active", "sent", "read"].includes(normalized)) return "emerald";
  if (["pending", "todo", "planned", "medium", "not_required"].includes(normalized)) return "amber";
  if (["rejected", "blocked", "inactive", "disabled", "critical"].includes(normalized)) return "rose";
  if (["in_progress", "high", "review"].includes(normalized)) return "sky";
  return "slate";
}

function pageError(message: string) {
  return (
    <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
      {message}
    </div>
  );
}

function loadingMessage(label: string) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
      Loading {label}...
    </div>
  );
}

function ActionLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={teamSecondaryButtonClass}>
      {children}
    </Link>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-semibold text-slate-600">{label}</label>
      {children}
    </div>
  );
}

function DashboardMetricCard({
  label,
  value,
  helper,
  onClick,
}: {
  label: string;
  value: string | number;
  helper: string;
  onClick?: () => void;
}) {
  const className = `rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition ${onClick ? "hover:border-slate-300 hover:shadow-md" : ""}`;
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className}>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        <p className="mt-3 text-3xl font-bold text-slate-900">{value}</p>
        <p className="mt-2 text-xs text-slate-500">{helper}</p>
      </button>
    );
  }
  return (
    <div className={className}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-3 text-3xl font-bold text-slate-900">{value}</p>
      <p className="mt-2 text-xs text-slate-500">{helper}</p>
    </div>
  );
}

type TaskBuilderMode = "checklist" | "recurring";

function TaskBuilderCard({
  mode,
  clients,
  selectedClientId,
  onCreated,
}: {
  mode: TaskBuilderMode;
  clients: TeamClient[];
  selectedClientId: number | null;
  onCreated: () => void | Promise<void>;
}) {
  const toast = useToast();
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<{
    client_id: number | "";
    project_id: number | "";
    title: string;
    due_date: string;
    assignee_name: string;
    description: string;
    recurrence_rule: string;
    attachments: string;
  }>({
    client_id: selectedClientId ?? "",
    project_id: "",
    title: "",
    due_date: "",
    assignee_name: "",
    description: "",
    recurrence_rule: mode === "recurring" ? "monthly" : "",
    attachments: "",
  });

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      client_id: selectedClientId ?? "",
      project_id: "",
    }));
  }, [selectedClientId]);

  useEffect(() => {
    let disposed = false;
    const clientId = form.client_id ? Number(form.client_id) : null;
    if (!clientId) {
      setProjects([]);
      return undefined;
    }

    async function loadProjects() {
      setLoadingProjects(true);
      try {
        const rows = await getTeamProjects(clientId);
        if (!disposed) {
          setProjects(rows);
        }
      } catch {
        if (!disposed) {
          setProjects([]);
        }
      } finally {
        if (!disposed) {
          setLoadingProjects(false);
        }
      }
    }

    void loadProjects();
    return () => {
      disposed = true;
    };
  }, [form.client_id]);

  async function handleSave() {
    if (!form.client_id) {
      toast.error("Select a client before saving.");
      return;
    }
    if (!form.title.trim()) {
      toast.error("Enter a title before saving.");
      return;
    }
    if (mode === "recurring" && !form.recurrence_rule.trim()) {
      toast.error("Enter a recurrence rule.");
      return;
    }

    setSaving(true);
    try {
      await createTeamTask({
        client_id: Number(form.client_id),
        project_id: form.project_id ? Number(form.project_id) : null,
        title: form.title.trim(),
        description: form.description.trim() || null,
        due_date: form.due_date || null,
        assignee_name: form.assignee_name.trim() || null,
        attachments: parseListInput(form.attachments),
        status: "todo",
        priority: "medium",
        task_type: mode === "checklist" ? "checklist" : "task",
        approval_status: "not_required",
        recurrence_rule: mode === "recurring" ? form.recurrence_rule.trim() : null,
      });
      toast.success(mode === "checklist" ? "Checklist item created." : "Recurring task created.");
      setForm({
        client_id: selectedClientId ?? "",
        project_id: "",
        title: "",
        due_date: "",
        assignee_name: "",
        description: "",
        recurrence_rule: mode === "recurring" ? "monthly" : "",
        attachments: "",
      });
      await onCreated();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not save the task."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <TeamPanel
      title={mode === "checklist" ? "Add Checklist Item" : "Add Recurring Task"}
      description={mode === "checklist" ? "Create client-level checklist items inside TEAM." : "Create repeatable work that shows up in the recurring queue."}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <Field label="Client">
          <SearchableSelect
            options={clients}
            value={form.client_id || null}
            onChange={(value) =>
              setForm((prev) => ({
                ...prev,
                client_id: value ? Number(value) : "",
                project_id: "",
              }))
            }
            getValue={(client) => client.id}
            getLabel={teamClientLabel}
            getSubLabel={teamClientSubLabel}
            getSearchText={teamClientSearchText}
            placeholder="Select client"
            searchPlaceholder="Search clients..."
            triggerClassName={teamInputClass}
          />
        </Field>
        <Field label="Project (Optional)">
          <select
            value={form.project_id}
            onChange={(event) => setForm((prev) => ({ ...prev, project_id: event.target.value ? Number(event.target.value) : "" }))}
            className={teamInputClass}
            disabled={loadingProjects || projects.length === 0}
          >
            <option value="">{loadingProjects ? "Loading projects..." : "No project"}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Title">
          <input
            value={form.title}
            onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
            className={teamInputClass}
            placeholder={mode === "checklist" ? "Checklist item" : "Recurring task title"}
          />
        </Field>
        <Field label="Due Date">
          <input
            type="date"
            value={form.due_date}
            onChange={(event) => setForm((prev) => ({ ...prev, due_date: event.target.value }))}
            className={teamInputClass}
          />
        </Field>
        <Field label="Assignee">
          <input
            value={form.assignee_name}
            onChange={(event) => setForm((prev) => ({ ...prev, assignee_name: event.target.value }))}
            className={teamInputClass}
            placeholder="Assignee name"
          />
        </Field>
        {mode === "recurring" ? (
          <Field label="Recurrence Rule">
            <input
              value={form.recurrence_rule}
              onChange={(event) => setForm((prev) => ({ ...prev, recurrence_rule: event.target.value }))}
              className={teamInputClass}
              placeholder="weekly / monthly / quarter-end"
            />
          </Field>
        ) : null}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Field label="Description">
          <textarea
            value={form.description}
            onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
            className={teamTextareaClass}
            placeholder="Notes, checklist context, or execution details"
          />
        </Field>
        <Field label="Attachments (comma or new line separated)">
          <textarea
            value={form.attachments}
            onChange={(event) => setForm((prev) => ({ ...prev, attachments: event.target.value }))}
            className={teamTextareaClass}
            placeholder="brief.pdf, kickoff-notes.docx"
          />
        </Field>
      </div>
      <div className="mt-4 flex justify-end">
        <button onClick={handleSave} disabled={saving} className={teamPrimaryButtonClass}>
          {saving ? "Saving..." : mode === "checklist" ? "Save Checklist Item" : "Save Recurring Task"}
        </button>
      </div>
    </TeamPanel>
  );
}

export function TeamDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { selectedClientId } = useTeamSelectedClientId();
  const { selectedProjectId, setSelectedProjectId, reloadCounters } = useTeamContext();
  const [data, setData] = useState<TeamDashboardData | null>(null);
  const [projectOptions, setProjectOptions] = useState<TeamProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [error, setError] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  async function loadDashboard() {
    setLoading(true);
    setError("");
    try {
      const payload = await getTeamDashboard({
        clientId: selectedClientId,
        projectId: selectedProjectId,
        dateFrom: dateFrom || null,
        dateTo: dateTo || null,
      });
      setData(payload);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM dashboard."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, [selectedClientId, selectedProjectId, dateFrom, dateTo, reloadCounters.dashboard]);

  useEffect(() => {
    let disposed = false;

    async function loadProjectOptions() {
      setLoadingProjects(true);
      try {
        const rows = await getTeamProjects(selectedClientId);
        if (!disposed) {
          setProjectOptions(rows);
          if (selectedProjectId && !rows.some((item) => item.id === selectedProjectId)) {
            setSelectedProjectId(null);
          }
        }
      } catch {
        if (!disposed) {
          setProjectOptions([]);
          setSelectedProjectId(null);
        }
      } finally {
        if (!disposed) {
          setLoadingProjects(false);
        }
      }
    }

    void loadProjectOptions();
    return () => {
      disposed = true;
    };
  }, [selectedClientId, selectedProjectId, setSelectedProjectId]);

  function navigateToActivityTarget(activity: TeamActivity) {
    if (activity.task_id) {
      navigate(`/team/tasks/${activity.task_id}`);
      return;
    }
    if (activity.project_id) {
      navigate(`/team/projects?project_id=${activity.project_id}`);
      return;
    }
    if (activity.client_id) {
      navigate(`/team/clients?company_id=${activity.client_id}`);
      return;
    }
    navigate("/team/activity");
  }

  const totalTasks = Math.max(1, data?.cards.tasks || 0);
  const selectedProjectLabel = projectOptions.find((item) => item.id === selectedProjectId)?.name || "All Projects";

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Dashboard"
        description="Workspace overview for client delivery, active work, and recent TEAM activity."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
              className={`${teamInputClass} h-9 min-w-[150px]`}
              aria-label="Dashboard date from"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(event) => setDateTo(event.target.value)}
              className={`${teamInputClass} h-9 min-w-[150px]`}
              aria-label="Dashboard date to"
            />
            <select
              value={selectedProjectId ?? ""}
              onChange={(event) => setSelectedProjectId(event.target.value ? Number(event.target.value) : null)}
              className={`${teamInputClass} h-9 min-w-[220px]`}
              disabled={loadingProjects}
            >
              <option value="">{loadingProjects ? "Loading projects..." : "All Projects"}</option>
              {projectOptions.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
            {hasEntityAccess(user, "team", "saved_views") ? <ActionLink to="/team/dashboard/saved-views">Saved Views</ActionLink> : null}
            {hasEntityAccess(user, "team", "global_search") ? <ActionLink to="/team/dashboard/search">Global Search</ActionLink> : null}
            <button onClick={loadDashboard} className={teamSecondaryButtonClass}>
              Refresh
            </button>
          </div>
        }
      />

      {error ? pageError(error) : null}

      {loading && !data ? (
        loadingMessage("dashboard")
      ) : data ? (
        <>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            Current scope: <span className="font-semibold text-slate-800">{selectedProjectLabel}</span>
            {dateFrom || dateTo ? (
              <span className="ml-2">
                {dateFrom || "Start"} to {dateTo || "Today"}
              </span>
            ) : null}
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
            <DashboardMetricCard label="Total Projects" value={formatNumber(data.cards.projects)} helper="Projects in the current scope" />
            <DashboardMetricCard label="Active Projects" value={formatNumber(data.cards.active_projects)} helper="Projects in-flight or planned" />
            <DashboardMetricCard label="Total Tasks" value={formatNumber(data.cards.tasks)} helper="Open and completed work items" />
            <DashboardMetricCard label="Open Tasks" value={formatNumber(data.cards.open_tasks)} helper="Tasks not yet completed" />
            <DashboardMetricCard label="Overdue Tasks" value={formatNumber(data.cards.overdue_tasks)} helper="Past due and still open" onClick={() => navigate("/team/tasks?overdue=true")} />
            <DashboardMetricCard label="Due Today" value={formatNumber(data.cards.due_today)} helper="Tasks due on today's date" onClick={() => navigate("/team/tasks?due_today=true")} />
            <DashboardMetricCard label="Pending Approvals" value={formatNumber(data.cards.pending_approvals)} helper="Waiting for approval action" onClick={() => navigate("/team/approvals")} />
            <DashboardMetricCard label="Completed Tasks" value={formatNumber(data.cards.completed_tasks)} helper="Tasks marked done or approved" />
            <DashboardMetricCard label="Checklist Pending" value={formatNumber(data.cards.checklist_pending)} helper="Checklist items still pending" onClick={() => navigate("/team/checklist")} />
            <DashboardMetricCard label="Checklist Missed" value={formatNumber(data.cards.checklist_missed)} helper="Checklist items missed after due date" onClick={() => navigate("/team/checklist")} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1.1fr,0.9fr]">
            <TeamPanel
              title="Recent Activity"
              description={`Latest TEAM actions in the current scope. ${formatNumber(data.recent_activity_count)} activity records available.`}
            >
              {data.recent_activity.length === 0 ? (
                <TeamEmptyState message="No recent TEAM activity found for the selected filters." />
              ) : (
                <div className="space-y-2">
                  {data.recent_activity.map((activity) => (
                    <button
                      key={activity.id}
                      type="button"
                      onClick={() => navigateToActivityTarget(activity)}
                      className="flex w-full items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left transition hover:border-slate-300 hover:bg-white"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{activity.detail || `${formatKeyLabel(activity.feature_key)} updated`}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          {activity.actor_name || "EDOX User"} • {activity.client_name || formatKeyLabel(activity.module || activity.feature_key)}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-slate-500">{formatDateTime(activity.created_at)}</span>
                    </button>
                  ))}
                </div>
              )}
            </TeamPanel>

            <TeamPanel title="Project Progress" description="Completion trend for projects matching the current dashboard filters.">
              {data.project_progress_list.length === 0 ? (
                <TeamEmptyState message="No project progress data is available for the current selection." />
              ) : (
                <div className="space-y-3">
                  {data.project_progress_list.map((project) => (
                    <button
                      key={project.project_id}
                      type="button"
                      onClick={() => navigate(`/team/projects?project_id=${project.project_id}`)}
                      className="w-full rounded-xl border border-slate-200 px-4 py-3 text-left hover:border-slate-300 hover:bg-slate-50"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{project.project_name}</p>
                          <p className="mt-1 text-xs text-slate-500">{formatKeyLabel(project.status)}</p>
                        </div>
                        <span className="text-sm font-semibold text-slate-700">{project.progress_percentage}%</span>
                      </div>
                      <div className="mt-3 h-2 rounded-full bg-slate-200">
                        <div className={`h-2 rounded-full ${dashboardProjectProgressColor(project.progress_percentage)}`} style={{ width: `${project.progress_percentage}%` }} />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </TeamPanel>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <TeamPanel title="Task Status Breakdown" description="Status mix across the current dashboard scope.">
              {data.task_status_breakdown.length === 0 ? (
                <TeamEmptyState message="No task status distribution is available yet." />
              ) : (
                <div className="space-y-3">
                  {data.task_status_breakdown.map((item) => (
                    <div key={item.status}>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <TeamStatusChip value={item.status} />
                          <span className="text-sm text-slate-700">{formatKeyLabel(item.status)}</span>
                        </div>
                        <span className="text-sm font-semibold text-slate-700">{formatNumber(item.count)}</span>
                      </div>
                      <div className="mt-2 h-2 rounded-full bg-slate-200">
                        <div className="h-2 rounded-full bg-slate-900" style={{ width: `${Math.max(8, Math.round((item.count / totalTasks) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TeamPanel>

            <TeamPanel title="Priority Breakdown" description="Priority distribution for current TEAM tasks.">
              {data.priority_breakdown.length === 0 ? (
                <TeamEmptyState message="No priority distribution is available yet." />
              ) : (
                <div className="space-y-3">
                  {data.priority_breakdown.map((item) => (
                    <div key={item.priority}>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <TeamPriorityChip value={item.priority} />
                          <span className="text-sm text-slate-700">{formatKeyLabel(item.priority)}</span>
                        </div>
                        <span className="text-sm font-semibold text-slate-700">{formatNumber(item.count)}</span>
                      </div>
                      <div className="mt-2 h-2 rounded-full bg-slate-200">
                        <div className="h-2 rounded-full bg-slate-500" style={{ width: `${Math.max(8, Math.round((item.count / totalTasks) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TeamPanel>
          </div>

          <TeamPanel title="Upcoming Due Tasks" description="Next due work items inside the current client and project scope.">
            {data.upcoming_due_tasks.length === 0 ? (
              <TeamEmptyState message="No upcoming due tasks were found." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs text-slate-500">
                      <th className="px-3 py-2 font-semibold">Task</th>
                      <th className="px-3 py-2 font-semibold">Client</th>
                      <th className="px-3 py-2 font-semibold">Project</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">Priority</th>
                      <th className="px-3 py-2 font-semibold">Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.upcoming_due_tasks.map((task) => (
                      <tr
                        key={task.id}
                        className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                        onClick={() => navigate(`/team/tasks/${task.id}`)}
                      >
                        <td className="px-3 py-2">
                          <p className="font-medium text-slate-800">{task.title}</p>
                          <p className="text-xs text-slate-500">{task.assignee_name || "Unassigned"}</p>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{task.client_name || "-"}</td>
                        <td className="px-3 py-2 text-slate-600">{task.project_name || "-"}</td>
                        <td className="px-3 py-2"><TeamStatusChip value={task.status} /></td>
                        <td className="px-3 py-2"><TeamPriorityChip value={task.priority} /></td>
                        <td className="px-3 py-2 text-slate-600">{formatDate(task.due_date)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TeamPanel>
        </>
      ) : (
        <TeamEmptyState message="No TEAM dashboard data is available yet." />
      )}
    </div>
  );
}

export function TeamProjectsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamProject[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const projectIdFilter = searchParams.get("project_id");
  const statusFilter = searchParams.get("status");
  const [form, setForm] = useState<{
    client_id: number | "";
    name: string;
    code: string;
    status: string;
    priority: string;
    due_date: string;
    description: string;
    attachments: string;
  }>({
    client_id: selectedClientId ?? "",
    name: "",
    code: "",
    status: "planned",
    priority: "medium",
    due_date: "",
    description: "",
    attachments: "",
  });

  useEffect(() => {
    setForm((prev) => ({ ...prev, client_id: selectedClientId ?? "" }));
  }, [selectedClientId]);

  async function loadProjectsPage() {
    setLoading(true);
    setError("");
    try {
      const projectFilters = {
        projectId: projectIdFilter ? Number(projectIdFilter) : null,
        status: statusFilter || null,
      };
      const [projectRows, clientRows] = await Promise.all([
        getTeamProjects(selectedClientId, projectFilters),
        getTeamClientOptions(),
      ]);
      setRows(projectRows);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM projects."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProjectsPage();
  }, [selectedClientId, projectIdFilter, statusFilter]);

  async function handleCreateProject() {
    if (!form.client_id) {
      toast.error("Select a client before saving the project.");
      return;
    }
    if (!form.name.trim()) {
      toast.error("Project name is required.");
      return;
    }

    setSaving(true);
    try {
      await createTeamProject({
        client_id: Number(form.client_id),
        name: form.name.trim(),
        code: form.code.trim() || null,
        description: form.description.trim() || null,
        status: form.status,
        priority: form.priority,
        due_date: form.due_date || null,
        attachments: parseListInput(form.attachments),
      });
      toast.success("Project created.");
      setForm({
        client_id: selectedClientId ?? "",
        name: "",
        code: "",
        status: "planned",
        priority: "medium",
        due_date: "",
        description: "",
        attachments: "",
      });
      await loadProjectsPage();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not create the project."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Projects"
        description="Plan, scope, and track client projects inside TEAM."
        actions={
          <>
            {hasEntityAccess(user, "team", "share_links") ? <ActionLink to="/team/share-links">Share Links</ActionLink> : null}
            {projectIdFilter || statusFilter ? (
              <button
                type="button"
                onClick={() => setSearchParams({})}
                className={teamSecondaryButtonClass}
              >
                Clear Filter
              </button>
            ) : null}
            <button onClick={loadProjectsPage} className={teamSecondaryButtonClass}>
              Refresh
            </button>
          </>
        }
      />

      {error ? pageError(error) : null}

      {projectIdFilter || statusFilter ? (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          Showing filtered projects
          {projectIdFilter ? ` • Project #${projectIdFilter}` : ""}
          {statusFilter ? ` • ${formatKeyLabel(statusFilter)}` : ""}
        </div>
      ) : null}

      <TeamPanel title="Create Project" description="Add a new TEAM project without leaving the workspace.">
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label="Client">
            <SearchableSelect
              options={clients}
              value={form.client_id || null}
              onChange={(value) => setForm((prev) => ({ ...prev, client_id: value ? Number(value) : "" }))}
              getValue={(client) => client.id}
              getLabel={teamClientLabel}
              getSubLabel={teamClientSubLabel}
              getSearchText={teamClientSearchText}
              placeholder="Select client"
              searchPlaceholder="Search clients..."
              triggerClassName={teamInputClass}
            />
          </Field>
          <Field label="Project Name">
            <input
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              className={teamInputClass}
              placeholder="Quarter-end close support"
            />
          </Field>
          <Field label="Code">
            <input
              value={form.code}
              onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value }))}
              className={teamInputClass}
              placeholder="TEAM-001"
            />
          </Field>
          <Field label="Due Date">
            <input
              type="date"
              value={form.due_date}
              onChange={(event) => setForm((prev) => ({ ...prev, due_date: event.target.value }))}
              className={teamInputClass}
            />
          </Field>
          <Field label="Status">
            <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))} className={teamInputClass}>
              {PROJECT_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={form.priority} onChange={(event) => setForm((prev) => ({ ...prev, priority: event.target.value }))} className={teamInputClass}>
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Field label="Description">
            <textarea
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              className={teamTextareaClass}
              placeholder="Scope, delivery notes, or execution context"
            />
          </Field>
          <Field label="Attachments (comma or new line separated)">
            <textarea
              value={form.attachments}
              onChange={(event) => setForm((prev) => ({ ...prev, attachments: event.target.value }))}
              className={teamTextareaClass}
              placeholder="kickoff.pdf, scope.xlsx"
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={handleCreateProject} disabled={saving} className={teamPrimaryButtonClass}>
            {saving ? "Saving..." : "Save Project"}
          </button>
        </div>
      </TeamPanel>

      <TeamPanel title="Project Register" description="Current TEAM projects for the selected client scope.">
        {loading ? (
          loadingMessage("projects")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM projects found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Project</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Priority</th>
                  <th className="px-3 py-2 font-semibold">Due</th>
                  <th className="px-3 py-2 font-semibold">Tasks</th>
                  <th className="px-3 py-2 font-semibold">Files</th>
                  <th className="px-3 py-2 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((project) => (
                  <tr key={project.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-800">{project.name}</p>
                      <p className="text-xs text-slate-500">{project.code || project.description || "No description"}</p>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{project.client_name || "-"}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(project.status)} tone={badgeTone(project.status)} />
                    </td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(project.priority)} tone={badgeTone(project.priority)} />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{formatDate(project.due_date)}</td>
                    <td className="px-3 py-2 text-slate-600">{formatNumber(project.task_count)}</td>
                    <td className="px-3 py-2 text-slate-600">{formatNumber(project.attachments_count)}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateTime(project.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamTasksPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamTask[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [saving, setSaving] = useState(false);
  const [includeCompleted, setIncludeCompleted] = useState(true);
  const [error, setError] = useState("");
  const overdueFilter = searchParams.get("overdue") === "true";
  const dueTodayFilter = searchParams.get("due_today") === "true";
  const projectIdFilter = searchParams.get("project_id");
  const taskIdFilter = searchParams.get("task_id");
  const [form, setForm] = useState<{
    client_id: number | "";
    project_id: number | "";
    title: string;
    description: string;
    status: string;
    priority: string;
    task_type: string;
    approval_status: string;
    recurrence_rule: string;
    due_date: string;
    assignee_name: string;
    attachments: string;
  }>({
    client_id: selectedClientId ?? "",
    project_id: "",
    title: "",
    description: "",
    status: "todo",
    priority: "medium",
    task_type: "task",
    approval_status: "not_required",
    recurrence_rule: "",
    due_date: "",
    assignee_name: "",
    attachments: "",
  });

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      client_id: selectedClientId ?? "",
      project_id: "",
    }));
  }, [selectedClientId]);

  async function loadTasksPage() {
    setLoading(true);
    setError("");
    try {
      const taskFilters = {
        overdue: overdueFilter,
        dueToday: dueTodayFilter,
        projectId: projectIdFilter ? Number(projectIdFilter) : null,
        taskId: taskIdFilter ? Number(taskIdFilter) : null,
      };
      const [taskRows, clientRows] = await Promise.all([
        getTeamTasks(selectedClientId, includeCompleted, taskFilters),
        getTeamClientOptions(),
      ]);
      setRows(taskRows);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM tasks."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTasksPage();
  }, [selectedClientId, includeCompleted, overdueFilter, dueTodayFilter, projectIdFilter, taskIdFilter]);

  useEffect(() => {
    let disposed = false;
    const clientId = form.client_id ? Number(form.client_id) : null;
    if (!clientId) {
      setProjects([]);
      return undefined;
    }

    async function loadProjectOptions() {
      setLoadingProjects(true);
      try {
        const projectRows = await getTeamProjects(clientId);
        if (!disposed) {
          setProjects(projectRows);
        }
      } catch {
        if (!disposed) {
          setProjects([]);
        }
      } finally {
        if (!disposed) {
          setLoadingProjects(false);
        }
      }
    }

    void loadProjectOptions();
    return () => {
      disposed = true;
    };
  }, [form.client_id]);

  async function handleCreateTask() {
    if (!form.client_id) {
      toast.error("Select a client before saving the task.");
      return;
    }
    if (!form.title.trim()) {
      toast.error("Task title is required.");
      return;
    }

    setSaving(true);
    try {
      await createTeamTask({
        client_id: Number(form.client_id),
        project_id: form.project_id ? Number(form.project_id) : null,
        title: form.title.trim(),
        description: form.description.trim() || null,
        status: form.status,
        priority: form.priority,
        task_type: form.task_type,
        approval_status: form.approval_status,
        recurrence_rule: form.recurrence_rule.trim() || null,
        due_date: form.due_date || null,
        assignee_name: form.assignee_name.trim() || null,
        attachments: parseListInput(form.attachments),
      });
      toast.success("Task created.");
      setForm({
        client_id: selectedClientId ?? "",
        project_id: "",
        title: "",
        description: "",
        status: "todo",
        priority: "medium",
        task_type: "task",
        approval_status: "not_required",
        recurrence_rule: "",
        due_date: "",
        assignee_name: "",
        attachments: "",
      });
      await loadTasksPage();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not create the task."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Tasks"
        description="Track execution work, due dates, approvals, and recurring delivery items."
        actions={
          <>
            {hasEntityAccess(user, "team", "attachments") ? <ActionLink to="/team/tasks/attachments">Attachments</ActionLink> : null}
            {hasEntityAccess(user, "team", "task_calendar") ? <ActionLink to="/team/calendar">Calendar</ActionLink> : null}
            {overdueFilter || dueTodayFilter || projectIdFilter || taskIdFilter ? (
              <button type="button" onClick={() => setSearchParams({})} className={teamSecondaryButtonClass}>
                Clear Filter
              </button>
            ) : null}
            <button onClick={loadTasksPage} className={teamSecondaryButtonClass}>
              Refresh
            </button>
          </>
        }
      />

      {error ? pageError(error) : null}

      {overdueFilter || dueTodayFilter || projectIdFilter || taskIdFilter ? (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          Showing filtered tasks
          {overdueFilter ? " • Overdue" : ""}
          {dueTodayFilter ? " • Due Today" : ""}
          {projectIdFilter ? ` • Project #${projectIdFilter}` : ""}
          {taskIdFilter ? ` • Task #${taskIdFilter}` : ""}
        </div>
      ) : null}

      <TeamPanel title="Create Task" description="Add new TEAM work items with optional project, approval, and recurrence details.">
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label="Client">
            <SearchableSelect
              options={clients}
              value={form.client_id || null}
              onChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  client_id: value ? Number(value) : "",
                  project_id: "",
                }))
              }
              getValue={(client) => client.id}
              getLabel={teamClientLabel}
              getSubLabel={teamClientSubLabel}
              getSearchText={teamClientSearchText}
              placeholder="Select client"
              searchPlaceholder="Search clients..."
              triggerClassName={teamInputClass}
            />
          </Field>
          <Field label="Project (Optional)">
            <select
              value={form.project_id}
              onChange={(event) => setForm((prev) => ({ ...prev, project_id: event.target.value ? Number(event.target.value) : "" }))}
              className={teamInputClass}
              disabled={loadingProjects || projects.length === 0}
            >
              <option value="">{loadingProjects ? "Loading projects..." : "No project"}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Task Title">
            <input
              value={form.title}
              onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
              className={teamInputClass}
              placeholder="Prepare approval pack"
            />
          </Field>
          <Field label="Assignee">
            <input
              value={form.assignee_name}
              onChange={(event) => setForm((prev) => ({ ...prev, assignee_name: event.target.value }))}
              className={teamInputClass}
              placeholder="Assignee name"
            />
          </Field>
          <Field label="Status">
            <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))} className={teamInputClass}>
              {TASK_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={form.priority} onChange={(event) => setForm((prev) => ({ ...prev, priority: event.target.value }))} className={teamInputClass}>
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Task Type">
            <select value={form.task_type} onChange={(event) => setForm((prev) => ({ ...prev, task_type: event.target.value }))} className={teamInputClass}>
              <option value="task">Task</option>
              <option value="checklist">Checklist</option>
            </select>
          </Field>
          <Field label="Approval Status">
            <select value={form.approval_status} onChange={(event) => setForm((prev) => ({ ...prev, approval_status: event.target.value }))} className={teamInputClass}>
              {APPROVAL_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Due Date">
            <input
              type="date"
              value={form.due_date}
              onChange={(event) => setForm((prev) => ({ ...prev, due_date: event.target.value }))}
              className={teamInputClass}
            />
          </Field>
          <Field label="Recurrence Rule (Optional)">
            <input
              value={form.recurrence_rule}
              onChange={(event) => setForm((prev) => ({ ...prev, recurrence_rule: event.target.value }))}
              className={teamInputClass}
              placeholder="weekly / monthly / q-end"
            />
          </Field>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Field label="Description">
            <textarea
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              className={teamTextareaClass}
              placeholder="Execution notes or delivery context"
            />
          </Field>
          <Field label="Attachments (comma or new line separated)">
            <textarea
              value={form.attachments}
              onChange={(event) => setForm((prev) => ({ ...prev, attachments: event.target.value }))}
              className={teamTextareaClass}
              placeholder="brief.pdf, working-file.xlsx"
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={handleCreateTask} disabled={saving} className={teamPrimaryButtonClass}>
            {saving ? "Saving..." : "Save Task"}
          </button>
        </div>
      </TeamPanel>

      <TeamPanel
        title="Task Register"
        description="Execution items available in the current TEAM client scope."
        actions={
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={includeCompleted}
              onChange={(event) => setIncludeCompleted(event.target.checked)}
            />
            Include completed
          </label>
        }
      >
        {loading ? (
          loadingMessage("tasks")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM tasks found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Task</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Project</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Priority</th>
                  <th className="px-3 py-2 font-semibold">Approval</th>
                  <th className="px-3 py-2 font-semibold">Due</th>
                  <th className="px-3 py-2 font-semibold">Files</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((task) => (
                  <tr key={task.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-800">{task.title}</p>
                      <p className="text-xs text-slate-500">
                        {task.assignee_name || "Unassigned"}
                        {task.recurrence_rule ? ` | ${task.recurrence_rule}` : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{task.client_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{task.project_name || "-"}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(task.status)} tone={badgeTone(task.status)} />
                    </td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(task.priority)} tone={badgeTone(task.priority)} />
                    </td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(task.approval_status)} tone={badgeTone(task.approval_status)} />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{formatDate(task.due_date)}</td>
                    <td className="px-3 py-2 text-slate-600">{formatNumber(task.attachments_count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamAttachmentsPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamAttachmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadAttachments() {
    setLoading(true);
    setError("");
    try {
      const attachmentRows = await getTeamAttachments(selectedClientId);
      setRows(attachmentRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM attachments."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAttachments();
  }, [selectedClientId]);

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Attachments"
        description="Files linked to TEAM projects and tasks for the current client scope."
        actions={
          <button onClick={loadAttachments} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Attachment Register">
        {loading ? (
          loadingMessage("attachments")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM attachments found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">File</th>
                  <th className="px-3 py-2 font-semibold">Source</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.source_type}-${row.source_id}-${row.file_name}-${index}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.file_name}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {formatKeyLabel(row.source_type)} | {row.source_name}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateTime(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamCalendarPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadCalendar() {
    setLoading(true);
    setError("");
    try {
      const taskRows = await getTeamCalendar(selectedClientId);
      setRows(taskRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM calendar."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCalendar();
  }, [selectedClientId]);

  const groupedRows = useMemo(() => {
    const groups = new Map<string, TeamTask[]>();
    for (const row of rows) {
      const key = row.due_date || "undated";
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    return Array.from(groups.entries());
  }, [rows]);

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Calendar"
        description="Due-date oriented view of TEAM work for the selected client scope."
        actions={
          <button onClick={loadCalendar} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      {loading ? (
        loadingMessage("calendar")
      ) : groupedRows.length === 0 ? (
        <TeamEmptyState message="No scheduled TEAM tasks were found." />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {groupedRows.map(([dueDate, items]) => (
            <div key={dueDate} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900">{formatDate(dueDate === "undated" ? null : dueDate)}</h2>
                <TeamBadge label={`${items.length} task${items.length === 1 ? "" : "s"}`} tone="sky" />
              </div>
              <div className="mt-4 space-y-3">
                {items.map((item) => (
                  <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-medium text-slate-800">{item.title}</p>
                      <TeamBadge label={formatKeyLabel(item.status)} tone={badgeTone(item.status)} />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {item.client_name || "-"} | {item.project_name || "No project"} | {item.assignee_name || "Unassigned"}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TeamApprovalsPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<Array<TeamApproval | TeamTask>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadApprovals() {
    setLoading(true);
    setError("");
    try {
      const approvalRows = await getTeamApprovals(selectedClientId);
      setRows(approvalRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM approvals."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadApprovals();
  }, [selectedClientId]);

  const approvalState = (item: TeamApproval | TeamTask) => ("approval_status" in item ? item.approval_status : item.status);
  const pending = rows.filter((item) => approvalState(item) === "pending").length;
  const approved = rows.filter((item) => approvalState(item) === "approved").length;
  const rejected = rows.filter((item) => approvalState(item) === "rejected").length;

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Approvals"
        description="Tasks that require approval review or decision inside TEAM."
        actions={
          <button onClick={loadApprovals} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamStatGrid>
        <TeamStatCard label="Total Approval Items" value={formatNumber(rows.length)} helper="Tasks with approval tracking enabled" />
        <TeamStatCard label="Pending" value={formatNumber(pending)} helper="Awaiting approval action" />
        <TeamStatCard label="Approved" value={formatNumber(approved)} helper="Approved approval records" />
        <TeamStatCard label="Rejected" value={formatNumber(rejected)} helper="Rejected approval records" />
      </TeamStatGrid>

      <TeamPanel title="Approval Queue">
        {loading ? (
          loadingMessage("approvals")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM approvals found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Task</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Project</th>
                  <th className="px-3 py-2 font-semibold">Approval</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{"title" in row ? row.title : `Approval #${row.id}`}</td>
                    <td className="px-3 py-2 text-slate-600">{("client_name" in row ? row.client_name : null) || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{("project_name" in row ? row.project_name : null) || ("project_id" in row ? `Project #${row.project_id || "-"}` : "-")}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(approvalState(row))} tone={badgeTone(approvalState(row))} />
                    </td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.status)} tone={badgeTone(row.status)} />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{formatDate("due_date" in row ? row.due_date : null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamClientsPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<TeamClient[]>([]);
  const [entityOptions, setEntityOptions] = useState<TeamClient[]>([]);
  const [ownerOptions, setOwnerOptions] = useState<TeamUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [searchInput, setSearchInput] = useState(searchParams.get("search") || "");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") || "");
  const [groupFilter, setGroupFilter] = useState(searchParams.get("group") || "");
  const [tagFilter, setTagFilter] = useState(searchParams.get("tag") || "");
  const [formMode, setFormMode] = useState<"create" | "edit" | "view">("create");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [editingClient, setEditingClient] = useState<TeamClient | null>(null);
  const [form, setForm] = useState<TeamClientFormState>(emptyTeamClientForm());
  const [detailClient, setDetailClient] = useState<TeamClient | null>(null);
  const [detailTab, setDetailTab] = useState<TeamClientDetailTab>("overview");
  const [detailProjects, setDetailProjects] = useState<TeamProject[]>([]);
  const [detailTasks, setDetailTasks] = useState<TeamTask[]>([]);
  const [detailChecklist, setDetailChecklist] = useState<TeamTask[]>([]);
  const [detailActivity, setDetailActivity] = useState<TeamActivity[]>([]);
  const [detailAttachments, setDetailAttachments] = useState<TeamAttachmentRow[]>([]);
  const [confirmAction, setConfirmAction] = useState<{ type: "delete" | "toggle"; client: TeamClient } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const availableGroups = useMemo(
    () => Array.from(new Set(rows.map((row) => normalizeTeamText(row.client_group)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const availableTags = useMemo(
    () => Array.from(new Set(rows.flatMap((row) => row.tags || []).map((tag) => normalizeTeamText(tag)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const duplicateNameWarning = useMemo(() => {
    const candidate = normalizeTeamText(form.client_name).toLowerCase();
    if (!candidate) return "";
    const formCompanyId = form.company_id ? Number(form.company_id) : null;
    const duplicate = rows.find((row) => {
      if (editingClient && row.id === editingClient.id) return false;
      if (normalizeTeamText(row.client_name || row.display_name).toLowerCase() !== candidate) return false;
      if (formCompanyId && row.company_id && row.company_id !== formCompanyId) return false;
      return true;
    });
    return duplicate ? `A client with the same name already exists${duplicate.company_name ? ` under ${duplicate.company_name}` : ""}.` : "";
  }, [editingClient, form.client_name, form.company_id, rows]);

  const queryClientRecordId = searchParams.get("client_record_id");
  const queryCompanyId = searchParams.get("company_id");

  async function loadClients(searchValue = searchInput) {
    setLoading(true);
    setError("");
    try {
      const [clientRows, entities, owners] = await Promise.all([
        getTeamClients(searchValue.trim() || undefined, {
          status: statusFilter || undefined,
          group: groupFilter || undefined,
          tag: tagFilter || undefined,
        }),
        getTeamClientOptions(),
        getTeamMentionables(),
      ]);
      setRows(clientRows);
      setEntityOptions(entities);
      setOwnerOptions(owners);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM clients."));
    } finally {
      setLoading(false);
    }
  }

  async function loadClientDetail(clientId: number, preferredTab: TeamClientDetailTab = "overview") {
    setDetailLoading(true);
    try {
      const client = await getTeamClientDetail(clientId);
      setDetailClient(client);
      setDetailTab(preferredTab);
      const companyId = client?.company_id || null;
      if (!companyId) {
        setDetailProjects([]);
        setDetailTasks([]);
        setDetailChecklist([]);
        setDetailActivity([]);
        setDetailAttachments([]);
        return;
      }
      const [projects, tasks, checklist, activity, attachments] = await Promise.all([
        getTeamProjects(companyId),
        getTeamTasks(companyId),
        getTeamChecklist(companyId),
        getTeamActivity(companyId),
        getTeamAttachments(companyId),
      ]);
      setDetailProjects(projects);
      setDetailTasks(tasks);
      setDetailChecklist(checklist);
      setDetailActivity(activity);
      setDetailAttachments(attachments);
    } catch (loadError) {
      toast.error(teamErrorMessage(loadError, "Could not load TEAM client details."));
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(() => {
    void loadClients(searchInput);
  }, []);

  useEffect(() => {
    if (loading || rows.length === 0) return;
    if (queryClientRecordId) {
      const clientId = Number(queryClientRecordId);
      if (Number.isInteger(clientId) && clientId > 0) {
        const matched = rows.find((row) => row.id === clientId);
        if (matched) {
          void loadClientDetail(matched.id);
        }
      }
      return;
    }
    if (queryCompanyId) {
      const companyId = Number(queryCompanyId);
      if (Number.isInteger(companyId) && companyId > 0) {
        const matched = rows.find((row) => row.company_id === companyId);
        if (matched) {
          void loadClientDetail(matched.id);
        }
      }
    }
  }, [loading, queryClientRecordId, queryCompanyId, rows]);

  function syncQueryParams(next?: Partial<Record<"search" | "status" | "group" | "tag" | "client_record_id" | "company_id", string>>) {
    const updated = new URLSearchParams(searchParams);
    const payload = next || {};
    (["search", "status", "group", "tag", "client_record_id", "company_id"] as const).forEach((key) => {
      if (key in payload) {
        const value = payload[key];
        if (value) updated.set(key, value);
        else updated.delete(key);
      }
    });
    setSearchParams(updated);
  }

  function openCreateClient() {
    setFormMode("create");
    setEditingClient(null);
    setForm(emptyTeamClientForm());
    setFormErrors([]);
    setIsFormOpen(true);
  }

  function openEditClient(client: TeamClient) {
    setFormMode("edit");
    setEditingClient(client);
    setForm(teamClientFormFromRecord(client));
    setFormErrors([]);
    setIsFormOpen(true);
  }

  function openViewClient(client: TeamClient, tab: TeamClientDetailTab = "overview") {
    syncQueryParams({ client_record_id: String(client.id), company_id: client.company_id ? String(client.company_id) : "" });
    void loadClientDetail(client.id, tab);
  }

  function closeClientPanels() {
    setIsFormOpen(false);
    setEditingClient(null);
    setFormErrors([]);
    setDetailClient(null);
    setDetailProjects([]);
    setDetailTasks([]);
    setDetailChecklist([]);
    setDetailActivity([]);
    setDetailAttachments([]);
    syncQueryParams({ client_record_id: "", company_id: "" });
  }

  async function handleSaveClient() {
    const validationErrors = validateTeamClientForm(form);
    setFormErrors(validationErrors);
    if (validationErrors.length) {
      toast.error(validationErrors[0]);
      return;
    }

    const payload: TeamClientCreatePayload = {
      company_id: form.company_id ? Number(form.company_id) : null,
      client_name: normalizeTeamText(form.client_name),
      legal_name: normalizeTeamText(form.legal_name) || null,
      gstin: normalizeTeamGstin(form.gstin) || null,
      pan: normalizeTeamPan(form.pan) || null,
      email: normalizeTeamEmail(form.email) || null,
      phone: normalizeTeamText(form.phone) || null,
      billing_address: normalizeTeamText(form.billing_address) || null,
      shipping_address: normalizeTeamText(form.shipping_address) || null,
      payment_terms: normalizeTeamText(form.payment_terms) || null,
      client_group: normalizeTeamText(form.client_group) || null,
      series_no: form.series_no ? Number(form.series_no) : null,
      tags: parseListInput(form.tags),
      owner_user_id: form.owner_user_id ? Number(form.owner_user_id) : null,
      status: normalizeTeamText(form.status) || "active",
      notes: normalizeTeamText(form.notes) || null,
    };

    setSaving(true);
    try {
      const savedClient = editingClient
        ? await updateTeamClient(editingClient.id, payload)
        : await createTeamClient(payload);
      toast.success(editingClient ? "Client updated." : "Client created.");
      setIsFormOpen(false);
      setEditingClient(null);
      setForm(emptyTeamClientForm());
      await loadClients(searchInput);
      window.dispatchEvent(new Event("focus"));
      if (savedClient) {
        void loadClientDetail(savedClient.id);
      }
    } catch (saveError) {
      const message = teamErrorMessage(saveError, "Could not save the TEAM client.");
      setFormErrors([message]);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmClientAction() {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction.type === "delete") {
        await deleteTeamClient(confirmAction.client.id);
        toast.success("Client deleted.");
      } else {
        await updateTeamClientStatus(confirmAction.client.id, !confirmAction.client.is_active);
        toast.success(confirmAction.client.is_active ? "Client deactivated." : "Client activated.");
      }
      setConfirmAction(null);
      await loadClients(searchInput);
      window.dispatchEvent(new Event("focus"));
      if (detailClient?.id === confirmAction.client.id) {
        closeClientPanels();
      }
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, "Could not update the TEAM client."));
    } finally {
      setActionBusy(false);
    }
  }

  const clientExportColumns: ExportColumn<TeamClient>[] = [
    { header: "Client Code", value: (row) => row.client_code || "" },
    { header: "Client Name", value: (row) => row.client_name || row.display_name || "" },
    { header: "Legal Name", value: (row) => row.legal_name || "" },
    { header: "GSTIN", value: (row) => row.gstin || "" },
    { header: "PAN", value: (row) => row.pan || "" },
    { header: "Email", value: (row) => row.email || "" },
    { header: "Phone", value: (row) => row.phone || "" },
    { header: "Group", value: (row) => row.client_group || "" },
    { header: "Owner", value: (row) => row.owner_name || "" },
    { header: "Status", value: (row) => row.status || (row.is_active ? "active" : "inactive") },
    { header: "Tags", value: (row) => (row.tags || []).join(" | ") },
    { header: "Created At", value: (row) => formatDateTime(row.created_at) },
  ];

  function exportClients(format: "csv" | "excel") {
    if (!rows.length) {
      toast.error("No clients available to export.");
      return;
    }
    if (format === "csv") exportCsv("team-clients", clientExportColumns, rows);
    else exportExcel("team-clients", clientExportColumns, rows);
  }

  const detailTabRowsUnavailable = detailClient && !detailClient.company_id;

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Clients"
        description="Manage TEAM client records, ownership, lifecycle, and related work visibility."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              className={`${teamInputClass} min-w-[220px] h-9`}
              placeholder="Search clients"
            />
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={`${teamInputClass} h-9 min-w-[140px]`}>
              <option value="">All Status</option>
              {TEAM_CLIENT_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
            <select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)} className={`${teamInputClass} h-9 min-w-[150px]`}>
              <option value="">All Groups</option>
              {availableGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
            <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)} className={`${teamInputClass} h-9 min-w-[150px]`}>
              <option value="">All Tags</option>
              {availableTags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                syncQueryParams({
                  search: searchInput || "",
                  status: statusFilter || "",
                  group: groupFilter || "",
                  tag: tagFilter || "",
                });
                void loadClients(searchInput);
              }}
              className={teamSecondaryButtonClass}
            >
              Search
            </button>
            <ExportButtons onExportCsv={() => exportClients("csv")} onExportExcel={() => exportClients("excel")} disabled={!rows.length} />
            <button onClick={() => void loadClients(searchInput)} className={teamSecondaryButtonClass}>
              Refresh
            </button>
            <button onClick={openCreateClient} className={teamPrimaryButtonClass}>
              Add Client
            </button>
          </div>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Client Register" description="TEAM clients available in the current EDOX workspace scope.">
        {loading ? (
          loadingMessage("clients")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM clients found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Client Code</th>
                  <th className="px-3 py-2 font-semibold">Client Name</th>
                  <th className="px-3 py-2 font-semibold">Legal Name</th>
                  <th className="px-3 py-2 font-semibold">GSTIN</th>
                  <th className="px-3 py-2 font-semibold">PAN</th>
                  <th className="px-3 py-2 font-semibold">Email</th>
                  <th className="px-3 py-2 font-semibold">Phone</th>
                  <th className="px-3 py-2 font-semibold">Group</th>
                  <th className="px-3 py-2 font-semibold">Owner</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Tags</th>
                  <th className="px-3 py-2 font-semibold">Created At</th>
                  <th className="px-3 py-2 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-600">{row.client_code || "-"}</td>
                    <td className="px-3 py-2">
                      <button type="button" onClick={() => openViewClient(row)} className="text-left">
                        <p className="font-medium text-slate-800">{row.client_name || row.display_name || `Client ${row.id}`}</p>
                        <p className="text-xs text-slate-500">{row.company_name || "-"}</p>
                      </button>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.legal_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.gstin || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.pan || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.email || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.phone || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.client_group || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.owner_name || "-"}</td>
                    <td className="px-3 py-2"><TeamStatusChip value={row.status || (row.is_active ? "active" : "inactive")} /></td>
                    <td className="px-3 py-2 text-slate-600">{(row.tags || []).join(", ") || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateTime(row.created_at)}</td>
                    <td className="px-3 py-2 text-right">
                      <EdoxActionMenu
                        actions={[
                          { key: "view", label: "View", icon: <Eye className="h-4 w-4" />, onClick: () => openViewClient(row) },
                          { key: "edit", label: "Edit", icon: <Pencil className="h-4 w-4" />, onClick: () => openEditClient(row) },
                          {
                            key: "toggle",
                            label: row.is_active ? "Deactivate" : "Activate",
                            icon: <Power className="h-4 w-4" />,
                            variant: row.is_active ? "warning" : "success",
                            onClick: () => setConfirmAction({ type: "toggle", client: row }),
                          },
                          {
                            key: "delete",
                            label: "Delete",
                            icon: <Trash2 className="h-4 w-4" />,
                            variant: "danger",
                            onClick: () => setConfirmAction({ type: "delete", client: row }),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>

      <TeamFormModal
        open={isFormOpen}
        title={formMode === "edit" ? "Edit Client" : "Add Client"}
        description="Create or update TEAM client information using the same EDOX workspace patterns."
        onClose={() => {
          setIsFormOpen(false);
          setEditingClient(null);
          setFormErrors([]);
        }}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(false);
                setEditingClient(null);
                setFormErrors([]);
              }}
              className={teamSecondaryButtonClass}
            >
              Cancel
            </button>
            <button type="button" onClick={handleSaveClient} disabled={saving} className={teamPrimaryButtonClass}>
              {saving ? "Saving..." : formMode === "edit" ? "Update Client" : "Create Client"}
            </button>
          </div>
        }
      >
        {formErrors.length ? (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {formErrors.join(" ")}
          </div>
        ) : null}
        {duplicateNameWarning ? (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {duplicateNameWarning}
          </div>
        ) : null}
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label="Client Name">
            <input value={form.client_name} onChange={(event) => setForm((prev) => ({ ...prev, client_name: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Legal Name">
            <input value={form.legal_name} onChange={(event) => setForm((prev) => ({ ...prev, legal_name: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Linked EDOX Entity">
            <SearchableSelect
              options={entityOptions}
              value={form.company_id || null}
              onChange={(value) => setForm((prev) => ({ ...prev, company_id: value ? Number(value) : "" }))}
              getValue={(option) => option.id}
              getLabel={(option) => option.display_name || option.tally_company_name || `Entity ${option.id}`}
              getSubLabel={(option) => option.tally_company_name && option.tally_company_name !== option.display_name ? option.tally_company_name : ""}
              getSearchText={(option) => [option.display_name, option.tally_company_name, option.gstin, option.pan, option.entity_code, option.id].filter(Boolean).join(" ")}
              showAllOption
              allOptionLabel="Not linked"
              searchPlaceholder="Search entities..."
              triggerClassName={teamInputClass}
            />
          </Field>
          <Field label="Series No">
            <input value={form.series_no} onChange={(event) => setForm((prev) => ({ ...prev, series_no: event.target.value.replace(/[^\d]/g, "") }))} className={teamInputClass} />
          </Field>
          <Field label="GSTIN">
            <input value={form.gstin} onChange={(event) => setForm((prev) => ({ ...prev, gstin: event.target.value.toUpperCase() }))} className={teamInputClass} />
          </Field>
          <Field label="PAN">
            <input value={form.pan} onChange={(event) => setForm((prev) => ({ ...prev, pan: event.target.value.toUpperCase() }))} className={teamInputClass} />
          </Field>
          <Field label="Email">
            <input value={form.email} onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Phone">
            <input value={form.phone} onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Payment Terms">
            <input value={form.payment_terms} onChange={(event) => setForm((prev) => ({ ...prev, payment_terms: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Client Group">
            <input value={form.client_group} onChange={(event) => setForm((prev) => ({ ...prev, client_group: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="Owner User">
            <select value={form.owner_user_id} onChange={(event) => setForm((prev) => ({ ...prev, owner_user_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">Unassigned</option>
              {ownerOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))} className={teamInputClass}>
              {TEAM_CLIENT_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Field label="Billing Address">
            <textarea value={form.billing_address} onChange={(event) => setForm((prev) => ({ ...prev, billing_address: event.target.value }))} className={teamTextareaClass} />
          </Field>
          <Field label="Shipping Address">
            <textarea value={form.shipping_address} onChange={(event) => setForm((prev) => ({ ...prev, shipping_address: event.target.value }))} className={teamTextareaClass} />
          </Field>
          <Field label="Tags">
            <textarea value={form.tags} onChange={(event) => setForm((prev) => ({ ...prev, tags: event.target.value }))} className={teamTextareaClass} placeholder="Priority, FY 2026, Managed" />
          </Field>
          <Field label="Notes">
            <textarea value={form.notes} onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))} className={teamTextareaClass} />
          </Field>
        </div>
      </TeamFormModal>

      <TeamFormModal
        open={detailClient !== null}
        title={detailClient?.client_name || detailClient?.display_name || "Client Detail"}
        description="Overview and related TEAM records for the selected client."
        onClose={closeClientPanels}
        footer={
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {TEAM_CLIENT_DETAIL_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setDetailTab(tab)}
                  className={`${detailTab === tab ? teamPrimaryButtonClass : teamSecondaryButtonClass}`}
                >
                  {formatKeyLabel(tab)}
                </button>
              ))}
            </div>
            {detailClient ? (
              <button
                type="button"
                onClick={() => {
                  setEditingClient(detailClient);
                  setForm(teamClientFormFromRecord(detailClient));
                  setFormMode("edit");
                  setFormErrors([]);
                  setIsFormOpen(true);
                }}
                className={teamSecondaryButtonClass}
              >
                Edit Client
              </button>
            ) : null}
          </div>
        }
      >
        {detailLoading ? (
          loadingMessage("client detail")
        ) : detailClient ? (
          <>
            {detailTab === "overview" ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Field label="Client Code"><div className={teamInputClass}>{detailClient.client_code || "-"}</div></Field>
                <Field label="Client Name"><div className={teamInputClass}>{detailClient.client_name || detailClient.display_name || "-"}</div></Field>
                <Field label="Legal Name"><div className={teamInputClass}>{detailClient.legal_name || "-"}</div></Field>
                <Field label="Linked Entity"><div className={teamInputClass}>{detailClient.company_name || "-"}</div></Field>
                <Field label="GSTIN"><div className={teamInputClass}>{detailClient.gstin || "-"}</div></Field>
                <Field label="PAN"><div className={teamInputClass}>{detailClient.pan || "-"}</div></Field>
                <Field label="Email"><div className={teamInputClass}>{detailClient.email || "-"}</div></Field>
                <Field label="Phone"><div className={teamInputClass}>{detailClient.phone || "-"}</div></Field>
                <Field label="Payment Terms"><div className={teamInputClass}>{detailClient.payment_terms || "-"}</div></Field>
                <Field label="Client Group"><div className={teamInputClass}>{detailClient.client_group || "-"}</div></Field>
                <Field label="Owner"><div className={teamInputClass}>{detailClient.owner_name || "-"}</div></Field>
                <Field label="Status"><div className={teamInputClass}>{formatKeyLabel(detailClient.status || (detailClient.is_active ? "active" : "inactive"))}</div></Field>
                <Field label="Tags"><div className={teamInputClass}>{(detailClient.tags || []).join(", ") || "-"}</div></Field>
                <Field label="Created At"><div className={teamInputClass}>{formatDateTime(detailClient.created_at)}</div></Field>
                <Field label="Updated At"><div className={teamInputClass}>{formatDateTime(detailClient.updated_at)}</div></Field>
                <Field label="Billing Address"><div className={`${teamTextareaClass} min-h-[80px]`}>{detailClient.billing_address || "-"}</div></Field>
                <Field label="Shipping Address"><div className={`${teamTextareaClass} min-h-[80px]`}>{detailClient.shipping_address || "-"}</div></Field>
                <Field label="Notes"><div className={`${teamTextareaClass} min-h-[80px]`}>{detailClient.notes || "-"}</div></Field>
              </div>
            ) : detailTabRowsUnavailable ? (
              <TeamEmptyState message="This TEAM client is not linked to an active EDOX entity yet, so related projects, tasks, checklist, activity, and attachments are unavailable." />
            ) : detailTab === "projects" ? (
              detailProjects.length === 0 ? (
                <TeamEmptyState message="No projects found for this client." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-left text-xs text-slate-500">
                        <th className="px-3 py-2 font-semibold">Project</th>
                        <th className="px-3 py-2 font-semibold">Status</th>
                        <th className="px-3 py-2 font-semibold">Priority</th>
                        <th className="px-3 py-2 font-semibold">Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailProjects.map((project) => (
                        <tr key={project.id} className="border-t border-slate-100">
                          <td className="px-3 py-2">
                            <button type="button" onClick={() => navigate(`/team/projects?project_id=${project.id}`)} className="font-medium text-slate-800">
                              {project.name}
                            </button>
                          </td>
                          <td className="px-3 py-2"><TeamStatusChip value={project.status} /></td>
                          <td className="px-3 py-2"><TeamPriorityChip value={project.priority} /></td>
                          <td className="px-3 py-2 text-slate-600">{formatDate(project.due_date)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : detailTab === "tasks" ? (
              detailTasks.length === 0 ? (
                <TeamEmptyState message="No tasks found for this client." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-left text-xs text-slate-500">
                        <th className="px-3 py-2 font-semibold">Task</th>
                        <th className="px-3 py-2 font-semibold">Project</th>
                        <th className="px-3 py-2 font-semibold">Status</th>
                        <th className="px-3 py-2 font-semibold">Priority</th>
                        <th className="px-3 py-2 font-semibold">Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailTasks.map((task) => (
                        <tr key={task.id} className="border-t border-slate-100">
                          <td className="px-3 py-2 font-medium text-slate-800">{task.title}</td>
                          <td className="px-3 py-2 text-slate-600">{task.project_name || "-"}</td>
                          <td className="px-3 py-2"><TeamStatusChip value={task.status} /></td>
                          <td className="px-3 py-2"><TeamPriorityChip value={task.priority} /></td>
                          <td className="px-3 py-2 text-slate-600">{formatDate(task.due_date)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : detailTab === "checklist" ? (
              detailChecklist.length === 0 ? (
                <TeamEmptyState message="No checklist items found for this client." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-left text-xs text-slate-500">
                        <th className="px-3 py-2 font-semibold">Checklist Item</th>
                        <th className="px-3 py-2 font-semibold">Project</th>
                        <th className="px-3 py-2 font-semibold">Status</th>
                        <th className="px-3 py-2 font-semibold">Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailChecklist.map((task) => (
                        <tr key={task.id} className="border-t border-slate-100">
                          <td className="px-3 py-2 font-medium text-slate-800">{task.title}</td>
                          <td className="px-3 py-2 text-slate-600">{task.project_name || "-"}</td>
                          <td className="px-3 py-2"><TeamStatusChip value={task.status} /></td>
                          <td className="px-3 py-2 text-slate-600">{formatDate(task.due_date)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : detailTab === "activity" ? (
              detailActivity.length === 0 ? (
                <TeamEmptyState message="No activity found for this client." />
              ) : (
                <div className="space-y-2">
                  {detailActivity.map((activity) => (
                    <div key={activity.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <p className="text-sm font-semibold text-slate-900">{activity.detail || `${formatKeyLabel(activity.feature_key)} updated`}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {activity.actor_name || "EDOX User"} • {formatDateTime(activity.created_at)}
                      </p>
                    </div>
                  ))}
                </div>
              )
            ) : detailClient.company_id ? (
              <TeamAttachments entityType="client" entityId={detailClient.company_id} title="Client Attachments" />
            ) : (
              <TeamEmptyState message="This client is not linked to an EDOX entity, so attachments cannot be uploaded yet." />
            )}
          </>
        ) : null}
      </TeamFormModal>

      <TeamConfirmDialog
        open={confirmAction !== null}
        title={confirmAction?.type === "delete" ? "Delete Client" : confirmAction?.client.is_active ? "Deactivate Client" : "Activate Client"}
        message={
          confirmAction
            ? confirmAction.type === "delete"
              ? `Delete ${confirmAction.client.client_name || confirmAction.client.display_name || "this client"} from TEAM? This is a soft delete and the record will be hidden from active views.`
              : `${confirmAction.client.is_active ? "Deactivate" : "Activate"} ${confirmAction.client.client_name || confirmAction.client.display_name || "this client"}?`
            : ""
        }
        confirmLabel={confirmAction?.type === "delete" ? "Delete" : confirmAction?.client.is_active ? "Deactivate" : "Activate"}
        destructive={confirmAction?.type === "delete"}
        busy={actionBusy}
        onConfirm={() => void handleConfirmClientAction()}
        onCancel={() => {
          if (!actionBusy) setConfirmAction(null);
        }}
      />
    </div>
  );
}

export function TeamChecklistPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamTask[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadChecklist() {
    setLoading(true);
    setError("");
    try {
      const [checklistRows, clientRows] = await Promise.all([
        getTeamChecklist(selectedClientId),
        getTeamClientOptions(),
      ]);
      setRows(checklistRows);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM checklist items."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadChecklist();
  }, [selectedClientId]);

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Checklist"
        description="Client-focused checklist tracking for repeatable or reviewable work."
        actions={
          <button onClick={loadChecklist} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TaskBuilderCard mode="checklist" clients={clients} selectedClientId={selectedClientId} onCreated={loadChecklist} />

      <TeamPanel title="Checklist Items">
        {loading ? (
          loadingMessage("checklist")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM checklist items found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Project</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.title}</td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.project_name || "-"}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.status)} tone={badgeTone(row.status)} />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{formatDate(row.due_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamRecurringPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamTask[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadRecurring() {
    setLoading(true);
    setError("");
    try {
      const [recurringRows, clientRows] = await Promise.all([
        getTeamRecurring(selectedClientId),
        getTeamClientOptions(),
      ]);
      setRows(recurringRows);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load recurring TEAM tasks."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRecurring();
  }, [selectedClientId]);

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Recurring"
        description="View and create recurring TEAM tasks that repeat by rule or cycle."
        actions={
          <button onClick={loadRecurring} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TaskBuilderCard mode="recurring" clients={clients} selectedClientId={selectedClientId} onCreated={loadRecurring} />

      <TeamPanel title="Recurring Task Register">
        {loading ? (
          loadingMessage("recurring tasks")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No recurring TEAM tasks found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Task</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Rule</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.title}</td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.recurrence_rule || "-"}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.status)} tone={badgeTone(row.status)} />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{formatDate(row.due_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamChatPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamChatMessage[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [composeClientId, setComposeClientId] = useState<number | "">(selectedClientId ?? "");

  useEffect(() => {
    setComposeClientId(selectedClientId ?? "");
  }, [selectedClientId]);

  async function loadChat() {
    setLoading(true);
    setError("");
    try {
      const [messages, clientRows] = await Promise.all([
        getTeamChat(selectedClientId),
        getTeamClientOptions(),
      ]);
      setRows(messages);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM chat."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadChat();
  }, [selectedClientId]);

  const orderedMessages = useMemo(() => [...rows].reverse(), [rows]);

  async function handleSend() {
    if (!draft.trim()) {
      toast.error("Enter a message before sending.");
      return;
    }

    setSending(true);
    try {
      await createTeamChatMessage({
        client_id: composeClientId ? Number(composeClientId) : null,
        message: draft.trim(),
      });
      toast.success("Chat message sent.");
      setDraft("");
      await loadChat();
    } catch (sendError) {
      toast.error(teamErrorMessage(sendError, "Could not send the TEAM chat message."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Chat"
        description="Internal TEAM collaboration stream with optional client-specific context."
        actions={
          <button onClick={loadChat} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Compose Message" description="Messages can be posted to a selected client context or as general TEAM notes.">
        <div className="grid gap-4 lg:grid-cols-[280px,1fr]">
          <Field label="Client Context">
            <SearchableSelect
              options={clients}
              value={composeClientId || null}
              onChange={(value) => setComposeClientId(value ? Number(value) : "")}
              getValue={(client) => client.id}
              getLabel={teamClientLabel}
              getSubLabel={teamClientSubLabel}
              getSearchText={teamClientSearchText}
              showAllOption
              allOptionLabel={selectedClientId !== null ? "Using selected client" : "General TEAM Chat"}
              searchPlaceholder="Search clients..."
              disabled={selectedClientId !== null}
              triggerClassName={teamInputClass}
            />
          </Field>
          <Field label="Message">
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className={teamTextareaClass}
              placeholder="Share an update, blocker, or handoff note..."
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={handleSend} disabled={sending} className={teamPrimaryButtonClass}>
            {sending ? "Sending..." : "Send Message"}
          </button>
        </div>
      </TeamPanel>

      <TeamPanel title="Conversation" description="Latest TEAM chat messages in the current client scope.">
        {loading ? (
          loadingMessage("chat")
        ) : orderedMessages.length === 0 ? (
          <TeamEmptyState message="No TEAM chat messages found." />
        ) : (
          <div className="space-y-3">
            {orderedMessages.map((message) => (
              <div key={message.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium text-slate-800">{message.author_name}</p>
                  {message.client_name ? <TeamBadge label={message.client_name} tone="sky" /> : null}
                  <span className="text-xs text-slate-500">{formatDateTime(message.created_at)}</span>
                </div>
                <p className="mt-2 text-sm text-slate-700 whitespace-pre-wrap">{message.message}</p>
              </div>
            ))}
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamActivityPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadActivity() {
    setLoading(true);
    setError("");
    try {
      const activityRows = await getTeamActivity(selectedClientId);
      setRows(activityRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM activity."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadActivity();
  }, [selectedClientId]);

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Activity"
        description="Recent TEAM audit trail across client delivery actions."
        actions={
          <button onClick={loadActivity} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Activity Log">
        {loading ? (
          loadingMessage("activity")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM activity found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">When</th>
                  <th className="px-3 py-2 font-semibold">Actor</th>
                  <th className="px-3 py-2 font-semibold">Feature</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-600">{formatDateTime(row.created_at)}</td>
                    <td className="px-3 py-2 text-slate-600">{row.actor_name || "-"}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.feature_key)} tone="slate" />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.detail || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamNotificationsPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function loadNotifications() {
    setLoading(true);
    setError("");
    try {
      const notificationRows = await getTeamNotifications(selectedClientId);
      setRows(notificationRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM notifications."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadNotifications();
  }, [selectedClientId]);

  async function toggleRead(row: TeamNotification) {
    setBusyId(row.id);
    try {
      const nextState = !row.is_read;
      await updateTeamNotification(row.id, nextState);
      setRows((prev) => prev.map((item) => (item.id === row.id ? { ...item, is_read: nextState } : item)));
      toast.success(nextState ? "Notification marked as read." : "Notification marked as unread.");
    } catch (toggleError) {
      toast.error(teamErrorMessage(toggleError, "Could not update the notification."));
    } finally {
      setBusyId(null);
    }
  }

  const unreadCount = rows.filter((row) => !row.is_read).length;

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Notifications"
        description="Workspace alerts generated by TEAM activity and create actions."
        actions={
          <button onClick={loadNotifications} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamStatGrid>
        <TeamStatCard label="Total Notifications" value={formatNumber(rows.length)} helper="Current TEAM notification items" />
        <TeamStatCard label="Unread" value={formatNumber(unreadCount)} helper="Notifications still awaiting attention" />
      </TeamStatGrid>

      <TeamPanel title="Notification Center">
        {loading ? (
          loadingMessage("notifications")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM notifications found." />
        ) : (
          <div className="space-y-3">
            {rows.map((row) => (
              <div key={row.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-slate-800">{row.title}</p>
                      <TeamBadge label={formatKeyLabel(row.category)} tone="sky" />
                      <TeamBadge label={row.is_read ? "Read" : "Unread"} tone={row.is_read ? "emerald" : "amber"} />
                    </div>
                    <p className="mt-1 text-sm text-slate-600">{row.message}</p>
                    <p className="mt-2 text-xs text-slate-500">
                      {row.client_name || "General TEAM"} | {formatDateTime(row.created_at)}
                    </p>
                  </div>
                  <button onClick={() => void toggleRead(row)} disabled={busyId === row.id} className={teamSecondaryButtonClass}>
                    {busyId === row.id ? "Saving..." : row.is_read ? "Mark Unread" : "Mark Read"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamAdminAnalyticsPage() {
  const { selectedClientId } = useTeamSelectedClientId();
  const [data, setData] = useState<TeamAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadAnalytics() {
    setLoading(true);
    setError("");
    try {
      const analytics = await getTeamAnalytics(selectedClientId);
      setData(analytics);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM analytics."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAnalytics();
  }, [selectedClientId]);

  const summary = data?.summary;

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Admin Analytics"
        description="High-level operational TEAM metrics for the current client scope."
        actions={
          <button onClick={loadAnalytics} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      {loading && !summary ? (
        loadingMessage("analytics")
      ) : summary ? (
        <TeamStatGrid>
          <TeamStatCard label="Projects" value={formatNumber(summary.projects)} helper="Tracked projects" />
          <TeamStatCard label="Tasks Total" value={formatNumber(summary.tasks_total)} helper="All TEAM tasks in scope" />
          <TeamStatCard label="Tasks Done" value={formatNumber(summary.tasks_done)} helper="Completed tasks" />
          <TeamStatCard label="Tasks Open" value={formatNumber(summary.tasks_open)} helper="Open or in-progress tasks" />
          <TeamStatCard label="Due-Date Tasks" value={formatNumber(summary.tasks_with_due_dates)} helper="Tasks carrying due dates" />
          <TeamStatCard label="Checklist Items" value={formatNumber(summary.checklist_items)} helper="Checklist work inside TEAM" />
        </TeamStatGrid>
      ) : (
        <TeamEmptyState message="No TEAM analytics are available yet." />
      )}
    </div>
  );
}

export function TeamSettingsPage() {
  const toast = useToast();
  const [settings, setSettings] = useState<TeamSettings>(DEFAULT_TEAM_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function loadSettings() {
    setLoading(true);
    setError("");
    try {
      const payload = await getTeamSettings();
      setSettings(payload || DEFAULT_TEAM_SETTINGS);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM settings."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      const response = await updateTeamSettings(settings);
      setSettings(response.settings || settings);
      toast.success("TEAM settings updated.");
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not update TEAM settings."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Settings"
        description="Workspace-level configuration for TEAM behavior and landing preferences."
        actions={
          <>
            <button onClick={loadSettings} className={teamSecondaryButtonClass}>
              Refresh
            </button>
            <button onClick={handleSave} disabled={saving} className={teamPrimaryButtonClass}>
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="TEAM Settings">
        {loading ? (
          loadingMessage("settings")
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="Default Landing Page">
              <select
                value={settings.default_landing}
                onChange={(event) => setSettings((prev) => ({ ...prev, default_landing: event.target.value }))}
                className={teamInputClass}
              >
                {[
                  "dashboard",
                  "projects",
                  "tasks",
                  "calendar",
                  "approvals",
                  "clients",
                  "checklist",
                  "recurring",
                  "chat",
                  "activity",
                  "notifications",
                  "analytics",
                  "settings",
                ].map((option) => (
                  <option key={option} value={option}>
                    {formatKeyLabel(option)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Calendar Week Start">
              <select
                value={settings.calendar_start_week}
                onChange={(event) => setSettings((prev) => ({ ...prev, calendar_start_week: event.target.value }))}
                className={teamInputClass}
              >
                <option value="monday">Monday</option>
                <option value="sunday">Sunday</option>
              </select>
            </Field>
            <Field label="Due Task Notifications">
              <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={settings.notify_on_due_tasks}
                  onChange={(event) => setSettings((prev) => ({ ...prev, notify_on_due_tasks: event.target.checked }))}
                />
                Notify TEAM users on due tasks
              </label>
            </Field>
            <Field label="Approval Requirement">
              <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={settings.approvals_required}
                  onChange={(event) => setSettings((prev) => ({ ...prev, approvals_required: event.target.checked }))}
                />
                Enable approval-driven workflow defaults
              </label>
            </Field>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamSavedViewsPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamSavedView[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{
    client_id: number | "";
    feature_key: string;
    name: string;
    filters_json: string;
  }>({
    client_id: selectedClientId ?? "",
    feature_key: "dashboard",
    name: "",
    filters_json: "{\n  \"status\": \"open\"\n}",
  });

  useEffect(() => {
    setForm((prev) => ({ ...prev, client_id: selectedClientId ?? "" }));
  }, [selectedClientId]);

  async function loadSavedViews() {
    setLoading(true);
    setError("");
    try {
      const [viewRows, clientRows] = await Promise.all([
        getTeamSavedViews(selectedClientId),
        getTeamClientOptions(),
      ]);
      setRows(viewRows);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM saved views."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSavedViews();
  }, [selectedClientId]);

  async function handleSaveView() {
    if (!form.name.trim()) {
      toast.error("Enter a saved view name.");
      return;
    }

    let parsedFilters: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(form.filters_json || "{}") as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Filters must be a JSON object.");
      }
      parsedFilters = parsed as Record<string, unknown>;
    } catch {
      toast.error("Filters JSON must be a valid object.");
      return;
    }

    setSaving(true);
    try {
      await createTeamSavedView({
        client_id: form.client_id ? Number(form.client_id) : null,
        feature_key: form.feature_key,
        name: form.name.trim(),
        filters_json: parsedFilters,
      });
      toast.success("Saved view created.");
      setForm({
        client_id: selectedClientId ?? "",
        feature_key: "dashboard",
        name: "",
        filters_json: "{\n  \"status\": \"open\"\n}",
      });
      await loadSavedViews();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not create the saved view."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Saved Views"
        description="Store reusable TEAM filters and workspace scopes."
        actions={
          <button onClick={loadSavedViews} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Create Saved View">
        <div className="grid gap-4 lg:grid-cols-3">
          <Field label="Client (Optional)">
            <SearchableSelect
              options={clients}
              value={form.client_id || null}
              onChange={(value) => setForm((prev) => ({ ...prev, client_id: value ? Number(value) : "" }))}
              getValue={(client) => client.id}
              getLabel={teamClientLabel}
              getSubLabel={teamClientSubLabel}
              getSearchText={teamClientSearchText}
              showAllOption
              allOptionLabel="All Clients"
              searchPlaceholder="Search clients..."
              triggerClassName={teamInputClass}
            />
          </Field>
          <Field label="Feature">
            <select
              value={form.feature_key}
              onChange={(event) => setForm((prev) => ({ ...prev, feature_key: event.target.value }))}
              className={teamInputClass}
            >
              {FEATURE_KEY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="View Name">
            <input
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              className={teamInputClass}
              placeholder="Open approvals this week"
            />
          </Field>
        </div>
        <div className="mt-4">
          <Field label="Filters JSON">
            <textarea
              value={form.filters_json}
              onChange={(event) => setForm((prev) => ({ ...prev, filters_json: event.target.value }))}
              className={teamTextareaClass}
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={handleSaveView} disabled={saving} className={teamPrimaryButtonClass}>
            {saving ? "Saving..." : "Save View"}
          </button>
        </div>
      </TeamPanel>

      <TeamPanel title="Saved View Register">
        {loading ? (
          loadingMessage("saved views")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM saved views found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">View</th>
                  <th className="px-3 py-2 font-semibold">Feature</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Created By</th>
                  <th className="px-3 py-2 font-semibold">Created At</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.name}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.feature_key)} tone="slate" />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "All Clients"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.created_by || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateTime(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamShareLinksPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamShareLink[]>([]);
  const [clients, setClients] = useState<TeamClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{
    client_id: number | "";
    feature_key: string;
    label: string;
    target_path: string;
  }>({
    client_id: selectedClientId ?? "",
    feature_key: "projects",
    label: "",
    target_path: "/team/projects",
  });

  useEffect(() => {
    setForm((prev) => ({ ...prev, client_id: selectedClientId ?? "" }));
  }, [selectedClientId]);

  async function loadShareLinks() {
    setLoading(true);
    setError("");
    try {
      const [linkRows, clientRows] = await Promise.all([
        getTeamShareLinks(selectedClientId),
        getTeamClientOptions(),
      ]);
      setRows(linkRows);
      setClients(clientRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM share links."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadShareLinks();
  }, [selectedClientId]);

  async function handleSaveShareLink() {
    if (!form.label.trim()) {
      toast.error("Enter a share link label.");
      return;
    }
    if (!form.target_path.trim()) {
      toast.error("Enter a target path.");
      return;
    }

    setSaving(true);
    try {
      await createTeamShareLink({
        client_id: form.client_id ? Number(form.client_id) : null,
        feature_key: form.feature_key,
        label: form.label.trim(),
        target_path: form.target_path.trim(),
      });
      toast.success("Share link created.");
      setForm({
        client_id: selectedClientId ?? "",
        feature_key: "projects",
        label: "",
        target_path: "/team/projects",
      });
      await loadShareLinks();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not create the share link."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Share Links"
        description="Generate shareable TEAM navigation shortcuts for client delivery workflows."
        actions={
          <button onClick={loadShareLinks} className={teamSecondaryButtonClass}>
            Refresh
          </button>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Create Share Link">
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label="Client (Optional)">
            <SearchableSelect
              options={clients}
              value={form.client_id || null}
              onChange={(value) => setForm((prev) => ({ ...prev, client_id: value ? Number(value) : "" }))}
              getValue={(client) => client.id}
              getLabel={teamClientLabel}
              getSubLabel={teamClientSubLabel}
              getSearchText={teamClientSearchText}
              showAllOption
              allOptionLabel="All Clients"
              searchPlaceholder="Search clients..."
              triggerClassName={teamInputClass}
            />
          </Field>
          <Field label="Feature">
            <select
              value={form.feature_key}
              onChange={(event) => setForm((prev) => ({ ...prev, feature_key: event.target.value }))}
              className={teamInputClass}
            >
              {FEATURE_KEY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Label">
            <input
              value={form.label}
              onChange={(event) => setForm((prev) => ({ ...prev, label: event.target.value }))}
              className={teamInputClass}
              placeholder="Projects for approval review"
            />
          </Field>
          <Field label="Target Path">
            <input
              value={form.target_path}
              onChange={(event) => setForm((prev) => ({ ...prev, target_path: event.target.value }))}
              className={teamInputClass}
              placeholder="/team/projects"
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={handleSaveShareLink} disabled={saving} className={teamPrimaryButtonClass}>
            {saving ? "Saving..." : "Save Share Link"}
          </button>
        </div>
      </TeamPanel>

      <TeamPanel title="Share Link Register">
        {loading ? (
          loadingMessage("share links")
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM share links found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Label</th>
                  <th className="px-3 py-2 font-semibold">Feature</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Target</th>
                  <th className="px-3 py-2 font-semibold">Token</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.label}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.feature_key)} tone="slate" />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "All Clients"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.target_path}</td>
                    <td className="px-3 py-2 text-slate-600">{row.token}</td>
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.status)} tone={badgeTone(row.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}

export function TeamGlobalSearchPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [query, setQuery] = useState("");
  const [lastSubmittedQuery, setLastSubmittedQuery] = useState("");
  const [rows, setRows] = useState<TeamSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function runSearch(searchValue = query) {
    const trimmed = searchValue.trim();
    if (!trimmed) {
      toast.error("Enter a search term.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const resultRows = await getTeamSearch(trimmed, selectedClientId);
      setRows(resultRows);
      setLastSubmittedQuery(trimmed);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not run TEAM search."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!lastSubmittedQuery) return;
    void runSearch(lastSubmittedQuery);
  }, [selectedClientId]);

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Global Search"
        description="Search TEAM projects, tasks, and chat for the current client scope."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className={`${teamInputClass} min-w-[220px]`}
              placeholder="Search TEAM records"
            />
            <button onClick={() => void runSearch()} className={teamPrimaryButtonClass}>
              Search
            </button>
          </div>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Search Results">
        {loading ? (
          loadingMessage("search results")
        ) : rows.length === 0 ? (
          <TeamEmptyState message={lastSubmittedQuery ? "No TEAM results matched your search." : "Run a search to find TEAM records."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-semibold">Type</th>
                  <th className="px-3 py-2 font-semibold">Result</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Reference</th>
                  <th className="px-3 py-2 font-semibold">When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.kind}-${row.id}`} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <TeamBadge label={formatKeyLabel(row.kind)} tone="sky" />
                    </td>
                    <td className="px-3 py-2 text-slate-800">
                      {row.kind === "project" ? row.name : row.kind === "task" ? row.title : row.message}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.client_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.project_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateTime(row.updated_at || row.created_at || null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>
    </div>
  );
}
