import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";

import { useAuth, type AuthUser } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  deleteOperationRecord,
  fetchLeaveDashboard,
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
import type { PayrollAttendanceSummary, PayrollLeaveDashboard, PayrollOperationFieldConfig, PayrollOperationPageConfig, PayrollOperationRecord } from "../../types/payrollOperations";
import type { PayrollMasterRecord } from "../../types/masterSetup";

type FormValues = Record<string, string | boolean>;
type Mode = "list" | "create" | "edit" | "view";
type SelfCheckMode = "check_in" | "check_out";
type AttendanceExportFormat = "csv" | "excel";
type StatusActionPrompt = {
  record: PayrollOperationRecord;
  action: { value: string; label: string };
};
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
  lopDays?: number | null;
  totalRequests?: number;
};
type AttendanceThresholds = {
  fullDayMinutes: number;
  halfDayMinutes: number;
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
  departmentCode?: string;
  designation?: string;
  reportingManager?: string;
  reportingManagerId?: number;
  shift?: string;
  weeklyOffRule?: string;
  dateOfJoining?: string;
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
const SELF_SERVICE_APPROVAL_PAGE_IDS = new Set(["reimbursements-approval", "leave-applications", "missed-punch", "comp-off-request", "wfh-approval"]);
const SELF_SERVICE_EDITABLE_STATUSES = new Set(["draft", "pending"]);
const MISSING_EMPLOYEE_MAPPING_MESSAGE = "No employee record is mapped to this user. Please contact Payroll Admin.";
const LEAVE_EMPLOYEE_FIELDS = new Set(["employee_id", "employee_code", "employee_name", "department", "designation"]);
const SELF_SERVICE_EMPLOYEE_FIELDS = new Set(["employee_id", "employee_code", "employee_name", "department", "designation", "reporting_manager", "reporting_to", "email", "employee_email"]);
const SELF_SERVICE_ADMIN_FIELDS = new Set(["status", "approved_amount", "approver_remarks", "remarks"]);
const ATTENDANCE_PAGE_IDS = new Set(["attendance", "daily-attendance", "checkin"]);
const ATTENDANCE_EXPORT_FIELDS = [
  "employee_code",
  "employee_name",
  "department",
  "shift",
  "attendance_date",
  "check_date",
  "check_in_time",
  "check_out_time",
  "in_time",
  "out_time",
  "work_hours",
  "ot_hours",
  "late_by",
  "early_exit",
  "status",
  "location_name",
];
const ATTENDANCE_TIME_FIELDS = new Set(["in_time", "out_time", "check_in_time", "check_out_time"]);
const ATTENDANCE_DURATION_FIELDS = new Set(["work_hours", "ot_hours"]);
const ATTENDANCE_NON_WORKING_STATUSES = new Set(["weekly_off", "holiday", "not_recorded", "cancelled"]);
const GENERATED_ATTENDANCE_SOURCES = new Set([
  "attendance_detail_missing_day",
  "self_service_attendance_missing_day",
  "auto_absent",
]);

function normalizeToken(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeStatusKey(value: unknown): string {
  const token = normalizeToken(value).replace(/[\s-]+/g, "_");
  return token === "week_off" ? "weekly_off" : token;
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

function localDateText(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function isoDateText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) return localDateText(value);
  const text = String(value).trim();
  if (!text) return "";

  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidDateParts(year, month, day)) {
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const displayMatch = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (displayMatch) {
    const day = Number(displayMatch[1]);
    const month = Number(displayMatch[2]);
    const year = Number(displayMatch[3]);
    if (isValidDateParts(year, month, day)) {
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? "" : localDateText(parsed);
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

function parseDurationCell(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value > 24 ? Math.round(value) : Math.round(value * 60);
  const text = String(value ?? "").trim();
  if (!text || text === "-") return 0;
  const hhmm = text.match(/^(\d{1,3}):(\d{2})$/);
  if (hhmm) return Number(hhmm[1]) * 60 + Number(hhmm[2]);
  const numeric = Number(text);
  return Number.isFinite(numeric) ? (numeric > 24 ? Math.round(numeric) : Math.round(numeric * 60)) : 0;
}

function formatDurationCell(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes || 0));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function normalizeDateCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  const normalized = isoDateText(value);
  if (normalized) {
    const [year, month, day] = normalized.split("-");
    return `${day}-${month}-${year}`;
  }
  return displayCell(value);
}

function fieldLabel(field: string): string {
  const overrides: Record<string, string> = {
    ot_hours: "OT Hours",
    check_in_time: "Check-In Time",
    check_out_time: "Check-Out Time",
    in_time: "In Time",
    out_time: "Out Time",
    late_by: "Late By",
    early_exit: "Early Exit",
    location_name: "Location",
    source_type: "Source",
    punch_type: "Missed Punch Type",
    approver_remarks: "Remark",
  };
  if (overrides[field]) return overrides[field];
  return field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function stripLocationCoordinates(value: unknown): string {
  const text = displayCell(value);
  if (text === "-") return text;
  return text
    .replace(/\s*\|\s*Lat:.*$/i, "")
    .replace(/\s*Lat:\s*[-.\d]+,\s*Long:\s*[-.\d]+.*$/i, "")
    .trim() || "-";
}

function displayFieldCell(field: string, value: unknown): string {
  if (field === "location_name") return stripLocationCoordinates(value);
  if (["attendance_date", "check_date", "operation_date"].includes(field)) return normalizeDateCell(value);
  if (field === "punch_type") {
    const punchType = normalizeToken(value);
    if (punchType === "check_in") return "Check In";
    if (punchType === "check_out") return "Check Out";
    if (punchType === "both") return "Check In / Check Out";
  }
  return displayCell(value);
}

function displayAttendanceFieldCell(record: PayrollOperationRecord, field: string, value: unknown): string {
  if (!isGeneratedMissingAttendanceRecord(record)) return displayFieldCell(field, value);
  if (ATTENDANCE_TIME_FIELDS.has(field)) return "-";
  if (ATTENDANCE_DURATION_FIELDS.has(field) && parseDurationCell(value) === 0) return "-";
  return displayFieldCell(field, value);
}

function attendanceLocationDisplay(record: PayrollOperationRecord, value: unknown): string {
  const locationText = firstTextValue(
    value,
    record.location_name,
    record.payload?.location_name,
    record.payload?.location_address,
    record.payload?.locationAddress,
    record.payload?.check_in_location_address,
    record.payload?.check_out_location_address,
    record.payload?.location_placeholder,
    record.payload?.location,
    record.payload?.check_in_location,
    record.payload?.check_out_location,
  );
  const displayValue = stripLocationCoordinates(locationText);
  if (displayValue !== "-") return displayValue;
  return !isGeneratedMissingAttendanceRecord(record) && (hasInTime(record) || hasOutTime(record)) ? "Location missing" : "-";
}

function attendanceSourceLabel(record: PayrollOperationRecord): string {
  const status = recordStatus(record);
  const source = normalizeToken(record.payload?.source);
  if (status === "weekly_off") return "System Calendar";
  if (status === "holiday") return "System Calendar";
  if (status === "leave" || status === "lop") return "Leave Record";
  if (status === "not_recorded") return "Not Due Yet";
  if (isGeneratedMissingAttendanceRecord(record)) {
    return status === "absent" ? "Auto Absent" : "System Generated";
  }
  if (source.includes("self_checkin") || hasInTime(record) || hasOutTime(record)) return "Punch Record";
  return "Attendance Record";
}

function attendanceSourceBadgeClasses(record: PayrollOperationRecord): string {
  const status = recordStatus(record);
  if (status === "weekly_off" || status === "holiday") return "bg-indigo-50 text-indigo-700";
  if (status === "leave" || status === "lop") return "bg-amber-50 text-amber-700";
  if (status === "absent") return "bg-rose-50 text-rose-700";
  if (status === "not_recorded") return "bg-slate-100 text-slate-600";
  if (status === "missed_punch") return "bg-pink-50 text-pink-700";
  return "bg-emerald-50 text-emerald-700";
}

function displaySelfServiceAttendanceFieldCell(record: PayrollOperationRecord, field: string, value: unknown): string {
  if (field === "source_type") return attendanceSourceLabel(record);
  if (field === "location_name") return attendanceLocationDisplay(record, value);
  if (ATTENDANCE_DURATION_FIELDS.has(field) && recordStatus(record) === "missed_punch" && parseDurationCell(value) === 0) return "-";
  return displayAttendanceFieldCell(record, field, value);
}

function isAttendanceOperationPage(config: PayrollOperationPageConfig): boolean {
  return ATTENDANCE_PAGE_IDS.has(config.id);
}

function usesMonthYearDateFilter(config: PayrollOperationPageConfig): boolean {
  return config.showDateFilter === true && config.dateFilterMode === "month";
}

function attendanceDateField(config: PayrollOperationPageConfig): "attendance_date" | "check_date" {
  return config.id === "checkin" ? "check_date" : "attendance_date";
}

function recordAttendanceDate(record: PayrollOperationRecord): string {
  const raw = getRecordValue(record, "attendance_date") || getRecordValue(record, "check_date") || record.operation_date;
  return isoDateText(raw);
}

function employeeKeyFromParts(id?: unknown, code?: unknown, name?: unknown): string {
  const employeeId = String(id || "").trim();
  if (employeeId) return `id:${employeeId}`;
  const employeeCode = String(code || "").trim().toUpperCase();
  if (employeeCode) return `code:${employeeCode}`;
  const employeeName = normalizeToken(name);
  return employeeName ? `name:${employeeName}` : "";
}

function employeeKeyFromRecord(record: PayrollOperationRecord): string {
  return employeeKeyFromParts(
    record.employee_id || record.payload?.employee_id,
    record.employee_code || record.payload?.employee_code,
    record.employee_name || record.payload?.employee_name,
  );
}

function employeeKeyFromOption(option: OperationLookupOption): string {
  return employeeKeyFromParts(option.employeeId, option.employeeCode, option.employeeName || option.value);
}

function employeeAliasKeysFromParts(id?: unknown, code?: unknown, name?: unknown): string[] {
  const keys = [
    String(id || "").trim() ? `id:${String(id).trim()}` : "",
    String(code || "").trim() ? `code:${String(code).trim().toUpperCase()}` : "",
    normalizeToken(name) ? `name:${normalizeToken(name)}` : "",
  ].filter(Boolean);
  return Array.from(new Set(keys));
}

function employeeAliasKeysFromRecord(record: PayrollOperationRecord): string[] {
  return employeeAliasKeysFromParts(
    record.employee_id || record.payload?.employee_id,
    record.employee_code || record.payload?.employee_code,
    record.employee_name || record.payload?.employee_name,
  );
}

function employeeAliasKeysFromOption(option: OperationLookupOption): string[] {
  return employeeAliasKeysFromParts(option.employeeId, option.employeeCode, option.employeeName || option.value);
}

function referenceKeys(...values: unknown[]): string[] {
  return values
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .flatMap((value) => [value, normalizeToken(value)])
    .filter(Boolean);
}

function uniqueReferenceKeys(...values: unknown[]): string[] {
  return Array.from(new Set(referenceKeys(...values)));
}

function firstTextValue(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

function formatDepartmentDisplay(department: unknown, departmentCode?: unknown): string {
  const departmentText = String(department ?? "").trim();
  const codeText = String(departmentCode ?? "").trim();
  if (!departmentText) return codeText;
  if (!codeText || normalizeToken(departmentText).includes(normalizeToken(codeText))) return departmentText;
  return `${departmentText} (${codeText})`;
}

function weeklyOffRuleValue(payload: Record<string, unknown> = {}): string {
  return firstTextValue(
    payload.weekly_off_rule,
    payload.week_off_rule,
    payload.weekly_off,
    payload.week_off,
    payload.weekly_off_rule_name,
    payload.weekly_off_rule_code,
    payload.weekly_off_code,
  );
}

function buildWeeklyOffRuleMap(rows: PayrollMasterRecord[]): Map<string, string> {
  const map = new Map<string, string>();
  rows
    .filter((record) => record.is_active !== false)
    .forEach((record) => {
      const payload = record.payload || {};
      const ruleName = firstTextValue(payload.rule_name, record.display_name);
      const ruleCode = firstTextValue(payload.rule_code, record.record_code);
      const ruleText = [ruleName, ruleCode].filter(Boolean).join(" ");
      uniqueReferenceKeys(record.id, record.record_code, record.display_name, ruleName, ruleCode).forEach((key) => {
        if (ruleText) map.set(key, ruleText);
      });
    });
  return map;
}

function resolveRuleReference(rawRule: unknown, ruleMap: Map<string, string>): string {
  const text = String(rawRule ?? "").trim();
  if (!text) return "";
  for (const key of referenceKeys(text)) {
    const resolved = ruleMap.get(key);
    if (resolved) return resolved;
  }
  return text;
}

function buildRecordWeeklyOffMap(rows: PayrollMasterRecord[], ruleMap: Map<string, string>, nameFields: string[], codeFields: string[]): Map<string, string> {
  const map = new Map<string, string>();
  rows
    .filter((record) => record.is_active !== false)
    .forEach((record) => {
      const payload = record.payload || {};
      const nameValues = nameFields.map((field) => payload[field]);
      const codeValues = codeFields.map((field) => payload[field]);
      const rule = resolveRuleReference(weeklyOffRuleValue(payload), ruleMap);
      if (!rule) return;
      uniqueReferenceKeys(record.id, record.record_code, record.display_name, ...nameValues, ...codeValues).forEach((key) => {
        map.set(key, rule);
      });
    });
  return map;
}

function mergeEmployeeOption(existing: OperationLookupOption | undefined, next: OperationLookupOption): OperationLookupOption {
  if (!existing) return next;
  return {
    ...next,
    ...existing,
    value: existing.value || next.value,
    label: existing.label || next.label,
    employeeId: existing.employeeId || next.employeeId,
    employeeCode: existing.employeeCode || next.employeeCode,
    employeeName: existing.employeeName || next.employeeName,
    department: existing.department || next.department,
    departmentCode: existing.departmentCode || next.departmentCode,
    designation: existing.designation || next.designation,
    reportingManager: existing.reportingManager || next.reportingManager,
    reportingManagerId: existing.reportingManagerId || next.reportingManagerId,
    shift: existing.shift || next.shift,
    weeklyOffRule: existing.weeklyOffRule || next.weeklyOffRule,
    dateOfJoining: existing.dateOfJoining || next.dateOfJoining,
    workEmail: existing.workEmail || next.workEmail,
    personalEmail: existing.personalEmail || next.personalEmail,
  };
}

function attendanceOverviewDate(period: string): string {
  if (MONTH_RE.test(period)) {
    const end = monthEndDate(period) || currentDate();
    return end > currentDate() ? currentDate() : end;
  }
  return DATE_RE.test(period) ? period : currentDate();
}

function recordMatchesAttendancePeriod(record: PayrollOperationRecord, period: string): boolean {
  const date = recordAttendanceDate(record);
  if (!date) return false;
  if (MONTH_RE.test(period)) return date.startsWith(`${period}-`);
  return date === attendanceOverviewDate(period);
}

function usesCurrentDayAttendanceOverview(config: PayrollOperationPageConfig): boolean {
  return config.id === "daily-attendance" || config.id === "checkin";
}

function employeeOptionFromRecord(record: PayrollOperationRecord): OperationLookupOption {
  const employeeCode = String(record.employee_code || record.payload?.employee_code || "").trim();
  const employeeName = String(record.employee_name || record.payload?.employee_name || "").trim();
  const departmentCode = firstTextValue(record.payload?.department_code, record.payload?.departmentCode, record.payload?.department_record_code);
  const department = formatDepartmentDisplay(record.department || record.payload?.department || record.payload?.department_name, departmentCode);
  const designation = String(record.payload?.designation || "").trim();
  const reportingManager = String(record.payload?.reporting_manager || record.payload?.reporting_manager_name || record.payload?.reporting_to || "").trim();
  const reportingManagerId = Number(record.payload?.reporting_manager_id || 0) || undefined;
  const shift = String(record.shift || record.payload?.shift || record.payload?.shift_mapping || "").trim();
  const weeklyOffRule = firstTextValue(record.payload?.weekly_off_rule, record.payload?.weeklyOffRule);
  const dateOfJoining = isoDateText(record.payload?.date_of_joining || record.payload?.joining_date || record.payload?.join_date || record.payload?.doj);
  const employeeId = Number(record.employee_id || record.payload?.employee_id || 0) || undefined;
  const value = employeeName || employeeCode || `Employee ${record.id}`;
  return {
    value,
    label: employeeCode && employeeName ? `${employeeCode} - ${employeeName}` : value,
    employeeId,
    employeeCode,
    employeeName: value,
    department,
    departmentCode: departmentCode || undefined,
    designation,
    reportingManager,
    reportingManagerId,
    shift,
    weeklyOffRule: weeklyOffRule || undefined,
    dateOfJoining: dateOfJoining || undefined,
  };
}

function employeeOptionFromAccess(access: ReturnType<typeof usePayRollAccess>["access"]): OperationLookupOption | null {
  const employee = access?.employee;
  const employeeExtras = (employee || {}) as Record<string, unknown>;
  const employeeId = Number(access?.employee_id || employee?.id || 0) || undefined;
  const employeeCode = String(access?.employee_code || employee?.employeeCode || "").trim();
  const employeeName = String(access?.employee_name || employee?.employeeName || "").trim();
  if (!employeeId && !employeeCode && !employeeName) return null;

  const departmentCode = firstTextValue(employeeExtras.departmentCode, employeeExtras.department_code, employeeExtras.department_record_code);
  const department = formatDepartmentDisplay(employee?.department || access?.department_id || "", departmentCode);
  const designation = String(employee?.designation || access?.designation_id || "").trim();
  const reportingManager = String(employeeExtras.reportingManager || employeeExtras.reporting_manager || employeeExtras.reporting_manager_name || "").trim();
  const reportingManagerId = Number(employeeExtras.reportingManagerId || access?.reporting_manager_id || 0) || undefined;
  const shift = String(employeeExtras.shift || employeeExtras.shiftName || employeeExtras.shift_mapping || "").trim();
  const weeklyOffRule = firstTextValue(employeeExtras.weeklyOffRule, employeeExtras.weekly_off_rule);
  const dateOfJoining = isoDateText(employeeExtras.dateOfJoining || employeeExtras.date_of_joining || employeeExtras.joining_date || employeeExtras.join_date || employeeExtras.doj);
  const value = employeeName || employeeCode || `Employee ${employeeId}`;
  return {
    value,
    label: employeeCode && employeeName ? `${employeeCode} - ${employeeName}` : value,
    employeeId,
    employeeCode,
    employeeName: value,
    department,
    departmentCode: departmentCode || undefined,
    designation,
    reportingManager,
    reportingManagerId,
    shift,
    weeklyOffRule: weeklyOffRule || undefined,
    dateOfJoining: dateOfJoining || undefined,
  };
}

function attendanceRecordSortValue(record: PayrollOperationRecord): number {
  const date = record.updated_at || record.created_at || record.operation_date || recordAttendanceDate(record);
  const parsed = new Date(String(date || "")).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function filterOperationRowsBySearch(
  rows: PayrollOperationRecord[],
  config: PayrollOperationPageConfig,
  search: string,
): PayrollOperationRecord[] {
  const token = search.trim().toLowerCase();
  if (!token) return rows;
  return rows.filter((record) => {
    const haystack = [
      record.employee_name,
      record.employee_code,
      record.operation_key,
      record.status,
      ...config.listFields.map((field) => getRecordValue(record, field)),
    ].join(" ").toLowerCase();
    return haystack.includes(token);
  });
}

function sortAttendanceRowsNewestFirst(rows: PayrollOperationRecord[]): PayrollOperationRecord[] {
  return [...rows].sort((left, right) => {
    const rightDate = recordAttendanceDate(right);
    const leftDate = recordAttendanceDate(left);
    const dateCompare = rightDate.localeCompare(leftDate);
    return dateCompare || attendanceRecordSortValue(right) - attendanceRecordSortValue(left);
  });
}

function syntheticAttendanceRecord(
  config: PayrollOperationPageConfig,
  entityId: number,
  employee: OperationLookupOption,
  date: string,
  index: number,
  holidayDates: Set<string> = new Set(),
): PayrollOperationRecord {
  const dateField = attendanceDateField(config);
  const status = isHolidayDateForAttendance(date, holidayDates) ? "holiday" : "not_recorded";
  const payload: Record<string, unknown> = {
    employee_id: employee.employeeId || null,
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    designation: employee.designation || "",
    shift: employee.shift || "",
    weekly_off_rule: employee.weeklyOffRule || "",
    date_of_joining: employee.dateOfJoining || "",
    status,
    remarks: missingAttendanceRemark(status, false),
    [dateField]: date,
  };
  return {
    id: -1 * (employee.employeeId || index + 1),
    entity_id: entityId,
    employee_id: employee.employeeId || null,
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    shift: employee.shift || "",
    status,
    payload,
    ...(dateField === "attendance_date" ? { attendance_date: date } : { check_date: date }),
  };
}

function enrichAttendanceRecordForEmployee(record: PayrollOperationRecord, employee: OperationLookupOption): PayrollOperationRecord {
  const employeeCode = employee.employeeCode || record.employee_code || String(record.payload?.employee_code || "");
  const employeeName = employee.employeeName || record.employee_name || String(record.payload?.employee_name || employee.value || "");
  const departmentCode = employee.departmentCode || firstTextValue(record.payload?.department_code, record.payload?.departmentCode, record.payload?.department_record_code);
  const department = employee.department || formatDepartmentDisplay(record.department || record.payload?.department || record.payload?.department_name || "", departmentCode);
  const designation = employee.designation || String(record.payload?.designation || "");
  const shift = employee.shift || record.shift || String(record.payload?.shift || record.payload?.shift_mapping || "");
  const weeklyOffRule = employee.weeklyOffRule || firstTextValue(record.payload?.weekly_off_rule, record.payload?.weeklyOffRule);
  const payload = {
    ...(record.payload || {}),
    employee_id: employee.employeeId || record.employee_id || record.payload?.employee_id || null,
    employee_code: employeeCode,
    employee_name: employeeName,
    department,
    department_code: departmentCode || "",
    designation,
    shift,
    weekly_off_rule: weeklyOffRule || "",
    date_of_joining: employee.dateOfJoining || record.payload?.date_of_joining || "",
  };
  return {
    ...record,
    employee_id: employee.employeeId || record.employee_id || null,
    employee_code: employeeCode,
    employee_name: employeeName,
    department,
    shift,
    payload,
  };
}

function normalizeSelfServiceAttendanceRecord(record: PayrollOperationRecord, employee: OperationLookupOption): PayrollOperationRecord {
  const enriched = enrichAttendanceRecordForEmployee(record, employee);
  if (!isGeneratedMissingAttendanceRecord(enriched)) return enriched;
  const attendanceDate = recordAttendanceDate(enriched);
  if (!attendanceDate) return enriched;
  const currentStatus = recordStatus(enriched);
  const nextStatus = attendanceDate >= currentDate()
    ? "not_recorded"
    : isWeeklyOffDateForEmployee(attendanceDate, employee)
      ? "weekly_off"
      : currentStatus === "not_recorded"
        ? "absent"
        : currentStatus;
  if (nextStatus === currentStatus) return enriched;
  const payload = {
    ...(enriched.payload || {}),
    status: nextStatus,
    final_status: nextStatus,
    final_attendance_status: nextStatus,
    remarks: nextStatus === "weekly_off"
      ? "System-generated weekly off from employee weekly-off rule."
      : nextStatus === "absent"
        ? "System-generated absent because no check-in/check-out was recorded for this completed date."
        : "Attendance is not recorded yet for this date.",
  };
  return {
    ...enriched,
    status: nextStatus,
    final_status: nextStatus,
    final_attendance_status: nextStatus,
    payload,
  };
}

function monthStartDate(month: string): string | null {
  return MONTH_RE.test(month) ? `${month}-01` : null;
}

function monthEndDate(month: string): string | null {
  const start = monthStartDate(month);
  if (!start) return null;
  const date = new Date(`${start}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  date.setMonth(date.getMonth() + 1);
  date.setDate(0);
  return localDateText(date);
}

function localDateRange(startDate: string, endDate: string): string[] {
  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || endDate < startDate) return [];
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  const dates: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 366) {
    dates.push(localDateText(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function attendanceMonthDates(month: string, employee: OperationLookupOption): string[] {
  const start = monthStartDate(month);
  const monthEnd = monthEndDate(month);
  if (!start || !monthEnd) return [];
  const today = currentDate();
  const end = monthEnd > today ? today : monthEnd;
  const joinedOn = employee.dateOfJoining && DATE_RE.test(employee.dateOfJoining) ? employee.dateOfJoining : "";
  const effectiveStart = joinedOn && joinedOn > start ? joinedOn : start;
  return localDateRange(effectiveStart, end);
}

function weekNumberInMonth(dateText: string): number {
  const day = Number(dateText.slice(8, 10));
  return Math.ceil(day / 7);
}

function isWeeklyOffDateByRule(dateText: string, ruleText?: string): boolean {
  const date = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(date.getTime())) return false;
  const day = date.getDay();
  const rule = normalizeStatusKey(ruleText || "Sunday Only");
  if (!rule || rule.includes("no_fixed") || rule.includes("rotational")) return false;
  if (rule.includes("sat_sun") || (rule.includes("saturday") && rule.includes("sunday"))) return day === 0 || day === 6;
  if (rule.includes("fri_sat") || (rule.includes("friday") && rule.includes("saturday"))) return day === 5 || day === 6;
  if ((rule.includes("alt_sat") || rule.includes("alternate_saturday") || (rule.includes("alternate") && rule.includes("saturday")))) {
    return day === 0 || (day === 6 && [2, 4].includes(weekNumberInMonth(dateText)));
  }
  if (rule.includes("sun_only") || rule.includes("sunday")) return day === 0;
  if (rule.includes("saturday")) return day === 6;
  if (rule.includes("friday")) return day === 5;
  if (rule.includes("thursday")) return day === 4;
  if (rule.includes("wednesday")) return day === 3;
  if (rule.includes("tuesday")) return day === 2;
  if (rule.includes("monday")) return day === 1;
  return false;
}

function isWeeklyOffDateForEmployee(dateText: string, employee: OperationLookupOption): boolean {
  return isWeeklyOffDateByRule(dateText, employee.weeklyOffRule);
}

function isHolidayDateForAttendance(dateText: string, holidayDates: Set<string>): boolean {
  return holidayDates.has(dateText);
}

function missingAttendanceStatus(dateText: string, employee: OperationLookupOption, holidayDates: Set<string>): string {
  if (isHolidayDateForAttendance(dateText, holidayDates)) return "holiday";
  return isWeeklyOffDateForEmployee(dateText, employee) ? "weekly_off" : "absent";
}

function missingAttendanceRemark(status: string, completedDate: boolean): string {
  if (status === "holiday") return "System-generated holiday from Holiday Settings.";
  if (status === "weekly_off") return "System-generated weekly off from employee weekly-off rule.";
  if (status === "absent") return "System-generated absent because no check-in/check-out was recorded for this completed date.";
  return completedDate ? "No attendance was recorded for this completed date." : "Attendance is not recorded yet for this date.";
}

function syntheticAttendanceDetailRecord(
  config: PayrollOperationPageConfig,
  entityId: number,
  employee: OperationLookupOption,
  date: string,
  index: number,
  holidayDates: Set<string> = new Set(),
): PayrollOperationRecord {
  const dateField = attendanceDateField(config);
  const completedDate = date < currentDate();
  const status = isHolidayDateForAttendance(date, holidayDates)
    ? "holiday"
    : completedDate ? missingAttendanceStatus(date, employee, holidayDates) : "not_recorded";
  const payload: Record<string, unknown> = {
    source: "attendance_detail_missing_day",
    employee_id: employee.employeeId || null,
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    designation: employee.designation || "",
    shift: employee.shift || "",
    weekly_off_rule: employee.weeklyOffRule || "",
    date_of_joining: employee.dateOfJoining || "",
    work_hours: "00:00",
    ot_hours: "00:00",
    late_by: "",
    early_exit: "",
    status,
    remarks: missingAttendanceRemark(status, completedDate),
    [dateField]: date,
  };
  const numericDate = Number(date.replace(/-/g, "")) || index + 1;
  return {
    id: -1 * ((numericDate * 1000) + index + 1),
    entity_id: entityId,
    employee_id: employee.employeeId || null,
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    shift: employee.shift || "",
    work_hours: "00:00",
    ot_hours: "00:00",
    late_by: "",
    early_exit: "",
    status,
    payload,
    ...(dateField === "attendance_date" ? { attendance_date: date } : { check_date: date }),
  };
}

function syntheticSelfServiceAttendanceRecord(
  config: PayrollOperationPageConfig,
  entityId: number,
  employee: OperationLookupOption,
  date: string,
  index: number,
  holidayDates: Set<string> = new Set(),
): PayrollOperationRecord {
  const dateField = attendanceDateField(config);
  const completedDate = date < currentDate();
  const status = isHolidayDateForAttendance(date, holidayDates)
    ? "holiday"
    : completedDate ? missingAttendanceStatus(date, employee, holidayDates) : "not_recorded";
  const payload: Record<string, unknown> = {
    source: "self_service_attendance_missing_day",
    employee_id: employee.employeeId || null,
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    designation: employee.designation || "",
    shift: employee.shift || "",
    weekly_off_rule: employee.weeklyOffRule || "",
    date_of_joining: employee.dateOfJoining || "",
    work_hours: "00:00",
    ot_hours: "00:00",
    late_by: "",
    early_exit: "",
    status,
    remarks: missingAttendanceRemark(status, completedDate),
    [dateField]: date,
  };
  const numericDate = Number(date.replace(/-/g, "")) || index + 1;
  return {
    id: -1 * ((numericDate * 1000) + index + 1),
    entity_id: entityId,
    employee_id: employee.employeeId || null,
    employee_code: employee.employeeCode || "",
    employee_name: employee.employeeName || employee.value,
    department: employee.department || "",
    shift: employee.shift || "",
    work_hours: "00:00",
    ot_hours: "00:00",
    late_by: "",
    early_exit: "",
    status,
    payload,
    ...(dateField === "attendance_date" ? { attendance_date: date } : { check_date: date }),
  };
}

function buildAttendanceDetailTimelineRows({
  config,
  records,
  employee,
  entityId,
  month,
  holidayDates,
}: {
  config: PayrollOperationPageConfig;
  records: PayrollOperationRecord[];
  employee: OperationLookupOption;
  entityId: number | null;
  month: string;
  holidayDates: Set<string>;
}): PayrollOperationRecord[] {
  const employeeRows = records
    .filter((record) => recordMatchesEmployee(record, employee))
    .map((record) => enrichAttendanceRecordForEmployee(record, employee))
    .sort((a, b) => attendanceRecordSortValue(b) - attendanceRecordSortValue(a));
  const dateMap = new Map<string, PayrollOperationRecord>();
  employeeRows.forEach((record) => {
    const date = recordAttendanceDate(record);
    if (date && !dateMap.has(date)) dateMap.set(date, record);
  });

  const monthDates = entityId ? attendanceMonthDates(month, employee) : [];
  const timelineRows = monthDates.map((date, index) => (
    dateMap.get(date) || syntheticAttendanceDetailRecord(config, entityId || 0, employee, date, index, holidayDates)
  ));

  const timelineDateSet = new Set(monthDates);
  const outsideRows = employeeRows.filter((record) => !timelineDateSet.has(recordAttendanceDate(record)));
  return [...timelineRows, ...outsideRows].sort((a, b) => {
    const dateCompare = recordAttendanceDate(b).localeCompare(recordAttendanceDate(a));
    return dateCompare || attendanceRecordSortValue(b) - attendanceRecordSortValue(a);
  });
}

function buildSelfServiceAttendanceTimelineRows({
  config,
  records,
  employee,
  entityId,
  month,
  holidayDates,
}: {
  config: PayrollOperationPageConfig;
  records: PayrollOperationRecord[];
  employee: OperationLookupOption;
  entityId: number | null;
  month: string;
  holidayDates: Set<string>;
}): PayrollOperationRecord[] {
  const employeeRows = records
    .filter((record) => recordMatchesEmployee(record, employee))
    .map((record) => normalizeSelfServiceAttendanceRecord(record, employee))
    .sort((a, b) => attendanceRecordSortValue(b) - attendanceRecordSortValue(a));
  const dateMap = new Map<string, PayrollOperationRecord>();
  employeeRows.forEach((record) => {
    const date = recordAttendanceDate(record);
    if (date && !dateMap.has(date)) dateMap.set(date, record);
  });

  const monthDates = entityId ? attendanceMonthDates(month, employee) : [];
  const timelineRows = monthDates.map((date, index) => (
    dateMap.get(date) || syntheticSelfServiceAttendanceRecord(config, entityId || 0, employee, date, index, holidayDates)
  ));
  return timelineRows.sort((a, b) => {
    const dateCompare = recordAttendanceDate(b).localeCompare(recordAttendanceDate(a));
    return dateCompare || attendanceRecordSortValue(b) - attendanceRecordSortValue(a);
  });
}

function selfServiceAttendanceListFields(config: PayrollOperationPageConfig): string[] {
  const fields = [...config.listFields];
  const insertAfter = (field: string, afterField: string) => {
    if (fields.includes(field)) return;
    const afterIndex = fields.indexOf(afterField);
    fields.splice(afterIndex >= 0 ? afterIndex + 1 : fields.length, 0, field);
  };
  const insertBefore = (field: string, beforeField: string) => {
    if (fields.includes(field)) return;
    const beforeIndex = fields.indexOf(beforeField);
    fields.splice(beforeIndex >= 0 ? beforeIndex : fields.length, 0, field);
  };
  insertAfter("shift", "department");
  insertBefore("source_type", "status");
  return fields;
}

function buildAdminAttendanceOverviewRows({
  config,
  records,
  employees,
  entityId,
  period,
  includeSynthetic,
  holidayDates,
}: {
  config: PayrollOperationPageConfig;
  records: PayrollOperationRecord[];
  employees: OperationLookupOption[];
  entityId: number;
  period: string;
  includeSynthetic: boolean;
  holidayDates: Set<string>;
}): PayrollOperationRecord[] {
  const employeeMap = new Map<string, OperationLookupOption>();
  const employeeAliases = new Map<string, string>();
  const resolveEmployeeKey = (keys: string[]) => {
    for (const key of keys) {
      const canonical = employeeAliases.get(key);
      if (canonical && employeeMap.has(canonical)) return canonical;
    }
    for (const key of keys) {
      if (employeeMap.has(key)) return key;
    }
    return keys[0] || "";
  };
  const rememberEmployeeKeys = (canonicalKey: string, keys: string[]) => {
    if (!canonicalKey) return;
    keys.forEach((key) => employeeAliases.set(key, canonicalKey));
  };
  const upsertEmployee = (employee: OperationLookupOption) => {
    const keys = employeeAliasKeysFromOption(employee);
    const canonicalKey = resolveEmployeeKey(keys);
    if (!canonicalKey) return;
    employeeMap.set(canonicalKey, mergeEmployeeOption(employeeMap.get(canonicalKey), employee));
    rememberEmployeeKeys(canonicalKey, keys);
  };

  employees.forEach((employee) => {
    upsertEmployee(employee);
  });
  records.forEach((record) => {
    upsertEmployee(employeeOptionFromRecord(record));
  });

  const overviewDate = attendanceOverviewDate(period);
  const scopedRecords = sortAttendanceRowsNewestFirst(
    records.filter((record) => (
      usesCurrentDayAttendanceOverview(config)
        ? recordAttendanceDate(record) === overviewDate
        : recordMatchesAttendancePeriod(record, period)
    )),
  );
  const recordMap = new Map<string, PayrollOperationRecord>();
  scopedRecords.forEach((record) => {
    const keys = employeeAliasKeysFromRecord(record);
    const canonicalKey = resolveEmployeeKey(keys);
    if (!canonicalKey) return;
    rememberEmployeeKeys(canonicalKey, keys);
    upsertEmployee(employeeOptionFromRecord(record));
    if (!recordMap.has(canonicalKey)) recordMap.set(canonicalKey, record);
  });

  const employeeRows = Array.from(employeeMap.entries()).map(([key, employee], index) => {
    return recordMap.get(key) || (includeSynthetic ? syntheticAttendanceRecord(config, entityId, employee, overviewDate, index, holidayDates) : null);
  }).filter((record): record is PayrollOperationRecord => record !== null);

  if (employeeRows.length) return employeeRows;
  return scopedRecords;
}

function escapeCsv(value: string): string {
  if (!/[",\n\r]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function triggerDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function formatStatus(value: string): string {
  const specialLabels: Record<string, string> = {
    weekly_off: "Week Off",
    week_off: "Week Off",
    wfh: "WFH",
    lop: "LOP",
    not_recorded: "Not Recorded",
  };
  const normalized = normalizeStatusKey(value);
  if (specialLabels[normalized]) return specialLabels[normalized];
  return value
    .replace(/[-_]+/g, " ")
    .split(" ")
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ");
}

function statusClasses(status: string): string {
  const normalized = normalizeStatusKey(status);
  const attendanceStatusClasses: Record<string, string> = {
    present: "bg-[#DCFCE7] text-[#15803D]",
    absent: "bg-[#FEE2E2] text-[#DC2626]",
    leave: "bg-[#FEF3C7] text-[#D97706]",
    holiday: "bg-[#EDE9FE] text-[#7C3AED]",
    weekly_off: "bg-[#E0E7FF] text-[#4F46E5]",
    "week off": "bg-[#E0E7FF] text-[#4F46E5]",
    half_day: "bg-[#FEF3C7] text-[#CA8A04]",
    "half day": "bg-[#FEF3C7] text-[#CA8A04]",
    lop: "bg-[#FECACA] text-[#B91C1C]",
    missed_punch: "bg-[#FCE7F3] text-[#DB2777]",
    "missed punch": "bg-[#FCE7F3] text-[#DB2777]",
    wfh: "bg-[#CFFAFE] text-[#0891B2]",
    checked_in: "bg-[#D1FAE5] text-[#059669]",
    "checked in": "bg-[#D1FAE5] text-[#059669]",
    checked_out: "bg-[#D1FAE5] text-[#047857]",
    "checked out": "bg-[#D1FAE5] text-[#047857]",
    late_arrival: "bg-[#FEF9C3] text-[#A16207]",
    "late arrival": "bg-[#FEF9C3] text-[#A16207]",
    late: "bg-[#FEF9C3] text-[#A16207]",
    early_exit: "bg-[#FED7AA] text-[#C2410C]",
    "early exit": "bg-[#FED7AA] text-[#C2410C]",
    not_recorded: "bg-slate-100 text-slate-600",
    "not recorded": "bg-slate-100 text-slate-600",
  };
  if (attendanceStatusClasses[normalized]) return attendanceStatusClasses[normalized];
  if (["approved", "completed", "processed", "imported", "ready_for_payout", "checked_in", "checked_out"].includes(normalized)) {
    return "bg-[#DCFCE7] text-[#15803D]";
  }
  if (["rejected", "failed"].includes(normalized)) return "bg-[#FEE2E2] text-[#DC2626]";
  if (["cancelled", "locked", "locked_for_review"].includes(normalized)) return "bg-slate-100 text-slate-700";
  return "bg-amber-50 text-amber-700";
}

const ATTENDANCE_BADGE_BASE_CLASSES = "inline-flex h-5 items-center whitespace-nowrap rounded-full px-2.5 text-[10px] font-semibold leading-none";

function statusBadgeLabel(status: string): string {
  return formatStatus(status || "pending").toUpperCase();
}

function payloadMinutes(record: PayrollOperationRecord, field: string): number {
  const raw = record.payload?.[field];
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? numeric : parseDurationCell(raw);
}

function attendanceMetricBadgeClasses(record: PayrollOperationRecord, field: string, value: unknown, displayValue = displayAttendanceFieldCell(record, field, value)): string | null {
  if (!displayValue || displayValue === "-") return null;

  if (["in_time", "check_in_time"].includes(field)) {
    return payloadMinutes(record, "late_by_minutes") > 0 ? "bg-[#FEF9C3] text-[#A16207]" : "bg-[#DCFCE7] text-[#15803D]";
  }

  if (["out_time", "check_out_time"].includes(field)) {
    return payloadMinutes(record, "early_exit_minutes") > 0 ? "bg-[#FED7AA] text-[#C2410C]" : "bg-[#D1FAE5] text-[#047857]";
  }

  if (field === "work_hours") {
    const status = recordStatus(record);
    if (["weekly_off", "holiday", "leave", "wfh", "not_recorded", "cancelled"].includes(status)) {
      return "bg-slate-100 text-slate-500";
    }
    const workMinutes = parseDurationCell(value);
    const fullDayMinutes = payloadMinutes(record, "full_day_minutes") || payloadMinutes(record, "shift_minutes") || 9 * 60;
    const halfDayMinutes = payloadMinutes(record, "half_day_minutes") || Math.min(4 * 60, Math.floor(fullDayMinutes / 2));
    if (workMinutes >= fullDayMinutes) return "bg-[#DCFCE7] text-[#15803D]";
    if (workMinutes >= halfDayMinutes) return "bg-[#FEF3C7] text-[#CA8A04]";
    return "bg-[#FEE2E2] text-[#DC2626]";
  }

  if (field === "ot_hours") {
    return parseDurationCell(value) > 0 ? "bg-[#DBEAFE] text-[#2563EB]" : null;
  }

  if (field === "late_by") {
    return payloadMinutes(record, "late_by_minutes") > 0 || parseDurationCell(value) > 0 ? "bg-[#FEF3C7] text-[#CA8A04]" : null;
  }

  if (field === "early_exit") {
    return payloadMinutes(record, "early_exit_minutes") > 0 || parseDurationCell(value) > 0 ? "bg-[#FED7AA] text-[#C2410C]" : null;
  }

  return null;
}

function isLeaveApplication(config: PayrollOperationPageConfig): boolean {
  return config.id === "leave-applications";
}

function isLeaveSummary(config: PayrollOperationPageConfig): boolean {
  return config.id === "leave-summary";
}

function isLeaveExperience(config: PayrollOperationPageConfig): boolean {
  return isLeaveApplication(config) || isLeaveSummary(config);
}

function isSelfServiceApprovalPage(config: PayrollOperationPageConfig): boolean {
  return SELF_SERVICE_APPROVAL_PAGE_IDS.has(config.id);
}

function isLeaveLockedStatus(status?: string | null): boolean {
  return LEAVE_LOCKED_STATUSES.has(String(status || "").toLowerCase());
}

function isSelfServiceEditableStatus(status?: string | null): boolean {
  return SELF_SERVICE_EDITABLE_STATUSES.has(String(status || "").toLowerCase());
}

function shouldHideSelfServiceField(config: PayrollOperationPageConfig, field: PayrollOperationFieldConfig): boolean {
  if (SELF_SERVICE_ADMIN_FIELDS.has(field.name)) return true;
  return config.id === "missed-punch" && ["requested_in_time", "requested_out_time"].includes(field.name);
}

function selfServiceField(field: PayrollOperationFieldConfig): PayrollOperationFieldConfig {
  if (SELF_SERVICE_EMPLOYEE_FIELDS.has(field.name) || field.name === "entity") {
    return {
      ...field,
      type: "text",
      readOnly: true,
      required: field.required && field.name !== "email" ? field.required : false,
      dynamicSource: undefined,
      placeholder: "Auto-filled",
      label: field.name === "reporting_to" ? "Reporting Manager" : field.label,
    };
  }
  return field;
}

function selfServiceExtraFields(config: PayrollOperationPageConfig): PayrollOperationFieldConfig[] {
  const fields: PayrollOperationFieldConfig[] = [
    { name: "email", label: "Email", type: "text", readOnly: true, placeholder: "Auto-filled" },
  ];
  if (["leave-applications", "comp-off-request", "wfh-approval"].includes(config.id)) {
    fields.push({ name: "reporting_manager", label: "Reporting Manager", type: "text", readOnly: true, placeholder: "Auto-filled" });
  }
  if (config.id === "missed-punch") {
    fields.push(
      { name: "punch_type", label: "Punch Type", type: "select", required: true, defaultValue: "check_in", options: [
        { value: "check_in", label: "Check In" },
        { value: "check_out", label: "Check Out" },
        { value: "both", label: "Both" },
      ] },
      { name: "requested_time", label: "Requested Time", type: "time", required: true },
      { name: "attachment_placeholder", label: "Attachment", type: "file" },
    );
  }
  if (config.id === "comp-off-request") {
    fields.push(
      { name: "work_hours", label: "Work Hours", type: "number" },
      { name: "attachment_placeholder", label: "Attachment", type: "file" },
    );
  }
  if (config.id === "wfh-approval") {
    fields.push(
      { name: "contact_number", label: "Contact Number", type: "text" },
      { name: "attachment_placeholder", label: "Attachment", type: "file" },
    );
  }
  return fields;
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

async function safeFetchMasterRows(apiPath: string, entityId: number): Promise<PayrollMasterRecord[]> {
  try {
    return await fetchMasterRecords(apiPath, entityId);
  } catch {
    return [];
  }
}

async function fetchEmployeeOptionsForEntity(entityId: number): Promise<OperationLookupOption[]> {
  const [rows, shiftRows, leaveTemplateRows, attendanceSettingRows, weeklyOffRuleRows] = await Promise.all([
    fetchMasterRecords("/payroll/employee-management/employees", entityId),
    safeFetchMasterRows("/payroll/attendance-management/shifts", entityId),
    safeFetchMasterRows("/payroll/leave-management/leave-templates", entityId),
    safeFetchMasterRows("/payroll/attendance-management/general-settings", entityId),
    safeFetchMasterRows("/payroll/leave-management/weekly-off-rules", entityId),
  ]);
  const weeklyOffRuleMap = buildWeeklyOffRuleMap(weeklyOffRuleRows);
  const shiftWeeklyOffMap = buildRecordWeeklyOffMap(shiftRows, weeklyOffRuleMap, ["shift_name"], ["shift_code"]);
  const leaveTemplateWeeklyOffMap = buildRecordWeeklyOffMap(leaveTemplateRows, weeklyOffRuleMap, ["template_name"], ["template_code"]);
  const attendanceSettingsRule = resolveRuleReference(
    weeklyOffRuleValue(
      attendanceSettingRows
        .filter((record) => record.is_active !== false)
        .sort((left, right) => new Date(String(right.updated_at || "")).getTime() - new Date(String(left.updated_at || "")).getTime())[0]?.payload || {},
    ),
    weeklyOffRuleMap,
  );
  const seen = new Set<string>();
  return rows
    .filter(isActiveEmployeeRecord)
    .map((record) => {
      const payload = record.payload || {};
      const employeeCode = String(payload.employee_code || record.record_code || "").trim();
      const employeeName = String(payload.display_name || payload.employee_name || record.display_name || "").trim();
      const departmentCode = firstTextValue(payload.department_code, payload.departmentCode, payload.department_record_code);
      const department = formatDepartmentDisplay(payload.department || payload.department_name || payload.employee_department || "", departmentCode);
      const designation = String(payload.designation || payload.designation_name || "").trim();
      const reportingManager = String(payload.reporting_manager || payload.reporting_manager_name || payload.reporting_to || "").trim();
      const reportingManagerId = Number(payload.reporting_manager_id || 0) || undefined;
      const shift = String(payload.shift_mapping || payload.shift || "").trim();
      const leaveTemplate = firstTextValue(payload.leave_template_mapping, payload.leave_template, payload.leave_template_id);
      const shiftRule = referenceKeys(shift).map((key) => shiftWeeklyOffMap.get(key)).find(Boolean) || "";
      const templateRule = referenceKeys(leaveTemplate).map((key) => leaveTemplateWeeklyOffMap.get(key)).find(Boolean) || "";
      const employeeRule = resolveRuleReference(weeklyOffRuleValue(payload), weeklyOffRuleMap);
      const weeklyOffRule = firstTextValue(shiftRule, employeeRule, templateRule, attendanceSettingsRule, "Sunday Only");
      const dateOfJoining = isoDateText(payload.date_of_joining || payload.joining_date || payload.join_date || payload.doj);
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
        departmentCode: departmentCode || undefined,
        designation,
        reportingManager,
        reportingManagerId,
        shift,
        weeklyOffRule,
        dateOfJoining: dateOfJoining || undefined,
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

async function fetchAttendanceThresholdsForEntity(entityId: number): Promise<AttendanceThresholds | null> {
  const rows = await safeFetchMasterRows("/payroll/attendance-management/general-settings", entityId);
  const payload = rows
    .filter((record) => record.is_active !== false)
    .sort((left, right) => new Date(String(right.updated_at || "")).getTime() - new Date(String(left.updated_at || "")).getTime())[0]?.payload;
  return payload ? attendanceThresholdsFromPayload(payload) : null;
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
    reporting_manager: employee.reportingManager || "",
    reporting_to: employee.reportingManager || "",
    email: employee.workEmail || employee.personalEmail || "",
    employee_email: employee.workEmail || employee.personalEmail || "",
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

function validate(
  config: PayrollOperationPageConfig,
  values: FormValues,
  holidayDates: Set<string> = new Set(),
  fields: PayrollOperationFieldConfig[] = config.fields,
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const raw = values[field.name];
    if (field.required && !hasValue(raw)) {
      errors[field.name] = `${field.label} is required.`;
      continue;
    }

    if (!hasValue(raw)) continue;
    const value = String(raw).trim();
    const lowerName = field.name.toLowerCase();

    if (field.type === "date") {
      if (!DATE_RE.test(value)) {
        errors[field.name] = "Enter a valid date.";
      } else if (value > currentDate()) {
        errors[field.name] = "Future dates are not allowed.";
      }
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

function shouldUseCompactTextarea(fieldName: string): boolean {
  const normalizedName = fieldName.toLowerCase();
  return ["description", "reason", "remark", "message", "comment"].some((keyword) => normalizedName.includes(keyword));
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
      <label className={`block ${spanFull ? "sm:col-span-2 xl:col-span-4" : "sm:col-span-2 xl:col-span-2"}`}>
        <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
        <textarea
          value={textValue}
          disabled={fieldDisabled}
          rows={field.rows || (spanFull ? 3 : 2)}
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
        max={field.type === "date" ? currentDate() : undefined}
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
    <section className="sm:col-span-2 xl:col-span-4 rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-[#FDFCFF] to-sky-50 p-4 shadow-sm">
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
    ...(summary.lopDays !== undefined ? [{ label: "LOP Days", value: summary.lopDays ?? 0, tone: "text-rose-700", bg: "from-red-50 to-white" }] : []),
  ];

  return (
    <section className="sm:col-span-2 xl:col-span-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
    <section className="sm:col-span-2 xl:col-span-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-900">Approval Timeline</p>
          <p className="mt-1 text-xs text-slate-500">Status and approver remarks are system-managed.</p>
        </div>
        <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} ${statusClasses(record.status)}`}>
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
    <section className="sm:col-span-2 xl:col-span-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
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
                  <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} ${statusClasses(record.status)}`}>{statusBadgeLabel(record.status)}</span>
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

const LIVE_PUNCH_STATUS_KEYS = new Set(["checked_in", "checked_out"]);
const FINAL_PRIORITY_STATUS_KEYS = new Set(["holiday", "weekly_off", "leave", "lop"]);
const DEFAULT_FULL_DAY_MINUTES = 8 * 60;
const DEFAULT_HALF_DAY_MINUTES = 4 * 60;

function attendanceThresholdMinutes(value: unknown, fallback: number): number {
  const minutes = parseDurationCell(value);
  return minutes > 0 ? minutes : fallback;
}

function attendanceThresholdsFromPayload(payload: Record<string, unknown> = {}): AttendanceThresholds {
  return {
    fullDayMinutes: attendanceThresholdMinutes(payload.full_day_minutes ?? payload.full_day_minimum_hours, DEFAULT_FULL_DAY_MINUTES),
    halfDayMinutes: attendanceThresholdMinutes(payload.half_day_minutes ?? payload.half_day_minimum_hours, DEFAULT_HALF_DAY_MINUTES),
  };
}

function resolveAttendanceThresholdsForRecord(record: PayrollOperationRecord, overrides?: AttendanceThresholds | null): AttendanceThresholds {
  if (overrides) return overrides;
  return attendanceThresholdsFromPayload(record.payload || {});
}

function firstStatusText(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

function parseAttendanceTimeMinutes(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!text || text === "-") return null;
  const match = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[4]?.toUpperCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  if (hour < 0 || hour > 23) return null;
  return hour * 60 + minute;
}

function attendanceWorkMinutes(record: PayrollOperationRecord): number {
  const explicit = parseDurationCell(getRecordValue(record, "work_hours"));
  if (explicit > 0) return explicit;
  const inTime = parseAttendanceTimeMinutes(getRecordValue(record, "in_time") || getRecordValue(record, "check_in_time"));
  const outTime = parseAttendanceTimeMinutes(getRecordValue(record, "out_time") || getRecordValue(record, "check_out_time"));
  if (inTime === null || outTime === null) return explicit;
  return outTime >= inTime ? outTime - inTime : outTime + (24 * 60) - inTime;
}

function derivePreviousFinalAttendanceStatus(record: PayrollOperationRecord, thresholds?: AttendanceThresholds | null): string {
  const priorityStatus = [
    record.final_attendance_status,
    record.payload?.final_attendance_status,
    record.final_status,
    record.payload?.final_status,
    record.status,
    record.payload?.status,
  ].map(normalizeStatusKey).find((status) => FINAL_PRIORITY_STATUS_KEYS.has(status));
  if (priorityStatus) return priorityStatus;
  const hasCheckIn = Boolean(getRecordValue(record, "in_time") || getRecordValue(record, "check_in_time"));
  const hasCheckOut = Boolean(getRecordValue(record, "out_time") || getRecordValue(record, "check_out_time"));
  if ((hasCheckIn && !hasCheckOut) || (!hasCheckIn && hasCheckOut)) return "missed_punch";
  const workMinutes = attendanceWorkMinutes(record);
  const resolvedThresholds = resolveAttendanceThresholdsForRecord(record, thresholds);
  if (workMinutes >= resolvedThresholds.fullDayMinutes) return "present";
  if (workMinutes >= resolvedThresholds.halfDayMinutes) return "half_day";
  return "absent";
}

function deriveLivePunchStatus(record: PayrollOperationRecord, thresholds?: AttendanceThresholds | null): string {
  if (!hasInTime(record) && !hasOutTime(record)) return "";
  if (hasInTime(record) && !hasOutTime(record)) return "checked_in";
  if (hasInTime(record) && hasOutTime(record)) return derivePreviousFinalAttendanceStatus(record, thresholds);
  return "missed_punch";
}

function recordStatusValue(record: PayrollOperationRecord, thresholds?: AttendanceThresholds | null): string {
  const attendanceDate = recordAttendanceDate(record);
  const isToday = Boolean(attendanceDate && attendanceDate === currentDate());
  const finalStatus = firstStatusText(record.final_status, record.payload?.final_status);
  const finalStatusKey = normalizeStatusKey(finalStatus);
  if (isToday && ["not_recorded", "absent"].includes(finalStatusKey)) {
    const liveStatus = deriveLivePunchStatus(record, thresholds);
    if (liveStatus) return liveStatus;
  }
  if (finalStatus && (isToday || !LIVE_PUNCH_STATUS_KEYS.has(finalStatusKey))) return finalStatus;

  const activityStatus = firstStatusText(record.activity_status, record.payload?.activity_status);
  if (isToday && activityStatus) return activityStatus;

  const storedFinalStatus = firstStatusText(record.final_attendance_status, record.payload?.final_attendance_status);
  const storedFinalStatusKey = normalizeStatusKey(storedFinalStatus);
  if (isToday && ["not_recorded", "absent"].includes(storedFinalStatusKey)) {
    const liveStatus = deriveLivePunchStatus(record, thresholds);
    if (liveStatus) return liveStatus;
  }
  if (storedFinalStatus && !LIVE_PUNCH_STATUS_KEYS.has(storedFinalStatusKey)) return storedFinalStatus;

  const rawStatus = firstStatusText(record.status, record.payload?.status);
  const rawStatusKey = normalizeStatusKey(rawStatus);
  if (isToday && ["not_recorded", "absent"].includes(rawStatusKey) && (hasInTime(record) || hasOutTime(record))) {
    return deriveLivePunchStatus(record, thresholds);
  }
  if (attendanceDate && attendanceDate < currentDate() && LIVE_PUNCH_STATUS_KEYS.has(rawStatusKey)) {
    return derivePreviousFinalAttendanceStatus(record, thresholds);
  }
  return finalStatus || rawStatus;
}

function recordStatus(record: PayrollOperationRecord, thresholds?: AttendanceThresholds | null): string {
  return normalizeStatusKey(recordStatusValue(record, thresholds));
}

function normalizeCompletedAttendanceRecordStatus(record: PayrollOperationRecord, thresholds?: AttendanceThresholds | null): PayrollOperationRecord {
  const attendanceDate = recordAttendanceDate(record);
  if (!attendanceDate || attendanceDate >= currentDate()) return record;
  if (!hasInTime(record) && !hasOutTime(record)) return record;
  const nextStatus = derivePreviousFinalAttendanceStatus(record, thresholds);
  if (!nextStatus || nextStatus === recordStatus(record, thresholds)) return record;
  const payload = {
    ...(record.payload || {}),
    status: nextStatus,
    final_status: nextStatus,
    final_attendance_status: nextStatus,
  };
  return {
    ...record,
    status: nextStatus,
    final_status: nextStatus,
    final_attendance_status: nextStatus,
    payload,
  };
}

function isRecordWeeklyOffDate(record: PayrollOperationRecord): boolean {
  const attendanceDate = recordAttendanceDate(record);
  if (!attendanceDate) return recordStatus(record) === "weekly_off";
  return recordStatus(record) === "weekly_off" || isWeeklyOffDateByRule(attendanceDate, weeklyOffRuleValue(record.payload || {}));
}

function compOffValueForAttendanceRecord(record: PayrollOperationRecord): number {
  if (!isRecordWeeklyOffDate(record)) return 0;
  const status = recordStatus(record);
  if (status === "present") return 1;
  if (status === "half_day") return 0.5;
  return 0;
}

function isGeneratedMissingAttendanceRecord(record: PayrollOperationRecord): boolean {
  const source = normalizeToken(record.payload?.source);
  if (record.id <= 0 || GENERATED_ATTENDANCE_SOURCES.has(source)) return true;
  if (String(record.operation_key || "").toUpperCase().startsWith("AUTO-ABSENT-")) return true;

  const status = recordStatus(record);
  const noPunchTimes = !hasInTime(record) && !hasOutTime(record);
  const noHours = parseDurationCell(getRecordValue(record, "work_hours")) === 0 && parseDurationCell(getRecordValue(record, "ot_hours")) === 0;
  return noPunchTimes && noHours && ["absent", "weekly_off", "holiday", "not_recorded"].includes(status);
}

function hasOutTime(record: PayrollOperationRecord): boolean {
  return Boolean(getRecordValue(record, "out_time") || getRecordValue(record, "check_out_time"));
}

function hasInTime(record: PayrollOperationRecord): boolean {
  return Boolean(getRecordValue(record, "in_time") || getRecordValue(record, "check_in_time"));
}

function buildVisibleAttendanceSummary(records: PayrollOperationRecord[], fallback: PayrollAttendanceSummary | null): PayrollAttendanceSummary {
  const presentStatuses = new Set(["present", "checked_in", "checked_out", "late", "wfh", "half_day"]);
  const present = records.filter((record) => presentStatuses.has(recordStatus(record))).length;
  const absent = records.filter((record) => recordStatus(record) === "absent").length;
  const onLeave = records.filter((record) => ["leave", "lop"].includes(recordStatus(record))).length;
  const weekOff = records.reduce((total, record) => total + compOffValueForAttendanceRecord(record), 0);
  const holidays = records.filter((record) => recordStatus(record) === "holiday").length;
  const checkedIn = records.filter((record) => recordStatus(record) === "checked_in").length;
  const checkedOut = records.filter((record) => recordStatus(record) === "checked_out").length;
  const lateArrivals = records.filter((record) => Number(record.payload?.late_by_minutes || 0) > 0 || recordStatus(record) === "late").length;
  const earlyExit = records.filter((record) => Number(record.payload?.early_exit_minutes || 0) > 0).length;
  const totalWorkMinutes = records.reduce((total, record) => total + parseDurationCell(getRecordValue(record, "work_hours")), 0);
  const totalOtMinutes = records.reduce((total, record) => total + parseDurationCell(getRecordValue(record, "ot_hours")), 0);
  const workingDays = records.filter((record) => !ATTENDANCE_NON_WORKING_STATUSES.has(recordStatus(record))).length;
  const denominator = workingDays || fallback?.working_days || fallback?.active_employees || 0;

  return {
    date: fallback?.date,
    present_today: present,
    absent_today: absent,
    on_leave: onLeave,
    week_off: weekOff,
    holidays,
    working_days: workingDays,
    checked_in: checkedIn,
    checked_out: checkedOut,
    late_arrivals: lateArrivals,
    early_exit: earlyExit,
    total_work_minutes: totalWorkMinutes,
    total_work_hours: formatDurationCell(totalWorkMinutes),
    total_ot_minutes: totalOtMinutes,
    total_ot_hours: formatDurationCell(totalOtMinutes),
    active_employees: fallback?.active_employees || 0,
    attendance_percentage: denominator ? Math.round((present / denominator) * 100) : 0,
  };
}

function AttendanceKpiCards({ records, summary }: { records: PayrollOperationRecord[]; summary: PayrollAttendanceSummary | null }) {
  const visibleSummary = buildVisibleAttendanceSummary(records, summary);
  const cards = [
    { label: "Present", value: visibleSummary.present_today, accent: "text-emerald-700", tone: "from-emerald-50" },
    { label: "Absent", value: visibleSummary.absent_today, accent: "text-red-700", tone: "from-red-50" },
    { label: "Comp off", value: visibleSummary.week_off || 0, accent: "text-indigo-700", tone: "from-indigo-50" },
    { label: "On Leave", value: visibleSummary.on_leave, accent: "text-sky-700", tone: "from-sky-50" },
    { label: "Late Arrivals", value: visibleSummary.late_arrivals, accent: "text-amber-700", tone: "from-amber-50" },
    { label: "Total OT Hours", value: visibleSummary.total_ot_hours, accent: "text-blue-700", tone: "from-blue-50" },
    {
      label: "Attendance %",
      value: `${visibleSummary.attendance_percentage}%`,
      accent: "text-emerald-700",
      tone: "from-lime-50",
      note: `${visibleSummary.present_today} / ${visibleSummary.working_days || 0} working days`,
    },
  ];

  return (
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      {cards.map((card) => (
        <div key={card.label} className={`rounded-2xl border border-slate-200 bg-gradient-to-br ${card.tone} to-white p-3 shadow-sm`}>
          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{card.label}</p>
          <p className={`mt-1 text-xl font-black ${card.accent}`}>{card.value}</p>
          {"note" in card && card.note ? <p className="mt-0.5 text-[10px] font-semibold text-slate-500">{card.note}</p> : null}
        </div>
      ))}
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
  const isPayrollUserAccess = access?.role_category === "user";
  const selfServiceApprovalEnabled = isPayrollUserAccess && isSelfServiceApprovalPage(config);
  const dateFilterUsesMonth = usesMonthYearDateFilter(config);
  const adminAttendanceOverviewEnabled = isAttendanceOperationPage(config) && normalizeToken(access?.role_category) === "admin";

  const [records, setRecords] = useState<PayrollOperationRecord[]>([]);
  const [attendanceSummary, setAttendanceSummary] = useState<PayrollAttendanceSummary | null>(null);
  const [mode, setMode] = useState<Mode>("list");
  const [recordId, setRecordId] = useState<number | null>(null);
  const [values, setValues] = useState<FormValues>(() => initialValues(config));
  const [savedValues, setSavedValues] = useState<FormValues>(() => initialValues(config));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState(config.showMonthFilter ? currentMonth() : "");
  const [dateFilter, setDateFilter] = useState(dateFilterUsesMonth ? currentMonth() : "");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [lastUpdatedText, setLastUpdatedText] = useState("");
  const [deleteCandidate, setDeleteCandidate] = useState<PayrollOperationRecord | null>(null);
  const [statusActionPrompt, setStatusActionPrompt] = useState<StatusActionPrompt | null>(null);
  const [statusActionRemark, setStatusActionRemark] = useState("");
  const [employeeOptions, setEmployeeOptions] = useState<OperationLookupOption[]>([]);
  const [leaveTypeOptions, setLeaveTypeOptions] = useState<OperationLookupOption[]>([]);
  const [payrollUserRecords, setPayrollUserRecords] = useState<PayrollMasterRecord[]>([]);
  const [holidayDates, setHolidayDates] = useState<Set<string>>(new Set());
  const [attendanceThresholds, setAttendanceThresholds] = useState<AttendanceThresholds | null>(null);
  const [loadingEmployeeOptions, setLoadingEmployeeOptions] = useState(false);
  const [loadingLeaveTypeOptions, setLoadingLeaveTypeOptions] = useState(false);
  const [loadingPayrollUsers, setLoadingPayrollUsers] = useState(false);
  const [lookupRefreshToken, setLookupRefreshToken] = useState(0);
  const [showLeaveHistory, setShowLeaveHistory] = useState(false);
  const [leaveDashboard, setLeaveDashboard] = useState<PayrollLeaveDashboard | null>(null);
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
  const [attendanceDetailEmployee, setAttendanceDetailEmployee] = useState<OperationLookupOption | null>(null);
  const [attendanceDetailMonth, setAttendanceDetailMonth] = useState(currentMonth());
  const [attendanceDetailRows, setAttendanceDetailRows] = useState<PayrollOperationRecord[]>([]);
  const [attendanceDetailLoading, setAttendanceDetailLoading] = useState(false);
  const [attendanceDetailError, setAttendanceDetailError] = useState("");
  const [attendanceExportOpen, setAttendanceExportOpen] = useState(false);
  const [attendanceExportFormat, setAttendanceExportFormat] = useState<AttendanceExportFormat | "">("");

  const needsEmployeeOptions = useMemo(
    () => isAttendanceOperationPage(config) || adminAttendanceOverviewEnabled || isLeaveExperience(config) || config.fields.some((field) => field.dynamicSource === "payroll_employees"),
    [adminAttendanceOverviewEnabled, config],
  );

  const needsLeaveTypeOptions = useMemo(
    () => isLeaveExperience(config) || config.fields.some((field) => field.dynamicSource === "payroll_leave_types"),
    [config],
  );
  const needsHolidayDates = useMemo(
    () => isAttendanceOperationPage(config) || needsLeaveTypeOptions,
    [config, needsLeaveTypeOptions],
  );
  const needsAttendanceThresholds = isAttendanceOperationPage(config);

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
      const result = await fetchOperationRecords(config.apiPath, entityId, {
        month: config.showMonthFilter ? monthFilter : dateFilterUsesMonth ? dateFilter : undefined,
        date: config.showDateFilter && !dateFilterUsesMonth ? dateFilter : undefined,
        status: config.showStatusFilter ? statusFilter : undefined,
      });
      const rows = result.records;
      setRecords(rows);
      setAttendanceSummary(result.summary || null);
      setLastUpdatedText(formatLastUpdated(rows[0]?.updated_at));
    } catch (error) {
      const parsed = parsePayrollOperationError(error, `Unable to load ${config.title}. Please try again.`);
      setLoadError(parsed.message);
      setRecords([]);
      setAttendanceSummary(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setDateFilter((current) => {
      if (!config.showDateFilter) return current ? "" : current;
      if (dateFilterUsesMonth) {
        const monthValue = MONTH_RE.test(current) ? current : String(current || "").slice(0, 7);
        return MONTH_RE.test(monthValue) ? monthValue : currentMonth();
      }
      return MONTH_RE.test(current) ? "" : current;
    });
  }, [config.id, config.showDateFilter, dateFilterUsesMonth]);

  useEffect(() => {
    if (!selfCheckMode) return undefined;
    setSelfCheckClock(new Date());
    const timer = window.setInterval(() => setSelfCheckClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [selfCheckMode]);

  useEffect(() => {
    if (!selectedEntityId) {
      setRecords([]);
      setAttendanceSummary(null);
      setMode("list");
      setRecordId(null);
      const empty = initialValues(config);
      setValues(empty);
      setSavedValues(empty);
      setFieldErrors({});
      setLoadError("");
      setLastUpdatedText("");
      setAttendanceDetailEmployee(null);
      setAttendanceDetailRows([]);
      setAttendanceDetailError("");
      return;
    }
    setMode("list");
    setRecordId(null);
    setFieldErrors({});
    setAttendanceDetailEmployee(null);
    setAttendanceDetailRows([]);
    setAttendanceDetailError("");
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
    if (!needsAttendanceThresholds) {
      setAttendanceThresholds(null);
      return;
    }
    if (!selectedEntityId) {
      setAttendanceThresholds(null);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadAttendanceThresholds() {
      const thresholds = await fetchAttendanceThresholdsForEntity(entityId);
      if (!cancelled) setAttendanceThresholds(thresholds);
    }

    void loadAttendanceThresholds();
    return () => {
      cancelled = true;
    };
  }, [needsAttendanceThresholds, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!adminAttendanceOverviewEnabled || !selectedEntityId || !attendanceDetailEmployee) return;
    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadAttendanceDetailRows() {
      setAttendanceDetailLoading(true);
      setAttendanceDetailError("");
      try {
        const result = await fetchOperationRecords(config.apiPath, entityId, {
          month: attendanceDetailMonth || currentMonth(),
        });
        if (!cancelled) setAttendanceDetailRows(result.records);
      } catch (error) {
        const parsed = parsePayrollOperationError(error, `Unable to load ${config.title} history.`);
        if (!cancelled) {
          setAttendanceDetailRows([]);
          setAttendanceDetailError(parsed.message);
        }
      } finally {
        if (!cancelled) setAttendanceDetailLoading(false);
      }
    }

    void loadAttendanceDetailRows();
    return () => {
      cancelled = true;
    };
  }, [adminAttendanceOverviewEnabled, attendanceDetailEmployee, attendanceDetailMonth, config.apiPath, config.title, selectedEntityId]);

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
    if (!needsLeaveTypeOptions && !needsHolidayDates) return;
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
          needsLeaveTypeOptions ? fetchLeaveTypeOptionsForEntity(entityId) : Promise.resolve([]),
          needsHolidayDates ? fetchHolidayDatesForEntity(entityId) : Promise.resolve(new Set<string>()),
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
  }, [needsHolidayDates, needsLeaveTypeOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsEmployeeOptions && !needsLeaveTypeOptions && !needsHolidayDates && !needsLeaveApproverOptions && !needsPayrollUserRecords && !needsAttendanceThresholds) return;
    const refresh = () => setLookupRefreshToken((current) => current + 1);
    window.addEventListener("payroll-master-records-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("payroll-master-records-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [needsAttendanceThresholds, needsEmployeeOptions, needsHolidayDates, needsLeaveApproverOptions, needsLeaveTypeOptions, needsPayrollUserRecords]);

  useEffect(() => {
    setShowLeaveHistory(false);
  }, [config.id, selectedEntityId]);

  useEffect(() => {
    if (!attendanceExportOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAttendanceExportOpen(false);
        setAttendanceExportFormat("");
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [attendanceExportOpen]);

  const currentPayrollUser = useMemo(
    () => findPayrollUserForCurrentUser(payrollUserRecords, user, selectedEntityId),
    [payrollUserRecords, selectedEntityId, user],
  );

  const canSelectLeaveEmployee = useMemo(() => {
    if (!isLeaveExperience(config)) return true;
    if (isLeaveSummary(config)) return false;
    if (isPlatformPayrollAdmin(user)) return true;
    if (currentPayrollUser) {
      return roleAllowsEmployeeSelection(currentPayrollUser.payload?.payroll_role);
    }
    return hasElevatedWorkspacePayrollRole(user);
  }, [config, currentPayrollUser, user]);

  const currentEmployeeOption = useMemo(
    () => {
      const accessEmployee = employeeOptionFromAccess(access);
      if (accessEmployee) {
        const accessKey = employeeKeyFromOption(accessEmployee);
        return employeeOptions.find((option) => employeeKeyFromOption(option) === accessKey) || accessEmployee;
      }
      return findEmployeeForCurrentUser(employeeOptions, user);
    },
    [access, employeeOptions, user],
  );

  useEffect(() => {
    if (!isLeaveExperience(config) || !selectedEntityId) {
      setLeaveDashboard(null);
      return;
    }

    const entityId = selectedEntityId;
    const selectedFormEmployeeId = Number.parseInt(String(values.employee_id || ""), 10);
    const employeeId = Number.isInteger(selectedFormEmployeeId) && selectedFormEmployeeId > 0
      ? selectedFormEmployeeId
      : !canSelectLeaveEmployee
        ? currentEmployeeOption?.employeeId || null
        : null;

    let cancelled = false;
    async function loadLeaveDashboard() {
      try {
        const dashboard = await fetchLeaveDashboard(entityId, employeeId);
        if (!cancelled) setLeaveDashboard(dashboard);
      } catch {
        if (!cancelled) setLeaveDashboard(null);
      }
    }

    void loadLeaveDashboard();
    return () => {
      cancelled = true;
    };
  }, [
    canSelectLeaveEmployee,
    config,
    currentEmployeeOption?.employeeId,
    records,
    selectedEntityId,
    values.employee_id,
  ]);

  const leaveActorLoading = isLeaveExperience(config) && (loadingEmployeeOptions || (isLeaveApplication(config) && loadingPayrollUsers));
  const leaveApplicationBlocked = isLeaveExperience(config) && !canSelectLeaveEmployee && !currentEmployeeOption && !leaveActorLoading;
  const selfServiceEmployeeLoading = selfServiceApprovalEnabled && (loadingEmployeeOptions || loadingPayrollUsers);
  const selfServiceApprovalBlocked = selfServiceApprovalEnabled && !currentEmployeeOption && !selfServiceEmployeeLoading;

  const attendanceNormalizedRecords = useMemo(() => {
    if (!isAttendanceOperationPage(config)) return records;
    return records.map((record) => normalizeCompletedAttendanceRecordStatus(record, attendanceThresholds));
  }, [attendanceThresholds, config, records]);

  const visibleRecords = useMemo(() => {
    if (selfServiceApprovalEnabled && !isLeaveExperience(config)) {
      return currentEmployeeOption ? attendanceNormalizedRecords.filter((record) => recordMatchesEmployee(record, currentEmployeeOption)) : [];
    }
    if (!isLeaveExperience(config)) return attendanceNormalizedRecords;
    if (isLeaveSummary(config)) {
      return currentEmployeeOption ? attendanceNormalizedRecords.filter((record) => recordMatchesEmployee(record, currentEmployeeOption)) : [];
    }
    if (isPlatformPayrollAdmin(user) || roleSeesAllLeaveApplications(currentPayrollUser?.payload?.payroll_role)) return attendanceNormalizedRecords;
    if (currentPayrollUser && roleAllowsLeaveApproval(currentPayrollUser.payload?.payroll_role)) {
      return attendanceNormalizedRecords.filter((record) => (
        recordMatchesAssignedApprover(record, currentPayrollUser, user) ||
        recordMatchesEmployee(record, currentEmployeeOption)
      ));
    }
    if (canSelectLeaveEmployee) return attendanceNormalizedRecords;
    if (!currentEmployeeOption) return [];
    return attendanceNormalizedRecords.filter((record) => recordMatchesEmployee(record, currentEmployeeOption));
  }, [attendanceNormalizedRecords, canSelectLeaveEmployee, config, currentEmployeeOption, currentPayrollUser, selfServiceApprovalEnabled, user]);

  const filteredRecords = useMemo(() => {
    return filterOperationRowsBySearch(visibleRecords, config, search);
  }, [config, search, visibleRecords]);

  const adminAttendanceOverviewPeriod = dateFilterUsesMonth ? (dateFilter || currentMonth()) : (dateFilter || currentDate());
  const adminAttendanceOverviewRecords = useMemo(() => {
    if (!adminAttendanceOverviewEnabled || !selectedEntityId) return [];
    const overviewRows = buildAdminAttendanceOverviewRows({
      config,
      records: visibleRecords,
      employees: employeeOptions,
      entityId: selectedEntityId,
      period: adminAttendanceOverviewPeriod,
      includeSynthetic: !statusFilter,
      holidayDates,
    });
    return filterOperationRowsBySearch(overviewRows, config, search);
  }, [
    adminAttendanceOverviewEnabled,
    adminAttendanceOverviewPeriod,
    config,
    employeeOptions,
    holidayDates,
    search,
    selectedEntityId,
    statusFilter,
    visibleRecords,
  ]);

  const selfServiceAttendanceTimelineEnabled = isAttendanceOperationPage(config) && isSelfServiceAccess && Boolean(currentEmployeeOption) && Boolean(selectedEntityId);
  const selfServiceAttendanceTimelineMonth = config.showMonthFilter
    ? monthFilter || currentMonth()
    : dateFilterUsesMonth
      ? dateFilter || currentMonth()
      : (dateFilter ? dateFilter.slice(0, 7) : currentMonth());
  const selfServiceAttendanceBeforeJoining = (() => {
    if (!selfServiceAttendanceTimelineEnabled || !currentEmployeeOption?.dateOfJoining || !MONTH_RE.test(selfServiceAttendanceTimelineMonth)) return false;
    const selectedMonthEnd = monthEndDate(selfServiceAttendanceTimelineMonth);
    return Boolean(selectedMonthEnd && selectedMonthEnd < currentEmployeeOption.dateOfJoining);
  })();
  const selfServiceAttendanceTimelineRecords = useMemo(() => {
    if (!selfServiceAttendanceTimelineEnabled || !selectedEntityId || !currentEmployeeOption) return [];
    const timelineRows = buildSelfServiceAttendanceTimelineRows({
      config,
      records: visibleRecords,
      employee: currentEmployeeOption,
      entityId: selectedEntityId,
      month: selfServiceAttendanceTimelineMonth,
      holidayDates,
    });
    const statusScopedRows = statusFilter
      ? timelineRows.filter((record) => recordStatus(record) === normalizeStatusKey(statusFilter))
      : timelineRows;
    return sortAttendanceRowsNewestFirst(filterOperationRowsBySearch(statusScopedRows, config, search));
  }, [
    config,
    currentEmployeeOption,
    holidayDates,
    search,
    selectedEntityId,
    selfServiceAttendanceTimelineEnabled,
    selfServiceAttendanceTimelineMonth,
    statusFilter,
    visibleRecords,
  ]);

  useEffect(() => {
    if (!selfServiceAttendanceTimelineEnabled || !selectedEntityId) return undefined;
    const entityId = selectedEntityId;
    const refreshSelfServiceAttendance = () => {
      if (document.visibilityState === "hidden") return;
      void loadRecords(entityId);
    };
    window.addEventListener("focus", refreshSelfServiceAttendance);
    document.addEventListener("visibilitychange", refreshSelfServiceAttendance);
    return () => {
      window.removeEventListener("focus", refreshSelfServiceAttendance);
      document.removeEventListener("visibilitychange", refreshSelfServiceAttendance);
    };
  }, [config.id, dateFilter, monthFilter, selectedEntityId, selfServiceAttendanceTimelineEnabled, statusFilter]);

  const tableRecords = useMemo(() => {
    const selectedRows = adminAttendanceOverviewEnabled
      ? adminAttendanceOverviewRecords
      : selfServiceAttendanceTimelineEnabled
        ? selfServiceAttendanceTimelineRecords
        : filteredRecords;
    return isAttendanceOperationPage(config) ? sortAttendanceRowsNewestFirst(selectedRows) : selectedRows;
  }, [adminAttendanceOverviewEnabled, adminAttendanceOverviewRecords, config, filteredRecords, selfServiceAttendanceTimelineEnabled, selfServiceAttendanceTimelineRecords]);
  const emptyStateTitle = selfServiceAttendanceBeforeJoining ? "No attendance history found." : config.emptyStateText;
  const showDefaultEmptyStateActions = !selfServiceAttendanceBeforeJoining;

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
    if (((!isLeaveApplication(config) || canSelectLeaveEmployee) && !selfServiceApprovalEnabled) || !currentEmployeeOption || recordId || mode === "list") return;
    setValues((previous) => withDerivedLeaveValues(applySelfServiceEmployeeValues(previous)));
    setSavedValues((previous) => applySelfServiceEmployeeValues(previous));
    setFieldErrors((previous) => {
      const lockedFields = selfServiceApprovalEnabled ? SELF_SERVICE_EMPLOYEE_FIELDS : LEAVE_EMPLOYEE_FIELDS;
      if (!Array.from(lockedFields).some((field) => previous[field])) return previous;
      const next = { ...previous };
      lockedFields.forEach((field) => delete next[field]);
      return next;
    });
  }, [canSelectLeaveEmployee, config, currentEmployeeOption, mode, recordId, selfServiceApprovalEnabled, selectedEntityName]);

  const leaveBalance = useMemo(() => {
    if (!isLeaveExperience(config)) return null;
    return calculateLeaveBalance(values);
  }, [config, holidayDates, leaveTypeOptions, records, recordId, values.employee_code, values.employee_name, values.leave_type]);

  const leaveAvailableBreakdown = useMemo(() => {
    if (!isLeaveExperience(config)) return undefined;
    return calculateLeaveBalanceBreakdown(values);
  }, [config, holidayDates, leaveTypeOptions, records, recordId, values.employee_code, values.employee_name]);

  const loggedInEmployeeBalanceValues = useMemo<FormValues>(() => {
    if (!isLeaveExperience(config) || !currentEmployeeOption) return values;
    return applyEmployeeOption(values, currentEmployeeOption);
  }, [config, currentEmployeeOption, values]);

  const loggedInEmployeeLeaveAvailableBreakdown = useMemo(() => {
    if (!isLeaveExperience(config)) return undefined;
    return calculateLeaveBalanceBreakdown(loggedInEmployeeBalanceValues);
  }, [config, holidayDates, leaveTypeOptions, loggedInEmployeeBalanceValues, records, recordId]);

  const leaveSummary = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const approvedThisYear = selectedEmployeeRecords
      .filter((record) => record.status === "approved")
      .filter((record) => String(record.payload?.from_date || record.operation_date || "").startsWith(`${currentYear}-`))
      .reduce((total, record) => total + getLeaveRecordDays(record, holidayDates), 0);

    return {
      available: leaveDashboard?.cards.available_leave ?? leaveBalance,
      availableBreakdown: leaveAvailableBreakdown,
      pending: leaveDashboard?.cards.pending_requests ?? selectedEmployeeRecords.filter((record) => record.status === "pending").length,
      approvedThisYear: leaveDashboard?.cards.used_leave ?? approvedThisYear,
      rejected: leaveDashboard?.cards.rejected_requests ?? selectedEmployeeRecords.filter((record) => record.status === "rejected").length,
      lopDays: leaveDashboard?.cards.lop_days,
      totalRequests: leaveDashboard?.cards.total_leave_requests,
    };
  }, [holidayDates, leaveAvailableBreakdown, leaveBalance, leaveDashboard, selectedEmployeeRecords]);

  const leaveHistoryRecords = useMemo(() => {
    if (!isLeaveExperience(config)) return [];
    return filteredRecords.filter((record) => LEAVE_HISTORY_STATUSES.includes(String(record.status || "").toLowerCase()));
  }, [config, filteredRecords]);

  const leaveHistorySummary = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const approvedThisYear = leaveHistoryRecords
      .filter((record) => record.status === "approved")
      .filter((record) => String(record.payload?.from_date || record.operation_date || "").startsWith(`${currentYear}-`))
      .reduce((total, record) => total + getLeaveRecordDays(record, holidayDates), 0);

    return {
      available: leaveDashboard?.cards.available_leave ?? null,
      availableBreakdown: loggedInEmployeeLeaveAvailableBreakdown,
      pending: leaveDashboard?.cards.pending_requests ?? leaveHistoryRecords.filter((record) => record.status === "pending").length,
      approvedThisYear: leaveDashboard?.cards.used_leave ?? approvedThisYear,
      rejected: leaveDashboard?.cards.rejected_requests ?? leaveHistoryRecords.filter((record) => record.status === "rejected").length,
      lopDays: leaveDashboard?.cards.lop_days,
      totalRequests: leaveDashboard?.cards.total_leave_requests,
    };
  }, [holidayDates, leaveDashboard, leaveHistoryRecords, loggedInEmployeeLeaveAvailableBreakdown]);

  function openCreate() {
    let empty = initialValues(config);
    if (config.showMonthFilter && monthFilter) {
      empty.payroll_month = monthFilter;
    }
    if (config.showDateFilter && !dateFilterUsesMonth && dateFilter) {
      empty.attendance_date = empty.attendance_date || dateFilter;
      empty.check_date = empty.check_date || dateFilter;
      empty.punch_date = empty.punch_date || dateFilter;
    }
    if (((isLeaveApplication(config) && !canSelectLeaveEmployee) || selfServiceApprovalEnabled) && currentEmployeeOption) {
      empty = applySelfServiceEmployeeValues(empty);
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

  function openAttendanceDetail(record: PayrollOperationRecord) {
    const recordEmployee = employeeOptionFromRecord(record);
    const employee = employeeOptions.find((option) => recordMatchesEmployee(record, option)) || recordEmployee;
    const defaultMonth = dateFilterUsesMonth && MONTH_RE.test(dateFilter)
      ? dateFilter
      : dateFilter
        ? dateFilter.slice(0, 7)
        : (monthFilter || currentMonth());
    setAttendanceDetailEmployee(employee);
    setAttendanceDetailMonth(defaultMonth);
    setAttendanceDetailRows([]);
    setAttendanceDetailError("");
  }

  function closeAttendanceDetail() {
    setAttendanceDetailEmployee(null);
    setAttendanceDetailRows([]);
    setAttendanceDetailError("");
  }

  function openRecordFromAttendanceDetail(record: PayrollOperationRecord, nextMode: Mode) {
    closeAttendanceDetail();
    openRecord(record, nextMode);
  }

  function updateField(fieldName: string, value: string | boolean) {
    if (selfServiceApprovalEnabled && SELF_SERVICE_EMPLOYEE_FIELDS.has(fieldName)) {
      return;
    }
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
      if (((isLeaveApplication(config) && !canSelectLeaveEmployee) || selfServiceApprovalEnabled) && currentEmployeeOption) {
        next = selfServiceApprovalEnabled ? applySelfServiceEmployeeValues(next) : applyEmployeeOption(next, currentEmployeeOption);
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
    if (leaveApplicationBlocked || selfServiceApprovalBlocked) {
      toast.error(MISSING_EMPLOYEE_MAPPING_MESSAGE);
      return;
    }

    const mappedValues = ((isLeaveApplication(config) && !canSelectLeaveEmployee) || selfServiceApprovalEnabled) && currentEmployeeOption
      ? applySelfServiceEmployeeValues(values)
      : values;
    const submitValues = withDerivedLeaveValues(mappedValues);
    const errors = validate(config, submitValues, holidayDates, formFields);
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

  async function updateStatus(record: PayrollOperationRecord, status: string, remarksOverride?: string) {
    if (!selectedEntityId) return;
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot update approval status.");
      return;
    }
    setSaving(true);
    try {
      const remarks = remarksOverride ?? String(record.payload?.approver_remarks || record.payload?.remarks || "");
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

  function closeStatusActionPrompt() {
    if (saving) return;
    setStatusActionPrompt(null);
    setStatusActionRemark("");
  }

  async function confirmStatusActionPrompt() {
    if (!statusActionPrompt) return;
    const remark = statusActionRemark.trim();
    if (!remark) {
      toast.error("Remark is required.");
      return;
    }
    await updateStatus(statusActionPrompt.record, statusActionPrompt.action.value, remark);
    setStatusActionPrompt(null);
    setStatusActionRemark("");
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

  function exportAttendance(format: "csv" | "excel") {
    const fields = ATTENDANCE_EXPORT_FIELDS;
    const rows = tableRecords.map((record) => fields.map((field) => {
      const value = field === "status" ? recordStatusValue(record) : getRecordValue(record, field);
      return displayFieldCell(field, value);
    }));
    const safeEntity = (selectedEntityName || "entity").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    const fileBase = `${config.id}-${safeEntity || "entity"}-${new Date().toISOString().slice(0, 10)}`;

    if (format === "csv") {
      const csv = [
        fields.map(fieldLabel).map(escapeCsv).join(","),
        ...rows.map((row) => row.map(escapeCsv).join(",")),
      ].join("\n");
      triggerDownload(`\uFEFF${csv}`, `${fileBase}.csv`, "text/csv;charset=utf-8");
      return;
    }

    const headerCells = fields.map((field) => `<th>${escapeHtml(fieldLabel(field))}</th>`).join("");
    const bodyRows = rows
      .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
      .join("");
    const html = `<table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>`;
    triggerDownload(html, `${fileBase}.xls`, "application/vnd.ms-excel;charset=utf-8");
  }

  function closeAttendanceExport() {
    setAttendanceExportOpen(false);
    setAttendanceExportFormat("");
  }

  function confirmAttendanceExport() {
    if (!attendanceExportFormat) return;
    exportAttendance(attendanceExportFormat);
    closeAttendanceExport();
  }

  const leaveRecordLocked = isLeaveApplication(config) && isLeaveLockedStatus(currentRecord?.status);
  const selfServiceApprovalRecordLocked = selfServiceApprovalEnabled && recordId !== null && !isSelfServiceEditableStatus(currentRecord?.status);
  const readOnlyForm = readOnly || mode === "view" || leaveRecordLocked || leaveApplicationBlocked || selfServiceApprovalBlocked || selfServiceApprovalRecordLocked;
  const canUseStatusActions = Boolean(permissions?.can_approve) && (!isLeaveApplication(config) || canSelectLeaveEmployee);
  const leaveSelfServicePending = isLeaveApplication(config) && !canSelectLeaveEmployee && leaveActorLoading;
  const isSelfServiceCreateAllowed = isPayrollUserAccess && isSelfServiceApprovalPage(config);
  const canCreateRecord = !isLeaveSummary(config) && !readOnly && !leaveApplicationBlocked && !selfServiceApprovalBlocked && !leaveSelfServicePending && Boolean(permissions?.can_create || isSelfServiceCreateAllowed);
  const canEditRecord = !readOnly && Boolean(permissions?.can_edit);
  const canDeleteRecord = !readOnly && Boolean(permissions?.can_delete);
  const canExportAttendance = isAttendanceOperationPage(config) && !readOnly && Boolean(permissions?.can_export);
  const isLeaveHistoryView = isLeaveApplication(config) && showLeaveHistory;
  const isLeaveSummaryView = isLeaveSummary(config);
  const isApprovalsSubmodule = config.routePath.includes("/approvals/");
  const attendanceDetailVisibleRecords = useMemo(() => {
    if (!attendanceDetailEmployee) return [];
    return buildAttendanceDetailTimelineRows({
      config,
      records: attendanceDetailRows,
      employee: attendanceDetailEmployee,
      entityId: selectedEntityId,
      month: attendanceDetailMonth || currentMonth(),
      holidayDates,
    }).map((record) => normalizeCompletedAttendanceRecordStatus(record, attendanceThresholds));
  }, [attendanceDetailEmployee, attendanceDetailMonth, attendanceDetailRows, attendanceThresholds, config, holidayDates, selectedEntityId]);
  const tablePagination = usePayrollPagination(tableRecords, selfServiceAttendanceTimelineEnabled ? [31, 50, 100] : undefined);
  const attendanceDetailPagination = usePayrollPagination(attendanceDetailVisibleRecords, [5, 10, 25]);
  const visibleListFields = useMemo(
    () => (selfServiceAttendanceTimelineEnabled ? selfServiceAttendanceListFields(config) : config.listFields),
    [config, selfServiceAttendanceTimelineEnabled],
  );
  const showSelfServiceAttendanceActions = selfServiceAttendanceTimelineEnabled && config.id === "checkin";
  const showTableActions = !selfServiceAttendanceTimelineEnabled || showSelfServiceAttendanceActions;
  const deleteCandidateLabel = deleteCandidate
    ? displayCell(deleteCandidate.operation_key || deleteCandidate.employee_name || deleteCandidate.payload?.name || deleteCandidate.id)
    : "this row";
  const formFields = useMemo(() => {
    if (!selfServiceApprovalEnabled) return config.fields;
    const baseFields = config.fields
      .filter((field) => !shouldHideSelfServiceField(config, field))
      .map(selfServiceField);
    const existing = new Set(baseFields.map((field) => field.name));
    const extras = selfServiceExtraFields(config).filter((field) => !existing.has(field.name));
    return [...baseFields, ...extras];
  }, [config, selfServiceApprovalEnabled]);

  function applySelfServiceEmployeeValues(nextValues: FormValues): FormValues {
    if (!selfServiceApprovalEnabled || !currentEmployeeOption) return nextValues;
    return {
      ...applyEmployeeOption(nextValues, currentEmployeeOption),
      entity: selectedEntityName || "",
      email: currentEmployeeOption.workEmail || currentEmployeeOption.personalEmail || access?.email || "",
      employee_email: currentEmployeeOption.workEmail || currentEmployeeOption.personalEmail || access?.email || "",
      reporting_manager: currentEmployeeOption.reportingManager || "",
      reporting_to: currentEmployeeOption.reportingManager || String(currentEmployeeOption.reportingManagerId || ""),
    };
  }

  function canEditOperationRecord(record: PayrollOperationRecord): boolean {
    if (canEditRecord) return true;
    return selfServiceApprovalEnabled && record.id > 0 && isSelfServiceEditableStatus(record.status);
  }

  function isDecidedMissedPunchRecord(record: PayrollOperationRecord): boolean {
    return config.id === "missed-punch" && ["approved", "rejected", "send_back", "cancelled"].includes(normalizeToken(record.status || record.payload?.status));
  }

  function shouldPromptMissedPunchStatusAction(actionValue: string): boolean {
    return config.id === "missed-punch" && ["approved", "rejected", "send_back"].includes(normalizeToken(actionValue));
  }

  function canCancelOperationRecord(record: PayrollOperationRecord): boolean {
    return selfServiceApprovalEnabled && !readOnly && record.id > 0 && String(record.status || "").toLowerCase() === "pending";
  }

  function fieldForActor(field: PayrollOperationFieldConfig): PayrollOperationFieldConfig {
    if (selfServiceApprovalEnabled) return selfServiceField(field);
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

  function renderTableCell(record: PayrollOperationRecord, field: string, fromAttendanceDetail = false) {
    const value = field === "status" ? recordStatusValue(record) : getRecordValue(record, field);
    const displayOption = fieldOptionsByName[field]?.find((option) => String(option.value) === String(value));
    const displayValue = displayOption?.label || (selfServiceAttendanceTimelineEnabled
      ? displaySelfServiceAttendanceFieldCell(record, field, value)
      : displayAttendanceFieldCell(record, field, value));
    const metricBadgeClasses = isAttendanceOperationPage(config) ? attendanceMetricBadgeClasses(record, field, value, displayValue) : null;
    const cellClassName = fromAttendanceDetail
      ? "px-4 py-4 align-top text-xs leading-5 text-slate-700"
      : "px-4 py-3 align-top text-xs leading-5 text-slate-700";
    return (
      <td key={field} className={cellClassName}>
        {field === "status" ? (
          <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} ${statusClasses(recordStatusValue(record))}`}>
            {statusBadgeLabel(recordStatusValue(record))}
          </span>
        ) : field === "source_type" ? (
          <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} ${attendanceSourceBadgeClasses(record)}`}>
            {displayValue}
          </span>
        ) : field === "punch_type" ? (
          <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} ${normalizeToken(value) === "check_out" ? "bg-red-50 text-red-700" : "bg-green-50 text-green-700"}`}>
            {displayValue}
          </span>
        ) : field === "location_name" && displayValue === "Location missing" ? (
          <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} bg-rose-50 text-rose-700`}>
            {displayValue}
          </span>
        ) : metricBadgeClasses ? (
          <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} ${metricBadgeClasses}`}>
            {displayValue}
          </span>
        ) : fromAttendanceDetail ? (
          <span className="block whitespace-normal break-words leading-5">{displayValue}</span>
        ) : displayValue}
      </td>
    );
  }

  function renderRowActions(record: PayrollOperationRecord, fromAttendanceDetail = false) {
    if (selfServiceAttendanceTimelineEnabled) {
      const status = recordStatus(record);
      if (showSelfServiceAttendanceActions && status === "missed_punch" && !readOnly && isPayrollUserAccess) {
        const openCorrection = () => {
          const params = new URLSearchParams();
          if (selectedEntityId) params.set("entityId", String(selectedEntityId));
          const punchDate = recordAttendanceDate(record);
          if (punchDate) params.set("punchDate", punchDate);
          window.location.href = `/module/payroll/approvals/missed-punch${params.toString() ? `?${params.toString()}` : ""}`;
        };
        return (
          <button type="button" onClick={openCorrection} className="inline-flex h-8 min-w-[7.5rem] items-center justify-center whitespace-nowrap rounded-lg border border-pink-200 bg-white px-3 text-[11px] font-semibold text-pink-700 hover:bg-pink-50">
            Request Correction
          </button>
        );
      }
      const actionLabel = status === "not_recorded"
        ? "No action yet"
        : status === "weekly_off"
          ? "System week off"
          : status === "holiday"
            ? "System holiday"
            : status === "absent"
              ? "Auto absent"
              : "No action needed";
      return <span className="text-[11px] font-medium text-slate-400">{actionLabel}</span>;
    }

    const generatedMissingRecord = isGeneratedMissingAttendanceRecord(record);
    if (generatedMissingRecord && (fromAttendanceDetail || !adminAttendanceOverviewEnabled)) {
      const generatedStatus = recordStatus(record);
      const generatedLabel = generatedStatus === "weekly_off"
        ? "System week off"
        : generatedStatus === "holiday"
          ? "System holiday"
          : generatedStatus === "absent"
            ? "Auto absent"
            : "System generated";
      return <span className="text-[11px] font-medium text-slate-400">{generatedLabel}</span>;
    }

    const viewRecord = () => {
      if (fromAttendanceDetail) {
        openRecordFromAttendanceDetail(record, "view");
        return;
      }
      if (adminAttendanceOverviewEnabled) {
        openAttendanceDetail(record);
        return;
      }
      openRecord(record, "view");
    };
    const editRecord = () => {
      if (isDecidedMissedPunchRecord(record)) return;
      if (fromAttendanceDetail) {
        openRecordFromAttendanceDetail(record, "edit");
        return;
      }
      openRecord(record, "edit");
    };
    const decidedMissedPunch = isDecidedMissedPunchRecord(record);

    return (
      <div className={fromAttendanceDetail ? "flex flex-nowrap items-center gap-1.5 whitespace-nowrap" : "flex flex-wrap gap-1.5"}>
        <button type="button" onClick={viewRecord} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50">View</button>
        {canEditOperationRecord(record) && !generatedMissingRecord && !(isLeaveApplication(config) && isLeaveLockedStatus(record.status)) && record.id > 0 ? (
          <button type="button" disabled={decidedMissedPunch} onClick={editRecord} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Edit</button>
        ) : null}
        {canCancelOperationRecord(record) ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void updateStatus(record, "cancelled")}
            className="h-7 rounded-lg border border-amber-200 bg-white px-2 text-[11px] font-medium text-amber-700 hover:bg-amber-50 disabled:opacity-50"
          >
            Cancel
          </button>
        ) : null}
        {!readOnly && canUseStatusActions && record.id > 0 && (config.statusActions || []).map((action) => (
          <button
            key={action.value}
            type="button"
            disabled={saving || decidedMissedPunch || record.status === action.value}
            onClick={() => {
              if (shouldPromptMissedPunchStatusAction(action.value)) {
                setStatusActionPrompt({ record, action });
                setStatusActionRemark("");
                return;
              }
              void updateStatus(record, action.value);
            }}
            className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {action.label}
          </button>
        ))}
        {canDeleteRecord && record.id > 0 ? (
          <button
            type="button"
            disabled={decidedMissedPunch}
            onClick={() => setDeleteCandidate(record)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            title={`Delete ${config.title}`}
            aria-label={`Delete ${config.title}`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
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
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Please select an entity to manage {config.title}.</p>
        </section>
      ) : entityLoading || loading || ((adminAttendanceOverviewEnabled || selfServiceAttendanceTimelineEnabled) && loadingEmployeeOptions) ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm text-slate-600">Loading {config.title}...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : mode === "list" ? (
        <>
          {!isLeaveSummaryView ? (
          <section className="payroll-form-toolbar rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="min-w-[220px]">
                <p className="text-sm font-semibold text-slate-900">{config.groupLabel}</p>
                {config.helperText ? <p className="mt-0.5 text-xs text-slate-500">{config.helperText}</p> : null}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search"
                  className="h-8 w-44 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 sm:w-52"
                />
                {config.showMonthFilter ? (
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={(event) => setMonthFilter(event.target.value)}
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                ) : null}
                {config.showDateFilter ? (
                  <input
                    type={dateFilterUsesMonth ? "month" : "date"}
                    value={dateFilter}
                    max={dateFilterUsesMonth ? currentMonth() : currentDate()}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      const maxValue = dateFilterUsesMonth ? currentMonth() : currentDate();
                      setDateFilter(nextValue && nextValue > maxValue ? maxValue : nextValue);
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                ) : null}
                {config.showStatusFilter ? (
                  <PayrollSelect
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[{ value: "", label: "All Statuses" }, ...(config.statusOptions || [])]}
                    placeholder="All Statuses"
                    className="min-w-[160px]"
                  />
                ) : null}
                {config.importTemplateHeaders?.length ? (
                  <button type="button" onClick={downloadTemplate} className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    Download Template
                  </button>
                ) : null}
                {canExportAttendance ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAttendanceExportFormat("");
                      setAttendanceExportOpen(true);
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Export
                  </button>
                ) : null}
                {canCreateRecord && (
                  <button type="button" onClick={openCreate} className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800">
                    {config.addButtonLabel}
                  </button>
                )}
                {config.id === "checkin" && !readOnly ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openSelfCheck("check_in")}
                      disabled={saving}
                      className="h-8 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      Check In
                    </button>
                    <button
                      type="button"
                      onClick={() => openSelfCheck("check_out")}
                      disabled={saving}
                      className="h-8 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      Check Out
                    </button>
                  </>
                ) : null}
                {isLeaveApplication(config) ? (
                  <button
                    type="button"
                    onClick={() => setShowLeaveHistory((previous) => !previous)}
                    className={`h-8 rounded-lg border px-3 text-xs font-semibold transition ${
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
          ) : null}

          {leaveApplicationBlocked || selfServiceApprovalBlocked ? (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">{MISSING_EMPLOYEE_MAPPING_MESSAGE}</p>
              <p className="mt-1 text-xs text-amber-700">Self-service requests are disabled until Payroll Admin maps your login to an Employee Master record.</p>
            </section>
          ) : null}

          {isAttendanceOperationPage(config) ? (
            <AttendanceKpiCards records={tableRecords} summary={attendanceSummary} />
          ) : null}

          {isLeaveHistoryView ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <LeaveSummaryCards summary={leaveHistorySummary} />
              <LeaveHistorySection records={leaveHistoryRecords} holidayDates={holidayDates} />
            </div>
          ) : null}

          {isLeaveSummaryView ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <LeaveSummaryCards summary={leaveHistorySummary} />
              <LeaveHistorySection records={leaveHistoryRecords} holidayDates={holidayDates} />
            </div>
          ) : null}

          {!isLeaveHistoryView && !isLeaveSummaryView ? (
            tableRecords.length ? (
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="payroll-table-scroll overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-100 text-left">
                    <thead className="bg-slate-50">
                      <tr>
                        {[...visibleListFields, ...(showTableActions ? ["Actions"] : [])].map((field) => (
                          <th key={field} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            {fieldLabel(field)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tablePagination.pageRows.map((record) => (
                        <tr key={record.id} className="align-top">
                          {visibleListFields.map((field) => renderTableCell(record, field))}
                          {showTableActions ? (
                            <td className="px-4 py-3">
                              {renderRowActions(record)}
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PayrollTablePagination pagination={tablePagination} />
              </section>
            ) : (
              <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                <p className="text-sm font-semibold text-slate-900">{emptyStateTitle}</p>
                {showDefaultEmptyStateActions ? <p className="mt-2 text-xs text-slate-500">Create the first operation record for the selected entity.</p> : null}
                {showDefaultEmptyStateActions && canCreateRecord && (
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
              {!readOnlyForm && !leaveApplicationBlocked && !selfServiceApprovalBlocked && (
                <button type="button" disabled={saving} onClick={() => void submit()} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                  {isApprovalsSubmodule ? "Apply" : "Save"}
                </button>
              )}
            </div>
          </div>

          <div className="payroll-sticky-form-fields mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {leaveApplicationBlocked || selfServiceApprovalBlocked ? (
              <section className="sm:col-span-2 xl:col-span-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-sm font-semibold text-amber-900">{MISSING_EMPLOYEE_MAPPING_MESSAGE}</p>
                <p className="mt-1 text-xs text-amber-700">You can view existing history, but new self-service requests need an Employee Master mapping first.</p>
              </section>
            ) : null}
            {isLeaveApplication(config) ? (
              <LeaveBalanceCard
                leaveType={String(values.leave_type || selectedLeaveType?.value || "")}
                balance={leaveBalance}
                leaveDays={values.leave_days || ""}
              />
            ) : null}
            {formFields.map((field) => {
              const actorField = fieldForActor(field);
              return (
                <OperationInput
                  key={field.name}
                  field={actorField}
                  value={values[field.name] ?? (actorField.type === "toggle" ? false : "")}
                  options={fieldOptionsByName[field.name]}
                  disabled={readOnlyForm || saving}
                  error={fieldErrors[field.name]}
                  loading={fieldLoadingByName[field.name]}
                  spanFull={!shouldUseCompactTextarea(field.name)}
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

      {attendanceDetailEmployee ? (
        <div className="fixed inset-0 z-[155] flex items-center justify-center bg-slate-900/40 px-4 py-6">
          <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">{attendanceDetailEmployee.label || attendanceDetailEmployee.value}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Full {config.title.toLowerCase()} history for the selected month.
                </p>
              </div>
              <button
                type="button"
                onClick={closeAttendanceDetail}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                aria-label="Close attendance history"
              >
                X
              </button>
            </div>
            <div className="border-b border-slate-100 p-4">
              <label className="block max-w-xs">
                <span className="text-[11px] font-medium text-slate-600">Month / Year</span>
                <input
                  type="month"
                  value={attendanceDetailMonth}
                  onChange={(event) => setAttendanceDetailMonth(event.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </label>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden p-4">
              {attendanceDetailLoading ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">Loading attendance history...</div>
              ) : attendanceDetailError ? (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{attendanceDetailError}</div>
              ) : attendanceDetailVisibleRecords.length ? (
                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="relative max-h-[24rem] overflow-auto">
                    <table className="min-w-full border-separate border-spacing-0 text-left">
                      <thead className="bg-slate-50">
                        <tr className="border-b border-slate-200">
                          {[...config.listFields, "Actions"].map((field) => (
                            <th
                              key={field}
                              className={`sticky top-0 z-20 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-4 py-3.5 text-[11px] font-semibold uppercase leading-4 tracking-wide text-slate-500 shadow-[0_1px_0_0_rgba(226,232,240,1)] ${
                                field === "Actions" ? "w-44 min-w-[11rem]" : ""
                              }`}
                            >
                              {fieldLabel(field)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {attendanceDetailPagination.pageRows.map((record) => (
                          <tr key={`attendance-detail-${record.id}`} className="h-14 align-top">
                            {config.listFields.map((field) => renderTableCell(record, field, true))}
                            <td className="w-44 min-w-[11rem] px-4 py-4 align-top">{renderRowActions(record, true)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PayrollTablePagination pagination={attendanceDetailPagination} />
                </section>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 text-center">
                  <p className="text-sm font-semibold text-slate-900">No attendance history found.</p>
                  <p className="mt-1 text-xs text-slate-500">Try another month or confirm this employee has attendance entries.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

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
              <span className={`${ATTENDANCE_BADGE_BASE_CLASSES} uppercase tracking-wide ${
                selfCheckMode === "check_in" ? statusClasses("checked_in") : statusClasses("checked_out")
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

      {attendanceExportOpen ? (
        <div
          className="fixed inset-0 z-[155] flex items-center justify-center bg-slate-900/30 px-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="attendance-export-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
            <p id="attendance-export-title" className="text-sm font-semibold text-slate-900">Export Attendance</p>
            <p className="mt-1 text-xs text-slate-500">Choose export format</p>
            <div className="mt-4 space-y-2">
              {(["csv", "excel"] as const).map((format) => {
                const selected = attendanceExportFormat === format;
                return (
                  <label
                    key={format}
                    className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      selected
                        ? "border-slate-900 bg-slate-50 text-slate-900"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="attendance-export-format"
                      value={format}
                      checked={selected}
                      onChange={() => setAttendanceExportFormat(format)}
                      className="h-3.5 w-3.5 border-slate-300 text-slate-900 focus:ring-slate-900/20"
                    />
                    <span>{format === "csv" ? "CSV" : "Excel"}</span>
                  </label>
                );
              })}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeAttendanceExport}
                className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmAttendanceExport}
                disabled={!attendanceExportFormat}
                className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Export
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {statusActionPrompt ? (
        <div
          className="fixed inset-0 z-[160] flex items-center justify-center bg-slate-900/40 px-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="missed-punch-status-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <p id="missed-punch-status-title" className="text-sm font-semibold text-slate-900">
              {statusActionPrompt.action.label} Missed Punch
            </p>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Enter a remark before updating this missed punch request.
            </p>
            <label className="mt-4 block">
              <span className="text-[11px] font-medium text-slate-600">Remark</span>
              <input
                value={statusActionRemark}
                onChange={(event) => setStatusActionRemark(event.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
                placeholder="Enter remark"
                disabled={saving}
                autoFocus
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeStatusActionPrompt}
                className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmStatusActionPrompt()}
                className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                disabled={saving || !statusActionRemark.trim()}
              >
                {statusActionPrompt.action.label}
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
