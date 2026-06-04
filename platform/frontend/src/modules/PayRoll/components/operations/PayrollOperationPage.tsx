import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";

import { useAuth, type AuthUser } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  deleteOperationRecord,
  fetchOperationRecords,
  parsePayrollOperationError,
  saveOperationRecord,
  selfCheckIn,
  selfCheckOut,
  updateOperationStatus,
} from "../../api/payrollOperationsApi";
import { fetchMasterRecords } from "../../api/masterSetupApi";
import { usePayRollAccess } from "../../context/PayRollAccessContext";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollSelect } from "../PayrollSelect";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";
import type { PayrollOperationFieldConfig, PayrollOperationPageConfig, PayrollOperationRecord } from "../../types/payrollOperations";
import type { PayrollMasterRecord } from "../../types/masterSetup";

type FormValues = Record<string, string | boolean>;
type Mode = "list" | "create" | "edit" | "view";
type SelfCheckMode = "check_in" | "check_out";
type SelfCheckLocationDetails = {
  address: string;
  latitude: number | null;
  longitude: number | null;
  display: string;
};
type LeaveBalanceBreakdown = {
  sick: number | null;
  casual: number | null;
  lop: number | null;
};
type LeaveSummary = {
  available: number | null;
  availableBreakdown?: LeaveBalanceBreakdown;
  pending: number;
  approvedThisYear: number;
  rejected: number;
};
type OperationLookupOption = {
  value: string;
  label: string;
  secondary?: string;
  note?: string;
  employeeId?: number;
  employeeCode?: string;
  employeeName?: string;
  department?: string;
  designation?: string;
  workEmail?: string;
  personalEmail?: string;
  annualQuota?: number | null;
  leaveTypeCode?: string;
  paidUnpaid?: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const LEAVE_HISTORY_STATUSES = ["pending", "approved", "rejected", "cancelled", "send_back"];
const LEAVE_LOCKED_STATUSES = new Set(["approved", "rejected", "cancelled"]);
const MISSING_EMPLOYEE_MAPPING_MESSAGE = "No employee record is mapped to this user. Please contact Payroll Admin.";
const LEAVE_EMPLOYEE_FIELDS = new Set(["employee_id", "employee_code", "employee_name", "department", "designation"]);

function normalizeToken(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeEmail(value: unknown): string {
  return normalizeToken(value);
}

function parseStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (raw === null || raw === undefined) return [];
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        return parseStringList(JSON.parse(trimmed));
      } catch {
        return [];
      }
    }
    return trimmed.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return [String(raw).trim()].filter(Boolean);
}

function isInactiveStatus(value: unknown): boolean {
  const status = normalizeToken(value);
  return ["inactive", "disabled", "terminated", "resigned", "relieved", "deleted"].includes(status);
}

function isActivePayrollMasterRecord(record: PayrollMasterRecord): boolean {
  return record.is_active !== false && !isInactiveStatus(record.payload?.status);
}

function isActiveEmployeeRecord(record: PayrollMasterRecord): boolean {
  return record.is_active !== false && !isInactiveStatus(record.payload?.employee_status);
}

function payrollUserMatchesEntity(record: PayrollMasterRecord, entityId: number | null): boolean {
  if (!entityId) return false;
  const entityIds = parseStringList(record.payload?.entity_access)
    .map((item) => Number.parseInt(item, 10))
    .filter((item) => Number.isInteger(item) && item > 0);
  return !entityIds.length || entityIds.includes(entityId);
}

function roleAllowsEmployeeSelection(value: unknown): boolean {
  const role = normalizeToken(value);
  if (!role) return false;
  return ["owner", "admin", "hr", "manager", "approver", "reviewer", "finance"].some((keyword) => role.includes(keyword));
}

function roleAllowsLeaveApproval(value: unknown): boolean {
  const role = normalizeToken(value);
  if (!role) return false;
  return ["owner", "admin", "hr", "manager", "approver", "reviewer"].some((keyword) => role.includes(keyword));
}

function roleSeesAllLeaveApplications(value: unknown): boolean {
  const role = normalizeToken(value);
  if (!role) return false;
  return ["owner", "admin", "hr"].some((keyword) => role.includes(keyword));
}

function isPlatformPayrollAdmin(user: AuthUser | null): boolean {
  const platformRole = normalizeToken(user?.role);
  const workspaceRole = normalizeToken(user?.workspace_role);
  return Boolean(
    user?.is_business_owner ||
      platformRole.includes("master_admin") ||
      platformRole === "admin" ||
      platformRole.includes("super_admin") ||
      workspaceRole === "owner" ||
      workspaceRole === "admin",
  );
}

function hasElevatedWorkspacePayrollRole(user: AuthUser | null): boolean {
  const workspaceRole = normalizeToken(user?.workspace_role);
  return workspaceRole === "editor" || workspaceRole === "reviewer";
}

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function currentDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatRunningTime(value: Date): string {
  return value.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).replace(/\b(am|pm)\b/i, (match) => match.toUpperCase());
}

function formatCoordinate(value: number): string {
  return value.toFixed(6);
}

function buildLocationDisplay(address: string, latitude: number, longitude: number): string {
  const lat = formatCoordinate(latitude);
  const long = formatCoordinate(longitude);
  if (address.trim()) return `${address.trim()} | Lat: ${lat}, Long: ${long}`;
  return `Location name unavailable. Lat: ${lat}, Long: ${long}`;
}

