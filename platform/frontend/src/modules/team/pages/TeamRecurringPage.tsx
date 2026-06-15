import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarClock, Eye, Pause, Pencil, Play, Plus, RefreshCw, Trash2, Wand2 } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import { formatDate, formatDateTime, formatNumber } from "../../../lib/utils";
import {
  createTeamRecurringException,
  createTeamRecurringSeries,
  deleteTeamRecurringException,
  deleteTeamRecurringSeries,
  generateTeamRecurringSeries,
  getTeamClientDropdown,
  getTeamMentionables,
  getTeamProjects,
  getTeamRecurringAudit,
  getTeamRecurringSeries,
  getTeamRecurringSeriesDetail,
  pauseTeamRecurringSeries,
  previewTeamRecurringSeries,
  resumeTeamRecurringSeries,
  teamErrorMessage,
  updateTeamRecurringSeries,
  type TeamActivity,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamRecurringSeries,
  type TeamUserOption,
} from "../api";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamFormModal from "../components/TeamFormModal";
import TeamPermissionGate from "../components/TeamPermissionGate";
import TeamStatusChip from "../components/TeamStatusChip";
import {
  TeamBadge,
  TeamEmptyState,
  TeamErrorState,
  TeamLoadingState,
  TeamPageHeader,
  TeamPanel,
  TeamStatCard,
  TeamStatGrid,
  teamInputClass,
  teamPrimaryButtonClass,
  teamSecondaryButtonClass,
  teamTextareaClass,
} from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

type RecurringTab = "series" | "detail" | "preview" | "exceptions" | "audit";

const FREQUENCIES = ["daily", "weekly", "monthly", "yearly"];
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const PRIORITIES = ["low", "medium", "high", "critical"];
const STAGES = ["planned", "in_process", "completed", "on_hold"];
const STATUSES = ["open", "todo", "in_progress", "blocked", "done"];

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function labelize(value: string | null | undefined) {
  return String(value || "-")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function previewFromRule(form: RecurringFormState, count = 10) {
  const start = form.start_date ? new Date(`${form.start_date}T00:00:00`) : new Date();
  const interval = Math.max(1, Number(form.interval || 1));
  const rows: string[] = [];
  let cursor = new Date(start);
  const weekdayIndexes = form.weekdays.map((day) => WEEKDAYS.indexOf(day)).filter((index) => index >= 0);
  while (rows.length < count && rows.length < 50) {
    if (form.frequency === "daily") {
      rows.push(localDateKey(cursor));
      cursor = addDays(cursor, interval);
    } else if (form.frequency === "weekly") {
      const base = new Date(cursor);
      for (let offset = 0; offset < 7 && rows.length < count; offset += 1) {
        const candidate = addDays(base, offset);
        const mondayIndex = (candidate.getDay() + 6) % 7;
        if ((weekdayIndexes.length ? weekdayIndexes : [(start.getDay() + 6) % 7]).includes(mondayIndex) && candidate >= start) rows.push(localDateKey(candidate));
      }
      cursor = addDays(base, interval * 7);
    } else if (form.frequency === "monthly") {
      const day = Math.max(1, Math.min(31, Number(form.day_of_month || start.getDate())));
      const candidate = new Date(cursor.getFullYear(), cursor.getMonth(), day);
      if (candidate >= start) rows.push(localDateKey(candidate));
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + interval, 1);
    } else {
      rows.push(localDateKey(cursor));
      cursor = new Date(cursor.getFullYear() + interval, cursor.getMonth(), cursor.getDate());
    }
  }
  return rows;
}

type RecurringFormState = {
  id: number | null;
  title: string;
  description: string;
  project_id: number | "";
  client_id: number | "";
  frequency: string;
  interval: string;
  weekdays: string[];
  day_of_month: string;
  end_after_count: string;
  start_date: string;
  end_date: string;
  timezone: string;
  assignment_strategy: string;
  default_assignee_id: number | "";
  rotation_members: number[];
  task_name: string;
  task_description: string;
  priority: string;
  stage: string;
  status: string;
  due_offset_days: string;
  category: string;
  section: string;
  tags: string;
  estimated_hours: string;
  requires_approval: boolean;
  reminder_offsets: string;
  auto_close_after_days: string;
};

