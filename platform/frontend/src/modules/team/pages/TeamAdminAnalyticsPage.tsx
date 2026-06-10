import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useToast } from "../../../contexts/ToastContext";
import ExportButtons from "../../../components/ExportButtons";
import { exportExcel, type ExportColumn } from "../../../lib/export";
import { formatNumber } from "../../../lib/utils";
import {
  downloadTeamAnalyticsCsv,
  getTeamAnalytics,
  getTeamMentionables,
  getTeamProjects,
  teamErrorMessage,
  type TeamAnalyticsData,
  type TeamAnalyticsFilters,
  type TeamProject,
  type TeamUserOption,
} from "../api";
import TeamDataTable from "../components/TeamDataTable";
import { TeamBadge, TeamEmptyState, TeamLoadingState, TeamPageHeader, TeamPanel, TeamStatCard, TeamStatGrid, teamInputClass, teamPrimaryButtonClass, teamSecondaryButtonClass } from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

const TABS = ["overview", "projects", "team_members", "tasks", "approvals", "clients", "checklist", "exports"];
const STATUS_OPTIONS = ["", "open", "in_progress", "pending_approval", "approved", "rejected", "closed", "blocked"];
const PRIORITY_OPTIONS = ["", "low", "medium", "high", "urgent"];

function text(value: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "number") return Number.isInteger(value) ? formatNumber(value) : value.toFixed(2);
  return String(value);
}

function tone(value: unknown) {
  const normalized = String(value || "").toLowerCase();
  if (["healthy", "light", "active"].includes(normalized)) return "emerald" as const;
  if (["attention", "balanced", "pending"].includes(normalized)) return "amber" as const;
  if (["critical", "heavy", "overdue", "rejected"].includes(normalized)) return "rose" as const;
  return "slate" as const;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function genericExportColumns(rows: Array<Record<string, unknown>>): ExportColumn<Record<string, unknown>>[] {
  return rows[0]
    ? Object.keys(rows[0]).filter((key) => !key.endsWith("_id")).map((key) => ({ header: key.replace(/_/g, " "), value: (row) => row[key] }))
    : [];
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ label: string; count: number }> }) {
  return (
    <TeamPanel title={title}>
      {rows.length ? (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
              <TeamBadge label={row.label} tone="sky" />
              <span className="font-semibold text-slate-800">{formatNumber(row.count)}</span>
            </div>
          ))}
        </div>
      ) : (
        <TeamEmptyState message="No breakdown data found." />
      )}
    </TeamPanel>
  );
}

