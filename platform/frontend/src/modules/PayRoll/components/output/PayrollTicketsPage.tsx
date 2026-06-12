import { useEffect, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  addPayrollTicketComment,
  fetchPayrollTickets,
  parsePayrollOutputError,
  savePayrollTicket,
  type PayrollTicketRecord,
} from "../../api/payrollOutputApi";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollSelect } from "../PayrollSelect";

const categories = ["Salary mismatch", "Attendance issue", "Leave balance issue", "Payslip issue", "Reimbursement issue", "TDS issue", "Bank details issue", "Other"];
const priorities = ["low", "medium", "high", "critical"];
const statuses = ["open", "in_progress", "resolved", "closed"];

function initialValues() {
  return {
    employee_code: "",
    employee_name: "",
    category: "Other",
    priority: "medium",
    description: "",
    attachment_placeholder: "",
    assigned_to: "",
    status: "open",
  };
}

function label(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export default function PayrollTicketsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const readOnly = isLicenseReadOnly(user);
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const [records, setRecords] = useState<PayrollTicketRecord[]>([]);
  const [values, setValues] = useState(initialValues());
  const [recordId, setRecordId] = useState<number | null>(null);
  const [commentText, setCommentText] = useState<Record<number, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  async function load(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      setRecords(await fetchPayrollTickets(entityId));
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to load payroll tickets.");
      setLoadError(parsed.message);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setRecords([]);
      setLoadError("");
      return;
    }
    void load(selectedEntityId);
  }, [selectedEntityId]);

  function edit(record: PayrollTicketRecord) {
    setRecordId(record.id);
    setValues({
      employee_code: record.employee_code || "",
      employee_name: record.employee_name || "",
      category: record.category,
      priority: record.priority,
      description: record.description,
      attachment_placeholder: String(record.payload?.attachment_placeholder || ""),
      assigned_to: record.assigned_to || "",
      status: record.status,
    });
  }

  async function submit() {
    if (!selectedEntityId) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save tickets.");
      return;
    }
    const errors: Record<string, string> = {};
    if (!values.category.trim()) errors.category = "Category is required.";
    if (!values.description.trim()) errors.description = "Description is required.";
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }
    setSaving(true);
    try {
      const response = await savePayrollTicket(selectedEntityId, values, recordId);
      setValues(initialValues());
      setRecordId(null);
      setFieldErrors({});
      await load(selectedEntityId);
      toast.success(response.message || "Ticket saved successfully.");
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to save ticket.");
      setFieldErrors(parsed.fieldErrors);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function addComment(ticketId: number) {
    if (!selectedEntityId || readOnly) return;
    const text = (commentText[ticketId] || "").trim();
    if (!text) {
      toast.error("Comment is required.");
      return;
    }
    setSaving(true);
    try {
      const response = await addPayrollTicketComment(selectedEntityId, ticketId, text);
      setCommentText((previous) => ({ ...previous, [ticketId]: "" }));
      await load(selectedEntityId);
      toast.success(response.message || "Comment added successfully.");
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to add comment.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Help & Support</p>
        <h1 className="payroll-hero-title">Tickets</h1>
        <p className="mt-1 text-sm text-slate-600">Payroll issue ticketing with comments and activity tracking.</p>
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span className="font-medium text-slate-900">Selected Entity:</span> {selectedEntityName || "Please select an entity"}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900">Please select an entity to manage tickets.</section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading tickets...</section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{loadError}</section>
      ) : (
        <>
          {!readOnly ? (
            <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <input value={values.employee_code} onChange={(event) => setValues({ ...values, employee_code: event.target.value })} placeholder="Employee code" className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                <input value={values.employee_name} onChange={(event) => setValues({ ...values, employee_name: event.target.value })} placeholder="Employee name" className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                <PayrollSelect
                  value={values.category}
                  onChange={(nextValue) => setValues({ ...values, category: nextValue })}
                  options={categories.map((item) => ({ value: item, label: item }))}
                  placeholder="Select category"
                />
                <PayrollSelect
                  value={values.priority}
                  onChange={(nextValue) => setValues({ ...values, priority: nextValue })}
                  options={priorities.map((item) => ({ value: item, label: label(item) }))}
                  placeholder="Select priority"
                />
                <input value={values.assigned_to} onChange={(event) => setValues({ ...values, assigned_to: event.target.value })} placeholder="Assigned to" className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                <PayrollSelect
                  value={values.status}
                  onChange={(nextValue) => setValues({ ...values, status: nextValue })}
                  options={statuses.map((item) => ({ value: item, label: label(item) }))}
                  placeholder="Select status"
                />
                <textarea value={values.description} onChange={(event) => setValues({ ...values, description: event.target.value })} placeholder="Description" rows={2} className="min-h-[64px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 sm:col-span-2 xl:col-span-2" />
              </div>
              {fieldErrors.description ? <p className="mt-2 text-[11px] text-red-600">{fieldErrors.description}</p> : null}
              <div className="mt-4 flex justify-end gap-2">
                {recordId ? <button type="button" onClick={() => { setRecordId(null); setValues(initialValues()); }} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">Cancel Edit</button> : null}
                <button type="button" disabled={saving} onClick={() => void submit()} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">{recordId ? "Update Ticket" : "Create Ticket"}</button>
              </div>
            </section>
          ) : null}

          <section className="grid gap-3">
            {records.length ? records.map((record) => (
              <div key={record.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{record.category}</p>
                    <p className="mt-1 text-xs text-slate-600">{record.description}</p>
                    <p className="mt-2 text-[11px] text-slate-500">{record.employee_name || "No employee"} / Priority: {label(record.priority)} / Assigned: {record.assigned_to || "-"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">{label(record.status)}</span>
                    {!readOnly ? <button type="button" onClick={() => edit(record)} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50">Edit</button> : null}
                  </div>
                </div>
                <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Comments / Activity Log</p>
                  <div className="mt-2 space-y-1">
                    {record.comments?.length ? record.comments.map((comment) => <p key={comment.id} className="text-xs text-slate-700">{comment.comment_text}</p>) : <p className="text-xs text-slate-500">No comments yet.</p>}
                  </div>
                  {!readOnly ? (
                    <div className="mt-3 flex gap-2">
                      <input value={commentText[record.id] || ""} onChange={(event) => setCommentText({ ...commentText, [record.id]: event.target.value })} placeholder="Add comment" className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                      <button type="button" disabled={saving} onClick={() => void addComment(record.id)} className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">Add</button>
                    </div>
                  ) : null}
                </div>
              </div>
            )) : <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">No tickets yet.</section>}
          </section>
        </>
      )}
    </div>
  );
}
