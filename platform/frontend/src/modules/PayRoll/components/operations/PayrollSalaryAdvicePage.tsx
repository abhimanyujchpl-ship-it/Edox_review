import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, XCircle } from "lucide-react";
import * as XLSX from "xlsx";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { exportCsv, exportExcel, type ExportColumn } from "../../../../lib/export";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  deletePayrollProcessingRow,
  exportPayrollProcessingRows,
  fetchPayrollProcessingRow,
  fetchPayrollProcessingRows,
  generatePayrollProcessing,
  importPayrollProcessingRows,
  parsePayrollOperationError,
  savePayrollProcessingSettings,
  updatePayrollPaymentStatus,
  updatePayrollProcessingRow,
} from "../../api/payrollOperationsApi";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import type {
  PayrollLopCalculationBasis,
  PayrollMissedPunchTreatment,
  PayrollMonthlyProcessingRow,
  PayrollPaymentStatus,
  PayrollProcessingImportResult,
} from "../../types/payrollOperations";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";

const PAYMENT_STATUS_OPTIONS: Array<{ value: "" | PayrollPaymentStatus; label: string }> = [
  { value: "", label: "All Status" },
  { value: "pending", label: "Pending" },
  { value: "processed", label: "Processed" },
  { value: "failed", label: "Failed" },
  { value: "hold", label: "Hold (Manually Paused)" },
];

const ROW_PAYMENT_STATUS_OPTIONS: Array<{ value: PayrollPaymentStatus; label: string }> = PAYMENT_STATUS_OPTIONS.filter(
  (option): option is { value: PayrollPaymentStatus; label: string } => Boolean(option.value),
);

const EMPLOYEE_CATEGORY_OPTIONS = [
  { value: "", label: "All Categories" },
  { value: "staff", label: "Staff" },
  { value: "worker", label: "Worker" },
  { value: "management", label: "Management" },
  { value: "contract", label: "Contract" },
  { value: "consultant", label: "Consultant" },
];

const LOP_BASIS_OPTIONS: Array<{ value: PayrollLopCalculationBasis; label: string }> = [
  { value: "calendar_days", label: "Calendar Days" },
  { value: "working_days", label: "Working Days" },
];

const MISSED_PUNCH_TREATMENT_OPTIONS: Array<{ value: PayrollMissedPunchTreatment; label: string }> = [
  { value: "treat_as_lop", label: "Treat as LOP" },
  { value: "hold", label: "Pending / Hold Payroll" },
  { value: "present_until_approval", label: "Present Until Approval" },
];

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatMoney(value?: number | null): string {
  return Number(value || 0).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  });
}

function moneyToneClass(value?: number | null): string {
  return Number(value || 0) < 0 ? "text-red-700" : "text-emerald-700";
}