export default function TeamAdminAnalyticsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [activeTab, setActiveTab] = useState("overview");
  const [data, setData] = useState<TeamAnalyticsData | null>(null);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<TeamAnalyticsFilters>({});

  const summary = data?.summary || {};

  async function load() {
    setLoading(true);
    try {
      const [analytics, projectRows, userRows] = await Promise.all([
        getTeamAnalytics(selectedClientId, filters),
        getTeamProjects(selectedClientId),
        getTeamMentionables(),
      ]);
      setData(analytics);
      setProjects(projectRows);
      setUsers(userRows);
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not load TEAM admin analytics."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [selectedClientId]);

  const exportTables = useMemo(() => ["projects", "team_members", "tasks", "approvals", "clients", "checklist"], []);
  const activeExportTable = exportTables.includes(activeTab) ? activeTab : "projects";

  async function exportCsv(table: string) {
    try {
      const blob = await downloadTeamAnalyticsCsv(table, selectedClientId, filters);
      downloadBlob(blob, `team_admin_${table}.csv`);
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not export TEAM analytics."));
    }
  }

  function exportRowsForTable(table: string): Array<Record<string, unknown>> {
    if (!data) return [];
    if (table === "projects") return data.projects || [];
    if (table === "team_members") return data.team_members || [];
    if (table === "tasks") return data.tasks?.rows || [];
    if (table === "approvals") return data.approvals?.aging || [];
    if (table === "clients") return data.clients || [];
    if (table === "checklist") return [data.checklist || {}];
    return [];
  }

  function exportAnalyticsExcel(table: string) {
    const rows = exportRowsForTable(table);
    if (!rows.length) {
      toast.error("No TEAM analytics rows available to export.");
      return;
    }
    exportExcel(`team_admin_${table}`, genericExportColumns(rows), rows);
  }

  function openMetric(kind: string) {
    if (kind === "tasks") navigate("/team/tasks");
    else if (kind === "overdue") navigate("/team/tasks?overdue=true");
    else if (kind === "approvals") navigate("/team/approvals");
    else if (kind === "checklist") navigate("/team/checklist");
    else navigate("/team/admin");
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Admin Analytics"
        description="Owner/Admin TEAM analytics for workload, delivery health, approvals, clients, and checklist reporting."
        actions={
          <>
            <button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</button>
            <ExportButtons
              onExportCsv={() => exportCsv(activeExportTable)}
              onExportExcel={() => exportAnalyticsExcel(activeExportTable)}
              disabled={loading || !data}
            />
          </>
        }
      />

      <TeamPanel title="Filters">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <select value={filters.projectId || ""} onChange={(event) => setFilters((current) => ({ ...current, projectId: event.target.value ? Number(event.target.value) : null }))} className={teamInputClass}>
            <option value="">All projects</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <select value={filters.userId || ""} onChange={(event) => setFilters((current) => ({ ...current, userId: event.target.value ? Number(event.target.value) : null }))} className={teamInputClass}>
            <option value="">All users</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}
          </select>
          <input type="date" value={filters.dateFrom || ""} onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value || null }))} className={teamInputClass} />
          <input type="date" value={filters.dateTo || ""} onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value || null }))} className={teamInputClass} />
          <select value={filters.status || ""} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value || null }))} className={teamInputClass}>
            {STATUS_OPTIONS.map((status) => <option key={status || "all"} value={status}>{status || "All statuses"}</option>)}
          </select>
          <select value={filters.priority || ""} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value || null }))} className={teamInputClass}>
            {PRIORITY_OPTIONS.map((priority) => <option key={priority || "all"} value={priority}>{priority || "All priorities"}</option>)}
          </select>
        </div>
        <div className="mt-3 flex justify-end">
          <button onClick={load} className={teamPrimaryButtonClass}>Apply Filters</button>
        </div>
      </TeamPanel>

      <div className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <button key={tab} onClick={() => setActiveTab(tab)} className={activeTab === tab ? teamPrimaryButtonClass : teamSecondaryButtonClass}>
            {tab.replace("_", " ")}
          </button>
        ))}
      </div>

      {loading ? <TeamPanel><TeamLoadingState message="Loading analytics..." /></TeamPanel> : !data ? <TeamEmptyState message="No TEAM analytics available." /> : null}

      {!loading && data && activeTab === "overview" ? (
        <div className="space-y-4">
          <TeamStatGrid>
            <button onClick={() => navigate("/team/projects")}><TeamStatCard label="Total Projects" value={text(summary.total_projects)} helper="All projects in scope" /></button>
            <button onClick={() => navigate("/team/projects?status=active")}><TeamStatCard label="Active Projects" value={text(summary.active_projects)} helper="Currently active projects" /></button>
            <button onClick={() => openMetric("tasks")}><TeamStatCard label="Total Tasks" value={text(summary.total_tasks)} helper="All tasks in scope" /></button>
            <button onClick={() => openMetric("tasks")}><TeamStatCard label="Completed Tasks" value={text(summary.completed_tasks)} helper="Closed or approved tasks" /></button>
            <button onClick={() => openMetric("tasks")}><TeamStatCard label="Open Tasks" value={text(summary.open_tasks)} helper="Open workload" /></button>
            <button onClick={() => openMetric("overdue")}><TeamStatCard label="Overdue Tasks" value={text(summary.overdue_tasks)} helper="Past due and open" /></button>
            <button onClick={() => openMetric("approvals")}><TeamStatCard label="Pending Approvals" value={text(summary.pending_approvals)} helper="Pending/escalated approvals" /></button>
            <TeamStatCard label="Approval Avg Time" value={`${text(summary.approval_average_time_hours)}h`} helper="Reviewed approvals" />
            <button onClick={() => openMetric("checklist")}><TeamStatCard label="Checklist Completion" value={`${text(summary.checklist_completion_percentage)}%`} helper="Confirmed / non-exempt" /></button>
          </TeamStatGrid>
          <div className="grid gap-4 xl:grid-cols-2">
            <SimpleTable title="Client-wise workload" rows={data.client_workload} onOpen={(row) => navigate(`/team/clients?company_id=${row.client_id}`)} />
            <SimpleTable title="User-wise workload" rows={data.user_workload} />
          </div>
        </div>
      ) : null}

      {!loading && data && activeTab === "projects" ? <ProjectsTable rows={data.projects} navigate={navigate} /> : null}
      {!loading && data && activeTab === "team_members" ? <SimpleTable title="Team Member Analytics" rows={data.team_members} /> : null}
      {!loading && data && activeTab === "tasks" ? (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-3">
            <Breakdown title="Status Breakdown" rows={data.tasks.status_breakdown} />
            <Breakdown title="Stage Breakdown" rows={data.tasks.stage_breakdown} />
            <Breakdown title="Priority Breakdown" rows={data.tasks.priority_breakdown} />
          </div>
          <TeamStatGrid>
            <TeamStatCard label="Due Date Overdue" value={text(data.tasks.due_date_overdue)} />
            <TeamStatCard label="Target Date Overdue" value={text(data.tasks.target_date_overdue)} />
            <TeamStatCard label="Completed Late" value={text(data.tasks.completed_late)} />
            <TeamStatCard label="Reopened/Rejected" value={text(data.tasks.reopened_rejected)} />
          </TeamStatGrid>
          <TasksTable rows={data.tasks.rows} navigate={navigate} />
        </div>
      ) : null}
      {!loading && data && activeTab === "approvals" ? (
        <div className="space-y-4">
          <TeamStatGrid>
            <TeamStatCard label="Pending" value={text(data.approvals.pending)} />
            <TeamStatCard label="Approved" value={text(data.approvals.approved)} />
            <TeamStatCard label="Rejected" value={text(data.approvals.rejected)} />
            <TeamStatCard label="Escalated" value={text(data.approvals.escalated)} />
            <TeamStatCard label="Average Approval Time" value={`${text(data.approvals.average_time_hours)}h`} />
          </TeamStatGrid>
          <SimpleTable title="Approval Aging" rows={data.approvals.aging} onOpen={() => navigate("/team/approvals")} />
        </div>
      ) : null}
      {!loading && data && activeTab === "clients" ? <SimpleTable title="Client Analytics" rows={data.clients} onOpen={(row) => navigate(`/team/clients?company_id=${row.client_id}`)} /> : null}
      {!loading && data && activeTab === "checklist" ? (
        <TeamStatGrid>
          {Object.entries(data.checklist).map(([key, value]) => <TeamStatCard key={key} label={key.replace(/_/g, " ")} value={key.includes("percentage") ? `${text(value)}%` : text(value)} />)}
        </TeamStatGrid>
      ) : null}
      {!loading && data && activeTab === "exports" ? (
        <TeamPanel title="Exports" description="CSV exports use the active client and filter scope. PDF can be added once a shared TEAM PDF report pattern exists.">
          <div className="flex flex-wrap gap-2">
            {exportTables.map((table) => (
              <div key={table} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="min-w-28 text-xs font-semibold capitalize text-slate-600">{table.replace("_", " ")}</span>
                <ExportButtons onExportCsv={() => exportCsv(table)} onExportExcel={() => exportAnalyticsExcel(table)} disabled={!data} />
              </div>
            ))}
          </div>
        </TeamPanel>
      ) : null}
    </div>
  );
}

