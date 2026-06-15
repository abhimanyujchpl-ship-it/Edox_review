import { useEffect, useMemo, useState } from "react";
import { History, RefreshCw, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { formatDateTime } from "../../../lib/utils";
import {
  getTeamActivity,
  getTeamClientDropdown,
  getTeamMentionables,
  getTeamProjects,
  getTeamTasks,
  teamErrorMessage,
  type TeamActivity,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamTask,
  type TeamUserOption,
} from "../api";
import { useTeamSelectedClientId } from "../teamSelection";
import { TeamBadge, TeamEmptyState, TeamErrorState, TeamLoadingState, TeamPageHeader, TeamPanel, TeamStatCard, TeamStatGrid, teamInputClass, teamPrimaryButtonClass, teamSecondaryButtonClass } from "../components/TeamScaffold";

function labelize(value: string | null | undefined) {
  return String(value || "-").replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

const MODULES = ["projects", "tasks", "approvals", "chat", "client_checklist", "recurring_tasks", "notifications", "attachments"];

export default function TeamActivityPage() {
  const navigate = useNavigate();
  const { selectedClientId } = useTeamSelectedClientId();
  const [clientId, setClientId] = useState<number | "">(selectedClientId ?? "");
  const [filters, setFilters] = useState({
    projectId: "" as number | "",
    taskId: "" as number | "",
    userId: "" as number | "",
    module: "",
    action: "",
    dateFrom: "",
    dateTo: "",
    search: "",
  });
  const [rows, setRows] = useState<TeamActivity[]>([]);
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [tasks, setTasks] = useState<TeamTask[]>([]);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => setClientId(selectedClientId ?? ""), [selectedClientId]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [clientRows, projectRows, taskRows, userRows, activityRows] = await Promise.all([
        getTeamClientDropdown(),
        getTeamProjects(clientId || null),
        getTeamTasks(clientId || null, { projectId: filters.projectId || null }),
        getTeamMentionables(),
        getTeamActivity(clientId || null, {
          projectId: filters.projectId || null,
          taskId: filters.taskId || null,
          userId: filters.userId || null,
          module: filters.module || null,
          action: filters.action || null,
          search: filters.search || null,
          dateFrom: filters.dateFrom || null,
          dateTo: filters.dateTo || null,
        }),
      ]);
      setClients(clientRows);
      setProjects(projectRows);
      setTasks(taskRows);
      setUsers(userRows);
      setRows(activityRows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM activity."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, filters.projectId, filters.taskId, filters.userId, filters.module, filters.action, filters.dateFrom, filters.dateTo]);

  const actionOptions = useMemo(() => Array.from(new Set(rows.map((row) => row.action).filter(Boolean))).sort(), [rows]);

  function navigateTo(row: TeamActivity) {
    if (row.task_id) {
      navigate(`/team/tasks/${row.task_id}`);
      return;
    }
    if (row.project_id) {
      navigate(`/team/projects/${row.project_id}`);
      return;
    }
    if (row.client_id) {
      navigate(`/team/clients?company_id=${row.client_id}`);
      return;
    }
    navigate("/team/activity");
  }

  return (
    <div className="space-y-5">
      <TeamPageHeader
        title="Activity Log"
        description="Timeline of TEAM actions across clients, projects, tasks, approvals, chat, checklist, recurring work, and notifications."
        actions={<><select value={clientId} onChange={(event) => { setClientId(event.target.value ? Number(event.target.value) : ""); setFilters((current) => ({ ...current, projectId: "", taskId: "" })); }} className={teamInputClass}><option value="">All TEAM Clients</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}</select><button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" />Refresh</button></>}
      />
      <TeamErrorState message={error} />
      <TeamStatGrid>
        <TeamStatCard label="Loaded Events" value={rows.length} helper="Latest matching records" />
        <TeamStatCard label="Modules" value={new Set(rows.map((row) => row.module || row.feature_key)).size} helper="Touched feature areas" />
        <TeamStatCard label="Actors" value={new Set(rows.map((row) => row.actor_name).filter(Boolean)).size} helper="Users in current result" />
      </TeamStatGrid>

      <TeamPanel title="Filters">
        <div className="grid gap-3 md:grid-cols-4">
          <select value={filters.projectId} onChange={(event) => setFilters((current) => ({ ...current, projectId: event.target.value ? Number(event.target.value) : "", taskId: "" }))} className={teamInputClass}><option value="">All Projects</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
          <select value={filters.taskId} onChange={(event) => setFilters((current) => ({ ...current, taskId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">All Tasks</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.task_code || task.id} · {task.title}</option>)}</select>
          <select value={filters.userId} onChange={(event) => setFilters((current) => ({ ...current, userId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">All Users</option>{users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}</select>
          <select value={filters.module} onChange={(event) => setFilters((current) => ({ ...current, module: event.target.value }))} className={teamInputClass}><option value="">All Modules</option>{MODULES.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}</select>
          <select value={filters.action} onChange={(event) => setFilters((current) => ({ ...current, action: event.target.value }))} className={teamInputClass}><option value="">All Actions</option>{actionOptions.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}</select>
          <input type="date" value={filters.dateFrom} onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value }))} className={teamInputClass} />
          <input type="date" value={filters.dateTo} onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value }))} className={teamInputClass} />
          <div className="flex gap-2"><input value={filters.search} onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))} className={teamInputClass} placeholder="Search description/user" /><button onClick={load} className={teamSecondaryButtonClass}><Search className="h-4 w-4" /></button></div>
        </div>
      </TeamPanel>

      <TeamPanel title="Timeline">
        {loading ? <TeamLoadingState message="Loading activity timeline..." /> : rows.length ? (
          <div className="relative space-y-3">
            {rows.map((row) => (
              <button key={row.id} onClick={() => navigateTo(row)} className="block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-slate-300 hover:bg-slate-50">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex gap-3">
                    <div className="mt-1 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><History className="h-4 w-4" /></div>
                    <div>
                      <p className="font-semibold text-slate-900">{row.detail || row.description || `${labelize(row.module || row.feature_key)} ${labelize(row.action)}`}</p>
                      <p className="mt-1 text-sm text-slate-500">{row.actor_name || "EDOX User"} · {row.client_name || "Workspace"}</p>
                      {row.metadata && Object.keys(row.metadata).length ? <pre className="mt-2 max-w-3xl overflow-auto rounded-xl bg-slate-50 p-2 text-[11px] text-slate-500">{JSON.stringify(row.metadata, null, 2)}</pre> : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 lg:justify-end"><TeamBadge label={labelize(row.module || row.feature_key)} tone="sky" /><TeamBadge label={labelize(row.action)} tone="slate" /><span className="text-xs text-slate-400">{formatDateTime(row.created_at)}</span></div>
                </div>
              </button>
            ))}
          </div>
        ) : <TeamEmptyState message="No activity found for the selected filters." />}
      </TeamPanel>
    </div>
  );
}
