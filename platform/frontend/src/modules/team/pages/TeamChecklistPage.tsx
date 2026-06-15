import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Download, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import ExportButtons from "../../../components/ExportButtons";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import { exportExcel, type ExportColumn } from "../../../lib/export";
import { formatDate, formatNumber } from "../../../lib/utils";
import {
  addTeamChecklistAssignment,
  confirmTeamChecklistOccurrence,
  createTeamChecklistCategory,
  createTeamChecklistHoliday,
  createTeamChecklistItem,
  deleteTeamChecklistAssignment,
  deleteTeamChecklistHoliday,
  deleteTeamChecklistItem,
  downloadTeamChecklistExport,
  getTeamChecklistCategories,
  getTeamChecklistDetailReport,
  getTeamChecklistFocus,
  getTeamChecklistHolidays,
  getTeamChecklistItemPerformance,
  getTeamChecklistItems,
  getTeamChecklistMonthlyGrid,
  getTeamChecklistSettings,
  getTeamChecklistSummary,
  getTeamChecklistUserPerformance,
  getTeamClientDropdown,
  getTeamMentionables,
  lateConfirmTeamChecklistOccurrence,
  teamErrorMessage,
  updateTeamChecklistItem,
  updateTeamChecklistSettings,
  type TeamChecklistCategory,
  type TeamChecklistCustomField,
  type TeamChecklistItem,
  type TeamChecklistOccurrence,
  type TeamChecklistSettings,
  type TeamChecklistSummary,
  type TeamClientDropdownOption,
  type TeamUserOption,
} from "../api";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamFormModal from "../components/TeamFormModal";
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

type ChecklistTab = "monthly" | "focus" | "items" | "assignments" | "holidays" | "categories" | "reports" | "settings";

const TABS: Array<{ key: ChecklistTab; label: string }> = [
  { key: "monthly", label: "Monthly Grid" },
  { key: "focus", label: "Today / Focus" },
  { key: "items", label: "Checklist Items Setup" },
  { key: "assignments", label: "Assignments" },
  { key: "holidays", label: "Holidays" },
  { key: "categories", label: "Categories" },
  { key: "reports", label: "Reports" },
  { key: "settings", label: "Settings" },
];

const STATUS_OPTIONS = ["pending", "confirmed", "missed", "late_confirmed", "exempt"];
const FREQUENCY_OPTIONS = ["daily", "weekly", "monthly"];
const COMPLETION_RULE_OPTIONS = ["all", "any"];

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthEndKey(year: number, month: number) {
  return localDateKey(new Date(year, month, 0));
}

function parseJsonObject(value: string, fallback: Record<string, unknown> = {}) {
  if (!value.trim()) return fallback;
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object.");
  return parsed as Record<string, unknown>;
}

function parseJsonFields(value: string) {
  if (!value.trim()) return { fields: [] };
  const parsed = JSON.parse(value) as unknown;
  if (Array.isArray(parsed)) return { fields: parsed };
  if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  throw new Error("Custom fields must be a JSON array or object.");
}

function customFields(payload: Record<string, unknown> | undefined): TeamChecklistCustomField[] {
  const fields = (payload?.fields || payload?.items || []) as unknown;
  return Array.isArray(fields) ? fields.filter((field): field is TeamChecklistCustomField => Boolean(field && typeof field === "object")) : [];
}

