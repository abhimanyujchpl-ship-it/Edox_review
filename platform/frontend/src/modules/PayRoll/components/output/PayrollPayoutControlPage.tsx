import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  approvePayout,
  createPayoutFromSalaryAdvice,
  fetchPayouts,
  holdPayoutLine,
  parsePayrollOutputError,
  recordPayoutPayment,
  releasePayoutHold,
  type PayrollPayoutBatch,
} from "../../api/payrollOutputApi";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollSelect } from "../PayrollSelect";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function today(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function clampFutureDate(value: string): string {
  return value && value > today() ? today() : value;
}

function formatStatus(status: string): string {
  return status.split("_").map((item) => item.charAt(0).toUpperCase() + item.slice(1)).join(" ");
}

function statusClasses(status: string): string {
  if (status === "paid") return "bg-emerald-50 text-emerald-700";
  if (status === "approved") return "bg-sky-50 text-sky-700";
  if (status === "held") return "bg-amber-50 text-amber-700";
  if (["failed", "cancelled"].includes(status)) return "bg-red-50 text-red-700";
  return "bg-slate-100 text-slate-700";
}

function exportBankAdvice(batch: PayrollPayoutBatch) {
  const headers = ["employee_code", "employee_name", "department", "designation", "net_payable", "payment_mode", "status"];
  const rows = batch.lines.map((line) => [
    line.employee_code || "",
    line.employee_name || "",
    line.department || "",
    line.designation || "",
    line.net_payable,
    line.payment_mode || "",
    line.status,
  ]);
  const csv = [headers, ...rows].map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bank-advice-${batch.payroll_month}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export default function PayrollPayoutControlPage() {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);

  const [payrollMonth, setPayrollMonth] = useState(currentMonth());
  const [batch, setBatch] = useState<PayrollPayoutBatch | null>(null);
  const [batches, setBatches] = useState<PayrollPayoutBatch[]>([]);
  const [paymentMode, setPaymentMode] = useState("bank_transfer");
  const [paymentDate, setPaymentDate] = useState(today());
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentRemarks, setPaymentRemarks] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  async function load(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      const data = await fetchPayouts(entityId, payrollMonth);
      setBatches(data.batches || []);
      setBatch(data.active_batch || null);
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to load payout control.");
      setLoadError(parsed.message);
      setBatches([]);
      setBatch(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setBatch(null);
      setBatches([]);
      setLoadError("");
      return;
    }
    void load(selectedEntityId);
  }, [selectedEntityId, payrollMonth]);

  const summary = useMemo(() => {
    const lines = batch?.lines || [];
    return {
      draft: lines.filter((line) => line.status === "draft").length,
      approved: lines.filter((line) => line.status === "approved").length,
      held: lines.filter((line) => line.status === "held").length,
      paid: lines.filter((line) => line.status === "paid").length,
      failed: lines.filter((line) => line.status === "failed").length,
      netPayable: lines.reduce((sum, line) => sum + Number(line.net_payable || 0), 0),
    };
  }, [batch]);
  const payoutLinePagination = usePayrollPagination(batch?.lines || []);

  async function runAction(action: () => Promise<{ data: PayrollPayoutBatch; message?: string }>, fallback: string) {
    if (!selectedEntityId) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot update payout controls.");
      return;
    }
    setSaving(true);
    try {
      const response = await action();
      setBatch(response.data);
      await load(selectedEntityId);
      toast.success(response.message || fallback);
    } catch (error) {
      const parsed = parsePayrollOutputError(error, fallback);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Payouts</p>
            <h1 className="payroll-hero-title">Payouts</h1>
            <p className="mt-1 text-sm text-slate-600">Final salary payout control, approval, hold, and payment status management.</p>
          </div>
          <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${statusClasses(batch?.status || "draft")}`}>
            {formatStatus(batch?.status || "draft")}
          </span>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-medium text-slate-900">Selected Entity:</span> {selectedEntityName || "Please select an entity"}
          </div>
          <input type="month" value={payrollMonth} onChange={(event) => setPayrollMonth(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900">Please select an entity to manage payout status.</section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading payout data...</section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{loadError}</section>
      ) : (
        <>
          <section className="grid gap-3 lg:grid-cols-6">
            {[
              ["Batches", batches.length],
              ["Employees", batch?.lines.length || 0],
              ["Approved", summary.approved],
              ["Paid", summary.paid],
              ["Held", summary.held],
              ["Net Payable", summary.netPayable.toFixed(2)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
              </div>
            ))}
          </section>

          <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Payout Controls</p>
                <p className="mt-1 text-xs text-slate-500">Create from locked salary advice, approve, hold/release, and record payment status. No real bank transfer is triggered.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!readOnly ? (
                  <>
                    <button type="button" disabled={saving} onClick={() => void runAction(() => createPayoutFromSalaryAdvice(selectedEntityId, payrollMonth), "Payout created successfully.")} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                      Create From Salary Advice
                    </button>
                    <button type="button" disabled={saving || !batch} onClick={() => batch && void runAction(() => approvePayout(selectedEntityId, batch.id), "Payout approved successfully.")} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      Approve Payout
                    </button>
                  </>
                ) : null}
                <button type="button" disabled={!batch} onClick={() => batch && exportBankAdvice(batch)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  Export Bank Advice
                </button>
              </div>
            </div>
          </section>

          {batch ? (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="grid gap-3 lg:grid-cols-5">
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Payment Mode</span>
                    <PayrollSelect
                      value={paymentMode}
                      onChange={setPaymentMode}
                      options={[
                        { value: "bank_transfer", label: "Bank Transfer" },
                        { value: "cash", label: "Cash" },
                        { value: "cheque", label: "Cheque" },
                        { value: "upi", label: "UPI" },
                        { value: "other", label: "Other" },
                      ]}
                      placeholder="Select payment mode"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Payment Date</span>
                    <input type="date" value={paymentDate} max={today()} onChange={(event) => setPaymentDate(clampFutureDate(event.target.value))} className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Reference</span>
                    <input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Remarks</span>
                    <input value={paymentRemarks} onChange={(event) => setPaymentRemarks(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
                  </label>
                  {!readOnly ? (
                    <button
                      type="button"
                      disabled={saving || !batch}
                      onClick={() => void runAction(() => recordPayoutPayment(selectedEntityId, batch.id, { payment_mode: paymentMode, payment_date: paymentDate, payment_reference: paymentReference, payment_remarks: paymentRemarks }), "Payment recorded successfully.")}
                      className="mt-5 h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      Bulk Mark Paid
                    </button>
                  ) : null}
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="payroll-table-scroll overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-100 text-left">
                    <thead className="bg-slate-50">
                      <tr>
                        {["Employee", "Department", "Designation", "Net Payable", "Payment", "Status", "Actions"].map((header) => (
                          <th key={header} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{header}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {payoutLinePagination.pageRows.map((line) => (
                        <tr key={line.id}>
                          <td className="px-4 py-3 text-xs text-slate-700">
                            <p className="font-medium text-slate-900">{line.employee_name || "-"}</p>
                            <p className="text-[11px] text-slate-500">{line.employee_code || "-"}</p>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700">{line.department || "-"}</td>
                          <td className="px-4 py-3 text-xs text-slate-700">{line.designation || "-"}</td>
                          <td className="px-4 py-3 text-xs font-semibold text-slate-900">{Number(line.net_payable || 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-xs text-slate-700">{line.payment_date || "-"} {line.payment_mode ? `/${line.payment_mode}` : ""}</td>
                          <td className="px-4 py-3">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusClasses(line.status)}`}>{formatStatus(line.status)}</span>
                          </td>
                          <td className="px-4 py-3">
                            {!readOnly ? (
                              <div className="flex flex-wrap gap-1.5">
                                <button type="button" disabled={saving || line.status === "held" || line.status === "paid"} onClick={() => void runAction(() => holdPayoutLine(selectedEntityId, batch.id, line.id, paymentRemarks), "Salary held successfully.")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Hold</button>
                                <button type="button" disabled={saving || line.status !== "held"} onClick={() => void runAction(() => releasePayoutHold(selectedEntityId, batch.id, line.id), "Salary hold released successfully.")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Release</button>
                                <button type="button" disabled={saving || line.status === "paid" || line.status === "held"} onClick={() => void runAction(() => recordPayoutPayment(selectedEntityId, batch.id, { payment_mode: paymentMode, payment_date: paymentDate, payment_reference: paymentReference, payment_remarks: paymentRemarks, line_ids: [line.id] }), "Payment recorded successfully.")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Paid</button>
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PayrollTablePagination pagination={payoutLinePagination} />
              </section>
            </>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">No payout batch exists for this month.</p>
              <p className="mt-2 text-xs text-slate-500">Lock draft salary advice for review first, then create a payout batch.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