function SimpleTable({ title, rows, onOpen }: { title: string; rows: Array<Record<string, unknown>>; onOpen?: (row: Record<string, unknown>) => void }) {
  const keys = rows[0] ? Object.keys(rows[0]).filter((key) => !key.endsWith("_id")) : [];
  return (
    <TeamPanel title={title}>
      {rows.length ? (
        <TeamDataTable
          rows={rows}
          rowKey={(row, index) => `${title}-${index}-${Object.values(row).join("-")}`}
          columns={[
            ...keys.map((key) => ({ key, header: key.replace(/_/g, " "), render: (row: Record<string, unknown>) => key.includes("badge") || key === "health" ? <TeamBadge label={text(row[key])} tone={tone(row[key])} /> : text(row[key]) })),
            ...(onOpen ? [{ key: "action", header: "Action", render: (row: Record<string, unknown>) => <button onClick={() => onOpen(row)} className={teamSecondaryButtonClass}>Open</button> }] : []),
          ]}
        />
      ) : <TeamEmptyState message={`No ${title.toLowerCase()} found.`} />}
    </TeamPanel>
  );
}

function ProjectsTable({ rows, navigate }: { rows: Array<Record<string, unknown>>; navigate: ReturnType<typeof useNavigate> }) {
  return (
    <TeamPanel title="Projects Analytics">
      <TeamDataTable
        rows={rows}
        emptyMessage="No project analytics found."
        rowKey={(row) => Number(row.project_id || 0)}
        columns={[
          { key: "project", header: "Project", render: (row) => <button onClick={() => navigate(`/team/projects/${row.project_id}`)} className="font-semibold text-slate-800 hover:text-slate-950">{text(row.project)}</button> },
          { key: "client", header: "Client", render: (row) => text(row.client) },
          { key: "owner", header: "Owner", render: (row) => text(row.owner) },
          { key: "members", header: "Members", render: (row) => text(row.members) },
          { key: "total_tasks", header: "Total Tasks", render: (row) => text(row.total_tasks) },
          { key: "open", header: "Open", render: (row) => text(row.open) },
          { key: "completed", header: "Completed", render: (row) => text(row.completed) },
          { key: "pending_approval", header: "Pending Approval", render: (row) => text(row.pending_approval) },
          { key: "overdue", header: "Overdue", render: (row) => text(row.overdue) },
          { key: "due", header: "Due Compliance %", render: (row) => `${text(row.due_date_compliance_percentage)}%` },
          { key: "target", header: "Target Compliance %", render: (row) => `${text(row.target_date_compliance_percentage)}%` },
          { key: "completion", header: "Completion %", render: (row) => `${text(row.completion_percentage)}%` },
          { key: "health", header: "Health", render: (row) => <TeamBadge label={text(row.health)} tone={tone(row.health)} /> },
        ]}
      />
    </TeamPanel>
  );
}

