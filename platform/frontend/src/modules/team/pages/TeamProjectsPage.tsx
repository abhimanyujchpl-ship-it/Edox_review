import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { useAuth, type AuthUser } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { hasEntityAccess } from "../../../lib/permissions";
import { formatDate, formatDateTime, formatNumber } from "../../../lib/utils";
import {
  addTeamProjectMember,
  addTeamProjectApprover,
  archiveTeamProject,
  createTeamProject,
  deleteTeamProject,
  getTeamActivity,
  getTeamApprovals,
  getTeamAttachments,
  getTeamClientDropdown,
  getTeamMentionables,
  getTeamProjectDetail,
  getTeamProjectApprovers,
  getTeamProjectSettings,
  getTeamProjects,
  getTeamTasks,
  linkTeamProjectClient,
  removeTeamProjectMember,
  removeTeamProjectApprover,
  setTeamProjectPrimaryClient,
  teamErrorMessage,
  transferTeamProjectOwnership,
  unlinkTeamProjectClient,
  unarchiveTeamProject,
  updateTeamProject,
  updateTeamProjectMember,
  updateTeamProjectApprover,
  updateTeamProjectSettings,
  type TeamActivity,
  type TeamApproval,
  type TeamAttachmentRow,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamProjectClientLink,
  type TeamProjectDetail,
  type TeamProjectMember,
  type TeamProjectApprover,
  type TeamProjectSettings,
  type TeamTask,
  type TeamUserOption,
} from "../api";
import TeamAccessDenied from "../components/TeamAccessDenied";
import TeamAttachments from "../components/TeamAttachments";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamDataTable from "../components/TeamDataTable";
import TeamFormModal from "../components/TeamFormModal";
import TeamPriorityChip from "../components/TeamPriorityChip";
import TeamStatusChip from "../components/TeamStatusChip";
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
import { useTeamContext } from "../TeamContext";
import { useTeamSelectedClientId } from "../teamSelection";

const PROJECT_STATUS_OPTIONS = ["planned", "active", "on_hold", "completed", "archived"];
const MEMBER_ROLE_OPTIONS = ["owner", "admin", "member", "viewer"];
const DETAIL_TABS = ["overview", "tasks", "members", "clients", "approvals", "activity", "attachments", "settings"] as const;

type DetailTab = (typeof DETAIL_TABS)[number];
type ProjectFormState = {
  name: string;
  description: string;
  icon: string;
  color: string;
  primaryClientCompanyId: number | "";
  linkedTeamClientIds: number[];
  ownerUserId: number | "";
  memberUserIds: number[];
  startDate: string;
  dueDate: string;
  targetDate: string;
  status: string;
};
type ConfirmAction = { type: "archive" | "unarchive" | "delete"; project: TeamProject } | null;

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

function badgeTone(value: string | null | undefined): "slate" | "emerald" | "amber" | "rose" | "sky" {
  const normalized = String(value || "").trim().toLowerCase();
  if (["completed", "done", "approved", "active", "sent", "read"].includes(normalized)) return "emerald";
  if (["pending", "todo", "planned", "medium", "not_required"].includes(normalized)) return "amber";
  if (["rejected", "blocked", "inactive", "disabled", "critical", "archived"].includes(normalized)) return "rose";
  if (["in_progress", "high", "review", "owner", "admin"].includes(normalized)) return "sky";
  return "slate";
}

function dashboardProjectProgressColor(progress: number) {
  if (progress >= 100) return "bg-emerald-500";
  if (progress >= 70) return "bg-sky-500";
  if (progress >= 40) return "bg-amber-500";
  return "bg-slate-400";
}

function emptyProjectForm(selectedClientId?: number | null): ProjectFormState {
  return {
    name: "",
    description: "",
    icon: "",
    color: "",
    primaryClientCompanyId: selectedClientId ?? "",
    linkedTeamClientIds: [],
    ownerUserId: "",
    memberUserIds: [],
    startDate: "",
    dueDate: "",
    targetDate: "",
    status: "planned",
  };
}

function projectProgress(project: TeamProject | TeamProjectDetail | null | undefined) {
  return Math.max(0, Math.min(100, Number(project?.progress_percentage || 0)));
}

function projectOpenTasks(project: TeamProject | TeamProjectDetail | null | undefined) {
  return Number(project?.open_tasks_count ?? Math.max(0, Number(project?.task_count || 0) - Number(project?.completed_tasks_count || 0)));
}

const projectExportColumns: ExportColumn<TeamProject>[] = [
  { header: "Project Code", value: (row) => row.project_code || row.code || `Project #${row.id}` },
  { header: "Project", value: (row) => row.name },
  { header: "Client", value: (row) => row.primary_client_name || row.client_name || "" },
  { header: "Owner", value: (row) => row.owner_name || "" },
  { header: "Members", value: (row) => row.members_count || 0 },
  { header: "Total Tasks", value: (row) => row.task_count || 0 },
  { header: "Open Tasks", value: (row) => projectOpenTasks(row) },
  { header: "Completed Tasks", value: (row) => row.completed_tasks_count || 0 },
  { header: "Pending Approvals", value: (row) => row.pending_approvals_count || 0 },
  { header: "Progress %", value: (row) => projectProgress(row) },
  { header: "Status", value: (row) => row.status || "" },
  { header: "Due Date", value: (row) => formatDate(row.due_date) },
  { header: "Target Date", value: (row) => formatDate(row.target_date) },
  { header: "Created At", value: (row) => formatDateTime(row.created_at) },
];

function canManageSettings(user: AuthUser | null, project: TeamProjectDetail | null) {
  if (!user || !project) return false;
  const workspaceRole = String(user.workspace_role || "").trim().toLowerCase();
  if ((user.role || "").toUpperCase() === "MASTER_ADMIN" || workspaceRole === "owner" || workspaceRole === "admin") {
    return true;
  }
  if (project.owner_user_id && Number(project.owner_user_id) === Number(user.id)) {
    return true;
  }
  const currentMember = (project.members || []).find((member) => Number(member.user_id) === Number(user.id));
  return currentMember ? ["owner", "admin"].includes(String(currentMember.role || "").trim().toLowerCase()) : false;
}