function formatNumber(value?: number | null): string {
  return Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function salaryRegisterPayableDays(row: PayrollMonthlyProcessingRow, lopBasis: PayrollLopCalculationBasis): number {
  const workedDays = Math.max(0, Number(row.working_days || 0) - Number(row.lop_days || 0));
  const weekOffDays = Number(row.week_off_days || 0);
  const payableDays = lopBasis === "calendar_days" ? workedDays + weekOffDays : workedDays;
  const calendarDays = Number(row.calendar_days || 0);
  return calendarDays > 0 ? Math.min(payableDays, calendarDays) : payableDays;
}

function formatStatus(value?: string | null): string {
  if (value === "hold") return "Hold (Manually Paused)";
  return String(value || "pending")
    .split("_")
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ");
}

function formatPayrollMonthLabel(value?: string | null): string {
  const text = String(value || "").trim();
  const match = /^(\d{4})-(\d{2})$/.exec(text);
  if (!match) return text || "-";
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return text;
  return new Date(year, month - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function formatDayCountLabel(value: number): string {
  const rounded = Number(value.toFixed(2));
  const unit = rounded > 0 && rounded <= 1 ? "Day" : "Days";
  return `${formatNumber(rounded)} ${unit}`;
}

function statusClasses(status?: string | null): string {
  if (status === "processed") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "failed") return "border-red-200 bg-red-50 text-red-700";
  if (status === "hold") return "border-slate-200 bg-slate-100 text-slate-700";
  return "border-amber-200 bg-amber-50 text-amber-700";
}

function formatLastUpdated(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `Last updated ${date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
}

function parseAmountInput(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalizeSummaryNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function summaryNumber(row: PayrollMonthlyProcessingRow, ...keys: string[]): number {
  const rowRecord = row as unknown as Record<string, unknown>;
  const payload = toRecord(row.payload);
  const nestedSummary = toRecord(payload.attendance_summary);
  for (const source of [nestedSummary, rowRecord, payload]) {
    for (const key of keys) {
      if (source[key] !== undefined && source[key] !== null && source[key] !== "") {
        return normalizeSummaryNumber(source[key]);
      }
    }
  }
  return 0;
}

function summaryBoolean(row: PayrollMonthlyProcessingRow, ...keys: string[]): boolean | null {
  const rowRecord = row as unknown as Record<string, unknown>;
  const payload = toRecord(row.payload);
  const nestedSummary = toRecord(payload.attendance_summary);
  for (const source of [nestedSummary, rowRecord, payload]) {
    for (const key of keys) {
      const value = source[key];
      if (value === undefined || value === null || value === "") continue;
      if (typeof value === "boolean") return value;
      const token = String(value).trim().toLowerCase();
      if (["true", "1", "yes", "approved", "completed"].includes(token)) return true;
      if (["false", "0", "no", "rejected", "pending", "cancelled", "canceled"].includes(token)) return false;
    }
  }
  return null;
}

function summaryMaxNumber(row: PayrollMonthlyProcessingRow, ...keys: string[]): number {
  const rowRecord = row as unknown as Record<string, unknown>;
  const payload = toRecord(row.payload);
  const nestedSummary = toRecord(payload.attendance_summary);
  const values: number[] = [];
  for (const source of [nestedSummary, rowRecord, payload]) {
    for (const key of keys) {
      if (source[key] !== undefined && source[key] !== null && source[key] !== "") {
        values.push(normalizeSummaryNumber(source[key]));
      }
    }
  }
  return values.length ? Math.max(...values) : 0;
}

function attendanceByDateItems(row: PayrollMonthlyProcessingRow): unknown[] {
  const payload = toRecord(row.payload);
  const nestedSummary = toRecord(payload.attendance_summary);
  for (const value of [nestedSummary.byDate, nestedSummary.by_date, nestedSummary.days, nestedSummary.daily_summary]) {
    if (Array.isArray(value)) return value;
  }
  return [];
}

function halfDayCountFromByDate(row: PayrollMonthlyProcessingRow): number {
  const byDate = attendanceByDateItems(row);
  return byDate.reduce<number>((total, item) => {
    const day = toRecord(item);
    const explicitCount = normalizeSummaryNumber(day.half_day_count ?? day.halfDayCount);
    if (explicitCount > 0) return total + explicitCount;
    const status = String(day.final_status ?? day.finalStatus ?? day.status ?? "").trim().toLowerCase();
    return total + (["half_day", "halfday", "half-day"].includes(status) ? 1 : 0);
  }, 0);
}

function fullPresentDaysFromByDate(row: PayrollMonthlyProcessingRow): number {
  const byDate = attendanceByDateItems(row);
  return byDate.reduce<number>((total, item) => {
    const day = toRecord(item);
    const explicitCount = normalizeSummaryNumber(day.full_present_days ?? day.fullPresentDays);
    if (explicitCount > 0) return total + explicitCount;
    const status = String(day.final_status ?? day.finalStatus ?? day.status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    return total + (status === "present" ? 1 : 0);
  }, 0);
}

function fullPresentDaysValue(row: PayrollMonthlyProcessingRow): number {
  const explicitFullPresentDays = summaryMaxNumber(row, "full_present_days", "fullPresentDays");
  if (explicitFullPresentDays > 0) return explicitFullPresentDays;
  const byDateFullPresentDays = fullPresentDaysFromByDate(row);
  if (byDateFullPresentDays > 0) return byDateFullPresentDays;
  const presentDays = summaryNumber(row, "present_days", "presentDays");
  return Number(Math.max(0, presentDays - halfDayCountValue(row) * 0.5).toFixed(2));
}

function absentDaysValue(row: PayrollMonthlyProcessingRow): number {
  const byDate = attendanceByDateItems(row);
  if (!byDate.length) return summaryNumber(row, "absent_days", "absentDays");
  return byDate.reduce<number>((total, item) => {
    const day = toRecord(item);
    const status = String(day.final_status ?? day.finalStatus ?? day.status ?? "").trim().toLowerCase();
    const absentDays = normalizeSummaryNumber(day.absent_days ?? day.absentDays);
    return total + (["absent", "full_day_absent"].includes(status) && absentDays >= 1 ? 1 : 0);
  }, 0);
}

function leaveApprovalState(count: number, approved: boolean | null): "approved" | "not_approved" | undefined {
  if (count <= 0 || approved === null) return undefined;
  return approved ? "approved" : "not_approved";
}

function lopDisplayDays(row: PayrollMonthlyProcessingRow): number {
  return Number((absentDaysValue(row) + halfDayCountValue(row) * 0.5).toFixed(2));
}

function halfDayCountValue(row: PayrollMonthlyProcessingRow): number {
  return Math.max(
    summaryMaxNumber(row, "half_day_count", "halfDays", "halfDayCount"),
    halfDayCountFromByDate(row),
  );
}

function compOffBalanceValue(row: PayrollMonthlyProcessingRow): number {
  const balance = summaryMaxNumber(row, "comp_off_balance", "compOffBalance", "comp_off", "compOff", "comp_off_days", "compOffDays");
  const claimed = summaryMaxNumber(row, "comp_off_claimed", "compOffClaimed", "comp_off_claimed_total", "compOffClaimedTotal");
  const halfDayEquivalent = Number((halfDayCountValue(row) * 0.5).toFixed(2));
  if (halfDayEquivalent > 0 && claimed <= 0 && (balance <= 0 || balance > halfDayEquivalent)) {
    return halfDayEquivalent;
  }
  return balance;
}

type AttendanceSummarySection = {
  title: string;
  fields: Array<{ label: string; value: number; helperText?: string; approvalState?: "approved" | "not_approved" }>;
};

type AttendanceSummaryModalState = {
  title: string;
  subtitle?: string;
  sections: AttendanceSummarySection[];
};

function employeeAttendanceSummary(row: PayrollMonthlyProcessingRow): AttendanceSummaryModalState {
  const payableDays = summaryNumber(row, "payable_days", "payableDays");
  const finalPayableDays = summaryNumber(row, "final_payable_days", "finalPayableDays") || payableDays;
  const halfDayCount = halfDayCountValue(row);
  const casualLeaveDays = summaryNumber(row, "casualLeaveDays", "casual_leave_days");
  const sickLeaveDays = summaryNumber(row, "sickLeaveDays", "sick_leave_days");
  const monthLabel = formatPayrollMonthLabel(row.payroll_month);
  return {
    title: `Attendance Summary – ${row.employee_code || "-"} ${row.employee_name || "-"} – ${monthLabel}`,
    sections: [
      {
        title: "Month Setup",
        fields: [
          { label: "Calendar Days", value: summaryNumber(row, "calendar_days", "calendarDays") },
          { label: "Working Days", value: summaryNumber(row, "working_days", "workingDays") },
          { label: "Holidays", value: summaryNumber(row, "holiday_days", "holidayDays") },
          { label: "Week Off Days", value: summaryNumber(row, "week_off_days", "weekOffDays") },
        ],
      },
      {
        title: "Attendance Status",
        fields: [
          { label: "Present Days", value: fullPresentDaysValue(row) },
          { label: "Half Day Count", value: halfDayCount, helperText: `Equivalent: ${formatDayCountLabel(halfDayCount * 0.5)}` },
          { label: "Absent Days", value: absentDaysValue(row) },
          { label: "Missed Punch Days", value: summaryNumber(row, "missed_punch_days", "missedPunchDays") },
          { label: "Not Recorded Days", value: summaryNumber(row, "not_recorded_days", "notRecordedDays") },
          { label: "Comp-Off Claimed", value: summaryNumber(row, "comp_off_claimed", "compOffClaimed"), approvalState: "approved" },
        ],
      },
      {
        title: "Leave & LOP",
        fields: [
          {
            label: "Casual Leave",
            value: casualLeaveDays,
            approvalState: leaveApprovalState(casualLeaveDays, summaryBoolean(row, "casualLeaveAllApproved", "casual_leave_all_approved")),
          },
          {
            label: "Sick Leave",
            value: sickLeaveDays,
            approvalState: leaveApprovalState(sickLeaveDays, summaryBoolean(row, "sickLeaveAllApproved", "sick_leave_all_approved")) || "approved",
          },
          { label: "Paid Leaves Claimed", value: summaryNumber(row, "paidLeavesClaimed", "paid_leaves_claimed", "paid_leave_days", "paidLeaveDays") },
          { label: "LOP Days", value: lopDisplayDays(row), helperText: `Absent ${formatNumber(absentDaysValue(row))} + Half Day Eq. ${formatDayCountLabel(halfDayCount * 0.5)}` },
        ],
      },
      {
        title: "Payroll Impact",
        fields: [
          { label: "Payable Days", value: payableDays },
          { label: "OT Hours", value: summaryNumber(row, "ot_hours", "otHours") },
          { label: "Comp-Off Balance", value: compOffBalanceValue(row) },
          { label: "Final Payable Days", value: finalPayableDays },
        ],
      },
    ],
  };
}

function monthlyAttendanceSummary(rows: PayrollMonthlyProcessingRow[], payrollMonth: string): AttendanceSummaryModalState {
  const aggregate = rows.reduce((acc, row) => {
    for (const key of Object.keys(acc)) {
      if (key === "final_payable_days") continue;
      acc[key] += key === "half_day_count"
        ? halfDayCountValue(row)
        : key === "absent_days"
          ? absentDaysValue(row)
        : key === "present_days"
          ? fullPresentDaysValue(row)
        : ["comp_off_balance", "comp_off"].includes(key)
          ? compOffBalanceValue(row)
        : summaryNumber(row, key, key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()));
    }
    acc.final_payable_days += summaryNumber(row, "final_payable_days", "finalPayableDays") || summaryNumber(row, "payable_days", "payableDays");
    return acc;
  }, {
    calendar_days: 0,
    working_days: 0,
    holiday_days: 0,
    week_off_days: 0,
    present_days: 0,
    half_day_count: 0,
    absent_days: 0,
    missed_punch_days: 0,
    not_recorded_days: 0,
    leave_days: 0,
    paid_leave_days: 0,
    unpaid_leave_days: 0,
    casual_leave_days: 0,
    sick_leave_days: 0,
    paid_leaves_claimed: 0,
    approved_leave_days: 0,
    pending_leave_days: 0,
    lop_days: 0,
    payable_days: 0,
    ot_hours: 0,
    comp_off_claimed: 0,
    comp_off_balance: 0,
    comp_off: 0,
    final_payable_days: 0,
  } as Record<string, number>);

  const syntheticRow = {
    id: 0,
    entity_id: 0,
    employee_id: 0,
    payroll_month: payrollMonth,
    employee_code: "All",
    employee_name: `${rows.length} Employees`,
    payment_status: "pending",
    payload: {},
    ...aggregate,
  } as PayrollMonthlyProcessingRow;

  return {
    ...employeeAttendanceSummary(syntheticRow),
    title: `Monthly Attendance Summary - ${formatPayrollMonthLabel(payrollMonth)}`,
    subtitle: `${rows.length} employee row${rows.length === 1 ? "" : "s"} currently loaded`,
  };
}

function AttendanceSummaryCards({ sections }: { sections: AttendanceSummarySection[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {sections.map((section) => (
        <section key={section.title} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{section.title}</h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {section.fields.map((field) => (
              <div key={`${section.title}-${field.label}`} className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <span>{field.label}</span>
                  {field.approvalState === "approved" ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-label="Approved" /> : null}
                  {field.approvalState === "not_approved" ? <XCircle className="h-3.5 w-3.5 text-red-600" aria-label="Not approved" /> : null}
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{formatNumber(field.value)}</p>
                {field.helperText ? <p className="mt-1 text-[11px] font-medium text-slate-500">{field.helperText}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function exportPayload(
  filename: string,
  payload: { columns: string[]; rows: Record<string, unknown>[] },
  format: "csv" | "excel",
) {
  const columns: ExportColumn<Record<string, unknown>>[] = payload.columns.map((header) => ({
    header,
    value: (row) => row[header],
  }));
  if (format === "csv") exportCsv(filename, columns, payload.rows);
  else exportExcel(filename, columns, payload.rows);
}

function ModalShell({
  title,
  subtitle,
  children,
  footer,
  onClose,
  closeLabel = "Close",
  size = "lg",
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
  size?: "md" | "lg";
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm">
      <div className={`max-h-[88vh] w-full overflow-hidden rounded-2xl bg-white shadow-2xl ${size === "md" ? "max-w-3xl" : "max-w-5xl"}`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs text-slate-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`h-8 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 ${closeLabel === "×" ? "w-8 px-0 text-lg leading-none" : "px-3"}`}
          >
            {closeLabel}
          </button>
        </div>
        <div className="max-h-[calc(88vh-132px)] overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="border-t border-slate-200 bg-slate-50 px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

type EditFormState = {
  id: number;
  food_other_deduction: string;
  bonus_incentive: string;
  ot_amount: string;
  other_deduction: string;
  remarks: string;
};

export default function PayrollSalaryAdvicePage() {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [payrollMonth, setPayrollMonth] = useState(currentMonth());
  const [department, setDepartment] = useState("");
  const [employeeCategory, setEmployeeCategory] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<"" | PayrollPaymentStatus>("");
  const [lopBasis, setLopBasis] = useState<PayrollLopCalculationBasis>("calendar_days");
  const [missedPunchTreatment, setMissedPunchTreatment] = useState<PayrollMissedPunchTreatment>("treat_as_lop");
  const [rows, setRows] = useState<PayrollMonthlyProcessingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [viewRow, setViewRow] = useState<PayrollMonthlyProcessingRow | null>(null);
  const [attendanceSummaryModal, setAttendanceSummaryModal] = useState<AttendanceSummaryModalState | null>(null);
  const [editForm, setEditForm] = useState<EditFormState | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<PayrollMonthlyProcessingRow | null>(null);
  const [importRows, setImportRows] = useState<Record<string, unknown>[]>([]);
  const [importResult, setImportResult] = useState<PayrollProcessingImportResult | null>(null);

  async function loadProcessingRows(entityId: number) {
    setLoading(true);
    setLoadError("");
    setRows([]);
    setViewRow(null);
    setAttendanceSummaryModal(null);
    setEditForm(null);
    setDeleteCandidate(null);
    try {
      const response = await fetchPayrollProcessingRows(entityId, {
        payrollMonth,
        department,
        employeeCategory,
        paymentStatus,
      });
      setRows(response.data || []);
      if (response.settings?.lop_calculation_basis) setLopBasis(response.settings.lop_calculation_basis);
      if (response.settings?.missed_punch_payroll_treatment) setMissedPunchTreatment(response.settings.missed_punch_payroll_treatment);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to load monthly payroll processing rows.");
      setLoadError(parsed.message);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setRows([]);
      setLoadError("");
      setAttendanceSummaryModal(null);
      return;
    }
    void loadProcessingRows(selectedEntityId);
  }, [selectedEntityId, payrollMonth, department, employeeCategory, paymentStatus]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, row) => ({
        gross: acc.gross + Number(row.total_earnings ?? row.gross_earned ?? row.gross_earnings ?? 0),
        deductions: acc.deductions + Number(row.total_deductions || 0),
        net: acc.net + Number(row.net_payable || 0),
        pending: acc.pending + (row.payment_status === "pending" ? 1 : 0),
      }),
      { gross: 0, deductions: 0, net: 0, pending: 0 },
    );
  }, [rows]);

  const lastUpdated = useMemo(() => {
    return rows.reduce<string | null>((latest, row) => {
      if (!row.updated_at) return latest;
      if (!latest) return row.updated_at;
      return new Date(row.updated_at).getTime() > new Date(latest).getTime() ? row.updated_at : latest;
    }, null);
  }, [rows]);

  const pagination = usePayrollPagination(rows, [10, 25, 50, 100]);

  async function saveProcessingSettingChange(nextBasis: PayrollLopCalculationBasis, nextMissedPunchTreatment: PayrollMissedPunchTreatment) {
    if (!selectedEntityId || readOnly) return;
    await savePayrollProcessingSettings(selectedEntityId, nextBasis, nextMissedPunchTreatment);
    if (rows.length) {
      await generatePayrollProcessing({
        entityId: selectedEntityId,
        payrollMonth,
        department,
        employeeCategory,
        lopCalculationBasis: nextBasis,
        missedPunchTreatment: nextMissedPunchTreatment,
        regenerate: true,
      });
    }
    await loadProcessingRows(selectedEntityId);
  }

  async function handleLopBasisChange(nextBasis: PayrollLopCalculationBasis) {
    setLopBasis(nextBasis);
    if (!selectedEntityId || readOnly) return;
    try {
      await saveProcessingSettingChange(nextBasis, missedPunchTreatment);
      toast.success(rows.length ? "LOP basis saved and pending payroll rows recalculated." : "LOP calculation basis saved successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to save LOP calculation basis.");
      toast.error(parsed.message);
    }
  }

  async function handleMissedPunchTreatmentChange(nextTreatment: PayrollMissedPunchTreatment) {
    setMissedPunchTreatment(nextTreatment);
    if (!selectedEntityId || readOnly) return;
    try {
      await saveProcessingSettingChange(lopBasis, nextTreatment);
      toast.success(rows.length ? "Missed punch setting saved and pending payroll rows recalculated." : "Missed punch setting saved successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to save missed punch payroll treatment.");
      toast.error(parsed.message);
    }
  }

  async function handleGenerate(regenerate = false) {
    if (!selectedEntityId) {
      toast.error("Please select an entity to generate payroll.");
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot generate payroll.");
      return;
    }
    if (!payrollMonth) {
      toast.error("Payroll month is required.");
      return;
    }
    setSaving(true);
    try {
      const response = await generatePayrollProcessing({
        entityId: selectedEntityId,
        payrollMonth,
        department,
        employeeCategory,
        lopCalculationBasis: lopBasis,
        missedPunchTreatment,
        regenerate,
      });
      await loadProcessingRows(selectedEntityId);
      toast.success(response.message || (regenerate ? "Payroll regenerated successfully." : "Payroll generated successfully."));
    } catch (error) {
      const parsed = parsePayrollOperationError(error, regenerate ? "Unable to regenerate payroll." : "Unable to generate payroll.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleView(row: PayrollMonthlyProcessingRow) {
    if (!selectedEntityId) return;
    try {
      setViewRow(await fetchPayrollProcessingRow(selectedEntityId, row.id));
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to load payroll row details.");
      toast.error(parsed.message);
    }
  }

  function openEdit(row: PayrollMonthlyProcessingRow) {
    setEditForm({
      id: row.id,
      food_other_deduction: String(row.food_other_deduction || 0),
      bonus_incentive: String(row.bonus_incentive || 0),
      ot_amount: String(row.ot_amount || 0),
      other_deduction: String(row.other_deduction || 0),
      remarks: row.remarks || "",
    });
  }

  async function submitEdit() {
    if (!selectedEntityId || !editForm) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot edit payroll rows.");
      return;
    }
    setSaving(true);
    try {
      const response = await updatePayrollProcessingRow(selectedEntityId, editForm.id, {
        food_other_deduction: parseAmountInput(editForm.food_other_deduction),
        bonus_incentive: parseAmountInput(editForm.bonus_incentive),
        ot_amount: parseAmountInput(editForm.ot_amount),
        other_deduction: parseAmountInput(editForm.other_deduction),
        remarks: editForm.remarks,
      });
      if (response.data) {
        setRows((previous) => previous.map((row) => (row.id === response.data?.id ? response.data : row)));
      }
      setEditForm(null);
      toast.success(response.message || "Payroll row updated successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to update payroll row.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function handlePaymentStatusChange(row: PayrollMonthlyProcessingRow, nextStatus: PayrollPaymentStatus) {
    if (!selectedEntityId || readOnly) return;
    const previousRows = rows;
    setRows((current) => current.map((item) => (item.id === row.id ? { ...item, payment_status: nextStatus } : item)));
    try {
      const response = await updatePayrollPaymentStatus(selectedEntityId, row.id, nextStatus);
      if (response.data) setRows((current) => current.map((item) => (item.id === response.data?.id ? response.data : item)));
      toast.success(response.message || "Payment status updated successfully.");
    } catch (error) {
      setRows(previousRows);
      const parsed = parsePayrollOperationError(error, "Unable to update payment status.");
      toast.error(parsed.message);
    }
  }

  async function confirmDelete() {
    if (!selectedEntityId || !deleteCandidate) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot delete payroll rows.");
      return;
    }
    setSaving(true);
    try {
      const response = await deletePayrollProcessingRow(selectedEntityId, deleteCandidate.id);
      setRows((previous) => previous.filter((row) => row.id !== deleteCandidate.id));
      setDeleteCandidate(null);
      toast.success(response.message || "Payroll row deleted successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to delete payroll row.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleExport(format: "csv" | "excel") {
    if (!selectedEntityId) {
      toast.error("Please select an entity to export payroll.");
      return;
    }
    try {
      const payload = await exportPayrollProcessingRows(selectedEntityId, {
        payrollMonth,
        department,
        employeeCategory,
        paymentStatus,
      });
      exportPayload(`monthly_payroll_${payrollMonth}`, payload, format);
      toast.success(`Payroll ${format === "csv" ? "CSV" : "Excel"} export generated successfully.`);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to export payroll rows.");
      toast.error(parsed.message);
    }
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !selectedEntityId) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot import payroll rows.");
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const parsedRows = firstSheet ? XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: "", raw: false }) : [];
      if (!parsedRows.length) {
        toast.error("Uploaded file has no payroll rows.");
        return;
      }
      const result = await importPayrollProcessingRows({ entityId: selectedEntityId, rows: parsedRows, commit: false });
      setImportRows(parsedRows);
      setImportResult(result);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to preview payroll import.");
      toast.error(parsed.message);
    }
  }

  async function commitImport() {
    if (!selectedEntityId || !importRows.length) return;
    setSaving(true);
    try {
      const result = await importPayrollProcessingRows({ entityId: selectedEntityId, rows: importRows, commit: true });
      setImportResult(result);
      await loadProcessingRows(selectedEntityId);
      toast.success("Payroll import completed successfully.");
    } catch (error) {
      const parsed = parsePayrollOperationError(error, "Unable to import payroll rows.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  function exportImportErrors() {
    if (!importResult?.row_errors.length) return;
    exportCsv(
      `payroll_import_errors_${payrollMonth}`,
      [
        { header: "Row Number", value: (row) => row.row_number },
        { header: "Employee Code", value: (row) => row.employee_code },
        { header: "Errors", value: (row) => row.errors.join("; ") },
      ],
      importResult.row_errors,
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Attendance Operations</p>
            <h1 className="payroll-hero-title">Generate Salary Advice</h1>
            <p className="mt-1 text-sm text-slate-600">
              Generate monthly employee-wise payroll using salary assignments, attendance, leave, LOP, OT, and statutory setup.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
              Monthly Processing
            </span>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-medium text-slate-900">Selected Entity:</span>
            <span>{selectedEntityName || "Please select an entity to continue."}</span>
          </div>
          {lastUpdated ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              <span className="font-medium text-slate-900">Last Updated:</span>
              <span>{formatLastUpdated(lastUpdated)}</span>
            </div>
          ) : null}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Please select an entity to generate payroll.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm text-slate-600">Loading monthly payroll processing...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : (
        <>
          <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="grid gap-3 xl:grid-cols-6">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Entity</span>
                <input
                  value={selectedEntityName || ""}
                  readOnly
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-700"
                />
              </label>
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
                  placeholder="All departments"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Employee Category</span>
                <select
                  value={employeeCategory}
                  onChange={(event) => setEmployeeCategory(event.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                >
                  {EMPLOYEE_CATEGORY_OPTIONS.map((option) => (
                    <option key={option.value || "all"} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Payment Status</span>
                <select
                  value={paymentStatus}
                  onChange={(event) => setPaymentStatus(event.target.value as "" | PayrollPaymentStatus)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                >
                  {PAYMENT_STATUS_OPTIONS.map((option) => (
                    <option key={option.value || "all"} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">LOP Calculation Basis</span>
                <select
                  value={lopBasis}
                  disabled={readOnly}
                  onChange={(event) => void handleLopBasisChange(event.target.value as PayrollLopCalculationBasis)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
                >
                  {LOP_BASIS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Missed Punch Treatment</span>
                <select
                  value={missedPunchTreatment}
                  disabled={readOnly}
                  onChange={(event) => void handleMissedPunchTreatmentChange(event.target.value as PayrollMissedPunchTreatment)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
                >
                  {MISSED_PUNCH_TREATMENT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!readOnly ? (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleGenerate(false)}
                    className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Generate Payroll
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleGenerate(true)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Regenerate Payroll
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Import
                  </button>
                </>
              ) : null}
              <button
                type="button"
                disabled={!rows.length}
                title={!rows.length ? "Monthly attendance summary will be available after payroll generation." : "View monthly attendance summary"}
                onClick={() => setAttendanceSummaryModal(monthlyAttendanceSummary(rows, payrollMonth))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Monthly Attendance Summary
              </button>
              <button
                type="button"
                disabled={!rows.length}
                onClick={() => void handleExport("excel")}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Export Excel
              </button>
              <button
                type="button"
                disabled={!rows.length}
                onClick={() => void handleExport("csv")}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Export CSV
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(event) => void handleImportFile(event)}
              />
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Option B payroll: fixed monthly salary minus LOP deduction, plus OT and bonus/incentive, minus statutory and other deductions.
            </p>
          </section>

          <section className="grid gap-3 lg:grid-cols-5">
            {[
              ["Employees", rows.length],
              ["Gross Earnings", formatMoney(totals.gross)],
              ["Total Deductions", formatMoney(totals.deductions)],
              ["Net Payable", formatMoney(totals.net)],
              ["Pending Rows", totals.pending],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
              </div>
            ))}
          </section>

          {rows.length ? (
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="payroll-table-scroll overflow-x-auto">
                <table className="min-w-[3600px] divide-y divide-slate-100 text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {[
                        "SL No",
                        "Emp. Code",
                        "Emp. Name",
                        "Department",
                        "Designation",
                        "Salary Structure",
                        "Payroll Month",
                        "Gross Salary",
                        "Basic + DA",
                        "HRA",
                        "Medical Allowance",
                        "Travel Allowance",
                        "Special Allowance",
                        "Conveyance",
                        "Calendar Days",
                        "Payable Days",
                        "Basic + DA Earned",
                        "Basic + DA for PF",
                        "Per Day Salary",
                        "Gross Earned",
                        "Employee PF",
                        "Employer PF",
                        "ESI",
                        "PT",
                        "TDS",
                        "Food & Other Deduction",
                        "Advance",
                        "Total Deductions",
                        "Payable After Deduction",
                        "Total Earnings",
                        "Bonus / Incentive",
                        "OT Amount",
                        "Other Deductions",
                        "Net Payable",
                        "Payment Status",
                        "Actions",
                      ].map((header) => (
                        <th key={header} className={`px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${header === "Net Payable" ? "min-w-[8.5rem] whitespace-nowrap" : ""}`}>
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagination.pageRows.map((row, rowIndex) => (
                      <tr key={row.id} className="align-top">
                        <td className="px-3 py-3 text-xs text-slate-700">{pagination.startRow + rowIndex}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{row.employee_code || "-"}</td>
                        <td className="px-3 py-3 text-xs font-medium text-slate-900">{row.employee_name || "-"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{row.department_name || "-"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{row.designation_name || "-"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{row.salary_structure_name || "-"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{row.payroll_month}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.gross_salary ?? row.fixed_monthly_salary)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.basic_da ?? row.basic)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.hra)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.medical_allowance ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.travel_allowance ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.special_allowance)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.conveyance)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatNumber(row.calendar_days)}</td>
                        <td className="px-3 py-3 text-xs font-semibold text-slate-900">{formatNumber(salaryRegisterPayableDays(row, lopBasis))}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.basic_da_earned ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.basic_da_for_pf ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.per_day_salary)}</td>
                        <td className="px-3 py-3 text-xs font-semibold text-slate-900">{formatMoney(row.gross_earned ?? row.gross_earnings)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.employee_pf ?? row.pf_employee)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.employer_pf ?? row.pf_employer ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.esi_employee)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.professional_tax)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.tds)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.food_other_deduction ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.advance_deduction)}</td>
                        <td className="px-3 py-3 text-xs font-semibold text-slate-900">{formatMoney(row.total_deductions)}</td>
                        <td className="px-3 py-3 text-xs font-semibold text-slate-900">{formatMoney(row.payable_after_deduction ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.total_earnings ?? row.gross_earned ?? 0)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.bonus_incentive)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.ot_amount)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{formatMoney(row.other_deduction)}</td>
                        <td className={`min-w-[8.5rem] whitespace-nowrap px-3 py-3 text-xs font-semibold ${moneyToneClass(row.net_payable)}`}>{formatMoney(row.net_payable)}</td>
                        <td className="px-3 py-3">
                          <select
                            value={row.payment_status}
                            disabled={readOnly}
                            onChange={(event) => void handlePaymentStatusChange(row, event.target.value as PayrollPaymentStatus)}
                            className={`h-8 w-44 rounded-lg border px-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:opacity-60 ${statusClasses(row.payment_status)}`}
                          >
                            {ROW_PAYMENT_STATUS_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleView(row)}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => setAttendanceSummaryModal(employeeAttendanceSummary(row))}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Att. Summary
                            </button>
                            <button
                              type="button"
                              disabled={readOnly || row.payment_status === "processed"}
                              onClick={() => openEdit(row)}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={readOnly || row.payment_status !== "pending"}
                              onClick={() => setDeleteCandidate(row)}
                              className="h-8 rounded-lg border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                              title={row.payment_status !== "pending" ? "Payroll already processed and cannot be deleted." : "Delete pending payroll row"}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PayrollTablePagination pagination={pagination} />
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">No payroll rows are available for {payrollMonth}.</p>
              <p className="mt-2 text-xs text-slate-500">Generate payroll to create one monthly row per active assigned employee.</p>
              {!readOnly ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleGenerate(false)}
                  className="mt-4 h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Generate Payroll
                </button>
              ) : null}
            </section>
          )}
        </>
      )}

      {attendanceSummaryModal ? (
        <ModalShell
          title={attendanceSummaryModal.title}
          subtitle={attendanceSummaryModal.subtitle}
          onClose={() => setAttendanceSummaryModal(null)}
          closeLabel="×"
          size="md"
        >
          <AttendanceSummaryCards sections={attendanceSummaryModal.sections} />
        </ModalShell>
      ) : null}

      {viewRow ? (
        <ModalShell
          title="Payroll Row Details"
          subtitle={`${viewRow.employee_code || ""} ${viewRow.employee_name || ""}`.trim()}
          onClose={() => setViewRow(null)}
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Earnings</h3>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                {[
                  ["Gross Salary", viewRow.gross_salary ?? viewRow.fixed_monthly_salary],
                  ["Basic + DA", viewRow.basic_da ?? viewRow.basic],
                  ["HRA", viewRow.hra],
                  ["Medical Allowance", viewRow.medical_allowance ?? 0],
                  ["Travel Allowance", viewRow.travel_allowance ?? 0],
                  ["Special Allowance", viewRow.special_allowance],
                  ["Conveyance", viewRow.conveyance],
                  ["Payable Days", salaryRegisterPayableDays(viewRow, lopBasis)],
                  ["Basic + DA Earned", viewRow.basic_da_earned ?? 0],
                  ["Per Day Salary", viewRow.per_day_salary],
                  ["Gross Earned", viewRow.gross_earned ?? viewRow.gross_earnings],
                  ["Total Earnings", viewRow.total_earnings ?? viewRow.gross_earned ?? 0],
                  ["Bonus / Incentive", viewRow.bonus_incentive],
                  ["OT Amount", viewRow.ot_amount],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[11px] text-slate-500">{label}</p>
                    <p className="mt-1 font-semibold text-slate-900">{String(label).includes("Days") ? formatNumber(Number(value || 0)) : formatMoney(Number(value || 0))}</p>
                  </div>
                ))}
              </div>
            </section>
            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Deductions</h3>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                {[
                  ["Basic + DA for PF", viewRow.basic_da_for_pf ?? 0],
                  ["Employee PF", viewRow.employee_pf ?? viewRow.pf_employee],
                  ["Employer PF", viewRow.employer_pf ?? viewRow.pf_employer ?? 0],
                  ["ESI", viewRow.esi_employee],
                  ["PT", viewRow.professional_tax],
                  ["TDS", viewRow.tds],
                  ["Food & Other Deduction", viewRow.food_other_deduction ?? 0],
                  ["Advance", viewRow.advance_deduction],
                  ["Other Deductions", viewRow.other_deduction],
                  ["Total Deductions", viewRow.total_deductions],
                  ["Payable After Deduction", viewRow.payable_after_deduction ?? 0],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[11px] text-slate-500">{label}</p>
                    <p className="mt-1 font-semibold text-slate-900">{formatMoney(Number(value || 0))}</p>
                  </div>
                ))}
              </div>
            </section>
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Attendance / Leave / LOP / OT</h3>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-700">
                <p>Calendar Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.calendar_days)}</span></p>
                <p>Working Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.working_days)}</span></p>
                <p>Present Days: <span className="font-semibold text-slate-900">{formatNumber(fullPresentDaysValue(viewRow))}</span></p>
                <p>Half Day Count: <span className="font-semibold text-slate-900">{formatNumber(viewRow.half_day_count)}</span></p>
                <p>Leave Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.leave_days)}</span></p>
                <p>Paid Leave Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.paid_leave_days)}</span></p>
                <p>Unpaid Leave Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.unpaid_leave_days)}</span></p>
                <p>LOP Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.lop_days)}</span></p>
                <p>Holiday Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.holiday_days)}</span></p>
                <p>Week Off Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.week_off_days)}</span></p>
                <p>Absent Days: <span className="font-semibold text-slate-900">{formatNumber(absentDaysValue(viewRow))}</span></p>
                <p>Missed Punch Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.missed_punch_days)}</span></p>
                <p>Not Recorded Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.not_recorded_days)}</span></p>
                <p>Payable Days: <span className="font-semibold text-slate-900">{formatNumber(viewRow.payable_days)}</span></p>
                <p>OT Hours: <span className="font-semibold text-slate-900">{formatNumber(viewRow.ot_hours)}</span></p>
                <p>LOP Basis: <span className="font-semibold text-slate-900">{formatStatus(String(viewRow.lop_calculation_basis || "calendar_days"))}</span></p>
                <p>Per Day Salary: <span className="font-semibold text-slate-900">{formatMoney(viewRow.per_day_salary)}</span></p>
                <p>LOP Deduction: <span className="font-semibold text-slate-900">{formatMoney(viewRow.lop_deduction)}</span></p>
              </div>
            </section>
            <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Net Salary</h3>
              <p className="mt-3 text-2xl font-semibold text-emerald-800">{formatMoney(viewRow.net_payable)}</p>
              <p className="mt-2 text-xs text-emerald-700">Payment Status: {formatStatus(viewRow.payment_status)}</p>
              {viewRow.remarks ? <p className="mt-2 text-xs text-slate-600">Remarks: {viewRow.remarks}</p> : null}
            </section>
          </div>
        </ModalShell>
      ) : null}

      {editForm ? (
        <ModalShell
          title="Edit Payroll Row"
          subtitle="Allowed fields: food & other deduction, bonus/incentive, OT amount, other deductions, and remarks."
          onClose={() => setEditForm(null)}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditForm(null)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitEdit()}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          }
        >
          <div className="grid gap-3 md:grid-cols-4">
            {[
              ["Food & Other Deduction", "food_other_deduction"],
              ["Bonus / Incentive", "bonus_incentive"],
              ["OT Amount", "ot_amount"],
              ["Other Deductions", "other_deduction"],
            ].map(([label, field]) => (
              <label key={field} className="block">
                <span className="text-[11px] font-medium text-slate-600">{label}</span>
                <input
                  type="number"
                  min="0"
                  value={editForm[field as keyof EditFormState]}
                  onChange={(event) => setEditForm((current) => (current ? { ...current, [field]: event.target.value } : current))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </label>
            ))}
          </div>
          <label className="mt-3 block max-w-md">
            <span className="text-[11px] font-medium text-slate-600">Remarks</span>
            <textarea
              value={editForm.remarks}
              rows={2}
              onChange={(event) => setEditForm((current) => (current ? { ...current, remarks: event.target.value } : current))}
              className="mt-1 min-h-[64px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
            />
          </label>
        </ModalShell>
      ) : null}

      {deleteCandidate ? (
        <ModalShell
          title="Delete Payroll Row"
          subtitle="Only pending payroll rows can be deleted."
          onClose={() => setDeleteCandidate(null)}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCandidate(null)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void confirmDelete()}
                className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          }
        >
          <p className="text-sm text-slate-700">
            Delete pending payroll row for <span className="font-semibold text-slate-900">{deleteCandidate.employee_name || deleteCandidate.employee_code}</span> in {deleteCandidate.payroll_month}?
          </p>
        </ModalShell>
      ) : null}

      {importResult ? (
        <ModalShell
          title="Import Payroll Preview"
          subtitle="Validate employee code, payroll month, and numeric adjustment fields before saving."
          onClose={() => {
            setImportResult(null);
            setImportRows([]);
          }}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              {importResult.row_errors.length ? (
                <button
                  type="button"
                  onClick={exportImportErrors}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Export Errors
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setImportResult(null);
                  setImportRows([]);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={saving || !importResult.valid_rows}
                onClick={() => void commitImport()}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Save Valid Rows
              </button>
            </div>
          }
        >
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ["Total Rows", importResult.total_rows],
              ["Valid Rows", importResult.valid_rows],
              ["Error Rows", importResult.error_rows],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          {importResult.row_errors.length ? (
            <div className="mt-4 overflow-x-auto rounded-2xl border border-red-200">
              <table className="min-w-full divide-y divide-red-100 text-left">
                <thead className="bg-red-50">
                  <tr>
                    {["Row", "Employee Code", "Errors"].map((header) => (
                      <th key={header} className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-red-700">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-red-100">
                  {importResult.row_errors.map((error) => (
                    <tr key={`${error.row_number}-${error.employee_code}`}>
                      <td className="px-3 py-3 text-xs text-slate-700">{error.row_number}</td>
                      <td className="px-3 py-3 text-xs text-slate-700">{error.employee_code || "-"}</td>
                      <td className="px-3 py-3 text-xs text-red-700">{error.errors.join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">
              All rows are valid. Click Save Valid Rows to apply payroll adjustments.
            </p>
          )}
        </ModalShell>
      ) : null}
    </div>
  );
}
