import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import { fetchPayoutDateSettings, parsePayoutDateError, savePayoutDateSettings } from "../../api/businessSettingsApi";
import BusinessSettingsHeader from "../../components/business-settings/BusinessSettingsHeader";
import PayoutDateForm from "../../components/business-settings/PayoutDateForm";
import PayoutDatePreviewCard from "../../components/business-settings/PayoutDatePreviewCard";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import {
  computePayoutSetupStatus,
  createEmptyPayoutDateForm,
  type CutoffType,
  type PayoutDateFormValues,
  type PayoutDatePayload,
  type PayoutDateRecord,
  type PayrollApprovalDeadlineType,
  type PayrollCycleType,
  type SaveMode,
  type SetupStatus,
} from "../../types/businessSettings";

type PreviewData = {
  payrollMonthLabel: string;
  salaryPeriod: string;
  attendanceCutoff: string;
  leaveApprovalCutoff: string;
  reimbursementCutoff: string;
  payrollApprovalDeadline: string;
  salaryPayoutDate: string;
  payslipRelease: string;
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function trimOrNull(value: string): string | null {
  const token = value.trim();
  return token ? token : null;
}

function numberOrNull(value: string): number | null {
  const token = value.trim();
  if (!token) return null;
  const parsed = Number(token);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseReminderDays(value: string): number[] {
  return value
    .split(",")
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isFinite(item))
    .map((item) => Math.trunc(item));
}

function currentMonthToken(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}`;
}

function safeMonthToken(value: string): string {
  return MONTH_RE.test(value) ? value : currentMonthToken();
}

function parseMonthToken(value: string): Date {
  const [yearText, monthText] = safeMonthToken(value).split("-");
  return new Date(Number(yearText), Number(monthText) - 1, 1);
}

function monthLabel(value: string): string {
  const date = parseMonthToken(value);
  return date.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function formatDate(value: Date | null): string {
  if (!value) return "-";
  return value.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function createDateWithClampedDay(year: number, monthIndex: number, day: number): Date {
  const boundedDay = Math.max(1, Math.min(day, lastDayOfMonth(year, monthIndex)));
  return new Date(year, monthIndex, boundedDay);
}

function moveByMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

function applyWeekendAdjustment(baseDate: Date, mode: string): Date {
  if (mode === "none") return baseDate;
  const next = new Date(baseDate);
  if (mode === "previous_working_day") {
    while (next.getDay() === 0 || next.getDay() === 6) {
      next.setDate(next.getDate() - 1);
    }
    return next;
  }
  if (mode === "next_working_day") {
    while (next.getDay() === 0 || next.getDay() === 6) {
      next.setDate(next.getDate() + 1);
    }
  }
  return next;
}

function computeFixedPayoutDate(
  payoutMonth: Date,
  fixedDay: number,
  missingDayHandling: string,
  weekendAdjustment: string,
): Date {
  const year = payoutMonth.getFullYear();
  const month = payoutMonth.getMonth();
  const maxDay = lastDayOfMonth(year, month);

  let selected = createDateWithClampedDay(year, month, fixedDay);
  if (fixedDay > maxDay && missingDayHandling === "move_to_next_month") {
    const nextMonth = moveByMonths(payoutMonth, 1);
    selected = createDateWithClampedDay(nextMonth.getFullYear(), nextMonth.getMonth(), fixedDay);
  }

  return applyWeekendAdjustment(selected, weekendAdjustment);
}

function computeSalaryPeriod(values: PayoutDateFormValues, payrollMonthDate: Date): { start: Date; end: Date } {
  const year = payrollMonthDate.getFullYear();
  const month = payrollMonthDate.getMonth();

  if (values.payroll_cycle_type === "custom_cycle") {
    const startDay = numberOrNull(values.cycle_start_day);
    const endDay = numberOrNull(values.cycle_end_day);
    if (startDay && endDay) {
      if (startDay <= endDay) {
        return {
          start: createDateWithClampedDay(year, month, startDay),
          end: createDateWithClampedDay(year, month, endDay),
        };
      }
      const previousMonth = moveByMonths(payrollMonthDate, -1);
      return {
        start: createDateWithClampedDay(previousMonth.getFullYear(), previousMonth.getMonth(), startDay),
        end: createDateWithClampedDay(year, month, endDay),
      };
    }
  }

  return {
    start: new Date(year, month, 1),
    end: new Date(year, month, lastDayOfMonth(year, month)),
  };
}

function computePayoutDate(values: PayoutDateFormValues, payrollMonthDate: Date): { payoutDate: Date | null; payoutMonthDate: Date } {
  const payoutMonthDate = values.payout_month === "same_month" ? payrollMonthDate : moveByMonths(payrollMonthDate, 1);
  const year = payoutMonthDate.getFullYear();
  const month = payoutMonthDate.getMonth();
  const weekendAdjustment = values.weekend_holiday_adjustment || "none";

  switch (values.payout_date_type) {
    case "fixed_day": {
      const fixedDay = numberOrNull(values.fixed_payout_day);
      if (!fixedDay) return { payoutDate: null, payoutMonthDate };
      const missingDayHandling = values.missing_day_handling || "use_last_available_day";
      return {
        payoutDate: computeFixedPayoutDate(payoutMonthDate, fixedDay, missingDayHandling, weekendAdjustment),
        payoutMonthDate,
      };
    }
    case "last_calendar_day": {
      const lastDate = new Date(year, month, lastDayOfMonth(year, month));
      return { payoutDate: applyWeekendAdjustment(lastDate, weekendAdjustment), payoutMonthDate };
    }
    case "last_working_day": {
      const lastDate = new Date(year, month, lastDayOfMonth(year, month));
      return { payoutDate: applyWeekendAdjustment(lastDate, "previous_working_day"), payoutMonthDate };
    }
    case "custom_date_per_month":
      return { payoutDate: null, payoutMonthDate };
    default:
      return { payoutDate: null, payoutMonthDate };
  }
}

function computeCutoffDate(
  type: CutoffType | "",
  dayText: string,
  payrollMonthDate: Date,
  payoutDate: Date | null,
): Date | null {
  const dayValue = numberOrNull(dayText);
  if (!type || dayValue === null) return null;

  if (type === "fixed_day_of_payroll_month") {
    return createDateWithClampedDay(payrollMonthDate.getFullYear(), payrollMonthDate.getMonth(), dayValue);
  }
  if (!payoutDate) return null;
  const date = new Date(payoutDate);
  date.setDate(date.getDate() - dayValue);
  return date;
}

function computeApprovalDeadline(
  type: PayrollApprovalDeadlineType | "",
  dayText: string,
  payoutMonthDate: Date,
  payoutDate: Date | null,
): Date | null {
  const dayValue = numberOrNull(dayText);
  if (!type || dayValue === null) return null;

  if (type === "fixed_day_of_payout_month") {
    return createDateWithClampedDay(payoutMonthDate.getFullYear(), payoutMonthDate.getMonth(), dayValue);
  }
  if (!payoutDate) return null;
  const date = new Date(payoutDate);
  date.setDate(date.getDate() - dayValue);
  return date;
}

function computePayslipRelease(values: PayoutDateFormValues, payoutDate: Date | null): string {
  if (!values.auto_release_payslip) return "Manual Release Only";

  if (values.payslip_release_timing === "on_payout_date") {
    return payoutDate ? `On ${formatDate(payoutDate)}` : "On Payout Date";
  }
  if (values.payslip_release_timing === "after_payment_recorded") {
    return "After Payment Recorded";
  }
  if (values.payslip_release_timing === "fixed_days_after_payout") {
    const dayValue = numberOrNull(values.release_days_after_payout);
    if (dayValue === null) return "Fixed days after payout";
    if (!payoutDate) return `+${dayValue} day(s) after payout`;
    const date = new Date(payoutDate);
    date.setDate(date.getDate() + dayValue);
    return formatDate(date);
  }
  return "Manual Release Only";
}

function buildPreview(values: PayoutDateFormValues, previewMonthToken: string): PreviewData {
  const payrollMonthDate = parseMonthToken(previewMonthToken);
  const salaryPeriod = computeSalaryPeriod(values, payrollMonthDate);
  const payout = computePayoutDate(values, payrollMonthDate);

  const attendanceCutoff = computeCutoffDate(
    values.attendance_cutoff_type,
    values.attendance_cutoff_day,
    payrollMonthDate,
    payout.payoutDate,
  );
  const leaveCutoff = computeCutoffDate(
    values.leave_approval_cutoff_type,
    values.leave_approval_cutoff_day,
    payrollMonthDate,
    payout.payoutDate,
  );
  const reimbursementCutoff = computeCutoffDate(
    values.reimbursement_cutoff_type,
    values.reimbursement_cutoff_day,
    payrollMonthDate,
    payout.payoutDate,
  );
  const approvalDeadline = computeApprovalDeadline(
    values.payroll_approval_deadline_type,
    values.payroll_approval_deadline_day,
    payout.payoutMonthDate,
    payout.payoutDate,
  );

  return {
    payrollMonthLabel: monthLabel(previewMonthToken),
    salaryPeriod: `${formatDate(salaryPeriod.start)} to ${formatDate(salaryPeriod.end)}`,
    attendanceCutoff: formatDate(attendanceCutoff),
    leaveApprovalCutoff: formatDate(leaveCutoff),
    reimbursementCutoff: formatDate(reimbursementCutoff),
    payrollApprovalDeadline: formatDate(approvalDeadline),
    salaryPayoutDate: values.payout_date_type === "custom_date_per_month" ? "Custom Date Per Month (manual)" : formatDate(payout.payoutDate),
    payslipRelease: computePayslipRelease(values, payout.payoutDate),
  };
}

function formatLastUpdated(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toFormValues(record: PayoutDateRecord, entityName: string): PayoutDateFormValues {
  const normalized: PayoutDateFormValues = {
    entity_name: entityName || "",
    configuration_name: record.configuration_name || "Default Monthly Payroll Cycle",
    payroll_frequency: record.payroll_frequency || "monthly",
    effective_from_month: record.effective_from_month || "",
    effective_to_month: record.effective_to_month || "",
    is_default: record.is_default ?? true,
    is_active: record.is_active ?? true,
    payroll_cycle_type: record.payroll_cycle_type || "calendar_month",
    cycle_start_day: record.cycle_start_day != null ? String(record.cycle_start_day) : "",
    cycle_end_day: record.cycle_end_day != null ? String(record.cycle_end_day) : "",
    payout_month: record.payout_month || "next_month",
    payout_date_type: record.payout_date_type || "fixed_day",
    fixed_payout_day: record.fixed_payout_day != null ? String(record.fixed_payout_day) : "",
    missing_day_handling: record.missing_day_handling || "use_last_available_day",
    weekend_holiday_adjustment: record.weekend_holiday_adjustment || "previous_working_day",
    holiday_calendar_source: record.holiday_calendar_source || "not_configured",
    attendance_cutoff_type: record.attendance_cutoff_type || "",
    attendance_cutoff_day: record.attendance_cutoff_day != null ? String(record.attendance_cutoff_day) : "",
    leave_approval_cutoff_type: record.leave_approval_cutoff_type || "",
    leave_approval_cutoff_day: record.leave_approval_cutoff_day != null ? String(record.leave_approval_cutoff_day) : "",
    reimbursement_cutoff_type: record.reimbursement_cutoff_type || "",
    reimbursement_cutoff_day: record.reimbursement_cutoff_day != null ? String(record.reimbursement_cutoff_day) : "",
    variable_pay_cutoff_type: record.variable_pay_cutoff_type || "",
    variable_pay_cutoff_day: record.variable_pay_cutoff_day != null ? String(record.variable_pay_cutoff_day) : "",
    payroll_approval_deadline_type: record.payroll_approval_deadline_type || "",
    payroll_approval_deadline_day:
      record.payroll_approval_deadline_day != null ? String(record.payroll_approval_deadline_day) : "",
    auto_release_payslip: record.auto_release_payslip ?? false,
    payslip_release_timing: record.payslip_release_timing || "",
    release_days_after_payout: record.release_days_after_payout != null ? String(record.release_days_after_payout) : "",
    send_payslip_email_notification: record.send_payslip_email_notification ?? false,
    send_employee_app_notification: record.send_employee_app_notification ?? false,
    allow_salary_hold: record.allow_salary_hold ?? true,
    allow_payroll_reopen_after_lock: record.allow_payroll_reopen_after_lock ?? false,
    auto_lock_payroll_after_payout: record.auto_lock_payroll_after_payout ?? true,
    lock_after_days: record.lock_after_days != null ? String(record.lock_after_days) : "",
    require_approval_before_payout: record.require_approval_before_payout ?? true,
    approval_levels: record.approval_levels != null ? String(record.approval_levels) : "",
    enable_payroll_reminders: record.enable_payroll_reminders ?? true,
    reminder_days_before_payout: Array.isArray(record.reminder_days_before_payout)
      ? record.reminder_days_before_payout.join(",")
      : "",
    reminder_recipients: Array.isArray(record.reminder_recipients) ? record.reminder_recipients : [],
    reminder_message:
      record.reminder_message ||
      "Payroll payout date is approaching. Please complete pending payroll activities.",
    setup_status: record.setup_status || "draft",
  };

  return {
    ...normalized,
    setup_status: computePayoutSetupStatus(normalized),
  };
}

function toPayload(values: PayoutDateFormValues, entityId: number, saveMode: SaveMode): PayoutDatePayload {
  return {
    entity_id: entityId,
    save_mode: saveMode,
    configuration_name: trimOrNull(values.configuration_name),
    payroll_frequency: values.payroll_frequency || null,
    effective_from_month: trimOrNull(values.effective_from_month),
    effective_to_month: trimOrNull(values.effective_to_month),
    is_default: values.is_default,
    is_active: values.is_active,
    payroll_cycle_type: values.payroll_cycle_type || null,
    cycle_start_day: numberOrNull(values.cycle_start_day),
    cycle_end_day: numberOrNull(values.cycle_end_day),
    payout_month: values.payout_month || null,
    payout_date_type: values.payout_date_type || null,
    fixed_payout_day: numberOrNull(values.fixed_payout_day),
    missing_day_handling: values.missing_day_handling || null,
    weekend_holiday_adjustment: values.weekend_holiday_adjustment || null,
    holiday_calendar_source: values.holiday_calendar_source || null,
    attendance_cutoff_type: values.attendance_cutoff_type || null,
    attendance_cutoff_day: numberOrNull(values.attendance_cutoff_day),
    leave_approval_cutoff_type: values.leave_approval_cutoff_type || null,
    leave_approval_cutoff_day: numberOrNull(values.leave_approval_cutoff_day),
    reimbursement_cutoff_type: values.reimbursement_cutoff_type || null,
    reimbursement_cutoff_day: numberOrNull(values.reimbursement_cutoff_day),
    variable_pay_cutoff_type: values.variable_pay_cutoff_type || null,
    variable_pay_cutoff_day: numberOrNull(values.variable_pay_cutoff_day),
    payroll_approval_deadline_type: values.payroll_approval_deadline_type || null,
    payroll_approval_deadline_day: numberOrNull(values.payroll_approval_deadline_day),
    auto_release_payslip: values.auto_release_payslip,
    payslip_release_timing: values.payslip_release_timing || null,
    release_days_after_payout: numberOrNull(values.release_days_after_payout),
    send_payslip_email_notification: values.send_payslip_email_notification,
    send_employee_app_notification: values.send_employee_app_notification,
    allow_salary_hold: values.allow_salary_hold,
    allow_payroll_reopen_after_lock: values.allow_payroll_reopen_after_lock,
    auto_lock_payroll_after_payout: values.auto_lock_payroll_after_payout,
    lock_after_days: numberOrNull(values.lock_after_days),
    require_approval_before_payout: values.require_approval_before_payout,
    approval_levels: numberOrNull(values.approval_levels),
    enable_payroll_reminders: values.enable_payroll_reminders,
    reminder_days_before_payout: parseReminderDays(values.reminder_days_before_payout),
    reminder_recipients: values.reminder_recipients,
    reminder_message: trimOrNull(values.reminder_message),
  };
}

function validate(values: PayoutDateFormValues, saveMode: SaveMode): Record<string, string> {
  const errors: Record<string, string> = {};
  const completedMode = saveMode === "completed";

  if (completedMode && !values.configuration_name.trim()) {
    errors.configuration_name = "Configuration Name is required to mark setup completed.";
  }

  if (values.payroll_frequency && values.payroll_frequency !== "monthly") {
    errors.payroll_frequency = "Only monthly payroll frequency is supported in this phase.";
  }

  for (const field of ["effective_from_month", "effective_to_month"] as const) {
    const raw = values[field];
    if (raw && !MONTH_RE.test(raw)) {
      errors[field] = "Month must be in YYYY-MM format.";
    }
  }

  if (completedMode && !values.effective_from_month) {
    errors.effective_from_month = "Effective From Month is required to mark setup completed.";
  }

  if (completedMode && !values.payroll_cycle_type) {
    errors.payroll_cycle_type = "Payroll Cycle Type is required to mark setup completed.";
  }

  if (values.payroll_cycle_type === "custom_cycle") {
    const start = numberOrNull(values.cycle_start_day);
    const end = numberOrNull(values.cycle_end_day);
    if (start === null) errors.cycle_start_day = "Cycle Start Day is required for custom cycle.";
    if (end === null) errors.cycle_end_day = "Cycle End Day is required for custom cycle.";
    if (start !== null && (start < 1 || start > 31)) errors.cycle_start_day = "Cycle Start Day must be between 1 and 31.";
    if (end !== null && (end < 1 || end > 31)) errors.cycle_end_day = "Cycle End Day must be between 1 and 31.";
  }

  if (completedMode && !values.payout_month) errors.payout_month = "Payout Month is required to mark setup completed.";
  if (completedMode && !values.payout_date_type) errors.payout_date_type = "Payout Date Type is required to mark setup completed.";

  const fixedPayoutDay = numberOrNull(values.fixed_payout_day);
  if (values.payout_date_type === "fixed_day") {
    if (fixedPayoutDay === null) errors.fixed_payout_day = "Fixed Payout Day is required for fixed day payout.";
    if (fixedPayoutDay !== null && (fixedPayoutDay < 1 || fixedPayoutDay > 31)) {
      errors.fixed_payout_day = "Fixed Payout Day must be between 1 and 31.";
    }
    if (!values.missing_day_handling) errors.missing_day_handling = "Missing Day Handling is required for fixed day payout.";
  }

  if (completedMode && !values.weekend_holiday_adjustment) {
    errors.weekend_holiday_adjustment = "Weekend / Holiday Adjustment is required to mark setup completed.";
  }

  const cutoffPairs = [
    ["attendance_cutoff_type", "attendance_cutoff_day", "Attendance"] as const,
    ["leave_approval_cutoff_type", "leave_approval_cutoff_day", "Leave Approval"] as const,
    ["reimbursement_cutoff_type", "reimbursement_cutoff_day", "Reimbursement"] as const,
    ["variable_pay_cutoff_type", "variable_pay_cutoff_day", "Variable Pay"] as const,
  ];

  for (const [typeField, dayField, label] of cutoffPairs) {
    const typeValue = values[typeField];
    const dayValue = numberOrNull(values[dayField]);
    if (completedMode && !typeValue) {
      errors[typeField] = `${label} Cutoff Type is required to mark setup completed.`;
      continue;
    }
    if (!typeValue) continue;
    if (dayValue === null) {
      errors[dayField] = `${label} Cutoff Day is required.`;
      continue;
    }
    if (typeValue === "fixed_day_of_payroll_month" && (dayValue < 1 || dayValue > 31)) {
      errors[dayField] = `${label} Cutoff Day must be between 1 and 31.`;
    }
    if (typeValue === "days_before_payout_date" && (dayValue < 0 || dayValue > 30)) {
      errors[dayField] = `${label} Cutoff Day must be between 0 and 30.`;
    }
  }

  if (completedMode && !values.payroll_approval_deadline_type) {
    errors.payroll_approval_deadline_type = "Payroll Approval Deadline Type is required to mark setup completed.";
  }
  if (values.payroll_approval_deadline_type) {
    const dayValue = numberOrNull(values.payroll_approval_deadline_day);
    if (dayValue === null) {
      errors.payroll_approval_deadline_day = "Payroll Approval Deadline Day is required.";
    } else if (values.payroll_approval_deadline_type === "fixed_day_of_payout_month" && (dayValue < 1 || dayValue > 31)) {
      errors.payroll_approval_deadline_day = "Payroll Approval Deadline Day must be between 1 and 31.";
    } else if (values.payroll_approval_deadline_type === "days_before_payout_date" && (dayValue < 0 || dayValue > 30)) {
      errors.payroll_approval_deadline_day = "Payroll Approval Deadline Day must be between 0 and 30.";
    }
  }

  if (values.auto_release_payslip) {
    if (!values.payslip_release_timing) {
      errors.payslip_release_timing = "Payslip Release Timing is required when auto release is enabled.";
    }
    if (values.payslip_release_timing === "fixed_days_after_payout") {
      const dayValue = numberOrNull(values.release_days_after_payout);
      if (dayValue === null) errors.release_days_after_payout = "Release Days After Payout is required.";
      if (dayValue !== null && (dayValue < 0 || dayValue > 30)) {
        errors.release_days_after_payout = "Release Days After Payout must be between 0 and 30.";
      }
    }
  }

  if (values.auto_lock_payroll_after_payout) {
    const lockDays = numberOrNull(values.lock_after_days);
    if (lockDays === null && completedMode) errors.lock_after_days = "Lock After Days is required when auto lock is enabled.";
    if (lockDays !== null && (lockDays < 0 || lockDays > 30)) errors.lock_after_days = "Lock After Days must be between 0 and 30.";
  }

  if (values.require_approval_before_payout) {
    const levels = numberOrNull(values.approval_levels);
    if (levels === null && completedMode) errors.approval_levels = "Approval Levels is required when approval before payout is enabled.";
    if (levels !== null && ![1, 2, 3].includes(levels)) errors.approval_levels = "Approval Levels must be 1, 2, or 3.";
  }

  const reminderDays = parseReminderDays(values.reminder_days_before_payout);
  if (values.reminder_days_before_payout.trim()) {
    for (const day of reminderDays) {
      if (day < 1 || day > 30) {
        errors.reminder_days_before_payout = "Reminder days must be between 1 and 30.";
        break;
      }
    }
  }

  return errors;
}

function buildChecklist(values: PayoutDateFormValues): Array<{ label: string; done: boolean }> {
  const cycleDone =
    values.payroll_cycle_type === "calendar_month" ||
    (values.payroll_cycle_type === "custom_cycle" && Boolean(values.cycle_start_day.trim()) && Boolean(values.cycle_end_day.trim()));
  const payoutDone =
    Boolean(values.payout_month) &&
    Boolean(values.payout_date_type) &&
    (values.payout_date_type !== "fixed_day" || (Boolean(values.fixed_payout_day.trim()) && Boolean(values.missing_day_handling)));

  const cutoffDone =
    Boolean(values.attendance_cutoff_type && values.attendance_cutoff_day.trim()) &&
    Boolean(values.leave_approval_cutoff_type && values.leave_approval_cutoff_day.trim()) &&
    Boolean(values.reimbursement_cutoff_type && values.reimbursement_cutoff_day.trim()) &&
    Boolean(values.variable_pay_cutoff_type && values.variable_pay_cutoff_day.trim()) &&
    Boolean(values.payroll_approval_deadline_type && values.payroll_approval_deadline_day.trim());

  const lockApprovalDone =
    (!values.auto_lock_payroll_after_payout || Boolean(values.lock_after_days.trim())) &&
    (!values.require_approval_before_payout || Boolean(values.approval_levels.trim()));

  return [
    { label: "Configuration Name added", done: Boolean(values.configuration_name.trim()) },
    { label: "Payroll Frequency selected", done: Boolean(values.payroll_frequency) },
    { label: "Effective From Month selected", done: Boolean(values.effective_from_month.trim()) },
    { label: "Payroll Cycle Rule completed", done: cycleDone },
    { label: "Salary Payout Rule completed", done: payoutDone },
    { label: "Cutoff Dates completed", done: cutoffDone },
    { label: "Lock/Approval Rules completed", done: lockApprovalDone },
  ];
}

export default function PayoutDate() {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);

  const [recordId, setRecordId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [sampleMonth, setSampleMonth] = useState<string>(currentMonthToken());
  const [lastUpdatedText, setLastUpdatedText] = useState("");

  const [values, setValues] = useState<PayoutDateFormValues>(() => createEmptyPayoutDateForm(""));
  const [savedValues, setSavedValues] = useState<PayoutDateFormValues>(() => createEmptyPayoutDateForm(""));

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!selectedEntityId) {
        setRecordId(null);
        setLoadError("");
        setFieldErrors({});
        setLastUpdatedText("");
        const empty = createEmptyPayoutDateForm(selectedEntityName);
        setValues(empty);
        setSavedValues(empty);
        return;
      }

      setLoading(true);
      setLoadError("");
      setFieldErrors({});

      try {
        const record = await fetchPayoutDateSettings(selectedEntityId);
        if (cancelled) return;

        if (!record) {
          setRecordId(null);
          setLastUpdatedText("");
          const empty = createEmptyPayoutDateForm(selectedEntityName);
          setValues(empty);
          setSavedValues(empty);
          return;
        }

        const mapped = toFormValues(record, selectedEntityName);
        setRecordId(record.id);
        setValues(mapped);
        setSavedValues(mapped);
        setLastUpdatedText(formatLastUpdated(record.updated_at));
      } catch (error) {
        if (cancelled) return;
        const parsed = parsePayoutDateError(error, "Unable to load payout date settings. Please try again.");
        setLoadError(parsed.message);
        setRecordId(null);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedEntityId, selectedEntityName]);

  const effectiveStatus = useMemo<SetupStatus>(() => computePayoutSetupStatus(values), [values]);
  const checklistItems = useMemo(() => buildChecklist(values), [values]);
  const preview = useMemo(() => buildPreview(values, sampleMonth), [values, sampleMonth]);

  function updateField(field: keyof PayoutDateFormValues, nextValue: any) {
    setValues((previous) => {
      const next = {
        ...previous,
        [field]: nextValue,
      } as PayoutDateFormValues;
      next.setup_status = computePayoutSetupStatus(next);
      return next;
    });

    setFieldErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  async function submit(saveMode: SaveMode) {
    if (!selectedEntityId) {
      toast.error("Please select an entity to manage payroll payout date settings.");
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save changes.");
      return;
    }

    const validationErrors = validate(values, saveMode);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      if (saveMode === "completed") {
        toast.error("Please fix required and validation errors before marking completed.");
      } else {
        toast.error("Please fix validation errors before saving.");
      }
      return;
    }

    setSaving(true);
    setFieldErrors({});
    try {
      const payload = toPayload(values, selectedEntityId, saveMode);
      const response = await savePayoutDateSettings(payload, recordId);
      const record = response.data;
      if (!record) {
        throw new Error("Empty response from server.");
      }

      const mapped = toFormValues(record, selectedEntityName);
      mapped.setup_status = record.setup_status || mapped.setup_status;
      setRecordId(record.id);
      setValues(mapped);
      setSavedValues(mapped);
      setLastUpdatedText(formatLastUpdated(record.updated_at));

      if (record.setup_status === "completed") {
        toast.success(response.message || "Payout date setup completed successfully.");
      } else {
        toast.success(response.message || "Payout date settings saved successfully.");
      }
    } catch (error) {
      const parsed = parsePayoutDateError(error, "Unable to save payout date settings. Please try again.");
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
      }
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    setValues(savedValues);
    setFieldErrors({});
  }

  return (
    <div className="payroll-action-page space-y-4">
      <BusinessSettingsHeader
        title="Payout Date"
        subtitle="Configure payroll cycle, salary payout date, cutoff dates, and payslip release rules for the selected entity."
        selectedEntityName={selectedEntityName}
        setupStatus={effectiveStatus}
        lastUpdatedText={lastUpdatedText}
        heroClassName="payroll-hero-card--soft-gradient-edge"
        actions={
          <PayoutDatePreviewCard
            sampleMonth={sampleMonth}
            onSampleMonthChange={setSampleMonth}
            preview={preview}
            holidayNote="Holiday calendar adjustment will be connected when Holiday Settings are implemented."
          />
        }
      />

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Please select an entity to manage payroll payout date settings.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm text-slate-600">Loading payout date settings...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : (
        <>
          {readOnly ? (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              This workspace is read-only. You can view payout settings but cannot save changes.
            </section>
          ) : null}

          <PayoutDateForm
            values={{ ...values, setup_status: effectiveStatus }}
            errors={fieldErrors}
            saving={saving}
            readOnly={readOnly}
            checklistItems={checklistItems}
            onFieldChange={updateField}
            onSaveDraft={() => void submit("draft")}
            onSaveCompleted={() => void submit("completed")}
            onReset={handleReset}
          />
        </>
      )}
    </div>
  );
}