type RecurringConfirmAction =
  | { type: "deleteSeries"; series: TeamRecurringSeries }
  | { type: "removeException"; exceptionId: number; title: string }
  | null;

function emptyForm(clientId: number | "" = ""): RecurringFormState {
  return {
    id: null,
    title: "",
    description: "",
    project_id: "",
    client_id: clientId,
    frequency: "weekly",
    interval: "1",
    weekdays: ["monday"],
    day_of_month: "1",
    end_after_count: "",
    start_date: localDateKey(),
    end_date: "",
    timezone: "Asia/Kolkata",
    assignment_strategy: "fixed",
    default_assignee_id: "",
    rotation_members: [],
    task_name: "",
    task_description: "",
    priority: "medium",
    stage: "planned",
    status: "open",
    due_offset_days: "0",
    category: "",
    section: "",
    tags: "",
    estimated_hours: "",
    requires_approval: false,
    reminder_offsets: "",
    auto_close_after_days: "",
  };
}

export default function TeamRecurringPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [tab, setTab] = useState<RecurringTab>("series");
  const [clientId, setClientId] = useState<number | "">(selectedClientId ?? "");
  const [projectId, setProjectId] = useState<number | "">("");
  const [statusFilter, setStatusFilter] = useState("");
  const [rows, setRows] = useState<TeamRecurringSeries[]>([]);
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [audit, setAudit] = useState<TeamActivity[]>([]);
  const [selected, setSelected] = useState<TeamRecurringSeries | null>(null);
  const [form, setForm] = useState<RecurringFormState>(() => emptyForm(selectedClientId ?? ""));
  const [modalOpen, setModalOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState<string[]>([]);
  const [exceptionForm, setExceptionForm] = useState({ original_date: localDateKey(), exception_type: "skip" as "skip" | "move", new_date: "", reason: "" });
  const [generateCount, setGenerateCount] = useState("10");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmAction, setConfirmAction] = useState<RecurringConfirmAction>(null);

  useEffect(() => {
    setClientId(selectedClientId ?? "");
    setForm((current) => ({ ...current, client_id: selectedClientId ?? "" }));
  }, [selectedClientId]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [clientRows, projectRows, userRows, seriesRows, auditRows] = await Promise.all([
        getTeamClientDropdown(),
        getTeamProjects(clientId || null),
        getTeamMentionables(),
        getTeamRecurringSeries(clientId || null, { projectId: projectId || null, status: statusFilter || null }),
        getTeamRecurringAudit(),
      ]);
      setClients(clientRows);
      setProjects(projectRows);
      setUsers(userRows);
      setRows(seriesRows);
      setAudit(auditRows);
      if (selected) {
        const refreshed = seriesRows.find((row) => row.id === selected.id);
        if (refreshed) setSelected(refreshed);
      }
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load recurring series."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, projectId, statusFilter]);

  const metrics = useMemo(() => ({
    active: rows.filter((row) => row.status === "active").length,
    paused: rows.filter((row) => row.status === "paused").length,
    exceptions: rows.reduce((total, row) => total + (row.exceptions?.length || 0), 0),
  }), [rows]);

  function formFromSeries(row: TeamRecurringSeries): RecurringFormState {
    const rule = row.recurrence_rule || {};
    const template = row.task_template || {};
    return {
      ...emptyForm(row.company_id || clientId || ""),
      id: row.id,
      title: row.title,
      description: row.description || "",
      project_id: row.project_id || "",
      client_id: row.company_id || "",
      frequency: String(rule.frequency || "weekly"),
      interval: String(rule.interval || "1"),
      weekdays: Array.isArray(rule.weekdays) ? rule.weekdays.map(String) : ["monday"],
      day_of_month: String(rule.day_of_month || (Array.isArray(rule.days) ? rule.days[0] : "1")),
      end_after_count: String(rule.end_after_count || ""),
      start_date: row.start_date || localDateKey(),
      end_date: row.end_date || "",
      timezone: row.timezone || "Asia/Kolkata",
      assignment_strategy: row.assignment_strategy || "fixed",
      default_assignee_id: row.default_assignee_id || "",
      rotation_members: row.rotation_members || [],
      task_name: String(template.task_name || template.title || ""),
      task_description: String(template.description || ""),
      priority: String(template.priority || "medium"),
      stage: String(template.stage || "planned"),
      status: String(template.status || "open"),
      due_offset_days: String(template.due_offset_days || "0"),
      category: String(template.category || ""),
      section: String(template.section || ""),
      tags: Array.isArray(template.tags) ? template.tags.join(", ") : String(template.tags || ""),
      estimated_hours: String(template.estimated_hours || ""),
      requires_approval: Boolean(template.requires_approval),
      reminder_offsets: Array.isArray(template.reminder_offsets) ? template.reminder_offsets.join(", ") : String(template.reminder_offsets || ""),
      auto_close_after_days: String(template.auto_close_after_days || ""),
    };
  }

  function openForm(row?: TeamRecurringSeries) {
    const next = row ? formFromSeries(row) : emptyForm(clientId || "");
    setForm(next);
    setPreviewRows(previewFromRule(next, 10));
    setModalOpen(true);
  }

  function payloadFromForm() {
    return {
      project_id: form.project_id || null,
      client_id: form.client_id || null,
      title: form.title.trim(),
      description: form.description || null,
      recurrence_rule: {
        frequency: form.frequency,
        interval: Number(form.interval || 1),
        weekdays: form.weekdays,
        day_of_month: Number(form.day_of_month || 1),
        ...(form.end_after_count ? { end_after_count: Number(form.end_after_count) } : {}),
      },
      start_date: form.start_date,
      end_date: form.end_date || null,
      timezone: form.timezone || null,
      assignment_strategy: form.assignment_strategy,
      default_assignee_id: form.default_assignee_id || null,
      rotation_members: form.rotation_members,
      task_template: {
        task_name: form.task_name || form.title,
        description: form.task_description || null,
        priority: form.priority,
        stage: form.stage,
        status: form.status,
        due_offset_days: Number(form.due_offset_days || 0),
        category: form.category || null,
        section: form.section || null,
        tags: form.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
        estimated_hours: form.estimated_hours ? Number(form.estimated_hours) : null,
        requires_approval: form.requires_approval,
        reminder_offsets: form.reminder_offsets.split(",").map((item) => Number(item.trim())).filter((item) => Number.isFinite(item)),
        auto_close_after_days: form.auto_close_after_days ? Number(form.auto_close_after_days) : null,
      },
      status: "active",
    };
  }

  async function saveSeries() {
    if (!form.title.trim() || !form.project_id || !form.start_date) {
      toast.error("Title, Project, and Start Date are required.");
      return;
    }
    setBusy(true);
    try {
      const payload = payloadFromForm();
      const saved = form.id ? await updateTeamRecurringSeries(form.id, payload) : await createTeamRecurringSeries(payload);
      toast.success(form.id ? "Recurring series updated." : "Recurring series created.");
      setSelected(saved);
      setModalOpen(false);
      await load();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not save recurring series."));
    } finally {
      setBusy(false);
    }
  }

  async function selectSeries(row: TeamRecurringSeries) {
    setBusy(true);
    try {
      const detail = await getTeamRecurringSeriesDetail(row.id);
      setSelected(detail);
      setPreviewRows(await previewTeamRecurringSeries(row.id, { occurrence_count: 10 }));
      setTab("detail");
    } catch (detailError) {
      toast.error(teamErrorMessage(detailError, "Could not open recurring series."));
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await action();
      toast.success(message);
      await load();
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, "Recurring action failed."));
    } finally {
      setBusy(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmAction) return;
    if (confirmAction.type === "deleteSeries") {
      await runAction(() => deleteTeamRecurringSeries(confirmAction.series.id), "Series deleted.");
      setSelected(null);
      setTab("series");
    } else if (selected) {
      await runAction(async () => {
        await deleteTeamRecurringException(confirmAction.exceptionId);
        const detail = await getTeamRecurringSeriesDetail(selected.id);
        setSelected(detail);
      }, "Exception removed.");
    }
    setConfirmAction(null);
  }

  return (
    <div className="space-y-5">
      <TeamPageHeader
        title="Recurring Tasks"
        description="Create series, preview occurrences, manage exceptions, and generate repeatable TEAM work."
        actions={
          <>
            <select value={clientId} onChange={(event) => { setClientId(event.target.value ? Number(event.target.value) : ""); setProjectId(""); }} className={teamInputClass}>
              <option value="">All TEAM Clients</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}
            </select>
            <button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" />Refresh</button>
            <TeamPermissionGate action="recurring.create">
              <button onClick={() => openForm()} className={teamPrimaryButtonClass}><Plus className="mr-2 h-4 w-4" />Create Series</button>
            </TeamPermissionGate>
          </>
        }
      />

      <TeamErrorState message={error} />

      <TeamStatGrid>
        <TeamStatCard label="Active Series" value={formatNumber(metrics.active)} helper="Eligible for generation" />
        <TeamStatCard label="Paused Series" value={formatNumber(metrics.paused)} helper="Generation disabled" />
        <TeamStatCard label="Exceptions" value={formatNumber(metrics.exceptions)} helper="Skip/move overrides" />
      </TeamStatGrid>

      <TeamPanel title="Filters">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Project"><select value={projectId} onChange={(event) => setProjectId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}><option value="">All Projects</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
          <Field label="Status"><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={teamInputClass}><option value="">All</option><option value="active">Active</option><option value="paused">Paused</option></select></Field>
          <Field label="Generate Count"><input type="number" min={1} max={50} value={generateCount} onChange={(event) => setGenerateCount(event.target.value)} className={teamInputClass} /></Field>
        </div>
      </TeamPanel>

      <div className="flex flex-wrap gap-2">
        {(["series", "detail", "preview", "exceptions", "audit"] as RecurringTab[]).map((item) => (
          <button key={item} onClick={() => setTab(item)} className={tab === item ? teamPrimaryButtonClass : teamSecondaryButtonClass}>{labelize(item)}</button>
        ))}
      </div>

      {loading ? <TeamLoadingState message="Loading recurring series..." /> : null}

      {!loading && tab === "series" ? (
        <TeamPanel title="Recurring Series List">
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Series Title</th><th className="px-3 py-2">Project</th><th className="px-3 py-2">Client</th><th className="px-3 py-2">Frequency</th><th className="px-3 py-2">Assignment</th><th className="px-3 py-2">Default Assignee</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Dates</th><th className="px-3 py-2">Next</th><th className="px-3 py-2">Created By</th><th className="px-3 py-2 text-right">Actions</th></tr></thead>
                <tbody>{rows.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-3 py-2 font-semibold text-slate-900">{row.title}</td><td className="px-3 py-2">{row.project_name || "-"}</td><td className="px-3 py-2">{row.client_name || "-"}</td><td className="px-3 py-2">{labelize(String(row.recurrence_rule?.frequency || "-"))}</td><td className="px-3 py-2">{labelize(row.assignment_strategy)}</td><td className="px-3 py-2">{row.default_assignee_name || "-"}</td><td className="px-3 py-2"><TeamStatusChip value={row.status} /></td><td className="px-3 py-2">{formatDate(row.start_date)} - {formatDate(row.end_date)}</td><td className="px-3 py-2">{formatDate(row.next_occurrence)}</td><td className="px-3 py-2">{row.created_by_name || "-"}</td><td className="px-3 py-2 text-right"><EdoxActionMenu actions={[{ key: "view", label: "View", icon: <Eye className="h-4 w-4" />, onClick: () => void selectSeries(row) }, { key: "edit", label: "Edit", icon: <Pencil className="h-4 w-4" />, onClick: () => openForm(row) }, { key: "pause", label: row.status === "paused" ? "Resume" : "Pause", icon: row.status === "paused" ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />, variant: "warning", onClick: () => void runAction(() => row.status === "paused" ? resumeTeamRecurringSeries(row.id) : pauseTeamRecurringSeries(row.id), row.status === "paused" ? "Series resumed." : "Series paused.") }, { key: "generate", label: "Generate Now", icon: <Wand2 className="h-4 w-4" />, variant: "success", onClick: () => void runAction(() => generateTeamRecurringSeries(row.id, { occurrence_count: Number(generateCount || 10) }), "Generation complete.") }]} /></td></tr>)}</tbody>
              </table>
            </div>
          ) : <TeamEmptyState message="No recurring series found for the selected filters." />}
        </TeamPanel>
      ) : null}

      {!loading && tab === "detail" ? (
        selected ? (
          <TeamPanel title={selected.title} description={selected.description || "Recurring series detail"} actions={<><button onClick={() => openForm(selected)} className={teamSecondaryButtonClass}>Edit</button><button onClick={() => setConfirmAction({ type: "deleteSeries", series: selected })} className={teamSecondaryButtonClass}><Trash2 className="mr-2 h-4 w-4" />Delete</button></>}>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Project</p><p className="font-semibold text-slate-900">{selected.project_name || "-"}</p></div>
              <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Rule</p><p className="font-semibold text-slate-900">{labelize(String(selected.recurrence_rule?.frequency))} every {String(selected.recurrence_rule?.interval || 1)}</p></div>
              <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Next Occurrence</p><p className="font-semibold text-slate-900">{formatDate(selected.next_occurrence)}</p></div>
            </div>
            <pre className="mt-4 overflow-auto rounded-xl bg-slate-950 p-4 text-xs text-slate-100">{JSON.stringify({ recurrence_rule: selected.recurrence_rule, task_template: selected.task_template }, null, 2)}</pre>
          </TeamPanel>
        ) : <TeamEmptyState message="Select a recurring series to view details." />
      ) : null}

      {!loading && tab === "preview" ? (
        <TeamPanel title="Preview Occurrences" actions={selected ? <button onClick={async () => setPreviewRows(await previewTeamRecurringSeries(selected.id, { occurrence_count: Number(generateCount || 10) }))} className={teamSecondaryButtonClass}><CalendarClock className="mr-2 h-4 w-4" />Refresh Preview</button> : null}>
          {selected ? <div className="grid gap-2 md:grid-cols-5">{previewRows.map((dateValue) => <div key={dateValue} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm font-semibold text-slate-800">{formatDate(dateValue)}</div>)}</div> : <TeamEmptyState message="Open a series first to preview saved occurrences." />}
        </TeamPanel>
      ) : null}

      {!loading && tab === "exceptions" ? (
        <TeamPanel title="Exceptions" description="Skip original dates or move them to a new occurrence date.">
          {selected ? (
            <>
              <div className="grid gap-3 md:grid-cols-5">
                <Field label="Original Date"><input type="date" value={exceptionForm.original_date} onChange={(event) => setExceptionForm((current) => ({ ...current, original_date: event.target.value }))} className={teamInputClass} /></Field>
                <Field label="Type"><select value={exceptionForm.exception_type} onChange={(event) => setExceptionForm((current) => ({ ...current, exception_type: event.target.value as "skip" | "move" }))} className={teamInputClass}><option value="skip">Skip</option><option value="move">Move</option></select></Field>
                <Field label="New Date"><input type="date" value={exceptionForm.new_date} onChange={(event) => setExceptionForm((current) => ({ ...current, new_date: event.target.value }))} className={teamInputClass} /></Field>
                <Field label="Reason"><input value={exceptionForm.reason} onChange={(event) => setExceptionForm((current) => ({ ...current, reason: event.target.value }))} className={teamInputClass} /></Field>
                <button onClick={() => runAction(async () => { await createTeamRecurringException(selected.id, { ...exceptionForm, new_date: exceptionForm.new_date || null }); const detail = await getTeamRecurringSeriesDetail(selected.id); setSelected(detail); }, "Exception added.")} className={`${teamPrimaryButtonClass} mt-6`}>Add Exception</button>
              </div>
              <div className="mt-5 grid gap-3 md:grid-cols-3">{(selected.exceptions || []).map((exception) => <div key={exception.id} className="rounded-xl border border-slate-200 p-3"><div className="flex items-start justify-between"><div><p className="font-semibold text-slate-900">{formatDate(exception.original_date)}</p><p className="text-sm text-slate-500">{labelize(exception.exception_type)} {exception.new_date ? `to ${formatDate(exception.new_date)}` : ""}</p></div><TeamBadge label={labelize(exception.exception_type)} tone={exception.exception_type === "skip" ? "rose" : "sky"} /></div><p className="mt-2 text-xs text-slate-500">{exception.reason || "No reason"}</p><button onClick={() => setConfirmAction({ type: "removeException", exceptionId: exception.id, title: formatDate(exception.original_date) })} className={`${teamSecondaryButtonClass} mt-3`}>Remove</button></div>)}</div>
            </>
          ) : <TeamEmptyState message="Open a series first to manage exceptions." />}
        </TeamPanel>
      ) : null}

      {!loading && tab === "audit" ? (
        <TeamPanel title="Audit">
          {audit.length ? <div className="space-y-2">{audit.map((row) => <div key={row.id} className="rounded-xl border border-slate-200 p-3"><p className="text-sm font-semibold text-slate-900">{row.detail}</p><p className="text-xs text-slate-500">{row.actor_name || "User"} · {formatDateTime(row.created_at)}</p></div>)}</div> : <TeamEmptyState message="No recurring audit activity found." />}
        </TeamPanel>
      ) : null}

      <TeamFormModal open={modalOpen} mode="drawer" title={form.id ? "Edit Recurring Series" : "Create Recurring Series"} description="Configure the rule, assignment strategy, and generated task template." onClose={() => setModalOpen(false)} footer={<div className="flex justify-end gap-2"><button onClick={() => setModalOpen(false)} className={teamSecondaryButtonClass}>Cancel</button><button onClick={saveSeries} disabled={busy} className={teamPrimaryButtonClass}>{busy ? "Saving..." : "Save Series"}</button></div>}>
        <div className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Title *"><input value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Project *"><select value={form.project_id} onChange={(event) => setForm((current) => ({ ...current, project_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">Select project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
            <Field label="Client"><select value={form.client_id} onChange={(event) => setForm((current) => ({ ...current, client_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">Inherit project client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}</select></Field>
            <Field label="Timezone"><input value={form.timezone} onChange={(event) => setForm((current) => ({ ...current, timezone: event.target.value }))} className={teamInputClass} /></Field>
            <div className="md:col-span-2"><Field label="Description"><textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} className={teamTextareaClass} /></Field></div>
          </div>

          <TeamPanel title="Recurrence Rule Builder">
            <div className="grid gap-3 md:grid-cols-4">
              <Field label="Frequency"><select value={form.frequency} onChange={(event) => setForm((current) => ({ ...current, frequency: event.target.value }))} className={teamInputClass}>{FREQUENCIES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
              <Field label="Custom interval"><input type="number" min={1} value={form.interval} onChange={(event) => setForm((current) => ({ ...current, interval: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Day of month"><input type="number" min={1} max={31} value={form.day_of_month} onChange={(event) => setForm((current) => ({ ...current, day_of_month: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="End after count"><input type="number" min={1} value={form.end_after_count} onChange={(event) => setForm((current) => ({ ...current, end_after_count: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Start Date *"><input type="date" value={form.start_date} onChange={(event) => setForm((current) => ({ ...current, start_date: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="End by date"><input type="date" value={form.end_date} onChange={(event) => setForm((current) => ({ ...current, end_date: event.target.value }))} className={teamInputClass} /></Field>
              <div className="md:col-span-2"><span className="mb-1.5 block text-[11px] font-semibold text-slate-600">Weekdays</span><div className="flex flex-wrap gap-2">{WEEKDAYS.map((day) => <label key={day} className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2 py-1 text-xs"><input type="checkbox" checked={form.weekdays.includes(day)} onChange={(event) => setForm((current) => ({ ...current, weekdays: event.target.checked ? [...current.weekdays, day] : current.weekdays.filter((item) => item !== day) }))} />{labelize(day).slice(0, 3)}</label>)}</div></div>
            </div>
            <button onClick={() => setPreviewRows(previewFromRule(form, 20))} className={`${teamSecondaryButtonClass} mt-4`}>Preview 20 Dates</button>
            <div className="mt-3 flex flex-wrap gap-2">{previewRows.map((dateValue) => <TeamBadge key={dateValue} label={formatDate(dateValue)} tone="sky" />)}</div>
          </TeamPanel>

          <TeamPanel title="Task Template">
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Task Name"><input value={form.task_name} onChange={(event) => setForm((current) => ({ ...current, task_name: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Priority"><select value={form.priority} onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value }))} className={teamInputClass}>{PRIORITIES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
              <Field label="Stage"><select value={form.stage} onChange={(event) => setForm((current) => ({ ...current, stage: event.target.value }))} className={teamInputClass}>{STAGES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
              <Field label="Status"><select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))} className={teamInputClass}>{STATUSES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
              <Field label="Due offset / lead days"><input type="number" value={form.due_offset_days} onChange={(event) => setForm((current) => ({ ...current, due_offset_days: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Estimated hours"><input type="number" value={form.estimated_hours} onChange={(event) => setForm((current) => ({ ...current, estimated_hours: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Category"><input value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Section"><input value={form.section} onChange={(event) => setForm((current) => ({ ...current, section: event.target.value }))} className={teamInputClass} /></Field>
              <Field label="Tags"><input value={form.tags} onChange={(event) => setForm((current) => ({ ...current, tags: event.target.value }))} className={teamInputClass} placeholder="gst, monthly" /></Field>
              <Field label="Reminder offsets"><input value={form.reminder_offsets} onChange={(event) => setForm((current) => ({ ...current, reminder_offsets: event.target.value }))} className={teamInputClass} placeholder="-2, -1, 0" /></Field>
              <Field label="Auto close after days"><input type="number" value={form.auto_close_after_days} onChange={(event) => setForm((current) => ({ ...current, auto_close_after_days: event.target.value }))} className={teamInputClass} /></Field>
              <label className="mt-7 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={form.requires_approval} onChange={(event) => setForm((current) => ({ ...current, requires_approval: event.target.checked }))} />Requires approval</label>
              <div className="md:col-span-3"><Field label="Task Description"><textarea value={form.task_description} onChange={(event) => setForm((current) => ({ ...current, task_description: event.target.value }))} className={teamTextareaClass} /></Field></div>
            </div>
          </TeamPanel>

          <TeamPanel title="Assignment Strategy">
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Strategy"><select value={form.assignment_strategy} onChange={(event) => setForm((current) => ({ ...current, assignment_strategy: event.target.value }))} className={teamInputClass}><option value="fixed">Fixed Assignee</option><option value="round_robin">Round Robin</option><option value="unassigned">Unassigned</option></select></Field>
              <Field label="Default Assignee"><select value={form.default_assignee_id} onChange={(event) => setForm((current) => ({ ...current, default_assignee_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">Unassigned</option>{users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}</select></Field>
              <div><span className="mb-1.5 block text-[11px] font-semibold text-slate-600">Rotation Members</span><div className="max-h-32 overflow-auto rounded-xl border border-slate-200 p-2">{users.map((user) => <label key={user.id} className="flex items-center gap-2 py-1 text-sm text-slate-600"><input type="checkbox" checked={form.rotation_members.includes(user.id)} onChange={(event) => setForm((current) => ({ ...current, rotation_members: event.target.checked ? [...current.rotation_members, user.id] : current.rotation_members.filter((id) => id !== user.id) }))} />{user.label}</label>)}</div></div>
            </div>
          </TeamPanel>
        </div>
      </TeamFormModal>
      <TeamConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "deleteSeries" ? "Delete Recurring Series" : "Remove Exception"}
        message={
          confirmAction?.type === "deleteSeries"
            ? `Delete "${confirmAction.series.title}"? Generated tasks are preserved, but the series will stop appearing in active views.`
            : `Remove the recurring exception for ${confirmAction?.title || "this date"}?`
        }
        confirmLabel={confirmAction?.type === "deleteSeries" ? "Delete" : "Remove"}
        destructive
        busy={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void runConfirmedAction()}
      />
    </div>
  );
}