function fieldKey(field: TeamChecklistCustomField) {
  return String(field.key || field.name || field.label || "").trim();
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

function clientName(clients: TeamClientDropdownOption[], clientId: number | "" | null | undefined) {
  return clients.find((client) => client.id === clientId)?.label || "";
}

const emptyItemForm = (clientId: number | "" = "") => ({
  id: null as number | null,
  client_id: clientId,
  title: "",
  description: "",
  category: "",
  frequency: "monthly",
  effective_from: localDateKey(),
  effective_to: "",
  completion_rule: "all",
  remarks_required: false,
  weekly_days: "monday",
  monthly_days: "1",
  custom_fields: '[{"key":"proof_date","label":"Proof Date","type":"date","required":false}]',
  status: "active",
});

const checklistDetailExportColumns: ExportColumn<TeamChecklistOccurrence>[] = [
  { header: "Client", value: (row) => row.client_name || "" },
  { header: "Checklist Item", value: (row) => row.item_title || row.title || "" },
  { header: "Occurrence Date", value: (row) => formatDate(row.occurrence_date) },
  { header: "Status", value: (row) => row.status || "" },
  { header: "Frequency", value: (row) => row.frequency || "" },
  { header: "Category", value: (row) => row.category || "" },
  { header: "Assigned Users", value: (row) => (row.assigned_users || []).map((user) => user.user_name || `User ${user.user_id}`).join(" | ") },
  { header: "Remarks", value: (row) => row.remarks || "" },
  { header: "Confirmed By", value: (row) => row.confirmed_by_name || "" },
  { header: "Confirmed At", value: (row) => row.confirmed_at || "" },
  { header: "Late Reason", value: (row) => row.late_confirm_reason || "" },
];

type ChecklistConfirmAction =
  | { type: "deleteItem"; id: number; title: string }
  | { type: "deleteAssignment"; id: number; title: string }
  | { type: "deleteHoliday"; id: number; title: string }
  | null;

export default function TeamChecklistPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const today = useMemo(() => new Date(), []);
  const [tab, setTab] = useState<ChecklistTab>("monthly");
  const [clientId, setClientId] = useState<number | "">(selectedClientId ?? "");
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [year, setYear] = useState(today.getFullYear());
  const [focusDate, setFocusDate] = useState(localDateKey());
  const [filters, setFilters] = useState({ frequency: "", status: "", category: "", assignedUser: "" as number | "" });
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [items, setItems] = useState<TeamChecklistItem[]>([]);
  const [monthlyRows, setMonthlyRows] = useState<TeamChecklistOccurrence[]>([]);
  const [focusRows, setFocusRows] = useState<TeamChecklistOccurrence[]>([]);
  const [holidays, setHolidays] = useState<Awaited<ReturnType<typeof getTeamChecklistHolidays>>>([]);
  const [categories, setCategories] = useState<TeamChecklistCategory[]>([]);
  const [settings, setSettings] = useState<TeamChecklistSettings | null>(null);
  const [summary, setSummary] = useState<TeamChecklistSummary | null>(null);
  const [detailRows, setDetailRows] = useState<TeamChecklistOccurrence[]>([]);
  const [itemPerformance, setItemPerformance] = useState<Array<Record<string, unknown>>>([]);
  const [userPerformance, setUserPerformance] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [itemForm, setItemForm] = useState(() => emptyItemForm(selectedClientId ?? ""));
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [confirmRow, setConfirmRow] = useState<TeamChecklistOccurrence | null>(null);
  const [lateRow, setLateRow] = useState<TeamChecklistOccurrence | null>(null);
  const [confirmationValues, setConfirmationValues] = useState<Record<string, unknown>>({});
  const [remarks, setRemarks] = useState("");
  const [lateReason, setLateReason] = useState("");
  const [holidayForm, setHolidayForm] = useState({ holiday_date: localDateKey(), holiday_name: "", description: "", is_weekend_exemption: false });
  const [categoryForm, setCategoryForm] = useState({ name: "", color: "#2563eb", icon: "ListChecks", display_order: "", status: "active" });
  const [assignmentForm, setAssignmentForm] = useState({ item_id: "" as number | "", user_id: "" as number | "", assignment_role: "primary", assigned_from: localDateKey(), assigned_to: "" });
  const [confirmAction, setConfirmAction] = useState<ChecklistConfirmAction>(null);

  useEffect(() => {
    setClientId(selectedClientId ?? "");
    setItemForm((current) => ({ ...current, client_id: selectedClientId ?? "" }));
  }, [selectedClientId]);

  const selectedClient = clientId === "" ? null : clientId;
  const reportFilters = {
    clientId: selectedClient,
    frequency: filters.frequency || null,
    status: filters.status || null,
    assignedUser: filters.assignedUser || null,
    category: filters.category || null,
    dateFrom: `${year}-${String(month).padStart(2, "0")}-01`,
    dateTo: monthEndKey(year, month),
  };

  async function loadAll() {
    setLoading(true);
    setError("");
    try {
      const [clientRows, userRows, itemRows, gridRows, focusItems, holidayRows, categoryRows, checklistSettings, reportSummary, details, itemPerf, userPerf] = await Promise.all([
        getTeamClientDropdown(),
        getTeamMentionables(),
        getTeamChecklistItems(selectedClient, { category: filters.category || null, status: undefined, frequency: filters.frequency || null }),
        getTeamChecklistMonthlyGrid(selectedClient, month, year),
        getTeamChecklistFocus(selectedClient, focusDate),
        getTeamChecklistHolidays(selectedClient),
        getTeamChecklistCategories(),
        getTeamChecklistSettings(),
        getTeamChecklistSummary(reportFilters),
        getTeamChecklistDetailReport(reportFilters),
        getTeamChecklistItemPerformance(reportFilters),
        getTeamChecklistUserPerformance(reportFilters),
      ]);
      setClients(clientRows);
      setUsers(userRows);
      setItems(itemRows);
      setMonthlyRows(gridRows);
      setFocusRows(focusItems);
      setHolidays(holidayRows);
      setCategories(categoryRows);
      setSettings(checklistSettings);
      setSummary(reportSummary);
      setDetailRows(details);
      setItemPerformance(itemPerf);
      setUserPerformance(userPerf);
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM checklist."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, month, year, focusDate, filters.frequency, filters.status, filters.category, filters.assignedUser]);

  function openItemModal(item?: TeamChecklistItem) {
    if (item) {
      const options = item.schedule_options || {};
      setItemForm({
        id: item.id,
        client_id: item.company_id || item.client_id || selectedClient || "",
        title: item.title,
        description: item.description || "",
        category: item.category || "",
        frequency: item.frequency || "monthly",
        effective_from: item.effective_from || localDateKey(),
        effective_to: item.effective_to || "",
        completion_rule: item.completion_rule || "all",
        remarks_required: Boolean(item.remarks_required),
        weekly_days: String((options.weekdays as string[] | undefined)?.join(", ") || "monday"),
        monthly_days: String((options.days as number[] | undefined)?.join(", ") || "1"),
        custom_fields: JSON.stringify(item.custom_fields?.fields || [], null, 2),
        status: item.status || "active",
      });
    } else {
      setItemForm(emptyItemForm(selectedClient || ""));
    }
    setItemModalOpen(true);
  }

  async function saveItem() {
    if (!itemForm.client_id || !itemForm.title.trim() || !itemForm.effective_from) {
      toast.error("Client, title, and Effective From are required.");
      return;
    }
    setSaving(true);
    try {
      const schedule_options =
        itemForm.frequency === "weekly"
          ? { weekdays: itemForm.weekly_days.split(",").map((day) => day.trim()).filter(Boolean) }
          : itemForm.frequency === "monthly"
            ? { days: itemForm.monthly_days.split(",").map((day) => Number(day.trim())).filter(Boolean) }
            : {};
      const payload = {
        client_id: itemForm.client_id || null,
        title: itemForm.title.trim(),
        description: itemForm.description || null,
        category: itemForm.category || null,
        frequency: itemForm.frequency,
        effective_from: itemForm.effective_from,
        effective_to: itemForm.effective_to || null,
        completion_rule: itemForm.completion_rule,
        remarks_required: itemForm.remarks_required,
        schedule_options,
        custom_fields: parseJsonFields(itemForm.custom_fields),
        status: itemForm.status,
      };
      if (itemForm.id) {
        await updateTeamChecklistItem(itemForm.id, payload);
        toast.success("Checklist item updated.");
      } else {
        await createTeamChecklistItem(payload);
        toast.success("Checklist item created.");
      }
      setItemModalOpen(false);
      await loadAll();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not save checklist item. Check custom field JSON."));
    } finally {
      setSaving(false);
    }
  }

  async function saveAssignment() {
    if (!assignmentForm.item_id || !assignmentForm.user_id) {
      toast.error("Checklist item and user are required.");
      return;
    }
    setSaving(true);
    try {
      await addTeamChecklistAssignment(assignmentForm.item_id, {
        user_id: assignmentForm.user_id,
        assignment_role: assignmentForm.assignment_role,
        assigned_from: assignmentForm.assigned_from || null,
        assigned_to: assignmentForm.assigned_to || null,
      });
      toast.success("Assignment added.");
      setAssignmentForm({ item_id: "", user_id: "", assignment_role: "primary", assigned_from: localDateKey(), assigned_to: "" });
      await loadAll();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not add assignment."));
    } finally {
      setSaving(false);
    }
  }

  async function submitConfirmation(isLate = false) {
    const row = isLate ? lateRow : confirmRow;
    if (!row) return;
    if (row.remarks_required && !remarks.trim()) {
      toast.error("Remarks are required for this checklist item.");
      return;
    }
    if (isLate && !lateReason.trim()) {
      toast.error("Late confirmation reason is required.");
      return;
    }
    setSaving(true);
    try {
      if (isLate) {
        await lateConfirmTeamChecklistOccurrence(row.id, { remarks, late_confirm_reason: lateReason, custom_field_values: confirmationValues });
        toast.success("Checklist late confirmed.");
      } else {
        await confirmTeamChecklistOccurrence(row.id, { remarks, custom_field_values: confirmationValues });
        toast.success("Checklist confirmed.");
      }
      setConfirmRow(null);
      setLateRow(null);
      setRemarks("");
      setLateReason("");
      setConfirmationValues({});
      await loadAll();
    } catch (saveError) {
      toast.error(teamErrorMessage(saveError, "Could not confirm checklist item."));
    } finally {
      setSaving(false);
    }
  }

  async function runChecklistAction(action: () => Promise<unknown>, successMessage: string, fallbackMessage: string) {
    setSaving(true);
    try {
      await action();
      toast.success(successMessage);
      await loadAll();
    } catch (actionError) {
      toast.error(teamErrorMessage(actionError, fallbackMessage));
    } finally {
      setSaving(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);
    if (action.type === "deleteItem") {
      await runChecklistAction(() => deleteTeamChecklistItem(action.id), "Checklist item deleted.", "Could not delete checklist item.");
    } else if (action.type === "deleteAssignment") {
      await runChecklistAction(() => deleteTeamChecklistAssignment(action.id), "Assignment removed.", "Could not remove assignment.");
    } else {
      await runChecklistAction(() => deleteTeamChecklistHoliday(action.id), "Holiday deleted.", "Could not delete holiday.");
    }
  }

  function exportChecklistExcel() {
    if (!detailRows.length) {
      toast.error("No checklist report rows available to export.");
      return;
    }
    exportExcel("team-checklist-report", checklistDetailExportColumns, detailRows);
  }

  const filteredMonthlyRows = monthlyRows.filter((row) => !filters.status || row.status === filters.status);
  const monthlyGroups = useMemo(() => {
    const grouped = new Map<string, TeamChecklistOccurrence[]>();
    for (const row of filteredMonthlyRows) {
      grouped.set(row.occurrence_date, [...(grouped.get(row.occurrence_date) || []), row]);
    }
    return grouped;
  }, [filteredMonthlyRows]);

  function renderOccurrenceCard(row: TeamChecklistOccurrence) {
    return (
      <div key={row.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-slate-900">{row.item_title || row.title}</p>
            <p className="text-[11px] text-slate-500">{row.client_name || clientName(clients, clientId)} · {formatDate(row.occurrence_date)}</p>
          </div>
          <TeamStatusChip value={row.status} />
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {row.category ? <TeamBadge label={row.category} tone="sky" /> : null}
          {row.frequency ? <TeamBadge label={labelize(row.frequency)} /> : null}
          {(row.assigned_users || []).slice(0, 3).map((user) => <TeamBadge key={user.id} label={user.user_name || `User ${user.user_id}`} tone={user.assignment_role === "secondary" ? "amber" : "emerald"} />)}
          {row.remarks ? <TeamBadge label="Remarks" tone="slate" /> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button disabled={!row.can_confirm || row.status === "confirmed"} onClick={() => { setConfirmRow(row); setRemarks(""); setConfirmationValues(row.custom_field_values || {}); }} className={teamSecondaryButtonClass}>Confirm</button>
          <button disabled={!row.can_late_confirm} onClick={() => { setLateRow(row); setRemarks(""); setLateReason(""); setConfirmationValues(row.custom_field_values || {}); }} className={teamSecondaryButtonClass}>Late Confirm</button>
        </div>
      </div>
    );
  }

  function renderCustomFields(row: TeamChecklistOccurrence | null) {
    return customFields(row?.custom_fields || {}).map((field) => {
      const key = fieldKey(field);
      if (!key) return null;
      const value = confirmationValues[key];
      if (field.type === "boolean") {
        return (
          <label key={key} className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={Boolean(value)} onChange={(event) => setConfirmationValues((current) => ({ ...current, [key]: event.target.checked }))} />
            {field.label || key}{field.required ? " *" : ""}
          </label>
        );
      }
      if (field.type === "dropdown") {
        return (
          <Field key={key} label={`${field.label || key}${field.required ? " *" : ""}`}>
            <select value={String(value || "")} onChange={(event) => setConfirmationValues((current) => ({ ...current, [key]: event.target.value }))} className={teamInputClass}>
              <option value="">Select</option>
              {(field.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </Field>
        );
      }
      return (
        <Field key={key} label={`${field.label || key}${field.required ? " *" : ""}`}>
          <input
            type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
            value={String(value || "")}
            onChange={(event) => setConfirmationValues((current) => ({ ...current, [key]: event.target.value }))}
            className={teamInputClass}
          />
        </Field>
      );
    });
  }

  return (
    <div className="space-y-5">
      <TeamPageHeader
        title="Client Checklist"
        description="Client-wise checklist setup, monthly tracking, confirmations, exemptions, and performance reports."
        actions={
          <>
            <select value={clientId} onChange={(event) => setClientId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}>
              <option value="">All TEAM Clients</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}
            </select>
            <button onClick={loadAll} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" />Refresh</button>
          </>
        }
      />

      <TeamErrorState message={error} />

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button key={item.key} onClick={() => setTab(item.key)} className={tab === item.key ? teamPrimaryButtonClass : teamSecondaryButtonClass}>
            {item.label}
          </button>
        ))}
      </div>

      <TeamPanel title="Filter Panel" description="Selected TEAM client drives checklist visibility and reporting.">
        <div className="grid gap-3 md:grid-cols-5">
          <Field label="Month"><input type="number" min={1} max={12} value={month} onChange={(event) => setMonth(Number(event.target.value))} className={teamInputClass} /></Field>
          <Field label="Year"><input type="number" min={2000} max={2100} value={year} onChange={(event) => setYear(Number(event.target.value))} className={teamInputClass} /></Field>
          <Field label="Frequency"><select value={filters.frequency} onChange={(event) => setFilters((current) => ({ ...current, frequency: event.target.value }))} className={teamInputClass}><option value="">All</option>{FREQUENCY_OPTIONS.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
          <Field label="Status"><select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))} className={teamInputClass}><option value="">All</option>{STATUS_OPTIONS.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
          <Field label="Category"><input value={filters.category} onChange={(event) => setFilters((current) => ({ ...current, category: event.target.value }))} className={teamInputClass} placeholder="GST, Payroll..." /></Field>
        </div>
      </TeamPanel>

      {loading ? <TeamLoadingState message="Loading checklist workspace..." /> : null}

      {!loading && tab === "monthly" ? (
        <TeamPanel title="Monthly Grid" actions={<button onClick={() => openItemModal()} className={teamPrimaryButtonClass}><Plus className="mr-2 h-4 w-4" />New Item</button>}>
          <div className="grid gap-3 lg:grid-cols-7">
            {Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => {
              const key = `${year}-${String(month).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
              const rows = monthlyGroups.get(key) || [];
              return (
                <div key={key} className="min-h-[130px] rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-bold text-slate-700">{index + 1}</p>
                  <div className="mt-2 space-y-2">{rows.slice(0, 3).map(renderOccurrenceCard)}{rows.length > 3 ? <p className="text-[11px] text-slate-500">+{rows.length - 3} more</p> : null}</div>
                </div>
              );
            })}
          </div>
        </TeamPanel>
      ) : null}

      {!loading && tab === "focus" ? (
        <TeamPanel title="Today / Focus View" actions={<input type="date" value={focusDate} onChange={(event) => setFocusDate(event.target.value)} className={teamInputClass} />}>
          {focusRows.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{focusRows.map(renderOccurrenceCard)}</div> : <TeamEmptyState message="No assigned checklist items for this date." />}
        </TeamPanel>
      ) : null}

      {!loading && tab === "items" ? (
        <TeamPanel title="Checklist Items Setup" actions={<button onClick={() => openItemModal()} className={teamPrimaryButtonClass}>Add Checklist Item</button>}>
          {items.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Client</th><th className="px-3 py-2">Title</th><th className="px-3 py-2">Frequency</th><th className="px-3 py-2">Rule</th><th className="px-3 py-2">Effective</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Actions</th></tr></thead>
                <tbody>{items.map((item) => <tr key={item.id} className="border-t border-slate-100"><td className="px-3 py-2">{item.client_name || "-"}</td><td className="px-3 py-2 font-semibold text-slate-800">{item.title}</td><td className="px-3 py-2">{labelize(item.frequency)}</td><td className="px-3 py-2">{labelize(item.completion_rule)}</td><td className="px-3 py-2">{formatDate(item.effective_from)}</td><td className="px-3 py-2"><TeamStatusChip value={item.status} /></td><td className="px-3 py-2 text-right"><EdoxActionMenu actions={[{ key: "edit", label: "Edit Item", icon: <Pencil className="h-4 w-4" />, onClick: () => openItemModal(item) }, { key: "delete", label: "Delete Item", icon: <Trash2 className="h-4 w-4" />, variant: "danger", onClick: () => setConfirmAction({ type: "deleteItem", id: item.id, title: item.title }) }]} /></td></tr>)}</tbody>
              </table>
            </div>
          ) : <TeamEmptyState message="No checklist items configured for the selected client." />}
        </TeamPanel>
      ) : null}

      {!loading && tab === "assignments" ? (
        <TeamPanel title="Assignments" description="Assign primary and secondary users with effective date windows.">
          <div className="grid gap-3 md:grid-cols-5">
            <Field label="Checklist Item"><select value={assignmentForm.item_id} onChange={(event) => setAssignmentForm((current) => ({ ...current, item_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">Select</option>{items.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></Field>
            <Field label="User"><select value={assignmentForm.user_id} onChange={(event) => setAssignmentForm((current) => ({ ...current, user_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">Select</option>{users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}</select></Field>
            <Field label="Role"><select value={assignmentForm.assignment_role} onChange={(event) => setAssignmentForm((current) => ({ ...current, assignment_role: event.target.value }))} className={teamInputClass}><option value="primary">Primary</option><option value="secondary">Secondary</option></select></Field>
            <Field label="Assigned From"><input type="date" value={assignmentForm.assigned_from} onChange={(event) => setAssignmentForm((current) => ({ ...current, assigned_from: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Assigned To"><input type="date" value={assignmentForm.assigned_to} onChange={(event) => setAssignmentForm((current) => ({ ...current, assigned_to: event.target.value }))} className={teamInputClass} /></Field>
          </div>
          <button onClick={saveAssignment} disabled={saving} className={`${teamPrimaryButtonClass} mt-3`}>Add Assignment</button>
          <div className="mt-5 grid gap-3 md:grid-cols-2">
            {items.flatMap((item) => (item.assignments || []).map((assignment) => (
              <div key={assignment.id} className="rounded-xl border border-slate-200 p-3">
                <p className="font-semibold text-slate-800">{item.title}</p>
                <p className="text-sm text-slate-500">{assignment.user_name || `User ${assignment.user_id}`} · {labelize(assignment.assignment_role)}</p>
                <button onClick={() => setConfirmAction({ type: "deleteAssignment", id: assignment.id, title: `${item.title} - ${assignment.user_name || `User ${assignment.user_id}`}` })} className={`${teamSecondaryButtonClass} mt-2`}><Trash2 className="mr-2 h-4 w-4" />Remove</button>
              </div>
            )))}
          </div>
        </TeamPanel>
      ) : null}

      {!loading && tab === "holidays" ? (
        <TeamPanel title="Holidays">
          <div className="grid gap-3 md:grid-cols-5">
            <Field label="Holiday Date"><input type="date" value={holidayForm.holiday_date} onChange={(event) => setHolidayForm((current) => ({ ...current, holiday_date: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Holiday Name"><input value={holidayForm.holiday_name} onChange={(event) => setHolidayForm((current) => ({ ...current, holiday_name: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Description"><input value={holidayForm.description} onChange={(event) => setHolidayForm((current) => ({ ...current, description: event.target.value }))} className={teamInputClass} /></Field>
            <label className="mt-7 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={holidayForm.is_weekend_exemption} onChange={(event) => setHolidayForm((current) => ({ ...current, is_weekend_exemption: event.target.checked }))} />Weekend exemption</label>
            <button onClick={() => void runChecklistAction(async () => { if (!selectedClient) throw new Error("Select a client before adding holidays."); await createTeamChecklistHoliday({ client_id: selectedClient, ...holidayForm }); setHolidayForm({ holiday_date: localDateKey(), holiday_name: "", description: "", is_weekend_exemption: false }); }, "Holiday added.", "Could not add holiday.")} className={`${teamPrimaryButtonClass} mt-6`}>Add Holiday</button>
          </div>
          <div className="mt-5 grid gap-3 md:grid-cols-3">{holidays.map((holiday) => <div key={holiday.id} className="rounded-xl border border-slate-200 p-3"><p className="font-semibold text-slate-800">{holiday.holiday_name}</p><p className="text-sm text-slate-500">{formatDate(holiday.holiday_date)}</p>{holiday.is_weekend_exemption ? <TeamBadge label="Weekend Exemption" tone="amber" /> : null}<button onClick={() => setConfirmAction({ type: "deleteHoliday", id: holiday.id, title: holiday.holiday_name })} className={`${teamSecondaryButtonClass} mt-3`}>Delete</button></div>)}</div>
        </TeamPanel>
      ) : null}

      {!loading && tab === "categories" ? (
        <TeamPanel title="Categories">
          <div className="grid gap-3 md:grid-cols-5">
            <Field label="Category Name"><input value={categoryForm.name} onChange={(event) => setCategoryForm((current) => ({ ...current, name: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Color"><input type="color" value={categoryForm.color} onChange={(event) => setCategoryForm((current) => ({ ...current, color: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Icon"><input value={categoryForm.icon} onChange={(event) => setCategoryForm((current) => ({ ...current, icon: event.target.value }))} className={teamInputClass} /></Field>
            <Field label="Display Order"><input type="number" value={categoryForm.display_order} onChange={(event) => setCategoryForm((current) => ({ ...current, display_order: event.target.value }))} className={teamInputClass} /></Field>
            <button onClick={() => void runChecklistAction(async () => { await createTeamChecklistCategory({ ...categoryForm, display_order: categoryForm.display_order ? Number(categoryForm.display_order) : null }); setCategoryForm({ name: "", color: "#2563eb", icon: "ListChecks", display_order: "", status: "active" }); }, "Category added.", "Could not add category.")} className={`${teamPrimaryButtonClass} mt-6`}>Add Category</button>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">{categories.map((category) => <span key={category.name} className="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold text-white" style={{ backgroundColor: category.color || "#64748b" }}>{category.name}</span>)}</div>
        </TeamPanel>
      ) : null}

      {!loading && tab === "reports" ? (
        <div className="space-y-5">
          <TeamStatGrid>
            <TeamStatCard label="Total" value={formatNumber(summary?.total || 0)} helper="Generated occurrences" />
            <TeamStatCard label="Confirmed" value={formatNumber((summary?.confirmed || 0) + (summary?.late_confirmed || 0))} helper={`${summary?.completion_percentage || 0}% completion`} />
            <TeamStatCard label="Missed / Pending" value={`${summary?.missed || 0} / ${summary?.pending || 0}`} helper={`Exempt: ${summary?.exempt || 0}`} />
          </TeamStatGrid>
          <TeamPanel title="Reports" actions={<><ExportButtons onExportCsv={() => downloadTeamChecklistExport("csv", reportFilters)} onExportExcel={exportChecklistExcel} disabled={!detailRows.length} /><button onClick={() => downloadTeamChecklistExport("pdf", reportFilters)} className={teamSecondaryButtonClass}><Download className="mr-2 h-4 w-4" />PDF</button></>}>
            <div className="grid gap-5 lg:grid-cols-3">
              <div><h3 className="mb-2 text-sm font-semibold text-slate-800">Detailed Log</h3><div className="space-y-2">{detailRows.slice(0, 8).map(renderOccurrenceCard)}</div></div>
              <div><h3 className="mb-2 text-sm font-semibold text-slate-800">Item Performance</h3><div className="space-y-2">{itemPerformance.map((row) => <div key={String(row.checklist_item_id)} className="rounded-xl border border-slate-200 p-3 text-sm"><p className="font-semibold">{String(row.title || "-")}</p><p className="text-slate-500">Total {String(row.total || 0)} · {String(row.completion_percentage || 0)}%</p></div>)}</div></div>
              <div><h3 className="mb-2 text-sm font-semibold text-slate-800">User Performance</h3><div className="space-y-2">{userPerformance.map((row) => <div key={String(row.user_id)} className="rounded-xl border border-slate-200 p-3 text-sm"><p className="font-semibold">{String(row.user_name || `User ${row.user_id}`)}</p><p className="text-slate-500">Confirmed {String(row.confirmed_count || 0)}</p></div>)}</div></div>
            </div>
          </TeamPanel>
        </div>
      ) : null}

      {!loading && tab === "settings" && settings ? (
        <TeamPanel title="Checklist Settings">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Daily reminder time"><input value={settings.daily_reminder_time} onChange={(event) => setSettings({ ...settings, daily_reminder_time: event.target.value })} className={teamInputClass} /></Field>
            <Field label="Weekly reminder day"><input value={settings.weekly_reminder_day} onChange={(event) => setSettings({ ...settings, weekly_reminder_day: event.target.value })} className={teamInputClass} /></Field>
            <Field label="Monthly reminder day"><input type="number" value={settings.monthly_reminder_day} onChange={(event) => setSettings({ ...settings, monthly_reminder_day: Number(event.target.value) })} className={teamInputClass} /></Field>
            <Field label="Default completion rule"><select value={settings.default_completion_rule} onChange={(event) => setSettings({ ...settings, default_completion_rule: event.target.value })} className={teamInputClass}>{COMPLETION_RULE_OPTIONS.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
            {["auto_mark_missed", "allow_late_confirmation", "include_secondary_assignments", "show_holidays"].map((key) => <label key={key} className="mt-7 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={Boolean(settings[key as keyof TeamChecklistSettings])} onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })} />{labelize(key)}</label>)}
          </div>
          <button onClick={() => void runChecklistAction(() => updateTeamChecklistSettings(settings), "Checklist settings saved.", "Could not save checklist settings.")} className={`${teamPrimaryButtonClass} mt-4`}>Save Settings</button>
        </TeamPanel>
      ) : null}

      <TeamFormModal open={itemModalOpen} title={itemForm.id ? "Edit Checklist Item" : "Add Checklist Item"} description="Client, title, frequency, and Effective From are required." onClose={() => setItemModalOpen(false)} footer={<div className="flex justify-end gap-2"><button onClick={() => setItemModalOpen(false)} className={teamSecondaryButtonClass}>Cancel</button><button onClick={saveItem} disabled={saving} className={teamPrimaryButtonClass}>{saving ? "Saving..." : "Save Item"}</button></div>}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Client *"><select value={itemForm.client_id} onChange={(event) => setItemForm((current) => ({ ...current, client_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}><option value="">Select client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}</select></Field>
          <Field label="Title *"><input value={itemForm.title} onChange={(event) => setItemForm((current) => ({ ...current, title: event.target.value }))} className={teamInputClass} /></Field>
          <Field label="Category"><input value={itemForm.category} onChange={(event) => setItemForm((current) => ({ ...current, category: event.target.value }))} className={teamInputClass} /></Field>
          <Field label="Frequency"><select value={itemForm.frequency} onChange={(event) => setItemForm((current) => ({ ...current, frequency: event.target.value }))} className={teamInputClass}>{FREQUENCY_OPTIONS.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
          <Field label="Effective From *"><input type="date" value={itemForm.effective_from} onChange={(event) => setItemForm((current) => ({ ...current, effective_from: event.target.value }))} className={teamInputClass} /></Field>
          <Field label="Effective To"><input type="date" value={itemForm.effective_to} onChange={(event) => setItemForm((current) => ({ ...current, effective_to: event.target.value }))} className={teamInputClass} /></Field>
          <Field label="Completion Rule"><select value={itemForm.completion_rule} onChange={(event) => setItemForm((current) => ({ ...current, completion_rule: event.target.value }))} className={teamInputClass}>{COMPLETION_RULE_OPTIONS.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select></Field>
          <Field label="Status"><select value={itemForm.status} onChange={(event) => setItemForm((current) => ({ ...current, status: event.target.value }))} className={teamInputClass}><option value="active">Active</option><option value="inactive">Inactive</option></select></Field>
          <Field label="Weekly schedule options"><input value={itemForm.weekly_days} onChange={(event) => setItemForm((current) => ({ ...current, weekly_days: event.target.value }))} className={teamInputClass} placeholder="monday, friday" /></Field>
          <Field label="Monthly schedule options"><input value={itemForm.monthly_days} onChange={(event) => setItemForm((current) => ({ ...current, monthly_days: event.target.value }))} className={teamInputClass} placeholder="1, 15, 30" /></Field>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={itemForm.remarks_required} onChange={(event) => setItemForm((current) => ({ ...current, remarks_required: event.target.checked }))} />Remarks required</label>
          <Field label="Description"><textarea value={itemForm.description} onChange={(event) => setItemForm((current) => ({ ...current, description: event.target.value }))} className={teamTextareaClass} /></Field>
          <div className="md:col-span-2"><Field label="Custom fields JSON"><textarea value={itemForm.custom_fields} onChange={(event) => setItemForm((current) => ({ ...current, custom_fields: event.target.value }))} className={teamTextareaClass} /></Field></div>
        </div>
      </TeamFormModal>

      <TeamFormModal open={Boolean(confirmRow || lateRow)} title={lateRow ? "Late Confirmation" : "Confirm Checklist"} description={lateRow ? "Reason is mandatory for late confirmation." : "Provide remarks and any configured custom fields."} onClose={() => { setConfirmRow(null); setLateRow(null); }} footer={<div className="flex justify-end gap-2"><button onClick={() => { setConfirmRow(null); setLateRow(null); }} className={teamSecondaryButtonClass}>Cancel</button><button onClick={() => submitConfirmation(Boolean(lateRow))} disabled={saving} className={teamPrimaryButtonClass}>{saving ? "Saving..." : lateRow ? "Late Confirm" : "Confirm"}</button></div>}>
        <div className="space-y-3">
          <p className="text-sm font-semibold text-slate-800">{(confirmRow || lateRow)?.item_title}</p>
          {lateRow ? <Field label="Reason *"><textarea value={lateReason} onChange={(event) => setLateReason(event.target.value)} className={teamTextareaClass} /></Field> : null}
          <Field label={`Remarks${(confirmRow || lateRow)?.remarks_required ? " *" : ""}`}><textarea value={remarks} onChange={(event) => setRemarks(event.target.value)} className={teamTextareaClass} /></Field>
          {renderCustomFields(confirmRow || lateRow)}
        </div>
      </TeamFormModal>
      <TeamConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "deleteItem" ? "Delete Checklist Item" : confirmAction?.type === "deleteAssignment" ? "Remove Assignment" : "Delete Holiday"}
        message={
          confirmAction?.type === "deleteItem"
            ? `Delete "${confirmAction.title}"? Existing history remains available through reports.`
            : confirmAction?.type === "deleteAssignment"
              ? `Remove assignment "${confirmAction.title}"?`
              : `Delete holiday "${confirmAction?.title || "this holiday"}"?`
        }
        confirmLabel={confirmAction?.type === "deleteAssignment" ? "Remove" : "Delete"}
        destructive
        busy={saving}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void runConfirmedAction()}
      />
    </div>
  );
}
