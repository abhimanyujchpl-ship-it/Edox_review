import { useEffect, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  fetchPayrollNotifications,
  parsePayrollOutputError,
  savePayrollNotification,
  updatePayrollNotificationStatus,
  type PayrollNotificationRecord,
} from "../../api/payrollOutputApi";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollSelect } from "../PayrollSelect";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";

const audiences = ["All employees", "Department", "Location", "Selected employees", "Payroll admins"];
const types = ["Payroll reminder", "Payslip notification", "Attendance reminder", "TDS proof reminder", "Reimbursement update", "General announcement"];
const statuses = ["draft", "scheduled", "sent", "cancelled"];

function currentDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function maxTodayDateTime(): string {
  return `${currentDate()}T23:59`;
}

function clampFutureDateTime(value: string): string {
  if (!value) return value;
  return value.slice(0, 10) > currentDate() ? maxTodayDateTime() : value;
}

function initialValues() {
  return {
    audience: "All employees",
    notification_type: "General announcement",
    title: "",
    message: "",
    scheduled_at: "",
    status: "draft",
    audience_detail: "",
  };
}

function formatStatus(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export default function PayrollNotificationsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const readOnly = isLicenseReadOnly(user);
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const [records, setRecords] = useState<PayrollNotificationRecord[]>([]);
  const [values, setValues] = useState(initialValues());
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const tablePagination = usePayrollPagination(records);

  async function load(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      setRecords(await fetchPayrollNotifications(entityId));
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to load notifications.");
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

  async function submit() {
    if (!selectedEntityId) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot create notifications.");
      return;
    }
    const errors: Record<string, string> = {};
    if (!values.title.trim()) errors.title = "Message title is required.";
    if (!values.message.trim()) errors.message = "Message body is required.";
    if (values.scheduled_at && values.scheduled_at.slice(0, 10) > currentDate()) errors.scheduled_at = "Future dates are not allowed.";
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }
    setSaving(true);
    try {
      const response = await savePayrollNotification(selectedEntityId, values);
      setValues(initialValues());
      setFieldErrors({});
      await load(selectedEntityId);
      toast.success(response.message || "Notification saved successfully.");
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to save notification.");
      setFieldErrors(parsed.fieldErrors);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(record: PayrollNotificationRecord, status: string) {
    if (!selectedEntityId || readOnly) return;
    setSaving(true);
    try {
      const response = await updatePayrollNotificationStatus(selectedEntityId, record.id, status);
      await load(selectedEntityId);
      toast.success(response.message || "Notification status updated successfully.");
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to update notification status.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Broadcast</p>
        <h1 className="payroll-hero-title">Notification</h1>
        <p className="mt-1 text-sm text-slate-600">Create payroll-related notification records. Email/SMS/push integration is intentionally not faked.</p>
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span className="font-medium text-slate-900">Selected Entity:</span> {selectedEntityName || "Please select an entity"}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900">Please select an entity to manage notifications.</section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading notifications...</section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{loadError}</section>
      ) : (
        <>
          {!readOnly ? (
            <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Audience</span>
                  <PayrollSelect
                    value={values.audience}
                    onChange={(nextValue) => setValues({ ...values, audience: nextValue })}
                    options={audiences.map((item) => ({ value: item, label: item }))}
                    placeholder="Select audience"
                  />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Notification Type</span>
                  <PayrollSelect
                    value={values.notification_type}
                    onChange={(nextValue) => setValues({ ...values, notification_type: nextValue })}
                    options={types.map((item) => ({ value: item, label: item }))}
                    placeholder="Select notification type"
                  />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Message Title *</span>
                  <input value={values.title} onChange={(event) => setValues({ ...values, title: event.target.value })} className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                  {fieldErrors.title ? <p className="mt-1 text-[11px] text-red-600">{fieldErrors.title}</p> : null}
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Schedule Date/Time</span>
                  <input type="datetime-local" value={values.scheduled_at} max={maxTodayDateTime()} onChange={(event) => setValues({ ...values, scheduled_at: clampFutureDateTime(event.target.value) })} className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                  {fieldErrors.scheduled_at ? <p className="mt-1 text-[11px] text-red-600">{fieldErrors.scheduled_at}</p> : null}
                </label>
                <label className="sm:col-span-2 xl:col-span-2">
                  <span className="text-[11px] font-medium text-slate-600">Message Body *</span>
                  <textarea value={values.message} onChange={(event) => setValues({ ...values, message: event.target.value })} rows={2} className="mt-1 min-h-[64px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                  {fieldErrors.message ? <p className="mt-1 text-[11px] text-red-600">{fieldErrors.message}</p> : null}
                </label>
              </div>
              <div className="mt-3 flex justify-end">
                <button type="button" disabled={saving} onClick={() => void submit()} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">Save Notification</button>
              </div>
            </section>
          ) : null}

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="payroll-table-scroll overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left">
                <thead className="bg-slate-50">
                  <tr>{["Title", "Audience", "Type", "Schedule", "Status", "Actions"].map((header) => <th key={header} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{header}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tablePagination.pageRows.map((record) => (
                    <tr key={record.id}>
                      <td className="px-4 py-3 text-xs text-slate-700"><p className="font-medium text-slate-900">{record.title}</p><p className="text-[11px] text-slate-500">{record.message}</p></td>
                      <td className="px-4 py-3 text-xs text-slate-700">{record.audience || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{record.notification_type || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{record.scheduled_at || "-"}</td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-700">{formatStatus(record.status)}</td>
                      <td className="px-4 py-3">
                        {!readOnly ? (
                          <div className="flex flex-wrap gap-1.5">
                            {statuses.map((status) => <button key={status} type="button" disabled={saving || record.status === status} onClick={() => void updateStatus(record, status)} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">{formatStatus(status)}</button>)}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {!records.length ? <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">No notification records yet.</td></tr> : null}
                </tbody>
              </table>
            </div>
            <PayrollTablePagination pagination={tablePagination} />
          </section>
        </>
      )}
    </div>
  );
}
