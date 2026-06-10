import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Plus, RefreshCw } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { cn } from "../../../lib/utils";
import {
  createTeamTask,
  getTeamCalendar,
  getTeamClientDropdown,
  getTeamMentionables,
  getTeamProjects,
  rescheduleTeamTask,
  teamErrorMessage,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamTask,
  type TeamUserOption,
} from "../api";
import TeamFormModal from "../components/TeamFormModal";
import TeamPriorityChip from "../components/TeamPriorityChip";
import TeamStatusChip from "../components/TeamStatusChip";
import {
  TeamBadge,
  TeamEmptyState,
  TeamPageHeader,
  TeamPanel,
  teamInputClass,
  teamPrimaryButtonClass,
  teamSecondaryButtonClass,
} from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

type CalendarView = "month" | "week" | "day";
type DateMode = "due" | "target";
type CalendarFilters = {
  clientId: number | "";
  projectId: number | "";
  assigneeId: number | "";
  stage: string;
  status: string;
  priority: string;
  dateMode: DateMode;
  overdueOnly: boolean;
  search: string;
};
type QuickTaskForm = {
  title: string;
  projectId: number | "";
  assigneeId: number | "";
  priority: string;
  status: string;
};

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STAGE_OPTIONS = ["planned", "in_process", "completed", "on_hold", "dropped"];
const STATUS_OPTIONS = ["todo", "open", "in_progress", "pending_approval", "done", "approved", "closed", "blocked"];
const PRIORITY_OPTIONS = ["low", "medium", "high", "urgent", "critical"];

function toLocalDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDate(value: string | null | undefined) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfWeek(date: Date) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const mondayOffset = (next.getDay() + 6) % 7;
  next.setDate(next.getDate() - mondayOffset);
  return next;
}

function startOfMonthGrid(date: Date) {
  return startOfWeek(new Date(date.getFullYear(), date.getMonth(), 1));
}

function endOfMonthGrid(date: Date) {
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  const sundayOffset = 6 - ((end.getDay() + 6) % 7);
  return addDays(end, sundayOffset);
}

function formatLocalDate(value: string | null | undefined, options: Intl.DateTimeFormatOptions = {}) {
  const date = parseLocalDate(value || "");
  if (!date) return "-";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", ...options });
}