function buildFormFromProject(project: TeamProjectDetail, clientOptions: TeamClientDropdownOption[]): ProjectFormState {
  const primaryOption =
    clientOptions.find((option) => option.team_client_id === project.primary_client_id) ||
    clientOptions.find((option) => option.company_id === project.client_id) ||
    clientOptions.find((option) => option.id === project.client_id) ||
    null;
  return {
    name: project.name || "",
    description: project.description || "",
    icon: project.icon || "",
    color: project.color || "",
    primaryClientCompanyId: primaryOption?.id ?? "",
    linkedTeamClientIds: (project.client_links || []).map((link) => Number(link.client_id)).filter((value) => value > 0),
    ownerUserId: project.owner_user_id ?? "",
    memberUserIds: (project.members || [])
      .filter((member) => Number(member.user_id) !== Number(project.owner_user_id || 0))
      .map((member) => Number(member.user_id))
      .filter((value) => value > 0),
    startDate: project.start_date || "",
    dueDate: project.due_date || "",
    targetDate: project.target_date || "",
    status: project.status || "planned",
  };
}

function isApprovalRow(row: TeamApproval | TeamTask): row is TeamApproval {
  return "requester_id" in row && "approval_type" in row;
}

async function syncProjectMembers(projectId: number, existingMembers: TeamProjectMember[], targetMemberUserIds: number[], ownerUserId?: number | null) {
  const target = new Set(targetMemberUserIds.filter((value) => Number.isInteger(value) && value > 0));
  for (const member of existingMembers) {
    if (ownerUserId && Number(member.user_id) === Number(ownerUserId)) {
      continue;
    }
    if (!target.has(Number(member.user_id))) {
      await removeTeamProjectMember(projectId, member.id);
    }
  }
  for (const userId of target) {
    const existing = existingMembers.find((member) => Number(member.user_id) === Number(userId));
    if (!existing) {
      await addTeamProjectMember(projectId, { user_id: userId, role: "member" });
    }
  }
}

