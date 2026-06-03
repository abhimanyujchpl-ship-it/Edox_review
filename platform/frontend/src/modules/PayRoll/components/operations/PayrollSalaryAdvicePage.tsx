import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  fetchSalaryAdvice,
  generateDraftSalaryAdvice,
  lockDraftSalaryAdvice,
  parsePayrollOperationError,
  saveDraftSalaryAdvice,
} from "../../api/payrollOperationsApi";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";
import type { PayrollSalaryAdviceBatch, PayrollSalaryAdviceLine } from "../../types/payrollOperations";

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatStatus(value: string): string {
  return value
    .split("_")
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ");
}

function statusClasses(status: string): string {
  if (status === "locked_for_review") return "border-slate-200 bg-slate-100 text-slate-700";
  if (status === "draft") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

function formatLastUpdated(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `Last updated ${date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
}

function parseNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function exportLinesToCsv(batch: PayrollSalaryAdviceBatch) {
  const headers = [
    "employee_code",
    "employee_name",
    "department",
    "designation",
    "pay_days",
    "lop_days",
    "earnings_placeholder",
    "deductions_placeholder",
    "reimbursements",
    "loan_advance_recovery_placeholder",
    "draft_net_payable_placeholder",
    "status",
  ];
  const rows = batch.lines.map((line) => [
    line.employee_code || "",
    line.employee_name || "",
    line.department || "",
    line.designation || "",
    line.pay_days,
    line.lop_days,
    line.earnings_placeholder,
    line.deductions_placeholder,
    line.reimbursements,
    line.loan_advance_recovery_placeholder,
    line.draft_net_payable_placeholder,
    line.status,
  ]);
  const csv = [headers, ...rows]
    .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `draft-salary-advice-${batch.payroll_month}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export default function PayrollSalaryAdvicePage() {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);

  const [payrollMonth, setPayrollMonth] = useState(currentMonth());
  const [department, setDepartment] = useState("");
  const [employeeGroup, setEmployeeGroup] = useState("");
  const [batch, setBatch] = useState<PayrollSalaryAdviceBatch | null>(null);
  const [batches, setBatches] = useState<PayrollSalaryAdviceBatch[]>([]);
  const [lines, setLines] = useState<PayrollSalaryAdviceLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  async function loadAdvice(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      const data = await fetchSalaryAdvice(entityId, payrollMonth);
      setBatches(data.batches || []);
      setBatch(data.active_batch || null);
      setLines(data.active_batch?.lines || []);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to load draft salary advice. Please try again.");
      setLoadError(parsed.message);
      setBatch(null);
      setLines([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setBatch(null);
      setBatches([]);
      setLines([]);
      setLoadError("");
      return;
    }
    void loadAdvice(selectedEntityId);
  }, [selectedEntityId, payrollMonth]);

  const totals = useMemo(() => {
    return lines.reduce(
      (acc, line) => ({
        earnings: acc.earnings + Number(line.earnings_placeholder || 0),
        deductions: acc.deductions + Number(line.deductions_placeholder || 0),
        reimbursements: acc.reimbursements + Number(line.reimbursements || 0),
        loanRecovery: acc.loanRecovery + Number(line.loan_advance_recovery_placeholder || 0),
        net: acc.net + Number(line.draft_net_payable_placeholder || 0),
      }),
      { earnings: 0, deductions: 0, reimbursements: 0, loanRecovery: 0, net: 0 },
    );
  }, [lines]);
  const linePagination = usePayrollPagination(lines);

  function updateLine(lineId: number, field: keyof PayrollSalaryAdviceLine, value: string) {
    setLines((previous) =>
      previous.map((line) => {
        if (line.id !== lineId) return line;
        const next = {
          ...line,
          [field]: parseNumber(value),
        };
        next.draft_net_payable_placeholder =
          Number(next.earnings_placeholder || 0) +
          Number(next.reimbursements || 0) -
          Number(next.deductions_placeholder || 0) -
          Number(next.loan_advance_recovery_placeholder || 0);
        return next;
      }),
    );
  }

  async function generateDraft(regenerate = false) {
    if (!selectedEntityId) {
      toast.error("Please select an entity to generate draft salary advice.");
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot generate draft salary advice.");
      return;
    }
    if (!payrollMonth) {
      toast.error("Payroll month is required.");
      return;
    }

    setSaving(true);
    try {
      const response = await generateDraftSalaryAdvice({
        entityId: selectedEntityId,
        payrollMonth,
        department,
        employeeGroup,
      });
      if (!response.data) throw new Error("Empty response from server.");
      setBatch(response.data);
      setLines(response.data.lines || []);
      await loadAdvice(selectedEntityId);
      toast.success(regenerate ? "Draft salary advice regenerated successfully." : response.message || "Draft salary advice generated successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to generate draft salary advice.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveDraft() {
    if (!selectedEntityId || !batch) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save draft salary advice.");
      return;
    }
    setSaving(true);
    try {
      const response = await saveDraftSalaryAdvice(selectedEntityId, batch.id, lines);
      if (!response.data) throw new Error("Empty response from server.");
      setBatch(response.data);
      setLines(response.data.lines || []);
      toast.success(response.message || "Draft salary advice saved successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to save draft salary advice.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function lockDraft() {
    if (!selectedEntityId || !batch) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot lock draft salary advice.");
      return;
    }
    setSaving(true);
    try {
      const response = await lockDraftSalaryAdvice(selectedEntityId, batch.id);
      if (!response.data) throw new Error("Empty response from server.");
      setBatch(response.data);
      setLines(response.data.lines || []);
      toast.success(response.message || "Draft salary advice locked for review successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to lock draft salary advice.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Attendance Operations</p>
            <h1 className="payroll-hero-title">Generate Salary Advice</h1>
            <p className="mt-1 text-sm text-slate-600">
              Generate and review draft payroll advice using employee masters, attendance, leave, vouchers, reimbursements, and loan inputs.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {batch && lines.length && !readOnly ? (
              <>
                <button type="button" disabled={saving || batch.status === "locked_for_review"} onClick={() => void saveDraft()} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  Save Draft
                </button>
                <button type="button" disabled={saving || batch.status === "locked_for_review"} onClick={() => void lockDraft()} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                  Lock Draft for Review
                </button>
              </>
            ) : null}
            <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${statusClasses(batch?.status || "draft")}`}>
              {batch ? formatStatus(batch.status) : "Draft Advice"}
            </span>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-medium text-slate-900">Selected Entity:</span>
            <span>{selectedEntityName || "Please select an entity to continue."}</span>
          </div>
          {batch?.updated_at ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              <span className="font-medium text-slate-900">Last Updated:</span>
              <span>{formatLastUpdated(batch.updated_at)}</span>
            </div>
          ) : null}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-900">Please select an entity to generate draft salary advice.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">Loading draft salary advice...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : (
        <>
          <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="grid gap-3 lg:grid-cols-5">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Payroll Month *</span>
                <input
                  type="month"
                  value={payrollMonth}
                  onChange={(event) => setPayrollMonth(event.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Department</span>
                <input
                  value={department}
                  onChange={(event) => setDepartment(event.target.value)}
                  placeholder="Optional"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Employee Group</span>
                <input
                  value={employeeGroup}
                  onChange={(event) => setEmployeeGroup(event.target.value)}
                  placeholder="Optional"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </label>
              <div className="lg:col-span-2 flex flex-wrap items-end gap-2">
                {!readOnly ? (
                  <>
                    <button type="button" disabled={saving} onClick={() => void generateDraft(false)} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                      Generate Draft
                    </button>
                    <button type="button" disabled={saving || !batch} onClick={() => void generateDraft(true)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      Regenerate
                    </button>
                  </>
                ) : null}
                <button type="button" disabled={!batch} onClick={() => batch && exportLinesToCsv(batch)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  Export Draft Excel
                </button>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              This is draft advice only. Final payout, salary paid status, payslip generation, and statutory filing are not triggered in Phase 2.
            </p>
          </section>

          <section className="grid gap-3 lg:grid-cols-5">
            {[
              ["Batches", batches.length],
              ["Employees", lines.length],
              ["Earnings", totals.earnings.toFixed(2)],
              ["Deductions", totals.deductions.toFixed(2)],
              ["Draft Net", totals.net.toFixed(2)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
              </div>
            ))}
          </section>

          {batch && lines.length ? (
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="payroll-table-scroll overflow-x-auto">
                <table className="min-w-[1200px] divide-y divide-slate-100 text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {[
                        "Employee Code",
                        "Employee Name",
                        "Department",
                        "Designation",
                        "Pay Days",
                        "LOP Days",
                        "Earnings",
                        "Deductions",
                        "Reimbursements",
                        "Loan/Advance Recovery",
                        "Draft Net Payable",
                        "Status",
                      ].map((header) => (
                        <th key={header} className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {linePagination.pageRows.map((line) => (
                      <tr key={line.id} className="align-top">
                        <td className="px-3 py-3 text-xs text-slate-700">{line.employee_code || "-"}</td>
                        <td className="px-3 py-3 text-xs font-medium text-slate-900">{line.employee_name || "-"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{line.department || "-"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{line.designation || "-"}</td>
                        {(["pay_days", "lop_days", "earnings_placeholder", "deductions_placeholder", "reimbursements", "loan_advance_recovery_placeholder", "draft_net_payable_placeholder"] as const).map((field) => (
                          <td key={field} className="px-3 py-3">
                            <input
                              type="number"
                              value={String(line[field] ?? 0)}
                              disabled={readOnly || batch.status === "locked_for_review"}
                              onChange={(event) => updateLine(line.id, field, event.target.value)}
                              className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
                            />
                          </td>
                        ))}
                        <td className="px-3 py-3">
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                            {formatStatus(line.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PayrollTablePagination pagination={linePagination} />
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">No draft salary advice is available for this entity and month.</p>
              <p className="mt-2 text-xs text-slate-500">Generate a draft to pull employee master rows and create editable placeholder advice lines.</p>
              {!readOnly ? (
                <button type="button" disabled={saving} onClick={() => void generateDraft(false)} className="mt-4 h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                  Generate Draft
                </button>
              ) : null}
            </section>
          )}
        </>
      )}
    </div>
  );
}