function TasksTable({ rows, navigate }: { rows: TeamAnalyticsData["tasks"]["rows"]; navigate: ReturnType<typeof useNavigate> }) {
  return (
    <TeamPanel title="Task Analytics">
      <TeamDataTable
        rows={rows}
        emptyMessage="No task analytics found."
        rowKey={(row) => row.id}
        columns={[
          { key: "task", header: "Task", render: (row) => <button onClick={() => navigate(`/team/tasks/${row.id}`)} className="font-semibold text-slate-800 hover:text-slate-950">{row.task_code} {row.title}</button> },
          { key: "project", header: "Project", render: (row) => row.project_name || "-" },
          { key: "client", header: "Client", render: (row) => row.client_name || "-" },
          { key: "assignee", header: "Assignee", render: (row) => row.assignee_name || "-" },
          { key: "status", header: "Status", render: (row) => <TeamBadge label={row.status || "-"} tone={tone(row.status)} /> },
          { key: "stage", header: "Stage", render: (row) => row.stage || "-" },
          { key: "priority", header: "Priority", render: (row) => <TeamBadge label={row.priority || "-"} tone={tone(row.priority)} /> },
          { key: "due", header: "Due Date", render: (row) => row.due_date || "-" },
          { key: "target", header: "Target Date", render: (row) => row.target_date || "-" },
          { key: "completion", header: "Completion %", render: (row) => `${row.completion_percentage || 0}%` },
        ]}
      />
    </TeamPanel>
  );
}