function formatKeyLabel(value: string | null | undefined) {
  return String(value || "")
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ") || "-";
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function dateForTask(task: TeamTask, mode: DateMode) {
  return mode === "target" ? task.target_date : task.due_date;
}

function emptyQuickForm(): QuickTaskForm {
  return { title: "", projectId: "", assigneeId: "", priority: "medium", status: "todo" };
}

export default function TeamCalendarPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [view, setView] = useState<CalendarView>("month");
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [filters, setFilters] = useState<CalendarFilters>({
    clientId: selectedClientId ?? "",
    projectId: "",
    assigneeId: "",
    stage: "",
    status: "",
    priority: "",
    dateMode: "due",
    overdueOnly: false,
    search: "",
  });
  const [tasks, setTasks] = useState<TeamTask[]>([]);
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [quickForm, setQuickForm] = useState<QuickTaskForm>(() => emptyQuickForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setFilters((prev) => ({ ...prev, clientId: selectedClientId ?? "" }));
  }, [selectedClientId]);

  const visibleDates = useMemo(() => {
    if (view === "day") return [new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate())];
    const start = view === "week" ? startOfWeek(anchorDate) : startOfMonthGrid(anchorDate);
    const end = view === "week" ? addDays(start, 6) : endOfMonthGrid(anchorDate);
    const days: Date[] = [];
    for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
      days.push(new Date(cursor));
    }
    return days;
  }, [anchorDate, view]);

  const dateRange = useMemo(() => {
    const first = visibleDates[0] || anchorDate;
    const last = visibleDates[visibleDates.length - 1] || anchorDate;
    return { from: toLocalDateKey(first), to: toLocalDateKey(last) };
  }, [anchorDate, visibleDates]);

  const tasksByDate = useMemo(() => {
    const groups = new Map<string, TeamTask[]>();
    for (const task of tasks) {
      const key = dateForTask(task, filters.dateMode);
      if (!key) continue;
      groups.set(key, [...(groups.get(key) || []), task]);
    }
    return groups;
  }, [filters.dateMode, tasks]);

  const selectedDateTasks = selectedDate ? tasksByDate.get(selectedDate) || [] : [];
  const title =
    view === "day"
      ? formatLocalDate(toLocalDateKey(anchorDate), { weekday: "long" })
      : view === "week"
        ? `${formatLocalDate(dateRange.from, { day: "2-digit", month: "short" })} - ${formatLocalDate(dateRange.to)}`
        : anchorDate.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  async function loadOptions(clientId: number | null) {
    const [clientRows, projectRows, userRows] = await Promise.all([
      getTeamClientDropdown(),
      getTeamProjects(clientId),
      getTeamMentionables(),
    ]);
    setClients(clientRows);
    setProjects(projectRows);
    setUsers(userRows);
  }

  async function loadCalendar() {
    setLoading(true);
    setError("");
    try {
      const clientId = filters.clientId ? Number(filters.clientId) : null;
      await loadOptions(clientId);
      const rows = await getTeamCalendar(clientId, {
        dateMode: filters.dateMode,
        dateFrom: dateRange.from,
        dateTo: dateRange.to,
        projectId: filters.projectId ? Number(filters.projectId) : null,
        assigneeId: filters.assigneeId ? Number(filters.assigneeId) : null,
        stage: filters.stage || null,
        status: filters.status || null,
        priority: filters.priority || null,
        overdueOnly: filters.overdueOnly,
        search: filters.search.trim() || null,
      });
      setTasks(rows);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM calendar."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCalendar();
  }, [dateRange.from, dateRange.to, filters]);

  function goToday() {
    setAnchorDate(new Date());
  }

  function move(direction: -1 | 1) {
    setAnchorDate((prev) => {
      const next = new Date(prev);
      if (view === "month") next.setMonth(next.getMonth() + direction);
      if (view === "week") next.setDate(next.getDate() + 7 * direction);
      if (view === "day") next.setDate(next.getDate() + direction);
      return next;
    });
  }

  function openTask(task: TeamTask) {
    navigate(`/team/tasks/${task.id}`);
  }

  async function handleDrop(event: DragEvent, dateKey: string) {
    event.preventDefault();
    const taskId = Number(event.dataTransfer.getData("text/team-task-id"));
    const task = tasks.find((item) => item.id === taskId);
    if (!task) return;
    const currentDate = dateForTask(task, filters.dateMode) || null;
    if (currentDate === dateKey) return;
    const patch = filters.dateMode === "target" ? { target_date: dateKey } : { due_date: dateKey };
    setTasks((prev) => prev.map((item) => (item.id === taskId ? { ...item, ...patch } : item)));
    try {
      const result = await rescheduleTeamTask(taskId, patch);
      if (result.task) {
        setTasks((prev) => prev.map((item) => (item.id === taskId ? result.task! : item)));
      }
      toast.success(`Task moved to ${formatLocalDate(dateKey)}.`);
    } catch (dropError) {
      const revertPatch = filters.dateMode === "target" ? { target_date: currentDate } : { due_date: currentDate };
      setTasks((prev) => prev.map((item) => (item.id === taskId ? { ...item, ...revertPatch } : item)));
      toast.error(teamErrorMessage(dropError, "Could not reschedule the task."));
    }
  }

  async function createTaskForDate() {
    if (!selectedDate) return;
    if (!filters.clientId) {
      toast.error("Select a client before creating a task.");
      return;
    }
    if (!quickForm.title.trim()) {
      toast.error("Task name is required.");
      return;
    }
    setSaving(true);
    try {
      const datePatch = filters.dateMode === "target" ? { target_date: selectedDate } : { due_date: selectedDate };
      const task = await createTeamTask({
        client_id: Number(filters.clientId),
        project_id: quickForm.projectId ? Number(quickForm.projectId) : null,
        title: quickForm.title.trim(),
        assignee_id: quickForm.assigneeId ? Number(quickForm.assigneeId) : null,
        priority: quickForm.priority,
        status: quickForm.status,
        stage: "planned",
        ...datePatch,
      });
      setTasks((prev) => [...prev, task]);
      setQuickForm(emptyQuickForm());
      toast.success("Task created for selected date.");
    } catch (createError) {
      toast.error(teamErrorMessage(createError, "Could not create the task."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Task Calendar"
        description="Plan TEAM work by due date or target date with selected client, project, task, and access filters applied."
        actions={
          <>
            <button type="button" onClick={() => move(-1)} className={teamSecondaryButtonClass} aria-label="Previous">
              <ChevronLeft className="mr-1 h-4 w-4" /> Previous
            </button>
            <button type="button" onClick={goToday} className={teamSecondaryButtonClass}>
              Today
            </button>
            <button type="button" onClick={() => move(1)} className={teamSecondaryButtonClass} aria-label="Next">
              Next <ChevronRight className="ml-1 h-4 w-4" />
            </button>
            <button type="button" onClick={loadCalendar} className={teamPrimaryButtonClass}>
              <RefreshCw className="mr-1 h-4 w-4" /> Refresh
            </button>
          </>
        }
      />

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : null}

      <TeamPanel
        title="Filters"
        description="The global TEAM client selector is mirrored here so calendar results never bleed across client/entity scope."
        actions={
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
            {(["month", "week", "day"] as CalendarView[]).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setView(option)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                  view === option ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800",
                )}
              >
                {formatKeyLabel(option)}
              </button>
            ))}
          </div>
        }
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <Field label="Client">
            <select value={filters.clientId} onChange={(event) => setFilters((prev) => ({ ...prev, clientId: event.target.value ? Number(event.target.value) : "", projectId: "" }))} className={teamInputClass}>
              <option value="">All accessible clients</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>{client.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Project">
            <select value={filters.projectId} onChange={(event) => setFilters((prev) => ({ ...prev, projectId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">All projects</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Assignee">
            <select value={filters.assigneeId} onChange={(event) => setFilters((prev) => ({ ...prev, assigneeId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">All assignees</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>{user.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Stage">
            <select value={filters.stage} onChange={(event) => setFilters((prev) => ({ ...prev, stage: event.target.value }))} className={teamInputClass}>
              <option value="">All stages</option>
              {STAGE_OPTIONS.map((option) => <option key={option} value={option}>{formatKeyLabel(option)}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select value={filters.status} onChange={(event) => setFilters((prev) => ({ ...prev, status: event.target.value }))} className={teamInputClass}>
              <option value="">All statuses</option>
              {STATUS_OPTIONS.map((option) => <option key={option} value={option}>{formatKeyLabel(option)}</option>)}
            </select>
          </Field>
          <Field label="Priority">
            <select value={filters.priority} onChange={(event) => setFilters((prev) => ({ ...prev, priority: event.target.value }))} className={teamInputClass}>
              <option value="">All priorities</option>
              {PRIORITY_OPTIONS.map((option) => <option key={option} value={option}>{formatKeyLabel(option)}</option>)}
            </select>
          </Field>
          <Field label="Due/Target Mode">
            <select value={filters.dateMode} onChange={(event) => setFilters((prev) => ({ ...prev, dateMode: event.target.value as DateMode }))} className={teamInputClass}>
              <option value="due">Due Date</option>
              <option value="target">Target Date</option>
            </select>
          </Field>
          <Field label="Search">
            <input value={filters.search} onChange={(event) => setFilters((prev) => ({ ...prev, search: event.target.value }))} placeholder="Code, task, assignee" className={teamInputClass} />
          </Field>
          <label className="mt-6 flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={filters.overdueOnly} onChange={(event) => setFilters((prev) => ({ ...prev, overdueOnly: event.target.checked }))} />
            Overdue only
          </label>
        </div>
      </TeamPanel>

      <TeamPanel title={title} description={`${tasks.length} task${tasks.length === 1 ? "" : "s"} shown by ${filters.dateMode === "target" ? "target" : "due"} date.`}>
        {loading ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">Loading calendar...</div>
        ) : (
          <div className={cn("grid overflow-hidden rounded-2xl border border-slate-200 bg-slate-100", view === "day" ? "grid-cols-1" : "grid-cols-7")}>
            {view !== "day" ? WEEKDAY_LABELS.map((day) => <div key={day} className="bg-white px-3 py-2 text-center text-[11px] font-bold uppercase tracking-wide text-slate-500">{day}</div>) : null}
            {visibleDates.map((date) => {
              const dateKey = toLocalDateKey(date);
              const dayTasks = tasksByDate.get(dateKey) || [];
              const isCurrentMonth = date.getMonth() === anchorDate.getMonth();
              const isToday = dateKey === toLocalDateKey(new Date());
              return (
                <button
                  key={dateKey}
                  type="button"
                  onClick={() => setSelectedDate(dateKey)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => void handleDrop(event, dateKey)}
                  className={cn(
                    "min-h-[150px] border-t border-slate-200 bg-white p-2 text-left transition hover:bg-slate-50",
                    view !== "day" && "border-l",
                    view === "month" && !isCurrentMonth && "bg-slate-50 text-slate-400",
                  )}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className={cn("inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold", isToday ? "bg-slate-900 text-white" : "text-slate-600")}>{date.getDate()}</span>
                    {dayTasks.length ? <TeamBadge label={`${dayTasks.length}`} tone="sky" /> : null}
                  </div>
                  <div className="space-y-1.5">
                    {dayTasks.slice(0, view === "month" ? 3 : 12).map((task) => (
                      <div
                        key={task.id}
                        draggable
                        onDragStart={(event) => event.dataTransfer.setData("text/team-task-id", String(task.id))}
                        onClick={(event) => {
                          event.stopPropagation();
                          openTask(task);
                        }}
                        className="cursor-grab rounded-xl border border-slate-200 bg-white px-2 py-1.5 shadow-sm active:cursor-grabbing"
                        title="Drag to reschedule or click to open task detail"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={cn("h-2 w-2 rounded-full", task.priority === "urgent" || task.priority === "critical" ? "bg-rose-500" : task.priority === "high" ? "bg-sky-500" : task.priority === "low" ? "bg-emerald-500" : "bg-amber-500")} />
                          <span className="truncate text-[11px] font-bold text-slate-800">{task.task_code || `TASK-${task.id}`}</span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-slate-700">{task.title}</p>
                        {view !== "month" ? <p className="mt-0.5 truncate text-[11px] text-slate-500">{task.project_name || "No project"} | {task.assignee_name || "Unassigned"}</p> : null}
                      </div>
                    ))}
                    {dayTasks.length > (view === "month" ? 3 : 12) ? <p className="text-[11px] font-semibold text-slate-600">+{dayTasks.length - (view === "month" ? 3 : 12)} more</p> : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </TeamPanel>

      <TeamFormModal
        open={Boolean(selectedDate)}
        title={selectedDate ? formatLocalDate(selectedDate, { weekday: "long" }) : "Calendar Date"}
        description={`${filters.dateMode === "target" ? "Target" : "Due"} date tasks and quick creation.`}
        onClose={() => {
          setSelectedDate(null);
          setQuickForm(emptyQuickForm());
        }}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={teamSecondaryButtonClass} onClick={() => setSelectedDate(null)}>Close</button>
            <button type="button" className={teamPrimaryButtonClass} onClick={createTaskForDate} disabled={saving}>
              <Plus className="mr-1 h-4 w-4" /> Create Task
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          {selectedDateTasks.length ? (
            <div className="space-y-3">
              {selectedDateTasks.map((task) => (
                <button key={task.id} type="button" onClick={() => openTask(task)} className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-slate-300 hover:bg-white">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">{task.task_code || `TASK-${task.id}`}</span>
                    <TeamPriorityChip value={task.priority} />
                    <TeamStatusChip value={task.status || task.stage} />
                  </div>
                  <h3 className="mt-2 text-sm font-semibold text-slate-900">{task.title}</h3>
                  <p className="mt-1 text-xs text-slate-500">{task.project_name || "No project"} | {task.client_name || "No client"} | {task.assignee_name || "Unassigned"}</p>
                  <p className="mt-1 text-xs text-slate-500">{filters.dateMode === "target" ? "Target" : "Due"}: {formatLocalDate(dateForTask(task, filters.dateMode))}</p>
                </button>
              ))}
            </div>
          ) : (
            <TeamEmptyState message="No tasks are scheduled for this date in the active mode." />
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-slate-900">Create task for this date</h3>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <Field label="Task Name">
                <input value={quickForm.title} onChange={(event) => setQuickForm((prev) => ({ ...prev, title: event.target.value }))} className={teamInputClass} placeholder="New task name" />
              </Field>
              <Field label="Project">
                <select value={quickForm.projectId} onChange={(event) => setQuickForm((prev) => ({ ...prev, projectId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
                  <option value="">No project</option>
                  {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </Field>
              <Field label="Assignee">
                <select value={quickForm.assigneeId} onChange={(event) => setQuickForm((prev) => ({ ...prev, assigneeId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
                  <option value="">Unassigned</option>
                  {users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}
                </select>
              </Field>
              <Field label="Priority">
                <select value={quickForm.priority} onChange={(event) => setQuickForm((prev) => ({ ...prev, priority: event.target.value }))} className={teamInputClass}>
                  {PRIORITY_OPTIONS.map((option) => <option key={option} value={option}>{formatKeyLabel(option)}</option>)}
                </select>
              </Field>
            </div>
          </div>
        </div>
      </TeamFormModal>
    </div>
  );
}