async function syncProjectClients(projectId: number, existingLinks: TeamProjectClientLink[], targetTeamClientIds: number[], primaryTeamClientId?: number | null) {
  const target = new Set(targetTeamClientIds.filter((value) => Number.isInteger(value) && value > 0));
  if (primaryTeamClientId) {
    target.add(primaryTeamClientId);
  }
  for (const link of existingLinks) {
    if (!target.has(Number(link.client_id))) {
      await unlinkTeamProjectClient(projectId, link.id);
    }
  }
  for (const clientId of target) {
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

function ProjectListView() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedClientId } = useTeamSelectedClientId();
  const { setSelectedProjectId, bumpReloadCounter, reloadCounters } = useTeamContext();
  const [rows, setRows] = useState<TeamProject[]>([]);
  const [clientOptions, setClientOptions] = useState<TeamClientDropdownOption[]>([]);
  const [ownerOptions, setOwnerOptions] = useState<TeamUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [statusValue, setStatusValue] = useState(searchParams.get("status") || "");
  const [ownerUserId, setOwnerUserId] = useState<number | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [form, setForm] = useState<ProjectFormState>(emptyProjectForm(selectedClientId));
  const projectIdFilter = searchParams.get("project_id");
  const statusQueryFilter = searchParams.get("status");

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      primaryClientCompanyId: prev.primaryClientCompanyId || selectedClientId || "",
    }));
  }, [selectedClientId]);

  async function loadPage() {
    setLoading(true);
    setError("");
    try {
      const [projectRows, dropdownRows, mentionableRows] = await Promise.all([
        getTeamProjects(selectedClientId, {
          projectId: projectIdFilter ? Number(projectIdFilter) : null,
          status: statusValue || statusQueryFilter || null,
          search: search || null,
          ownerUserId: ownerUserId ? Number(ownerUserId) : null,
          dateFrom: dateFrom || null,
          dateTo: dateTo || null,
          includeArchived,
        }),
        getTeamClientDropdown(),
        getTeamMentionables(),
      ]);
      setRows(projectRows);
      setClientOptions(dropdownRows);
      setOwnerOptions(mentionableRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM projects."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPage();
  }, [selectedClientId, projectIdFilter, statusQueryFilter, statusValue, ownerUserId, dateFrom, dateTo, includeArchived, reloadCounters.projects]);

  async function handleCreateProject() {
    const primaryOption = clientOptions.find((option) => Number(option.id) === Number(form.primaryClientCompanyId));
    if (!form.name.trim()) {
      toast.error("Project Name is required.");
      return;
    }
    if (!primaryOption) {
      toast.error("Select a primary client before saving the project.");
      return;
    }

    setSaving(true);
    try {
      const created = await createTeamProject({
        client_id: Number(primaryOption.company_id || primaryOption.id),
        name: form.name.trim(),
        description: form.description.trim() || null,
        status: form.status,
        priority: "medium",
        start_date: form.startDate || null,
        due_date: form.dueDate || null,
        target_date: form.targetDate || null,
        icon: form.icon.trim() || null,
        color: form.color.trim() || null,
      });
      let detail = await getTeamProjectDetail(created.id);
      if (detail && form.ownerUserId && Number(form.ownerUserId) !== Number(detail.owner_user_id || 0)) {
        await transferTeamProjectOwnership(created.id, Number(form.ownerUserId));
        detail = await getTeamProjectDetail(created.id);
      }
      if (detail) {
        await syncProjectMembers(created.id, detail.members || [], form.memberUserIds, form.ownerUserId ? Number(form.ownerUserId) : detail.owner_user_id);
        await syncProjectClients(created.id, detail.client_links || [], form.linkedTeamClientIds, primaryOption.team_client_id ?? null);
      }
      toast.success("Project created.");
      setIsCreateOpen(false);
      setForm(emptyProjectForm(selectedClientId));
      bumpReloadCounter("projects");
      await loadPage();
      navigate(`/team/projects/${created.id}`);
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not create the project."));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmAction() {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction.type === "archive") {
        await archiveTeamProject(confirmAction.project.id);
        toast.success("Project archived.");
      } else if (confirmAction.type === "unarchive") {
        await unarchiveTeamProject(confirmAction.project.id);
        toast.success("Project unarchived.");
      } else {
        await deleteTeamProject(confirmAction.project.id);
        toast.success("Project deleted.");
      }
      setConfirmAction(null);
      bumpReloadCounter("projects");
      await loadPage();
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, "Could not complete the project action."));
    } finally {
      setActionBusy(false);
    }
  }

  function exportProjects(format: "csv" | "excel") {
    if (!rows.length) {
      toast.error("No projects available to export.");
      return;
    }
    if (format === "csv") exportCsv("team-projects", projectExportColumns, rows);
    else exportExcel("team-projects", projectExportColumns, rows);
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Projects"
        description="Manage TEAM projects, linked clients, project owners, and delivery progress inside the current EDOX workspace."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasEntityAccess(user, "team", "share_links") ? (
              <Link to="/team/share-links" className={teamSecondaryButtonClass}>
                Share Links
              </Link>
            ) : null}
            <button type="button" onClick={() => { setForm(emptyProjectForm(selectedClientId)); setIsCreateOpen(true); }} className={teamPrimaryButtonClass}>
              Create Project
            </button>
            {projectIdFilter || statusQueryFilter ? (
              <button type="button" onClick={() => setSearchParams({})} className={teamSecondaryButtonClass}>
                Clear URL Filter
              </button>
            ) : null}
            <button type="button" onClick={() => void loadPage()} className={teamSecondaryButtonClass}>
              Refresh
            </button>
            <ExportButtons onExportCsv={() => exportProjects("csv")} onExportExcel={() => exportProjects("excel")} disabled={!rows.length || loading} />
          </div>
        }
      />

      {error ? pageError(error) : null}

      <TeamPanel title="Project Filters" description="The TEAM client selector above remains the primary client scope for this list.">
        <div className="grid gap-4 lg:grid-cols-3">
          <Field label="Search">
            <input value={search} onChange={(event) => setSearch(event.target.value)} className={teamInputClass} placeholder="Project code, name, or description" />
          </Field>
          <Field label="Status">
            <select value={statusValue} onChange={(event) => setStatusValue(event.target.value)} className={teamInputClass}>
              <option value="">All Statuses</option>
              {PROJECT_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {formatKeyLabel(option)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Owner">
            <select value={ownerUserId} onChange={(event) => setOwnerUserId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}>
              <option value="">All Owners</option>
              {ownerOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Date From">
            <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} className={teamInputClass} />
          </Field>
          <Field label="Date To">
            <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} className={teamInputClass} />
          </Field>
          <Field label="Archived">
            <label className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">
              <input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)} />
              Include archived projects
            </label>
          </Field>
        </div>
      </TeamPanel>

      <TeamPanel title="Project Register" description="Current TEAM projects for the selected client scope.">
        {loading ? (
          loadingMessage("projects")
        ) : (
          <TeamDataTable
            rows={rows}
            emptyMessage="No TEAM projects found."
            rowKey={(row) => row.id}
            columns={[
              {
                key: "project",
                header: "Project Code / Name",
                render: (project) => (
                  <div>
                    <button type="button" onClick={() => { setSelectedProjectId(project.id); navigate(`/team/projects/${project.id}`); }} className="text-left font-semibold text-slate-800 hover:text-slate-950">
                      {project.name}
                    </button>
                    <div className="mt-1 text-xs text-slate-500">{project.project_code || project.code || `Project #${project.id}`}</div>
                  </div>
                ),
              },
              { key: "client", header: "Client / Primary Client", render: (project) => project.primary_client_name || project.client_name || "-" },
              { key: "owner", header: "Owner", render: (project) => project.owner_name || "-" },
              { key: "members", header: "Members Count", render: (project) => formatNumber(project.members_count || 0) },
              { key: "tasks", header: "Total Tasks", render: (project) => formatNumber(project.task_count || 0) },
              { key: "open", header: "Open Tasks", render: (project) => formatNumber(projectOpenTasks(project)) },
              { key: "approvals", header: "Pending Approvals", render: (project) => formatNumber(project.pending_approvals_count || 0) },
              { key: "completed", header: "Completed Tasks", render: (project) => formatNumber(project.completed_tasks_count || 0) },
              {
                key: "progress",
                header: "Progress %",
                render: (project) => (
                  <div className="min-w-[140px]">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>{projectProgress(project)}%</span>
                      <span>{formatNumber(project.completed_tasks_count || 0)}/{formatNumber(project.task_count || 0)}</span>
                    </div>
                    <div className="mt-2 h-2 rounded-full bg-slate-100">
                      <div className={`h-2 rounded-full ${dashboardProjectProgressColor(projectProgress(project))}`} style={{ width: `${projectProgress(project)}%` }} />
                    </div>
                  </div>
                ),
              },
              { key: "status", header: "Status", render: (project) => <TeamStatusChip value={project.status} /> },
              { key: "due", header: "Due Date", render: (project) => formatDate(project.due_date) },
              { key: "target", header: "Target Date", render: (project) => formatDate(project.target_date) },
              {
                key: "actions",
                header: "Actions",
                render: (project) => (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => { setSelectedProjectId(project.id); navigate(`/team/projects/${project.id}`); }} className={teamSecondaryButtonClass}>
                      View
                    </button>
                    <button type="button" onClick={() => { setSelectedProjectId(project.id); navigate(`/team/projects/${project.id}?edit=1`); }} className={teamSecondaryButtonClass}>
                      Edit
                    </button>
                    {project.archived_at ? (
                      <button type="button" onClick={() => setConfirmAction({ type: "unarchive", project })} className={teamSecondaryButtonClass}>
                        Unarchive
                      </button>
                    ) : (
                      <button type="button" onClick={() => setConfirmAction({ type: "archive", project })} className={teamSecondaryButtonClass}>
                        Archive
                      </button>
                    )}
                    <button type="button" onClick={() => setConfirmAction({ type: "delete", project })} className={teamSecondaryButtonClass}>
                      Delete
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </TeamPanel>

      <TeamFormModal
        open={isCreateOpen}
        title="Create Project"
        description="Create a TEAM project using the existing EDOX form and assignment patterns."
        onClose={() => setIsCreateOpen(false)}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setIsCreateOpen(false)} className={teamSecondaryButtonClass}>
              Cancel
            </button>
            <button type="button" onClick={() => void handleCreateProject()} disabled={saving} className={teamPrimaryButtonClass}>
              {saving ? "Saving..." : "Create Project"}
            </button>
          </div>
        }
      >
        <ProjectFormFields form={form} setForm={setForm} clientOptions={clientOptions} ownerOptions={ownerOptions} />
      </TeamFormModal>

      <TeamConfirmDialog
        open={confirmAction !== null}
        title={confirmAction?.type === "delete" ? "Delete Project" : confirmAction?.type === "archive" ? "Archive Project" : "Unarchive Project"}
        message={
          confirmAction
            ? confirmAction.type === "delete"
              ? `Delete ${confirmAction.project.name} from TEAM? This is a soft delete and the record will be hidden from active views.`
              : confirmAction.type === "archive"
                ? `Archive ${confirmAction.project.name}?`
                : `Unarchive ${confirmAction.project.name}?`
            : ""
        }
        confirmLabel={confirmAction?.type === "delete" ? "Delete" : confirmAction?.type === "archive" ? "Archive" : "Unarchive"}
        destructive={confirmAction?.type === "delete"}
        busy={actionBusy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void handleConfirmAction()}
      />
    </div>
  );
}

function ProjectDetailView({ projectId }: { projectId: number }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { setSelectedProjectId, bumpReloadCounter } = useTeamContext();
  const [project, setProject] = useState<TeamProjectDetail | null>(null);
  const [projectTasks, setProjectTasks] = useState<TeamTask[]>([]);
  const [projectApprovals, setProjectApprovals] = useState<Array<TeamApproval | TeamTask>>([]);
  const [projectActivity, setProjectActivity] = useState<TeamActivity[]>([]);
  const [projectAttachments, setProjectAttachments] = useState<TeamAttachmentRow[]>([]);
  const [projectApprovers, setProjectApprovers] = useState<TeamProjectApprover[]>([]);
  const [clientOptions, setClientOptions] = useState<TeamClientDropdownOption[]>([]);
  const [ownerOptions, setOwnerOptions] = useState<TeamUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<DetailTab>("overview");
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<ProjectFormState>(emptyProjectForm());
  const [settingsForm, setSettingsForm] = useState<TeamProjectSettings>({
    admins_can_approve: true,
    only_owner_approves: false,
    members_can_create_tasks: true,
    require_rejection_reason: false,
    allow_multi_project_links: false,
    auto_approve_owner_tasks: false,
    auto_approve_admin_tasks: false,
    approval_tagged_member_id: null,
    escalation_enabled: false,
    escalation_hours: null,
    reminder_interval_hours: null,
  });
  const [memberDraft, setMemberDraft] = useState<{ user_id: number | ""; role: string }>({ user_id: "", role: "member" });
  const [clientDraft, setClientDraft] = useState<{ team_client_id: number | ""; role: string; is_primary: boolean }>({ team_client_id: "", role: "", is_primary: false });
  const [approverDraft, setApproverDraft] = useState<{ user_id: number | ""; role: string; priority: string; can_approve: boolean; can_reject: boolean }>({
    user_id: "",
    role: "admin",
    priority: "2",
    can_approve: true,
    can_reject: true,
  });

  const settingsEditable = canManageSettings(user, project);

  async function loadDetail() {
    setLoading(true);
    setError("");
    try {
      const detail = await getTeamProjectDetail(projectId);
      if (!detail) {
        throw new Error("Project detail was not returned.");
      }
      const effectiveClientId = detail.client_id ?? null;
      const [taskRows, approvalRows, activityRows, attachmentRows, approverRows, dropdownRows, mentionableRows, projectSettings] = await Promise.all([
        getTeamTasks(effectiveClientId, true, { projectId }),
        getTeamApprovals(effectiveClientId, { projectId }),
        getTeamActivity(effectiveClientId, { projectId }),
        getTeamAttachments(effectiveClientId, { projectId }),
        getTeamProjectApprovers(projectId),
        getTeamClientDropdown(),
        getTeamMentionables(),
        getTeamProjectSettings(projectId),
      ]);
      setProject({ ...detail, settings: projectSettings });
      setProjectTasks(taskRows);
      setProjectApprovals(approvalRows);
      setProjectActivity(activityRows);
      setProjectAttachments(attachmentRows);
      setProjectApprovers(approverRows);
      setClientOptions(dropdownRows);
      setOwnerOptions(mentionableRows);
      setEditForm(buildFormFromProject(detail, dropdownRows));
      setSettingsForm(projectSettings);
      setSelectedProjectId(detail.id);
      if (searchParams.get("edit") === "1") {
        setIsEditOpen(true);
      }
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM project detail."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDetail();
  }, [projectId]);

  async function handleSaveProject() {
    if (!project) return;
    const primaryOption = clientOptions.find((option) => Number(option.id) === Number(editForm.primaryClientCompanyId));
    if (!editForm.name.trim()) {
      toast.error("Project Name is required.");
      return;
    }
    if (!primaryOption) {
      toast.error("Select a primary client before saving the project.");
      return;
    }

    setSaving(true);
    try {
      await updateTeamProject(project.id, {
        client_id: Number(primaryOption.company_id || primaryOption.id),
        name: editForm.name.trim(),
        description: editForm.description.trim() || null,
        status: editForm.status,
        start_date: editForm.startDate || null,
        due_date: editForm.dueDate || null,
        target_date: editForm.targetDate || null,
        icon: editForm.icon.trim() || null,
        color: editForm.color.trim() || null,
      });
      let detail = await getTeamProjectDetail(project.id);
      if (detail && editForm.ownerUserId && Number(editForm.ownerUserId) !== Number(detail.owner_user_id || 0)) {
        await transferTeamProjectOwnership(project.id, Number(editForm.ownerUserId));
        detail = await getTeamProjectDetail(project.id);
      }
      if (detail) {
        await syncProjectMembers(project.id, detail.members || [], editForm.memberUserIds, editForm.ownerUserId ? Number(editForm.ownerUserId) : detail.owner_user_id);
        await syncProjectClients(project.id, detail.client_links || [], editForm.linkedTeamClientIds, primaryOption.team_client_id ?? null);
      }
      toast.success("Project updated.");
      setIsEditOpen(false);
      setSearchParams({});
      bumpReloadCounter("projects");
      await loadDetail();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not update the project."));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMember() {
    if (!project || !memberDraft.user_id) {
      toast.error("Select a user before adding a member.");
      return;
    }
    setBusy(true);
    try {
      await addTeamProjectMember(project.id, { user_id: Number(memberDraft.user_id), role: memberDraft.role });
      toast.success("Project member added.");
      setMemberDraft({ user_id: "", role: "member" });
      await loadDetail();
    } catch (memberError) {
      toast.error(teamErrorMessage(memberError, "Could not add the project member."));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateMemberRole(member: TeamProjectMember, role: string) {
    if (!project) return;
    setBusy(true);
    try {
      await updateTeamProjectMember(project.id, member.id, { user_id: member.user_id, role });
      toast.success("Project member role updated.");
      await loadDetail();
    } catch (memberError) {
      toast.error(teamErrorMessage(memberError, "Could not update the project member role."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(member: TeamProjectMember) {
    if (!project) return;
    setBusy(true);
    try {
      await removeTeamProjectMember(project.id, member.id);
      toast.success("Project member removed.");
      await loadDetail();
    } catch (memberError) {
      toast.error(teamErrorMessage(memberError, "Could not remove the project member."));
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkClient() {
    if (!project || !clientDraft.team_client_id) {
      toast.error("Select a TEAM client before linking.");
      return;
    }
    setBusy(true);
    try {
      await linkTeamProjectClient(project.id, {
        team_client_id: Number(clientDraft.team_client_id),
        role: clientDraft.role.trim() || null,
        is_primary: clientDraft.is_primary,
      });
      if (clientDraft.is_primary) {
        await setTeamProjectPrimaryClient(project.id, Number(clientDraft.team_client_id));
      }
      toast.success("Project client linked.");
      setClientDraft({ team_client_id: "", role: "", is_primary: false });
      await loadDetail();
    } catch (clientError) {
      toast.error(teamErrorMessage(clientError, "Could not link the project client."));
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPrimaryClient(teamClientId: number) {
    if (!project) return;
    setBusy(true);
    try {
      await setTeamProjectPrimaryClient(project.id, teamClientId);
      toast.success("Primary client updated.");
      await loadDetail();
    } catch (clientError) {
      toast.error(teamErrorMessage(clientError, "Could not update the primary client."));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlinkClient(link: TeamProjectClientLink) {
    if (!project) return;
    setBusy(true);
    try {
      await unlinkTeamProjectClient(project.id, link.id);
      toast.success("Project client removed.");
      await loadDetail();
    } catch (clientError) {
      toast.error(teamErrorMessage(clientError, "Could not unlink the project client."));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings() {
    if (!project) return;
    setBusy(true);
    try {
      await updateTeamProjectSettings(project.id, settingsForm);
      toast.success("Project settings updated.");
      await loadDetail();
    } catch (settingsError) {
      toast.error(teamErrorMessage(settingsError, "Could not update the project settings."));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddApprover() {
    if (!project || !approverDraft.user_id) {
      toast.error("Select a user before adding an approver.");
      return;
    }
    setBusy(true);
    try {
      await addTeamProjectApprover(project.id, {
        user_id: Number(approverDraft.user_id),
        role: approverDraft.role,
        priority: approverDraft.priority ? Number(approverDraft.priority) : null,
        can_approve: approverDraft.can_approve,
        can_reject: approverDraft.can_reject,
      });
      toast.success("Project approver added.");
      setApproverDraft({ user_id: "", role: "admin", priority: "2", can_approve: true, can_reject: true });
      setProjectApprovers(await getTeamProjectApprovers(project.id));
      await loadDetail();
    } catch (approverError) {
      toast.error(teamErrorMessage(approverError, "Could not add the project approver."));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateApprover(row: TeamProjectApprover, role: string) {
    if (!project) return;
    setBusy(true);
    try {
      await updateTeamProjectApprover(project.id, row.id, {
        user_id: row.user_id,
        role,
        priority: row.priority ?? null,
        can_approve: row.can_approve ?? true,
        can_reject: row.can_reject ?? true,
      });
      toast.success("Project approver updated.");
      setProjectApprovers(await getTeamProjectApprovers(project.id));
      await loadDetail();
    } catch (approverError) {
      toast.error(teamErrorMessage(approverError, "Could not update the project approver."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveApprover(row: TeamProjectApprover) {
    if (!project) return;
    setBusy(true);
    try {
      await removeTeamProjectApprover(project.id, row.id);
      toast.success("Project approver removed.");
      setProjectApprovers(await getTeamProjectApprovers(project.id));
      await loadDetail();
    } catch (approverError) {
      toast.error(teamErrorMessage(approverError, "Could not remove the project approver."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title={project?.name || `Project #${projectId}`}
        description="Project overview, linked clients, members, approvals, activity, and project-level workflow settings."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => navigate("/team/projects")} className={teamSecondaryButtonClass}>
              Back to Projects
            </button>
            <button type="button" onClick={() => setIsEditOpen(true)} className={teamPrimaryButtonClass}>
              Edit Project
            </button>
            <button type="button" onClick={() => void loadDetail()} className={teamSecondaryButtonClass}>
              Refresh
            </button>
          </div>
        }
      />

      {error ? pageError(error) : null}

      {loading ? (
        loadingMessage("project detail")
      ) : !project ? (
        <TeamEmptyState message="Project not found." />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {DETAIL_TABS.map((tab) => (
              <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={activeTab === tab ? teamPrimaryButtonClass : teamSecondaryButtonClass}>
                {formatKeyLabel(tab)}
              </button>
            ))}
          </div>

          {activeTab === "overview" ? (
            <>
              <TeamStatGrid>
                <TeamStatCard label="Total Tasks" value={formatNumber(project.task_count || 0)} helper="Tasks linked to this project" />
                <TeamStatCard label="Open Tasks" value={formatNumber(projectOpenTasks(project))} helper="Still in progress or pending" />
                <TeamStatCard label="Completed Tasks" value={formatNumber(project.completed_tasks_count || 0)} helper="Closed or approved" />
                <TeamStatCard label="Pending Approvals" value={formatNumber(project.pending_approvals_count || 0)} helper="Awaiting approval action" />
                <TeamStatCard label="Members" value={formatNumber(project.members_count || 0)} helper="People assigned to this project" />
                <TeamStatCard label="Progress" value={`${projectProgress(project)}%`} helper="Based on completed tasks" />
              </TeamStatGrid>
              <div className="grid gap-4 lg:grid-cols-2">
                <TeamPanel title="Project Progress" description="Task completion and due-date context for this project.">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex items-center justify-between text-sm text-slate-700">
                      <span>Completion</span>
                      <span>{projectProgress(project)}%</span>
                    </div>
                    <div className="mt-3 h-3 rounded-full bg-white">
                      <div className={`h-3 rounded-full ${dashboardProjectProgressColor(projectProgress(project))}`} style={{ width: `${projectProgress(project)}%` }} />
                    </div>
                    <div className="mt-4 grid gap-3 text-sm text-slate-600">
                      <div>Due Date: {formatDate(project.due_date)}</div>
                      <div>Target Date: {formatDate(project.target_date)}</div>
                      <div>Owner: {project.owner_name || "-"}</div>
                      <div>Primary Client: {project.primary_client_name || project.client_name || "-"}</div>
                    </div>
                  </div>
                </TeamPanel>
                <TeamPanel title="Task Status Breakdown" description="Current status split for tasks inside this project.">
                  {project.status_breakdown?.length ? (
                    <div className="space-y-3">
                      {project.status_breakdown.map((item) => (
                        <div key={item.status} className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                          <TeamStatusChip value={item.status} />
                          <span className="text-sm font-semibold text-slate-700">{formatNumber(item.count)}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <TeamEmptyState message="No task activity has been recorded for this project yet." />
                  )}
                </TeamPanel>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <TeamPanel title="Recent Activity" description="Most recent project-linked changes and updates.">
                  {project.recent_activity?.length ? (
                    <div className="space-y-2">
                      {project.recent_activity.map((activity) => (
                        <div key={activity.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                          <div className="text-sm font-semibold text-slate-900">{activity.detail || `${formatKeyLabel(activity.feature_key)} updated`}</div>
                          <div className="mt-1 text-xs text-slate-500">{activity.actor_name || "EDOX User"} • {formatDateTime(activity.created_at)}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <TeamEmptyState message="No recent activity found for this project." />
                  )}
                </TeamPanel>
                <TeamPanel title="Linked Clients & Members" description="Project relationships that drive workflow and approvals.">
                  <div className="space-y-4">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Clients</div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(project.client_links || []).map((link) => (
                          <TeamBadge key={link.id} label={`${link.client_name || `Client ${link.client_id}`}${link.is_primary ? " (Primary)" : ""}`} tone={link.is_primary ? "sky" : "slate"} />
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Members</div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(project.members || []).map((member) => (
                          <TeamBadge key={member.id} label={`${member.user_name || `User ${member.user_id}`} • ${formatKeyLabel(member.role)}`} tone={badgeTone(member.role)} />
                        ))}
                      </div>
                    </div>
                  </div>
                </TeamPanel>
              </div>
            </>
          ) : null}

          {activeTab === "tasks" ? (
            <TeamPanel title="Project Tasks" description="Tasks filtered to this project only.">
              <TeamDataTable
                rows={projectTasks}
                emptyMessage="No tasks found for this project."
                rowKey={(row) => row.id}
                columns={[
                  { key: "task", header: "Task", render: (row) => <div><div className="font-semibold text-slate-800">{row.title}</div><div className="text-xs text-slate-500">{row.task_code || row.project_name || "-"}</div></div> },
                  { key: "status", header: "Status", render: (row) => <TeamStatusChip value={row.status} /> },
                  { key: "priority", header: "Priority", render: (row) => <TeamPriorityChip value={row.priority} /> },
                  { key: "approval", header: "Approval", render: (row) => <TeamBadge label={formatKeyLabel(row.approval_status)} tone={badgeTone(row.approval_status)} /> },
                  { key: "due", header: "Due", render: (row) => formatDate(row.due_date) },
                ]}
              />
            </TeamPanel>
          ) : null}

          {activeTab === "members" ? (
            <div className="grid gap-4 xl:grid-cols-[1.2fr,0.8fr]">
              <TeamPanel title="Project Members" description="Owners and admins can manage project roles here.">
                <TeamDataTable
                  rows={project.members || []}
                  emptyMessage="No members found for this project."
                  rowKey={(row) => row.id}
                  columns={[
                    { key: "user", header: "Member", render: (row) => row.user_name || `User ${row.user_id}` },
                    {
                      key: "role",
                      header: "Role",
                      render: (row) => (
                        <select value={row.role} onChange={(event) => void handleUpdateMemberRole(row, event.target.value)} className={teamInputClass} disabled={busy}>
                          {MEMBER_ROLE_OPTIONS.map((option) => (
                            <option key={option} value={option}>
                              {formatKeyLabel(option)}
                            </option>
                          ))}
                        </select>
                      ),
                    },
                    { key: "created", header: "Added At", render: (row) => formatDateTime(row.created_at) },
                    {
                      key: "actions",
                      header: "Actions",
                      render: (row) => (
                        <button type="button" onClick={() => void handleRemoveMember(row)} className={teamSecondaryButtonClass} disabled={busy}>
                          Remove
                        </button>
                      ),
                    },
                  ]}
                />
              </TeamPanel>
              <TeamPanel title="Add Member" description="Add a project owner, admin, member, or viewer.">
                <div className="space-y-4">
                  <Field label="User">
                    <select value={memberDraft.user_id} onChange={(event) => setMemberDraft((prev) => ({ ...prev, user_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
                      <option value="">Select user</option>
                      {ownerOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Role">
                    <select value={memberDraft.role} onChange={(event) => setMemberDraft((prev) => ({ ...prev, role: event.target.value }))} className={teamInputClass}>
                      {MEMBER_ROLE_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {formatKeyLabel(option)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button type="button" onClick={() => void handleAddMember()} className={teamPrimaryButtonClass} disabled={busy}>
                    Add Member
                  </button>
                </div>
              </TeamPanel>
            </div>
          ) : null}

          {activeTab === "clients" ? (
            <div className="grid gap-4 xl:grid-cols-[1.2fr,0.8fr]">
              <TeamPanel title="Linked Clients" description="Manage client associations for this project.">
                <TeamDataTable
                  rows={project.client_links || []}
                  emptyMessage="No linked clients found for this project."
                  rowKey={(row) => row.id}
                  columns={[
                    { key: "client", header: "Client", render: (row) => row.client_name || `Client ${row.client_id}` },
                    { key: "role", header: "Client Role", render: (row) => row.role || "-" },
                    { key: "primary", header: "Primary", render: (row) => <TeamBadge label={row.is_primary ? "Primary" : "Linked"} tone={row.is_primary ? "sky" : "slate"} /> },
                    { key: "created", header: "Linked At", render: (row) => formatDateTime(row.created_at) },
                    {
                      key: "actions",
                      header: "Actions",
                      render: (row) => (
                        <div className="flex flex-wrap gap-2">
                          {!row.is_primary ? (
                            <button type="button" onClick={() => void handleSetPrimaryClient(row.client_id)} className={teamSecondaryButtonClass} disabled={busy}>
                              Set Primary
                            </button>
                          ) : null}
                          <button type="button" onClick={() => void handleUnlinkClient(row)} className={teamSecondaryButtonClass} disabled={busy}>
                            Unlink
                          </button>
                        </div>
                      ),
                    },
                  ]}
                />
              </TeamPanel>
              <TeamPanel title="Link Client" description="Attach an additional client to this project and set its role.">
                <div className="space-y-4">
                  <Field label="TEAM Client">
                    <select value={clientDraft.team_client_id} onChange={(event) => setClientDraft((prev) => ({ ...prev, team_client_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
                      <option value="">Select client</option>
                      {clientOptions.filter((option) => option.team_client_id).map((option) => (
                        <option key={`${option.id}-${option.team_client_id}`} value={option.team_client_id || 0}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Client Role">
                    <input value={clientDraft.role} onChange={(event) => setClientDraft((prev) => ({ ...prev, role: event.target.value }))} className={teamInputClass} placeholder="Primary reviewer / Billing contact" />
                  </Field>
                  <Field label="Primary Client">
                    <label className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">
                      <input type="checkbox" checked={clientDraft.is_primary} onChange={(event) => setClientDraft((prev) => ({ ...prev, is_primary: event.target.checked }))} />
                      Set as primary client
                    </label>
                  </Field>
                  <button type="button" onClick={() => void handleLinkClient()} className={teamPrimaryButtonClass} disabled={busy}>
                    Link Client
                  </button>
                </div>
              </TeamPanel>
            </div>
          ) : null}

          {activeTab === "approvals" ? (
            <TeamPanel title="Project Approvals" description="Approval requests and approval-linked tasks scoped to this project.">
              <TeamDataTable
                rows={projectApprovals}
                emptyMessage="No approvals found for this project."
                rowKey={(row, index) => `${isApprovalRow(row) ? "approval" : "task"}-${row.id}-${index}`}
                columns={[
                  {
                    key: "item",
                    header: "Approval / Task",
                    render: (row) =>
                      isApprovalRow(row) ? (
                        <div>
                          <div className="font-semibold text-slate-800">Approval #{row.id}</div>
                          <div className="text-xs text-slate-500">{row.reason || row.approval_type || "-"}</div>
                        </div>
                      ) : (
                        <div>
                          <div className="font-semibold text-slate-800">{row.title}</div>
                          <div className="text-xs text-slate-500">{row.project_name || "-"}</div>
                        </div>
                      ),
                  },
                  {
                    key: "status",
                    header: "Status",
                    render: (row) => <TeamBadge label={formatKeyLabel(isApprovalRow(row) ? row.status : row.approval_status)} tone={badgeTone(isApprovalRow(row) ? row.status : row.approval_status)} />,
                  },
                  { key: "when", header: "When", render: (row) => formatDateTime(row.updated_at) },
                ]}
              />
            </TeamPanel>
          ) : null}

          {activeTab === "activity" ? (
            <TeamPanel title="Project Activity" description="Audit trail for project, task, and approval activity.">
              {projectActivity.length ? (
                <div className="space-y-2">
                  {projectActivity.map((activity) => (
                    <div key={activity.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-sm font-semibold text-slate-900">{activity.detail || `${formatKeyLabel(activity.feature_key)} updated`}</div>
                      <div className="mt-1 text-xs text-slate-500">{activity.actor_name || "EDOX User"} • {formatDateTime(activity.created_at)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <TeamEmptyState message="No activity found for this project." />
              )}
            </TeamPanel>
          ) : null}

          {activeTab === "attachments" ? <TeamAttachments entityType="project" entityId={project.id} title="Project Attachments" /> : null}

          {activeTab === "settings" ? (
            <TeamPanel title="Project Settings" description="Workflow, approval, escalation, and reminder rules for this project.">
              {settingsEditable ? (
                <>
                  <div className="grid gap-4 lg:grid-cols-2">
                    {[
                      ["admins_can_approve", "Project admins can approve"],
                      ["only_owner_approves", "Only project owner or workspace owner can approve"],
                      ["members_can_create_tasks", "Members can create tasks"],
                      ["require_rejection_reason", "Require rejection reason"],
                      ["allow_multi_project_links", "Allow multi-project task links"],
                      ["auto_approve_owner_tasks", "Auto-approve owner tasks"],
                      ["auto_approve_admin_tasks", "Auto-approve admin tasks"],
                      ["escalation_enabled", "Enable escalations"],
                    ].map(([key, label]) => (
                      <Field key={key} label={label}>
                        <label className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(settingsForm[key as keyof TeamProjectSettings])}
                            onChange={(event) => setSettingsForm((prev) => ({ ...prev, [key]: event.target.checked }))}
                          />
                          {label}
                        </label>
                      </Field>
                    ))}
                    <Field label="Approval Tagged Member">
                      <select value={settingsForm.approval_tagged_member_id ?? ""} onChange={(event) => setSettingsForm((prev) => ({ ...prev, approval_tagged_member_id: event.target.value ? Number(event.target.value) : null }))} className={teamInputClass}>
                        <option value="">None</option>
                        {(project.members || []).map((member) => (
                          <option key={member.id} value={member.user_id}>
                            {member.user_name || `User ${member.user_id}`}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Escalation Hours">
                      <input value={settingsForm.escalation_hours ?? ""} onChange={(event) => setSettingsForm((prev) => ({ ...prev, escalation_hours: event.target.value ? Number(event.target.value) : null }))} className={teamInputClass} />
                    </Field>
                    <Field label="Reminder Interval Hours">
                      <input value={settingsForm.reminder_interval_hours ?? ""} onChange={(event) => setSettingsForm((prev) => ({ ...prev, reminder_interval_hours: event.target.value ? Number(event.target.value) : null }))} className={teamInputClass} />
                    </Field>
                  </div>
                  <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex flex-col gap-1">
                      <h3 className="text-sm font-semibold text-slate-900">Project Approvers</h3>
                      <p className="text-xs text-slate-500">Approvers are backed by project owner/admin membership and the approval rules above.</p>
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-5">
                      <Field label="User">
                        <select value={approverDraft.user_id} onChange={(event) => setApproverDraft((prev) => ({ ...prev, user_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
                          <option value="">Select user</option>
                          {ownerOptions.map((user) => (
                            <option key={user.id} value={user.id}>{user.label}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Role">
                        <select value={approverDraft.role} onChange={(event) => setApproverDraft((prev) => ({ ...prev, role: event.target.value }))} className={teamInputClass}>
                          <option value="admin">Admin Approver</option>
                          <option value="owner">Owner Approver</option>
                        </select>
                      </Field>
                      <Field label="Priority">
                        <input value={approverDraft.priority} onChange={(event) => setApproverDraft((prev) => ({ ...prev, priority: event.target.value.replace(/[^\d]/g, "") }))} className={teamInputClass} />
                      </Field>
                      <label className="mt-6 flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700">
                        <input type="checkbox" checked={approverDraft.can_approve} onChange={(event) => setApproverDraft((prev) => ({ ...prev, can_approve: event.target.checked }))} />
                        Can approve
                      </label>
                      <label className="mt-6 flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700">
                        <input type="checkbox" checked={approverDraft.can_reject} onChange={(event) => setApproverDraft((prev) => ({ ...prev, can_reject: event.target.checked }))} />
                        Can reject
                      </label>
                    </div>
                    <div className="mt-3 flex justify-end">
                      <button type="button" onClick={() => void handleAddApprover()} className={teamSecondaryButtonClass} disabled={busy}>
                        Add Approver
                      </button>
                    </div>
                    <div className="mt-4 space-y-2">
                      {projectApprovers.map((row) => (
                        <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                          <div>
                            <p className="text-sm font-semibold text-slate-800">{row.user_name || `User ${row.user_id}`}</p>
                            <p className="text-xs text-slate-500">Priority {row.priority || "-"} | Approve {row.can_approve ? "Yes" : "No"} | Reject {row.can_reject ? "Yes" : "No"}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <select value={row.role} onChange={(event) => void handleUpdateApprover(row, event.target.value)} className={`${teamInputClass} h-9 w-36`}>
                              <option value="admin">Admin</option>
                              <option value="owner">Owner</option>
                            </select>
                            <button type="button" onClick={() => void handleRemoveApprover(row)} className={teamSecondaryButtonClass} disabled={busy}>
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                      {!projectApprovers.length ? <TeamEmptyState message="No project approvers configured yet." /> : null}
                    </div>
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button type="button" onClick={() => void handleSaveSettings()} className={teamPrimaryButtonClass} disabled={busy}>
                      Save Settings
                    </button>
                  </div>
                </>
              ) : (
                <TeamAccessDenied title="Project Settings Restricted" message="Only workspace owners/admins and project owners/admins can change project settings." />
              )}
            </TeamPanel>
          ) : null}

          <TeamFormModal
            open={isEditOpen}
            title="Edit Project"
            description="Update project details, assignments, linked clients, and scheduling dates."
            onClose={() => { setIsEditOpen(false); setSearchParams({}); }}
            footer={
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => { setIsEditOpen(false); setSearchParams({}); }} className={teamSecondaryButtonClass}>
                  Cancel
                </button>
                <button type="button" onClick={() => void handleSaveProject()} disabled={saving} className={teamPrimaryButtonClass}>
                  {saving ? "Saving..." : "Update Project"}
                </button>
              </div>
            }
          >
            <ProjectFormFields form={editForm} setForm={setEditForm} clientOptions={clientOptions} ownerOptions={ownerOptions} />
          </TeamFormModal>
        </>
      )}
    </div>
  );
}

function ProjectFormFields({
  form,
  setForm,
  clientOptions,
  ownerOptions,
}: {
  form: ProjectFormState;
  setForm: Dispatch<SetStateAction<ProjectFormState>>;
  clientOptions: TeamClientDropdownOption[];
  ownerOptions: TeamUserOption[];
}) {
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Field label="Project Name">
          <input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} className={teamInputClass} />
        </Field>
        <Field label="Primary Client">
          <select value={form.primaryClientCompanyId} onChange={(event) => setForm((prev) => ({ ...prev, primaryClientCompanyId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
            <option value="">Select client</option>
            {clientOptions.map((option) => (
              <option key={`${option.id}-${option.team_client_id || "company"}`} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Owner">
          <select value={form.ownerUserId} onChange={(event) => setForm((prev) => ({ ...prev, ownerUserId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
            <option value="">Current User / Existing Owner</option>
            {ownerOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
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
        <Field label="Icon">
          <input value={form.icon} onChange={(event) => setForm((prev) => ({ ...prev, icon: event.target.value }))} className={teamInputClass} placeholder="briefcase" />
        </Field>
        <Field label="Color">
          <input value={form.color} onChange={(event) => setForm((prev) => ({ ...prev, color: event.target.value }))} className={teamInputClass} placeholder="#0f766e" />
        </Field>
        <Field label="Start Date">
          <input type="date" value={form.startDate} onChange={(event) => setForm((prev) => ({ ...prev, startDate: event.target.value }))} className={teamInputClass} />
        </Field>
        <Field label="Due Date">
          <input type="date" value={form.dueDate} onChange={(event) => setForm((prev) => ({ ...prev, dueDate: event.target.value }))} className={teamInputClass} />
        </Field>
        <Field label="Target Date">
          <input type="date" value={form.targetDate} onChange={(event) => setForm((prev) => ({ ...prev, targetDate: event.target.value }))} className={teamInputClass} />
        </Field>
        <Field label="Members">
          <select multiple value={form.memberUserIds.map(String)} onChange={(event) => setForm((prev) => ({ ...prev, memberUserIds: Array.from(event.target.selectedOptions).map((option) => Number(option.value)) }))} className={`${teamInputClass} min-h-[140px]`}>
            {ownerOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Field label="Linked Clients">
          <select multiple value={form.linkedTeamClientIds.map(String)} onChange={(event) => setForm((prev) => ({ ...prev, linkedTeamClientIds: Array.from(event.target.selectedOptions).map((option) => Number(option.value)) }))} className={`${teamInputClass} min-h-[140px]`}>
            {clientOptions.filter((option) => option.team_client_id).map((option) => (
              <option key={`${option.id}-${option.team_client_id}`} value={option.team_client_id || 0}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Description">
          <textarea value={form.description} onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))} className={teamTextareaClass} />
        </Field>
      </div>
    </>
  );
}

export default function TeamProjectsPage() {
  const params = useParams();
  const projectId = params.projectId ? Number(params.projectId) : null;
  if (projectId && Number.isInteger(projectId) && projectId > 0) {
    return <ProjectDetailView projectId={projectId} />;
  }
  return <ProjectListView />;
}