function compactAddressParts(parts: unknown[]): string {
  const seen = new Set<string>();
  return parts
    .map((item) => String(item ?? "").trim())
    .filter(Boolean)
    .filter((item) => {
      const key = item.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(", ");
}

function reverseGeocodeUrl(latitude: number, longitude: number): string {
  const configured = String(import.meta.env.VITE_PAYROLL_REVERSE_GEOCODE_URL || "").trim();
  if (configured) {
    if (configured.includes("{lat}") || configured.includes("{lon}") || configured.includes("{long}")) {
      return configured
        .replace(/\{lat\}/g, encodeURIComponent(String(latitude)))
        .replace(/\{lon\}/g, encodeURIComponent(String(longitude)))
        .replace(/\{long\}/g, encodeURIComponent(String(longitude)));
    }
    const url = new URL(configured);
    url.searchParams.set("lat", String(latitude));
    url.searchParams.set("lon", String(longitude));
    return url.toString();
  }
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("zoom", "18");
  url.searchParams.set("addressdetails", "1");
  return url.toString();
}

async function reverseGeocode(latitude: number, longitude: number): Promise<string> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(reverseGeocodeUrl(latitude, longitude), {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return "";
    const data = await response.json() as {
      display_name?: unknown;
      location_address?: unknown;
      address?: Record<string, unknown> | string;
    };
    if (typeof data.location_address === "string" && data.location_address.trim()) return data.location_address.trim();
    if (typeof data.display_name === "string" && data.display_name.trim()) return data.display_name.trim();
    if (typeof data.address === "string" && data.address.trim()) return data.address.trim();
    const address = data.address && typeof data.address === "object" ? data.address : {};
    return compactAddressParts([
      address.building,
      address.house_name,
      address.house_number,
      address.road,
      address.neighbourhood,
      address.suburb,
      address.city_district,
      address.city || address.town || address.village,
      address.state,
      address.country,
    ]);
  } catch {
    return "";
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function initialValues(config: PayrollOperationPageConfig): FormValues {
  const values: FormValues = {};
  for (const field of config.fields) {
    if (field.type === "toggle") {
      values[field.name] = typeof field.defaultValue === "boolean" ? field.defaultValue : false;
    } else if (typeof field.defaultValue === "string") {
      values[field.name] = field.defaultValue;
    } else if (field.type === "month") {
      values[field.name] = currentMonth();
    } else if (field.type === "date" && ["attendance_date", "claim_date", "requested_date", "check_date", "punch_date"].includes(field.name)) {
      values[field.name] = currentDate();
    } else {
      values[field.name] = "";
    }
  }
  return values;
}

function getRecordValue(record: PayrollOperationRecord, field: string): unknown {
  const topLevel = record as unknown as Record<string, unknown>;
  if (topLevel[field] !== undefined && topLevel[field] !== null) return topLevel[field];
  return record.payload?.[field];
}

function valuesFromRecord(config: PayrollOperationPageConfig, record: PayrollOperationRecord): FormValues {
  const values = initialValues(config);
  for (const field of config.fields) {
    const raw = getRecordValue(record, field.name);
    if (field.type === "toggle") {
      values[field.name] = Boolean(raw);
    } else {
      values[field.name] = raw === null || raw === undefined ? "" : String(raw);
    }
  }
  return values;
}

function hasValue(value: unknown): boolean {
  if (typeof value === "boolean") return true;
  if (typeof value === "string") return value.trim().length > 0;
  return value !== null && value !== undefined;
}

function displayCell(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(2);
  return String(value);
}

function formatStatus(value: string): string {
  return value
    .split("_")
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ");
}

function statusClasses(status: string): string {
  if (["approved", "completed", "processed", "imported", "ready_for_payout", "checked_in", "checked_out"].includes(status)) {
    return "bg-emerald-50 text-emerald-700";
  }
  if (["rejected", "failed"].includes(status)) return "bg-red-50 text-red-700";
  if (["cancelled", "locked", "locked_for_review"].includes(status)) return "bg-slate-100 text-slate-700";
  return "bg-amber-50 text-amber-700";
}

function statusBadgeLabel(status: string): string {
  return formatStatus(status || "pending").toUpperCase();
}

function isLeaveApplication(config: PayrollOperationPageConfig): boolean {
  return config.id === "leave-applications";
}

function isLeaveLockedStatus(status?: string | null): boolean {
  return LEAVE_LOCKED_STATUSES.has(String(status || "").toLowerCase());
}

function parseNumber(value: unknown): number | null {
  const parsed = Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function daysBetweenInclusive(fromDate: string, toDate: string): string[] {
  if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || toDate < fromDate) return [];
  const start = new Date(`${fromDate}T00:00:00`);
  const end = new Date(`${toDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  const dates: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 366) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function isWeeklyOff(dateText: string): boolean {
  const date = new Date(`${dateText}T00:00:00`);
  return date.getDay() === 0;
}

function calculateLeaveDays(fromDate: string, toDate: string, halfDay: boolean, holidayDates: Set<string>): number {
  const dates = daysBetweenInclusive(fromDate, toDate);
  if (!dates.length) return 0;
  if (halfDay && fromDate === toDate) return 0.5;
  return dates.filter((date) => !isWeeklyOff(date) && !holidayDates.has(date)).length;
}

function isHalfDayValue(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  const token = normalizeToken(value);
  return ["true", "1", "yes", "half_day", "half day", "half-day"].includes(token);
}

function formatLeaveDays(value: unknown): string {
  const numeric = parseNumber(value);
  if (numeric === null) return "-";
  return numeric === 1 ? "1 Day" : `${numeric % 1 === 0 ? numeric.toFixed(0) : numeric.toFixed(1)} Days`;
}

function formatCompactLeaveBalance(value: number | null): string {
  if (value === null) return "-";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function leaveTypeCategory(option: OperationLookupOption): keyof LeaveBalanceBreakdown | null {
  const code = normalizeToken(option.leaveTypeCode);
  const text = [option.value, option.label, option.leaveTypeCode, option.paidUnpaid].map(normalizeToken).join(" ");
  if (code === "sl" || text.includes("sick")) return "sick";
  if (code === "cl" || text.includes("casual")) return "casual";
  if (
    code === "lop" ||
    code === "lwp" ||
    /\blop\b/.test(text) ||
    /\blwp\b/.test(text) ||
    text.includes("loss of pay") ||
    text.includes("loss-of-pay") ||
    text.includes("leave without pay") ||
    normalizeToken(option.paidUnpaid) === "unpaid"
  ) {
    return "lop";
  }
  return null;
}

function formatAppliedDate(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function getLeaveRecordDays(record: PayrollOperationRecord, holidayDates: Set<string>): number {
  const explicitDays = parseNumber(record.payload?.leave_days);
  if (explicitDays !== null) return explicitDays;
  const fromDate = String(record.payload?.from_date || record.operation_date || "");
  const toDate = String(record.payload?.to_date || fromDate);
  return calculateLeaveDays(fromDate, toDate, isHalfDayValue(record.payload?.half_day), holidayDates);
}

function formatLastUpdated(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `Last updated ${date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
}

async function fetchEmployeeOptionsForEntity(entityId: number): Promise<OperationLookupOption[]> {
  const rows = await fetchMasterRecords("/payroll/employee-management/employees", entityId);
  const seen = new Set<string>();
  return rows
    .filter(isActiveEmployeeRecord)
    .map((record) => {
      const payload = record.payload || {};
      const employeeCode = String(payload.employee_code || record.record_code || "").trim();
      const employeeName = String(payload.display_name || payload.employee_name || record.display_name || "").trim();
      const department = String(payload.department || payload.department_name || "").trim();
      const designation = String(payload.designation || payload.designation_name || "").trim();
      const workEmail = String(payload.work_email || payload.email || "").trim();
      const personalEmail = String(payload.personal_email || "").trim();
      const value = employeeName || employeeCode || `Employee ${record.id}`;
      return {
        value,
        label: employeeCode && employeeName ? `${employeeCode} - ${employeeName}` : value,
        secondary: [department, designation].filter(Boolean).join(" / ") || undefined,
        employeeId: record.id,
        employeeCode,
        employeeName: value,
        department,
        designation,
        workEmail,
        personalEmail,
      } satisfies OperationLookupOption;
    })
    .filter((option) => {
      const key = `${option.value}|${option.employeeCode || ""}`;
      if (!option.value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

async function fetchPayrollUserRecordsForEntity(entityId: number): Promise<PayrollMasterRecord[]> {
  const rows = await fetchMasterRecords("/payroll/leave-approvers", entityId);
  return rows.filter(isActivePayrollMasterRecord);
}

async function fetchLeaveTypeOptionsForEntity(entityId: number): Promise<OperationLookupOption[]> {
  const rows = await fetchMasterRecords("/payroll/leave-management/leave-types", entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const leaveTypeName = String(record.payload?.leave_type_name || record.display_name || "").trim();
      const leaveTypeCode = String(record.payload?.leave_type_code || record.record_code || "").trim();
      const annualQuota = parseNumber(record.payload?.annual_quota);
      const value = leaveTypeName || leaveTypeCode || `Leave Type ${record.id}`;
      return {
        value,
        label: `${value}${leaveTypeCode && leaveTypeCode !== value ? ` (${leaveTypeCode})` : ""}`,
        secondary: annualQuota !== null ? `${annualQuota} days annual quota` : undefined,
        annualQuota,
        leaveTypeCode,
        paidUnpaid: String(record.payload?.paid_unpaid || "").trim(),
      } satisfies OperationLookupOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchHolidayDatesForEntity(entityId: number): Promise<Set<string>> {
  const rows = await fetchMasterRecords("/payroll/leave-management/holiday-settings", entityId);
  return new Set(
    rows
      .filter((record) => record.is_active !== false)
      .map((record) => String(record.payload?.holiday_date || "").trim())
      .filter((date) => DATE_RE.test(date)),
  );
}

function findPayrollUserForCurrentUser(records: PayrollMasterRecord[], user: AuthUser | null, entityId: number | null): PayrollMasterRecord | null {
  const email = normalizeEmail(user?.email);
  if (!email) return null;
  return records.find((record) => payrollUserMatchesEntity(record, entityId) && normalizeEmail(record.payload?.email) === email) || null;
}

function payrollUserToApproverOption(record: PayrollMasterRecord): OperationLookupOption | null {
  if (!isActivePayrollMasterRecord(record) || !roleAllowsLeaveApproval(record.payload?.payroll_role)) return null;
  const email = String(record.payload?.email || "").trim();
  const userName = String(record.payload?.user_name || record.display_name || "").trim();
  const role = String(record.payload?.payroll_role || "").trim();
  const value = email || userName;
  if (!value) return null;
  return {
    value,
    label: `${userName || email}${role ? ` - ${role}` : ""}`,
    secondary: email && userName ? email : undefined,
  };
}

function recordMatchesAssignedApprover(record: PayrollOperationRecord, payrollUser: PayrollMasterRecord | null, user: AuthUser | null): boolean {
  const reportingTo = normalizeEmail(record.payload?.reporting_to);
  if (!reportingTo) return false;
  const candidates = [
    payrollUser?.payload?.email,
    payrollUser?.payload?.user_name,
    payrollUser?.display_name,
    user?.email,
    user?.username,
    user?.full_name,
  ].map(normalizeEmail).filter(Boolean);
  return candidates.includes(reportingTo);
}

function findEmployeeForCurrentUser(options: OperationLookupOption[], user: AuthUser | null): OperationLookupOption | null {
  const emailCandidates = [user?.email].map(normalizeEmail).filter(Boolean);
  if (emailCandidates.length) {
    const emailMatch = options.find((option) => {
      const employeeEmails = [option.workEmail, option.personalEmail].map(normalizeEmail).filter(Boolean);
      return employeeEmails.some((email) => emailCandidates.includes(email));
    });
    if (emailMatch) return emailMatch;
  }

  const nameCandidates = [user?.full_name, user?.username].map(normalizeToken).filter(Boolean);
  if (!nameCandidates.length) return null;
  return options.find((option) => nameCandidates.includes(normalizeToken(option.employeeName))) || null;
}

function applyEmployeeOption(values: FormValues, employee: OperationLookupOption): FormValues {
  return {
    ...values,
    employee_id: String(employee.employeeId || ""),
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    designation: employee.designation || "",
  };
}

function recordMatchesEmployee(record: PayrollOperationRecord, employee: OperationLookupOption | null): boolean {
  if (!employee) return false;
  const recordId = String(record.employee_id || record.payload?.employee_id || "").trim();
  const recordCode = String(record.employee_code || record.payload?.employee_code || "").trim().toUpperCase();
  const recordName = normalizeToken(record.employee_name || record.payload?.employee_name);
  const employeeId = String(employee.employeeId || "").trim();
  const employeeCode = String(employee.employeeCode || "").trim().toUpperCase();
  const employeeName = normalizeToken(employee.employeeName || employee.value);

  return Boolean(
    (employeeId && recordId === employeeId) ||
      (employeeCode && recordCode === employeeCode) ||
      (employeeName && recordName === employeeName),
  );
}

function validate(config: PayrollOperationPageConfig, values: FormValues, holidayDates: Set<string> = new Set()): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const field of config.fields) {
    const raw = values[field.name];
    if (field.required && !hasValue(raw)) {
      errors[field.name] = `${field.label} is required.`;
      continue;
    }

    if (!hasValue(raw)) continue;
    const value = String(raw).trim();
    const lowerName = field.name.toLowerCase();

    if (field.type === "date" && !DATE_RE.test(value)) {
      errors[field.name] = "Enter a valid date.";
    }
    if (field.type === "month" && !MONTH_RE.test(value)) {
      errors[field.name] = "Enter a valid month.";
    }
    if (field.type === "number") {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0) {
        errors[field.name] = "Enter a valid non-negative number.";
      }
      if (lowerName.includes("amount") && field.required && numeric <= 0) {
        errors[field.name] = "Amount must be greater than zero.";
      }
    }
    if (field.name === "reason" && field.maxLength && value.length > field.maxLength) {
      errors[field.name] = `${field.label} cannot exceed ${field.maxLength} characters.`;
    }
  }

  const fromDate = values.from_date || values.effective_from;
  const toDate = values.to_date || values.effective_to;
  if (typeof fromDate === "string" && typeof toDate === "string" && fromDate && toDate && toDate < fromDate) {
    errors[values.to_date !== undefined ? "to_date" : "effective_to"] = "End date cannot be before start date.";
  }

  const amount = Number(values.amount || 0);
  const approvedAmount = Number(values.approved_amount || 0);
  if (amount > 0 && approvedAmount > amount) {
    errors.approved_amount = "Approved amount cannot exceed claim amount.";
  }

  if (isLeaveApplication(config)) {
    const from = typeof values.from_date === "string" ? values.from_date : "";
    const to = typeof values.to_date === "string" ? values.to_date : "";
    if (isHalfDayValue(values.half_day) && from && to && from !== to) {
      errors.half_day = "Half-day is only allowed for a single date application.";
    }
    if (from && to && !errors.from_date && !errors.to_date) {
      const leaveDays = calculateLeaveDays(from, to, isHalfDayValue(values.half_day), holidayDates);
      if (leaveDays <= 0) {
        errors.leave_days = "Leave days must be greater than 0.";
      }
    }
  }

  return errors;
}

function serializeForApi(values: FormValues): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "string") {
      payload[key] = value.trim() ? value.trim() : null;
    } else {
      payload[key] = value;
    }
  }
  return payload;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-[11px] text-red-600">{message}</p>;
}

function OperationInput({
  field,
  value,
  options,
  disabled,
  error,
  loading,
  spanFull = true,
  onChange,
}: {
  field: PayrollOperationFieldConfig;
  value: string | boolean;
  options?: OperationLookupOption[];
  disabled?: boolean;
  error?: string;
  loading?: boolean;
  spanFull?: boolean;
  onChange: (value: string | boolean) => void;
}) {
  const inputClass =
    "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";
  const fieldDisabled = disabled || field.readOnly;

  if (field.type === "toggle") {
    return (
      <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={fieldDisabled}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-primary-500/40"
        />
        <span>
          <span className="block text-xs font-medium text-slate-800">{field.label}</span>
          {error && <span className="mt-1 block text-[11px] text-red-600">{error}</span>}
        </span>
      </label>
    );
  }

  if (field.type === "textarea") {
    const textValue = String(value || "");
    return (
      <label className={`block ${spanFull ? "lg:col-span-2" : ""}`}>
        <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
        <textarea
          value={textValue}
          disabled={fieldDisabled}
          rows={field.rows || 3}
          maxLength={field.maxLength}
          placeholder={field.placeholder}
          onChange={(event) => onChange(event.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
        />
        {field.maxLength ? (
          <p className="mt-1 text-right text-[11px] font-medium text-slate-500">{textValue.length}/{field.maxLength}</p>
        ) : null}
        <FieldError message={error} />
      </label>
    );
  }

  if (field.type === "select" || field.type === "search-select") {
    const selectOptions = options || field.options || [];
    const selectedValue = String(value || "");
    const displayOptions = selectedValue && !selectOptions.some((option) => String(option.value) === selectedValue)
      ? [{ value: selectedValue, label: `${selectedValue} (saved)` }, ...selectOptions]
      : selectOptions;
    return (
      <label className="block">
        <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
        <PayrollSelect
          value={selectedValue}
          disabled={fieldDisabled || loading}
          loading={loading}
          options={displayOptions}
          placeholder={field.placeholder || "Select"}
          searchable={field.type === "search-select"}
          searchPlaceholder={`Search ${field.label.toLowerCase()}`}
          onChange={onChange}
        />
        <FieldError message={error} />
      </label>
    );
  }

  if (field.type === "file") {
    return (
      <label className="block">
        <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
        <input
          type="file"
          disabled={fieldDisabled}
          onChange={(event) => onChange(event.target.files?.[0]?.name || "")}
          className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:h-9 file:rounded-lg file:border file:border-slate-200 file:bg-white file:px-3 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-50 disabled:opacity-60"
        />
        {value ? <p className="mt-1 text-[11px] text-slate-500">Selected: {String(value)}</p> : null}
        <FieldError message={error} />
      </label>
    );
  }

  return (
    <label className="block">
      <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
      <input
        type={field.type}
        value={String(value || "")}
        disabled={fieldDisabled}
        placeholder={field.placeholder}
        onChange={(event) => onChange(field.name.toLowerCase().includes("code") ? event.target.value.toUpperCase() : event.target.value)}
        className={inputClass}
      />
      <FieldError message={error} />
    </label>
  );
}

function LeaveBalanceCard({
  leaveType,
  balance,
  leaveDays,
}: {
  leaveType: string;
  balance: number | null;
  leaveDays: string | boolean;
}) {
  return (
    <section className="lg:col-span-2 rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-[#FDFCFF] to-sky-50 p-4 shadow-sm">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-sky-100 bg-white/80 p-4">
          <p className="text-[11px] font-black uppercase tracking-wide text-[#1B76A3]">{leaveType || "Selected Leave"} Balance</p>
          <p className="mt-2 text-2xl font-black text-slate-900">{balance === null ? "-" : balance}</p>
          <p className="text-xs font-semibold text-slate-500">Days Available</p>
        </div>
        <div className="rounded-xl border border-orange-100 bg-white/80 p-4">
          <p className="text-[11px] font-black uppercase tracking-wide text-[#FE6943]">Number of Leave Days</p>
          <p className="mt-2 text-2xl font-black text-slate-900">{formatLeaveDays(leaveDays)}</p>
          <p className="text-xs font-semibold text-slate-500">Auto-calculated from date range</p>
        </div>
      </div>
    </section>
  );
}

function LeaveSummaryCards({
  summary,
}: {
  summary: LeaveSummary;
}) {
  const cards = [
    { label: "Available Leave", value: summary.available === null ? "-" : summary.available, tone: "text-[#1B76A3]", bg: "from-sky-50 to-white" },
    { label: "Pending Requests", value: summary.pending, tone: "text-amber-700", bg: "from-amber-50 to-white" },
    { label: "Approved This Year", value: summary.approvedThisYear, tone: "text-emerald-700", bg: "from-emerald-50 to-white" },
    { label: "Rejected", value: summary.rejected, tone: "text-red-700", bg: "from-red-50 to-white" },
  ];

  return (
    <section className="lg:col-span-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <div key={card.label} className={`rounded-2xl border border-slate-200 bg-gradient-to-br ${card.bg} p-4 shadow-sm`}>
          <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">{card.label}</p>
          {card.label === "Available Leave" && summary.availableBreakdown ? (
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              {[
                { label: "Sick", value: summary.availableBreakdown.sick },
                { label: "Casual", value: summary.availableBreakdown.casual },
                { label: "LOP", value: summary.availableBreakdown.lop },
              ].map((item) => (
                <div key={item.label} className="rounded-xl border border-sky-100 bg-white/70 px-2 py-1.5">
                  <p className="text-[9px] font-black uppercase tracking-wide text-slate-500">{item.label}</p>
                  <p className={`mt-0.5 text-sm font-black ${card.tone}`}>{formatCompactLeaveBalance(item.value)}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className={`mt-2 text-2xl font-black ${card.tone}`}>{card.value}</p>
          )}
        </div>
      ))}
    </section>
  );
}

function ApprovalTimeline({ record }: { record: PayrollOperationRecord | null }) {
  if (!record) return null;
  const remarks = String(record.payload?.approver_remarks || "").trim();
  return (
    <section className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-900">Approval Timeline</p>
          <p className="mt-1 text-xs text-slate-500">Status and approver remarks are system-managed.</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${statusClasses(record.status)}`}>
          {statusBadgeLabel(record.status)}
        </span>
      </div>
      <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
        <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">Approver Remarks</p>
        <p className="mt-1 text-xs leading-5 text-slate-700">{remarks || "No approver remarks yet."}</p>
      </div>
    </section>
  );
}

function LeaveHistorySection({
  records,
  holidayDates,
}: {
  records: PayrollOperationRecord[];
  holidayDates: Set<string>;
}) {
  return (
    <section className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-900">My Leave History</p>
          <p className="mt-1 text-xs text-slate-500">Track applied, approved, rejected, and cancelled leave requests.</p>
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100 text-left">
          <thead className="bg-slate-50">
            <tr>
              {["Application ID", "Applied Date", "Leave Type", "From Date", "To Date", "Days", "Status", "Remarks"].map((header) => (
                <th key={header} className="px-3 py-2 text-[10px] font-black uppercase tracking-wide text-slate-500">{header}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {records.length ? records.map((record) => (
              <tr key={record.id}>
                <td className="px-3 py-2 text-xs font-semibold text-slate-700">{record.operation_key || `LA-${record.id}`}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{formatAppliedDate(record.created_at)}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{displayCell(record.payload?.leave_type)}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{displayCell(record.payload?.from_date)}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{displayCell(record.payload?.to_date)}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{formatLeaveDays(getLeaveRecordDays(record, holidayDates))}</td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${statusClasses(record.status)}`}>{statusBadgeLabel(record.status)}</span>
                </td>
                <td className="px-3 py-2 text-xs text-slate-600">{displayCell(record.payload?.approver_remarks || record.payload?.remarks)}</td>
              </tr>
            )) : (
              <tr>
                <td colSpan={8} className="px-3 py-5 text-center text-xs text-slate-500">No leave history available for the selected employee.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function PayrollOperationPage({ config }: { config: PayrollOperationPageConfig }) {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const { access } = usePayRollAccess();
  const readOnly = isLicenseReadOnly(user);
  const permissions = access?.permissions;
  const isSelfServiceAccess = access?.role_category !== "admin";

  const [records, setRecords] = useState<PayrollOperationRecord[]>([]);
  const [mode, setMode] = useState<Mode>("list");
  const [recordId, setRecordId] = useState<number | null>(null);
  const [values, setValues] = useState<FormValues>(() => initialValues(config));
  const [savedValues, setSavedValues] = useState<FormValues>(() => initialValues(config));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState(config.showMonthFilter ? currentMonth() : "");
  const [dateFilter, setDateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [lastUpdatedText, setLastUpdatedText] = useState("");
  const [deleteCandidate, setDeleteCandidate] = useState<PayrollOperationRecord | null>(null);
  const [employeeOptions, setEmployeeOptions] = useState<OperationLookupOption[]>([]);
  const [leaveTypeOptions, setLeaveTypeOptions] = useState<OperationLookupOption[]>([]);
  const [payrollUserRecords, setPayrollUserRecords] = useState<PayrollMasterRecord[]>([]);
  const [holidayDates, setHolidayDates] = useState<Set<string>>(new Set());
  const [loadingEmployeeOptions, setLoadingEmployeeOptions] = useState(false);
  const [loadingLeaveTypeOptions, setLoadingLeaveTypeOptions] = useState(false);
  const [loadingPayrollUsers, setLoadingPayrollUsers] = useState(false);
  const [lookupRefreshToken, setLookupRefreshToken] = useState(0);
  const [showLeaveHistory, setShowLeaveHistory] = useState(false);
  const [selfCheckMode, setSelfCheckMode] = useState<SelfCheckMode | null>(null);
  const [selfCheckRemark, setSelfCheckRemark] = useState("");
  const [selfCheckClock, setSelfCheckClock] = useState(() => new Date());
  const [selfCheckLocation, setSelfCheckLocation] = useState("");
  const [selfCheckLocationDetails, setSelfCheckLocationDetails] = useState<SelfCheckLocationDetails>({
    address: "",
    latitude: null,
    longitude: null,
    display: "",
  });
  const [selfCheckLocationMessage, setSelfCheckLocationMessage] = useState("");
  const [selfCheckLocationLoading, setSelfCheckLocationLoading] = useState(false);

  const needsEmployeeOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_employees"),
    [config.fields],
  );

  const needsLeaveTypeOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_leave_types"),
    [config.fields],
  );

  const needsLeaveApproverOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_leave_approvers"),
    [config.fields],
  );

  const needsPayrollUserRecords = isLeaveApplication(config);

  const leaveApproverOptions = useMemo<OperationLookupOption[]>(() => {
    const seen = new Set<string>();
    return payrollUserRecords
      .map(payrollUserToApproverOption)
      .filter((option): option is OperationLookupOption => option !== null)
      .filter((option) => {
        const key = normalizeEmail(option.value);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [payrollUserRecords]);

  const fieldOptionsByName = useMemo<Record<string, OperationLookupOption[]>>(() => ({
    employee_name: employeeOptions,
    leave_type: leaveTypeOptions,
    reporting_to: leaveApproverOptions,
  }), [employeeOptions, leaveApproverOptions, leaveTypeOptions]);

  const fieldLoadingByName = useMemo<Record<string, boolean>>(() => ({
    employee_name: loadingEmployeeOptions,
    leave_type: loadingLeaveTypeOptions,
    reporting_to: loadingPayrollUsers,
  }), [loadingEmployeeOptions, loadingLeaveTypeOptions, loadingPayrollUsers]);

  const selfCheckEmployee = useMemo(() => {
    const employee = access?.employee;
    const employeeId = access?.employee_id || employee?.id || null;
    const employeeCode = String(access?.employee_code || employee?.employeeCode || "").trim();
    const employeeName = String(access?.employee_name || employee?.employeeName || "").trim();
    return { employeeId, employeeCode, employeeName };
  }, [access]);

  async function loadRecords(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      const rows = await fetchOperationRecords(config.apiPath, entityId, {
        month: config.showMonthFilter ? monthFilter : undefined,
        date: config.showDateFilter ? dateFilter : undefined,
        status: config.showStatusFilter ? statusFilter : undefined,
      });
      setRecords(rows);
      setLastUpdatedText(formatLastUpdated(rows[0]?.updated_at));
    } catch (error) {
      const parsed = parsePayrollOperationError(error, `Unable to load ${config.title}. Please try again.`);
      setLoadError(parsed.message);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selfCheckMode) return undefined;
    setSelfCheckClock(new Date());
    const timer = window.setInterval(() => setSelfCheckClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [selfCheckMode]);

  useEffect(() => {
    if (!selectedEntityId) {
      setRecords([]);
      setMode("list");
      setRecordId(null);
      const empty = initialValues(config);
      setValues(empty);
      setSavedValues(empty);
      setFieldErrors({});
      setLoadError("");
      setLastUpdatedText("");
      return;
    }
    setMode("list");
    setRecordId(null);
    setFieldErrors({});
    const empty = initialValues(config);
    setValues(empty);
    setSavedValues(empty);
    void loadRecords(selectedEntityId);
  }, [selectedEntityId, config, monthFilter, dateFilter, statusFilter]);

  useEffect(() => {
    if (!needsEmployeeOptions) return;
    if (!selectedEntityId) {
      setEmployeeOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadEmployeeOptions() {
      setLoadingEmployeeOptions(true);
      try {
        const options = await fetchEmployeeOptionsForEntity(entityId);
        if (!cancelled) setEmployeeOptions(options);
      } catch {
        if (!cancelled) setEmployeeOptions([]);
      } finally {
        if (!cancelled) setLoadingEmployeeOptions(false);
      }
    }

    void loadEmployeeOptions();
    return () => {
      cancelled = true;
    };
  }, [needsEmployeeOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsPayrollUserRecords) return;
    if (!selectedEntityId) {
      setPayrollUserRecords([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadPayrollUserRecords() {
      setLoadingPayrollUsers(true);
      try {
        const rows = await fetchPayrollUserRecordsForEntity(entityId);
        if (!cancelled) setPayrollUserRecords(rows);
      } catch {
        if (!cancelled) setPayrollUserRecords([]);
      } finally {
        if (!cancelled) setLoadingPayrollUsers(false);
      }
    }

    void loadPayrollUserRecords();
    return () => {
      cancelled = true;
    };
  }, [needsPayrollUserRecords, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsLeaveTypeOptions) return;
    if (!selectedEntityId) {
      setLeaveTypeOptions([]);
      setHolidayDates(new Set());
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadLeaveLookups() {
      setLoadingLeaveTypeOptions(true);
      try {
        const [leaveTypesResult, holidaysResult] = await Promise.allSettled([
          fetchLeaveTypeOptionsForEntity(entityId),
          fetchHolidayDatesForEntity(entityId),
        ]);
        if (!cancelled) {
          setLeaveTypeOptions(leaveTypesResult.status === "fulfilled" ? leaveTypesResult.value : []);
          setHolidayDates(holidaysResult.status === "fulfilled" ? holidaysResult.value : new Set());
        }
      } catch {
        if (!cancelled) {
          setLeaveTypeOptions([]);
          setHolidayDates(new Set());
        }
      } finally {
        if (!cancelled) setLoadingLeaveTypeOptions(false);
      }
    }

    void loadLeaveLookups();
    return () => {
      cancelled = true;
    };
  }, [needsLeaveTypeOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsEmployeeOptions && !needsLeaveTypeOptions && !needsLeaveApproverOptions && !needsPayrollUserRecords) return;
    const refresh = () => setLookupRefreshToken((current) => current + 1);
    window.addEventListener("payroll-master-records-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("payroll-master-records-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [needsEmployeeOptions, needsLeaveApproverOptions, needsLeaveTypeOptions, needsPayrollUserRecords]);

  useEffect(() => {
    setShowLeaveHistory(false);
  }, [config.id, selectedEntityId]);

  const currentPayrollUser = useMemo(
    () => findPayrollUserForCurrentUser(payrollUserRecords, user, selectedEntityId),
    [payrollUserRecords, selectedEntityId, user],
  );

  const canSelectLeaveEmployee = useMemo(() => {
    if (!isLeaveApplication(config)) return true;
    if (isPlatformPayrollAdmin(user)) return true;
    if (currentPayrollUser) {
      return roleAllowsEmployeeSelection(currentPayrollUser.payload?.payroll_role);
    }
    return hasElevatedWorkspacePayrollRole(user);
  }, [config, currentPayrollUser, user]);

  const currentEmployeeOption = useMemo(
    () => findEmployeeForCurrentUser(employeeOptions, user),
    [employeeOptions, user],
  );

  const leaveActorLoading = isLeaveApplication(config) && (loadingEmployeeOptions || loadingPayrollUsers);
  const leaveApplicationBlocked = isLeaveApplication(config) && !canSelectLeaveEmployee && !currentEmployeeOption && !leaveActorLoading;

  const visibleRecords = useMemo(() => {
    if (!isLeaveApplication(config)) return records;
    if (isPlatformPayrollAdmin(user) || roleSeesAllLeaveApplications(currentPayrollUser?.payload?.payroll_role)) return records;
    if (currentPayrollUser && roleAllowsLeaveApproval(currentPayrollUser.payload?.payroll_role)) {
      return records.filter((record) => (
        recordMatchesAssignedApprover(record, currentPayrollUser, user) ||
        recordMatchesEmployee(record, currentEmployeeOption)
      ));
    }
    if (canSelectLeaveEmployee) return records;
    if (!currentEmployeeOption) return [];
    return records.filter((record) => recordMatchesEmployee(record, currentEmployeeOption));
  }, [canSelectLeaveEmployee, config, currentEmployeeOption, currentPayrollUser, records, user]);

  const filteredRecords = useMemo(() => {
    const token = search.trim().toLowerCase();
    if (!token) return visibleRecords;
    return visibleRecords.filter((record) => {
      const haystack = [
        record.employee_name,
        record.employee_code,
        record.operation_key,
        record.status,
        ...config.listFields.map((field) => getRecordValue(record, field)),
      ].join(" ").toLowerCase();
      return haystack.includes(token);
    });
  }, [config.listFields, search, visibleRecords]);

  const currentRecord = useMemo(
    () => (recordId ? records.find((record) => record.id === recordId) || null : null),
    [recordId, records],
  );

  const selectedLeaveType = useMemo(() => {
    const value = typeof values.leave_type === "string" ? values.leave_type : "";
    return leaveTypeOptions.find((option) => option.value === value) || null;
  }, [leaveTypeOptions, values.leave_type]);

  const selectedEmployeeRecords = useMemo(() => {
    const employeeName = typeof values.employee_name === "string" ? values.employee_name.trim().toLowerCase() : "";
    const employeeCode = typeof values.employee_code === "string" ? values.employee_code.trim().toUpperCase() : "";
    if (!employeeName && !employeeCode) return [];
    return records.filter((record) => {
      const recordName = String(record.employee_name || record.payload?.employee_name || "").trim().toLowerCase();
      const recordCode = String(record.employee_code || record.payload?.employee_code || "").trim().toUpperCase();
      return (employeeName && recordName === employeeName) || (employeeCode && recordCode === employeeCode);
    });
  }, [records, values.employee_code, values.employee_name]);

  function calculateLeaveBalance(nextValues: FormValues): number | null {
    const leaveType = typeof nextValues.leave_type === "string" ? nextValues.leave_type : "";
    const employeeName = typeof nextValues.employee_name === "string" ? nextValues.employee_name.trim().toLowerCase() : "";
    const employeeCode = typeof nextValues.employee_code === "string" ? nextValues.employee_code.trim().toUpperCase() : "";
    const leaveTypeOption = leaveTypeOptions.find((option) => option.value === leaveType);
    const annualQuota = leaveTypeOption?.annualQuota;
    if (annualQuota === null || annualQuota === undefined) return null;

    const currentYear = new Date().getFullYear();
    const usedDays = records
      .filter((record) => record.id !== recordId)
      .filter((record) => record.status === "approved")
      .filter((record) => String(record.payload?.leave_type || "").trim() === leaveType)
      .filter((record) => {
        const recordName = String(record.employee_name || record.payload?.employee_name || "").trim().toLowerCase();
        const recordCode = String(record.employee_code || record.payload?.employee_code || "").trim().toUpperCase();
        return (employeeName && recordName === employeeName) || (employeeCode && recordCode === employeeCode);
      })
      .filter((record) => {
        const fromDate = String(record.payload?.from_date || record.operation_date || "");
        return fromDate.startsWith(`${currentYear}-`);
      })
      .reduce((total, record) => total + getLeaveRecordDays(record, holidayDates), 0);

    return Math.max(annualQuota - usedDays, 0);
  }

  function calculateLeaveBalanceBreakdown(nextValues: FormValues): LeaveBalanceBreakdown {
    const breakdown: LeaveBalanceBreakdown = { sick: null, casual: null, lop: null };
    const employeeName = typeof nextValues.employee_name === "string" ? nextValues.employee_name.trim() : "";
    const employeeCode = typeof nextValues.employee_code === "string" ? nextValues.employee_code.trim() : "";
    if (!employeeName && !employeeCode) return breakdown;
    for (const option of leaveTypeOptions) {
      const category = leaveTypeCategory(option);
      if (!category) continue;
      const balance = calculateLeaveBalance({ ...nextValues, leave_type: option.value });
      if (balance === null) continue;
      breakdown[category] = (breakdown[category] ?? 0) + balance;
    }
    return breakdown;
  }

  function withDerivedLeaveValues(nextValues: FormValues): FormValues {
    if (!isLeaveApplication(config)) return nextValues;
    const fromDate = typeof nextValues.from_date === "string" ? nextValues.from_date : "";
    const toDate = typeof nextValues.to_date === "string" ? nextValues.to_date : "";
    const leaveDays = fromDate && toDate ? calculateLeaveDays(fromDate, toDate, isHalfDayValue(nextValues.half_day), holidayDates) : 0;
    const leaveBalance = calculateLeaveBalance(nextValues);
    return {
      ...nextValues,
      leave_days: leaveDays ? String(leaveDays) : "",
      leave_balance: leaveBalance === null ? "" : String(leaveBalance),
    };
  }

  useEffect(() => {
    if (!isLeaveApplication(config) || canSelectLeaveEmployee || !currentEmployeeOption || recordId || mode === "list") return;
    setValues((previous) => withDerivedLeaveValues(applyEmployeeOption(previous, currentEmployeeOption)));
    setSavedValues((previous) => applyEmployeeOption(previous, currentEmployeeOption));
    setFieldErrors((previous) => {
      if (!Array.from(LEAVE_EMPLOYEE_FIELDS).some((field) => previous[field])) return previous;
      const next = { ...previous };
      LEAVE_EMPLOYEE_FIELDS.forEach((field) => delete next[field]);
      return next;
    });
  }, [canSelectLeaveEmployee, config, currentEmployeeOption, mode, recordId]);

  const leaveBalance = useMemo(() => {
    if (!isLeaveApplication(config)) return null;
    return calculateLeaveBalance(values);
  }, [config, holidayDates, leaveTypeOptions, records, recordId, values.employee_code, values.employee_name, values.leave_type]);

  const leaveAvailableBreakdown = useMemo(() => {
    if (!isLeaveApplication(config)) return undefined;
    return calculateLeaveBalanceBreakdown(values);
  }, [config, holidayDates, leaveTypeOptions, records, recordId, values.employee_code, values.employee_name]);

  const loggedInEmployeeBalanceValues = useMemo<FormValues>(() => {
    if (!isLeaveApplication(config) || !currentEmployeeOption) return values;
    return applyEmployeeOption(values, currentEmployeeOption);
  }, [config, currentEmployeeOption, values]);

  const loggedInEmployeeLeaveAvailableBreakdown = useMemo(() => {
    if (!isLeaveApplication(config)) return undefined;
    return calculateLeaveBalanceBreakdown(loggedInEmployeeBalanceValues);
  }, [config, holidayDates, leaveTypeOptions, loggedInEmployeeBalanceValues, records, recordId]);

  const leaveSummary = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const approvedThisYear = selectedEmployeeRecords
      .filter((record) => record.status === "approved")
      .filter((record) => String(record.payload?.from_date || record.operation_date || "").startsWith(`${currentYear}-`))
      .reduce((total, record) => total + getLeaveRecordDays(record, holidayDates), 0);

    return {
      available: leaveBalance,
      availableBreakdown: leaveAvailableBreakdown,
      pending: selectedEmployeeRecords.filter((record) => record.status === "pending").length,
      approvedThisYear,
      rejected: selectedEmployeeRecords.filter((record) => record.status === "rejected").length,
    };
  }, [holidayDates, leaveAvailableBreakdown, leaveBalance, selectedEmployeeRecords]);

  const leaveHistoryRecords = useMemo(() => {
    if (!isLeaveApplication(config)) return [];
    return filteredRecords.filter((record) => LEAVE_HISTORY_STATUSES.includes(String(record.status || "").toLowerCase()));
  }, [config, filteredRecords]);

  const leaveHistorySummary = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const approvedThisYear = leaveHistoryRecords
      .filter((record) => record.status === "approved")
      .filter((record) => String(record.payload?.from_date || record.operation_date || "").startsWith(`${currentYear}-`))
      .reduce((total, record) => total + getLeaveRecordDays(record, holidayDates), 0);

    return {
      available: null,
      availableBreakdown: loggedInEmployeeLeaveAvailableBreakdown,
      pending: leaveHistoryRecords.filter((record) => record.status === "pending").length,
      approvedThisYear,
      rejected: leaveHistoryRecords.filter((record) => record.status === "rejected").length,
    };
  }, [holidayDates, leaveHistoryRecords, loggedInEmployeeLeaveAvailableBreakdown]);

  function openCreate() {
    let empty = initialValues(config);
    if (config.showMonthFilter && monthFilter) {
      empty.payroll_month = monthFilter;
    }
    if (config.showDateFilter && dateFilter) {
      empty.attendance_date = empty.attendance_date || dateFilter;
      empty.check_date = empty.check_date || dateFilter;
      empty.punch_date = empty.punch_date || dateFilter;
    }
    if (isLeaveApplication(config) && !canSelectLeaveEmployee && currentEmployeeOption) {
      empty = applyEmployeeOption(empty, currentEmployeeOption);
    }
    setMode("create");
    setRecordId(null);
    setValues(withDerivedLeaveValues(empty));
    setSavedValues(empty);
    setFieldErrors({});
  }

  function openRecord(record: PayrollOperationRecord, nextMode: Mode) {
    const mapped = withDerivedLeaveValues(valuesFromRecord(config, record));
    setMode(nextMode);
    setRecordId(record.id);
    setValues(mapped);
    setSavedValues(mapped);
    setFieldErrors({});
    setLastUpdatedText(formatLastUpdated(record.updated_at));
  }

  function updateField(fieldName: string, value: string | boolean) {
    if (isLeaveApplication(config) && !canSelectLeaveEmployee && LEAVE_EMPLOYEE_FIELDS.has(fieldName)) {
      return;
    }
    setValues((previous) => {
      let next: FormValues = { ...previous, [fieldName]: value };
      if (isLeaveApplication(config) && fieldName === "employee_name" && typeof value === "string") {
        const selectedEmployee = employeeOptions.find((option) => option.value === value);
        if (selectedEmployee) {
          next = applyEmployeeOption(next, selectedEmployee);
        }
      }
      if (isLeaveApplication(config) && !canSelectLeaveEmployee && currentEmployeeOption) {
        next = applyEmployeeOption(next, currentEmployeeOption);
      }
      return withDerivedLeaveValues(next);
    });
    setFieldErrors((previous) => {
      const derivedFields = isLeaveApplication(config) && ["from_date", "to_date", "half_day", "leave_type", "employee_name"].includes(fieldName)
        ? ["leave_days", "leave_balance", "employee_code"]
        : [];
      if (!previous[fieldName] && !derivedFields.some((field) => previous[field])) return previous;
      const next = { ...previous };
      delete next[fieldName];
      for (const derivedField of derivedFields) delete next[derivedField];
      return next;
    });
  }

  async function submit() {
    if (!selectedEntityId) {
      toast.error(`Please select an entity to manage ${config.title}.`);
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save changes.");
      return;
    }
    if (leaveApplicationBlocked) {
      toast.error(MISSING_EMPLOYEE_MAPPING_MESSAGE);
      return;
    }

    const mappedValues = isLeaveApplication(config) && !canSelectLeaveEmployee && currentEmployeeOption
      ? applyEmployeeOption(values, currentEmployeeOption)
      : values;
    const submitValues = withDerivedLeaveValues(mappedValues);
    const errors = validate(config, submitValues, holidayDates);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      toast.error("Please fix validation errors before saving.");
      return;
    }

    setSaving(true);
    try {
      const response = await saveOperationRecord({
        apiPath: config.apiPath,
        entityId: selectedEntityId,
        values: serializeForApi(submitValues),
        recordId,
      });
      if (!response.data) throw new Error("Empty response from server.");
      const mapped = valuesFromRecord(config, response.data);
      setRecordId(response.data.id);
      setValues(mapped);
      setSavedValues(mapped);
      await loadRecords(selectedEntityId);
      setMode("list");
      toast.success(response.message || `${config.title} saved successfully.`);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, `Unable to save ${config.title}. Please try again.`);
      if (Object.keys(parsed.fieldErrors).length) {
        setFieldErrors(parsed.fieldErrors);
      }
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(record: PayrollOperationRecord, status: string) {
    if (!selectedEntityId) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot update approval status.");
      return;
    }
    setSaving(true);
    try {
      const remarks = String(record.payload?.approver_remarks || record.payload?.remarks || "");
      const response = await updateOperationStatus(config.apiPath, selectedEntityId, record.id, status, remarks);
      await loadRecords(selectedEntityId);
      toast.success(response.message || `${config.title} status updated successfully.`);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, `Unable to update ${config.title} status.`);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  function refreshSelfCheckLocation() {
    if (!("geolocation" in navigator)) {
      setSelfCheckLocation("");
      setSelfCheckLocationDetails({ address: "", latitude: null, longitude: null, display: "" });
      setSelfCheckLocationMessage("Unable to fetch location. Please click refresh and try again.");
      return;
    }

    setSelfCheckLocationLoading(true);
    setSelfCheckLocationMessage("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = Number(position.coords.latitude);
        const longitude = Number(position.coords.longitude);
        void reverseGeocode(latitude, longitude)
          .then((address) => {
            const display = buildLocationDisplay(address, latitude, longitude);
            setSelfCheckLocation(display);
            setSelfCheckLocationDetails({ address, latitude, longitude, display });
            setSelfCheckLocationMessage(address ? "" : "Location name unavailable. Coordinates captured successfully.");
          })
          .finally(() => setSelfCheckLocationLoading(false));
      },
      (error) => {
        setSelfCheckLocationDetails({ address: "", latitude: null, longitude: null, display: "" });
        if (error.code === error.PERMISSION_DENIED) {
          setSelfCheckLocation("Location permission denied");
          setSelfCheckLocationMessage("Location permission denied. Please allow location access and click refresh.");
        } else {
          setSelfCheckLocation("");
          setSelfCheckLocationMessage("Unable to fetch location. Please click refresh and try again.");
        }
        setSelfCheckLocationLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  function openSelfCheck(nextMode: SelfCheckMode) {
    if (!selectedEntityId) {
      toast.error("Please select an entity to manage Checkin.");
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save attendance.");
      return;
    }
    if (!selfCheckEmployee.employeeName || (!selfCheckEmployee.employeeId && !selfCheckEmployee.employeeCode)) {
      toast.error(MISSING_EMPLOYEE_MAPPING_MESSAGE);
      return;
    }

    setSelfCheckMode(nextMode);
    setSelfCheckRemark("");
    setSelfCheckLocation("");
    setSelfCheckLocationDetails({ address: "", latitude: null, longitude: null, display: "" });
    setSelfCheckLocationMessage("");
    setSelfCheckClock(new Date());
    window.setTimeout(refreshSelfCheckLocation, 0);
  }

  async function submitSelfCheck() {
    if (!selectedEntityId || !selfCheckMode) return;
    if (!selfCheckEmployee.employeeName || (!selfCheckEmployee.employeeId && !selfCheckEmployee.employeeCode)) {
      toast.error(MISSING_EMPLOYEE_MAPPING_MESSAGE);
      return;
    }

    setSaving(true);
    try {
      const locationPayload = {
        remark: selfCheckRemark,
        location: selfCheckLocation,
        locationAddress: selfCheckLocationDetails.address,
        latitude: selfCheckLocationDetails.latitude,
        longitude: selfCheckLocationDetails.longitude,
      };
      const response = selfCheckMode === "check_in"
        ? await selfCheckIn(selectedEntityId, locationPayload)
        : await selfCheckOut(selectedEntityId, locationPayload);
      setSelfCheckMode(null);
      setSelfCheckRemark("");
      setSelfCheckLocation("");
      setSelfCheckLocationDetails({ address: "", latitude: null, longitude: null, display: "" });
      setSelfCheckLocationMessage("");
      await loadRecords(selectedEntityId);
      toast.success(response.message || (selfCheckMode === "check_in" ? "Check-in saved successfully." : "Check-out saved successfully."));
    } catch (error) {
      const parsed = parsePayrollOperationError(error, selfCheckMode === "check_in" ? "Unable to save check-in." : "Unable to save check-out.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!selectedEntityId || !deleteCandidate) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot delete rows.");
      return;
    }

    setSaving(true);
    try {
      const response = await deleteOperationRecord(config.apiPath, selectedEntityId, deleteCandidate.id);
      setDeleteCandidate(null);
      if (recordId === deleteCandidate.id) {
        setMode("list");
        setRecordId(null);
      }
      await loadRecords(selectedEntityId);
      toast.success(response.message || `${config.title} deleted successfully.`);
    } catch (error) {
      const parsed = parsePayrollOperationError(error, `Unable to delete ${config.title}.`);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  function downloadTemplate() {
    const headers = config.importTemplateHeaders || [];
    if (!headers.length) return;
    const csv = `${headers.join(",")}\n`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${config.id}-template.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const leaveRecordLocked = isLeaveApplication(config) && isLeaveLockedStatus(currentRecord?.status);
  const readOnlyForm = readOnly || mode === "view" || leaveRecordLocked || leaveApplicationBlocked;
  const canUseStatusActions = Boolean(permissions?.can_approve) && (!isLeaveApplication(config) || canSelectLeaveEmployee);
  const leaveSelfServicePending = isLeaveApplication(config) && !canSelectLeaveEmployee && leaveActorLoading;
  const isSelfServiceCreateAllowed = isSelfServiceAccess && (isLeaveApplication(config) || config.id === "checkin");
  const canCreateRecord = !readOnly && !leaveApplicationBlocked && !leaveSelfServicePending && Boolean(permissions?.can_create || isSelfServiceCreateAllowed);
  const canEditRecord = !readOnly && Boolean(permissions?.can_edit);
  const canDeleteRecord = !readOnly && Boolean(permissions?.can_delete);
  const isLeaveHistoryView = isLeaveApplication(config) && showLeaveHistory;
  const isApprovalsSubmodule = config.routePath.includes("/approvals/");
  const tablePagination = usePayrollPagination(filteredRecords);
  const deleteCandidateLabel = deleteCandidate
    ? displayCell(deleteCandidate.operation_key || deleteCandidate.employee_name || deleteCandidate.payload?.name || deleteCandidate.id)
    : "this row";

  function fieldForLeaveActor(field: PayrollOperationFieldConfig): PayrollOperationFieldConfig {
    if (!isLeaveApplication(config) || canSelectLeaveEmployee || field.name !== "employee_name") return field;
    return {
      ...field,
      type: "text",
      label: "Employee Name",
      placeholder: "Auto-filled",
      readOnly: true,
      dynamicSource: undefined,
    };
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / {config.groupLabel}</p>
            <h1 className="payroll-hero-title">{config.title}</h1>
            <p className="mt-1 text-sm text-slate-600">{config.subtitle}</p>
          </div>
          <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
            Operations Ready
          </span>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-medium text-slate-900">Selected Entity:</span>
            <span>{selectedEntityName || "Please select an entity to continue."}</span>
          </div>
          {lastUpdatedText ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              <span className="font-medium text-slate-900">Last Updated:</span>
              <span>{lastUpdatedText}</span>
            </div>
          ) : null}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-900">Please select an entity to manage {config.title}.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">Loading {config.title}...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : mode === "list" ? (
        <>
          <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">{config.groupLabel}</p>
                <p className="mt-1 text-xs text-slate-500">{config.helperText || "Entity-wise payroll operation workflow. Final payout is not triggered here."}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search"
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
                {config.showMonthFilter ? (
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={(event) => setMonthFilter(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                ) : null}
                {config.showDateFilter ? (
                  <input
                    type="date"
                    value={dateFilter}
                    onChange={(event) => setDateFilter(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                ) : null}
                {config.showStatusFilter ? (
                  <PayrollSelect
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[{ value: "", label: "All Statuses" }, ...(config.statusOptions || [])]}
                    placeholder="All Statuses"
                    className="min-w-[180px]"
                  />
                ) : null}
                {config.importTemplateHeaders?.length ? (
                  <button type="button" onClick={downloadTemplate} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    Download Template
                  </button>
                ) : null}
                {canCreateRecord && (
                  <button type="button" onClick={openCreate} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800">
                    {config.addButtonLabel}
                  </button>
                )}
                {config.id === "checkin" && !readOnly ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openSelfCheck("check_in")}
                      disabled={saving}
                      className="h-9 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      Check In
                    </button>
                    <button
                      type="button"
                      onClick={() => openSelfCheck("check_out")}
                      disabled={saving}
                      className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      Check Out
                    </button>
                  </>
                ) : null}
                {isLeaveApplication(config) ? (
                  <button
                    type="button"
                    onClick={() => setShowLeaveHistory((previous) => !previous)}
                    className={`h-9 rounded-lg border px-3 text-xs font-semibold transition ${
                      showLeaveHistory
                        ? "border-slate-300 bg-slate-100 text-slate-900"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    Leave History
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {leaveApplicationBlocked ? (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">{MISSING_EMPLOYEE_MAPPING_MESSAGE}</p>
              <p className="mt-1 text-xs text-amber-700">Leave application is disabled until Payroll Admin maps your login to an Employee Master record.</p>
            </section>
          ) : null}

          {isLeaveHistoryView ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <LeaveSummaryCards summary={leaveHistorySummary} />
              <LeaveHistorySection records={leaveHistoryRecords} holidayDates={holidayDates} />
            </div>
          ) : null}

          {!isLeaveHistoryView ? (
            filteredRecords.length ? (
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="payroll-table-scroll overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-100 text-left">
                    <thead className="bg-slate-50">
                      <tr>
                        {[...config.listFields, "Actions"].map((field) => (
                          <th key={field} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            {field.replace(/_/g, " ")}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tablePagination.pageRows.map((record) => (
                        <tr key={record.id} className="align-top">
                          {config.listFields.map((field) => {
                            const value = field === "status" ? record.status : getRecordValue(record, field);
                            const displayOption = fieldOptionsByName[field]?.find((option) => String(option.value) === String(value));
                            return (
                              <td key={field} className="px-4 py-3 text-xs text-slate-700">
                                {field === "status" ? (
                                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusClasses(record.status)}`}>
                                    {statusBadgeLabel(record.status)}
                                  </span>
                                ) : displayOption?.label || displayCell(value)}
                              </td>
                            );
                          })}
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <button type="button" onClick={() => openRecord(record, "view")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50">View</button>
                            {canEditRecord && !(isLeaveApplication(config) && isLeaveLockedStatus(record.status)) ? (
                              <button type="button" onClick={() => openRecord(record, "edit")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50">Edit</button>
                            ) : null}
                              {!readOnly && canUseStatusActions && (config.statusActions || []).map((action) => (
                                <button
                                  key={action.value}
                                  type="button"
                                  disabled={saving || record.status === action.value}
                                  onClick={() => void updateStatus(record, action.value)}
                                  className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  {action.label}
                                </button>
                              ))}
                            {canDeleteRecord ? (
                              <button
                                  type="button"
                                  onClick={() => setDeleteCandidate(record)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                                  title={`Delete ${config.title}`}
                                  aria-label={`Delete ${config.title}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PayrollTablePagination pagination={tablePagination} />
              </section>
            ) : (
              <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                <p className="text-sm font-semibold text-slate-900">{config.emptyStateText}</p>
                <p className="mt-2 text-xs text-slate-500">Create the first operation record for the selected entity.</p>
                {canCreateRecord && (
                  <button type="button" onClick={openCreate} className="mt-4 h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800">
                    {config.addButtonLabel}
                  </button>
                )}
              </section>
            )
          ) : null}
        </>
      ) : (
        <section className="payroll-sticky-form-shell payroll-sticky-form-shell--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="payroll-form-toolbar payroll-form-toolbar--tall-hero flex flex-col gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {mode === "view" ? "View" : recordId ? "Edit" : "Add"} {config.title}
              </p>
              <p className="mt-1 text-xs text-slate-500">Selected entity: {selectedEntityName || "Not selected"}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setMode("list")} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Back to List
              </button>
              <button type="button" onClick={() => { setValues(savedValues); setFieldErrors({}); }} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Reset
              </button>
              {!readOnlyForm && !leaveApplicationBlocked && (
                <button type="button" disabled={saving} onClick={() => void submit()} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                  {isApprovalsSubmodule ? "Apply" : "Save"}
                </button>
              )}
            </div>
          </div>

          <div className="payroll-sticky-form-fields mt-4 grid gap-3 lg:grid-cols-2">
            {leaveApplicationBlocked ? (
              <section className="lg:col-span-2 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-sm font-semibold text-amber-900">{MISSING_EMPLOYEE_MAPPING_MESSAGE}</p>
                <p className="mt-1 text-xs text-amber-700">You can view existing history, but new leave applications need an Employee Master mapping first.</p>
              </section>
            ) : null}
            {isLeaveApplication(config) ? (
              <LeaveBalanceCard
                leaveType={String(values.leave_type || selectedLeaveType?.value || "")}
                balance={leaveBalance}
                leaveDays={values.leave_days || ""}
              />
            ) : null}
            {config.fields.map((field) => {
              const actorField = fieldForLeaveActor(field);
              return (
                <OperationInput
                  key={field.name}
                  field={actorField}
                  value={values[field.name] ?? (actorField.type === "toggle" ? false : "")}
                  options={fieldOptionsByName[field.name]}
                  disabled={readOnlyForm || saving}
                  error={fieldErrors[field.name]}
                  loading={fieldLoadingByName[field.name]}
                  spanFull={!(isLeaveApplication(config) && field.name === "reason")}
                  onChange={(nextValue) => updateField(field.name, nextValue)}
                />
              );
            })}
            {isLeaveApplication(config) && mode !== "create" ? (
              <>
                <ApprovalTimeline record={currentRecord} />
                <LeaveSummaryCards summary={leaveSummary} />
                <LeaveHistorySection records={selectedEmployeeRecords} holidayDates={holidayDates} />
              </>
            ) : null}
          </div>

        </section>
      )}

      {selfCheckMode ? (
        <div className="fixed inset-0 z-[170] flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {selfCheckMode === "check_in" ? "Check-In" : "Check-Out"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Self-service attendance for the logged-in employee only.
                </p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${
                selfCheckMode === "check_in" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
              }`}>
                {selfCheckMode === "check_in" ? "Checked In" : "Checked Out"}
              </span>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Employee Code</span>
                <input
                  readOnly
                  value={selfCheckEmployee.employeeCode || "-"}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-700 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Employee Name</span>
                <input
                  readOnly
                  value={selfCheckEmployee.employeeName || "-"}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-700 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Date</span>
                <input
                  readOnly
                  value={currentDate()}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-700 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Time</span>
                <input
                  readOnly
                  value={formatRunningTime(selfCheckClock)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-700 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Current Status</span>
                <input
                  readOnly
                  value={selfCheckMode === "check_in" ? "Checked In" : "Checked Out"}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-700 focus:outline-none"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[11px] font-medium text-slate-600">Current Location</span>
                <div className="mt-1 flex gap-2">
                  <textarea
                    readOnly
                    value={selfCheckLocationLoading ? "Fetching location..." : selfCheckLocation}
                    placeholder="Location not available"
                    rows={3}
                    className="min-h-[5.25rem] min-w-0 flex-1 resize-none rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={refreshSelfCheckLocation}
                    disabled={selfCheckLocationLoading || saving}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                    title="Refresh location"
                    aria-label="Refresh location"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${selfCheckLocationLoading ? "animate-spin" : ""}`} aria-hidden="true" />
                  </button>
                </div>
                {selfCheckLocationMessage ? (
                  <span className="mt-1 block text-[11px] leading-4 text-amber-700">{selfCheckLocationMessage}</span>
                ) : null}
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Remark</span>
                <input
                  value={selfCheckRemark}
                  onChange={(event) => setSelfCheckRemark(event.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
                  placeholder="Optional remark"
                  disabled={saving}
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelfCheckMode(null)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitSelfCheck()}
                className={`h-9 rounded-lg px-3 text-xs font-semibold text-white disabled:opacity-60 ${
                  selfCheckMode === "check_in" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-red-600 hover:bg-red-700"
                }`}
                disabled={saving}
              >
                {selfCheckMode === "check_in" ? "Check-In" : "Check-Out"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteCandidate ? (
        <div
          className={`fixed inset-0 z-[160] flex justify-center bg-slate-900/40 px-4 ${
            isLeaveApplication(config) ? "pb-6" : "items-center"
          }`}
          style={isLeaveApplication(config) ? { alignItems: "flex-start", paddingTop: "clamp(26rem, 54vh, 31rem)" } : undefined}
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <p className="text-sm font-semibold text-slate-900">Delete {config.title}?</p>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Are you sure you want to delete "{deleteCandidateLabel}"? This row will be removed from the list.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCandidate(null)}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                disabled={saving}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
