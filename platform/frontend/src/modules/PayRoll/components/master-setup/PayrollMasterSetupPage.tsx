import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { Trash2 } from "lucide-react";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import { fetchSalaryStructures } from "../../api/businessSettingsApi";
import { deleteMasterRecord, fetchMasterRecords, parseMasterSetupError, saveMasterRecord } from "../../api/masterSetupApi";
import BusinessSettingsHeader from "../business-settings/BusinessSettingsHeader";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollMultiSelect, PayrollSelect } from "../PayrollSelect";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";
import type { SaveMode, SetupStatus } from "../../types/businessSettings";
import type { MasterFieldConfig, MasterFieldOption, MasterSetupPageConfig, PayrollMasterRecord } from "../../types/masterSetup";

type FormValue = string | boolean | string[];
type FormValues = Record<string, FormValue>;
type Mode = "list" | "create" | "edit" | "view";

const PAYROLL_MASTER_RECORDS_UPDATED_EVENT = "payroll-master-records-updated";
const PAYROLL_DEPARTMENTS_UPDATED_EVENT = "payroll-departments-updated";
const PAYROLL_DESIGNATIONS_UPDATED_EVENT = "payroll-designations-updated";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MOBILE_RE = /^\d{10}$/;
const PIN_RE = /^\d{6}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TWELVE_DIGIT_RE = /^\d{12}$/;
const ESIC_IP_RE = /^\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TIME_24_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TIME_12_RE = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/i;
const PAYROLL_USER_ROLE_FALLBACK_OPTIONS: MasterFieldOption[] = [
  { value: "Payroll Admin", label: "Payroll Admin" },
  { value: "Payroll User", label: "Payroll User" },
  { value: "Payroll Approver", label: "Payroll Approver" },
  { value: "Payroll Manager", label: "Payroll Manager" },
];
const DEPARTMENT_REFERENCE_FIELDS = new Set(["applicable_department", "department_mapping"]);
const GRADE_LEVEL_OTHER = "Others";
const GRADE_LEVEL_STANDARD_OPTIONS = new Set(["Junior", "Executive", "Senior Executive", "Manager", "Senior Manager", "Director"]);
const HOUR_12_OPTIONS: MasterFieldOption[] = Array.from({ length: 12 }, (_, index) => {
  const value = String(index + 1).padStart(2, "0");
  return { value, label: value };
});
const MINUTE_OPTIONS: MasterFieldOption[] = Array.from({ length: 60 }, (_, index) => {
  const value = String(index).padStart(2, "0");
  return { value, label: value };
});
const PERIOD_OPTIONS: MasterFieldOption[] = ["AM", "PM"].map((period) => ({ value: period, label: period }));

function currentDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function initialValues(config: MasterSetupPageConfig): FormValues {
  const values: FormValues = {};
  for (const field of config.fields) {
    if (field.type === "multi-select") {
      values[field.name] = [];
    } else if (field.type === "toggle") {
      values[field.name] = typeof field.defaultValue === "boolean" ? field.defaultValue : false;
    } else {
      values[field.name] = typeof field.defaultValue === "string" ? field.defaultValue : "";
    }
  }
  values.is_active = true;
  return values;
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (raw === null || raw === undefined) return [];
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        return parseStringArray(JSON.parse(trimmed));
      } catch {
        return [];
      }
    }
    return trimmed.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return [String(raw).trim()].filter(Boolean);
}

function valuesFromRecord(config: MasterSetupPageConfig, record: PayrollMasterRecord): FormValues {
  const values = initialValues(config);
  for (const field of config.fields) {
    const raw = record.payload?.[field.name];
    if (field.type === "multi-select") {
      values[field.name] = parseStringArray(raw);
    } else if (field.type === "toggle") {
      values[field.name] = Boolean(raw);
    } else {
      values[field.name] = raw === null || raw === undefined ? "" : String(raw);
    }
  }
  if (config.id === "payroll-users") {
    for (const key of ["linked_employee", "employee_id", "employee_code", "employee_name", "linked_user_email", "user_account_linked"]) {
      const raw = record.payload?.[key];
      values[key] = raw === null || raw === undefined ? "" : String(raw);
    }
  }
  values.is_active = record.is_active;
  return values;
}

function hasValue(value: unknown): boolean {
  if (typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return value !== null && value !== undefined;
}

function parseTimeTo24Hour(raw: unknown): string {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (TIME_24_RE.test(value)) return value;
  const match = value.match(TIME_12_RE);
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = match[2];
  const period = match[3].toUpperCase();
  const hour24 = period === "AM" ? (hour === 12 ? 0 : hour) : (hour === 12 ? 12 : hour + 12);
  return `${String(hour24).padStart(2, "0")}:${minute}`;
}

function timeToMinutes(raw: unknown): number | null {
  const time = parseTimeTo24Hour(raw);
  if (!time) return null;
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function formatTime12(raw: unknown): string {
  const time = parseTimeTo24Hour(raw);
  if (!time) return String(raw || "");
  const [hourText, minute] = time.split(":");
  const hour = Number(hourText);
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${String(hour12).padStart(2, "0")}:${minute} ${period}`;
}

function timePartsFromValue(raw: unknown): { hour: string; minute: string; period: string } {
  const time = parseTimeTo24Hour(raw);
  if (!time) return { hour: "", minute: "", period: "" };
  const [hourText, minute] = time.split(":");
  const hour = Number(hourText);
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return { hour: String(hour12).padStart(2, "0"), minute, period };
}

function timePartsTo24Hour(parts: { hour: string; minute: string; period: string }): string {
  if (!parts.hour || !parts.minute || !parts.period) return "";
  const hour12 = Number(parts.hour);
  const hour24 = parts.period === "AM" ? (hour12 === 12 ? 0 : hour12) : (hour12 === 12 ? 12 : hour12 + 12);
  return `${String(hour24).padStart(2, "0")}:${parts.minute}`;
}

function displayCell(value: unknown, options?: MasterFieldOption[]): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    if (!value.length) return "-";
    const labelByValue = new Map((options || []).map((option) => [String(option.value), option.label]));
    return value.map((item) => labelByValue.get(String(item)) || String(item)).join(", ");
  }
  if (value === null || value === undefined || value === "") return "-";
  if (options?.length) {
    const label = options.find((option) => option.value === String(value))?.label;
    if (label) return label;
  }
  const formattedTime = formatTime12(value);
  if (formattedTime && formattedTime !== String(value)) return formattedTime;
  return String(value);
}

function formatEmployeeOption(record: PayrollMasterRecord): string {
  const employeeCode = String(record.payload?.employee_code || record.record_code || "").trim();
  const employeeName = String(record.payload?.display_name || record.display_name || "").trim();
  return employeeCode && employeeName ? `${employeeCode} - ${employeeName}` : employeeName || employeeCode || `Employee ${record.id}`;
}

function isTruthyMasterValue(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string") {
    return ["1", "true", "yes", "y", "active", "enabled"].includes(value.trim().toLowerCase());
  }
  return false;
}

function isManagerEligibleEmployee(record: PayrollMasterRecord): boolean {
  const payload = record.payload || {};
  const explicitManagerFlags = [
    payload.is_reporting_manager,
    payload.is_manager,
    payload.manager_eligible,
    payload.can_be_reporting_manager,
    payload.can_approve,
  ];
  if (explicitManagerFlags.some(isTruthyMasterValue)) return true;

  const managerKeywords = ["manager", "lead", "head", "supervisor", "admin", "approver", "owner", "director"];
  const haystack = [
    payload.designation,
    payload.designation_name,
    payload.payroll_role,
    payload.role,
    payload.function_role,
  ].join(" ").toLowerCase();

  return managerKeywords.some((keyword) => haystack.includes(keyword));
}

function suggestDesignationForDepartment(department: string, options: MasterFieldOption[]): string {
  const token = department.trim().toLowerCase();
  if (!token) return "";
  const keywordMap: Array<[string[], string[]]> = [
    [["it", "technology", "software"], ["software engineer", "developer", "it manager", "technology"]],
    [["finance", "accounts", "accounting"], ["accountant", "finance", "accounts"]],
    [["hr", "human resource"], ["hr manager", "hr executive", "human resource"]],
    [["sales"], ["sales manager", "sales executive", "sales"]],
    [["production", "factory", "plant"], ["production manager", "production", "supervisor"]],
  ];

  for (const [departmentKeywords, designationKeywords] of keywordMap) {
    if (departmentKeywords.some((keyword) => token.includes(keyword))) {
      const matched = options.find((option) => {
        const text = `${option.label} ${option.value}`.toLowerCase();
        return designationKeywords.some((keyword) => text.includes(keyword));
      });
      if (matched) return String(matched.value);
    }
  }

  const departmentMatched = options.find((option) => `${option.label} ${option.value}`.toLowerCase().includes(token));
  return departmentMatched ? String(departmentMatched.value) : "";
}

function suggestReportingManagerForDepartment(records: PayrollMasterRecord[], department: string, recordId: number | null): string {
  const token = department.trim().toLowerCase();
  if (!token) return "";
  const sameDepartment = records.filter((record) => {
    const recordDepartment = String(record.payload?.department || "").trim().toLowerCase();
    return record.is_active !== false && record.id !== recordId && recordDepartment === token && isManagerEligibleEmployee(record);
  });
  const manager = sameDepartment[0];
  return manager ? formatEmployeeOption(manager) : "";
}

function canChooseEmployeeForShiftMapping(user: ReturnType<typeof useAuth>["user"]): boolean {
  if (!user) return false;
  if (user.is_business_owner) return true;
  const roleText = [user.role, user.workspace_role, user.primary_license_name].join(" ").toLowerCase();
  if (["admin", "owner", "manager", "hr", "editor"].some((keyword) => roleText.includes(keyword))) return true;
  const permissions = user.assignment_permissions || {};
  return Boolean(permissions.edit || permissions.create || permissions.approve || permissions.configure || permissions.manage_settings);
}

function formatLastUpdated(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `Last updated ${date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
}

function computeStatus(config: MasterSetupPageConfig, values: FormValues, fieldErrors: Record<string, string>): SetupStatus {
  const requiredReady = config.fields.filter((field) => field.required).every((field) => hasValue(values[field.name]));
  return requiredReady && !Object.keys(fieldErrors).length ? "completed" : "draft";
}

function validate(
  config: MasterSetupPageConfig,
  values: FormValues,
  records: PayrollMasterRecord[],
  recordId: number | null,
  saveMode: SaveMode,
  options: { departmentMappingOptions?: MasterFieldOption[]; savedValues?: FormValues } = {},
): Record<string, string> {
  const errors: Record<string, string> = {};

  if (config.id === "payroll-users") {
    if (!hasValue(values.linked_employee_id)) {
      errors.linked_employee_id = "Employee selection is required.";
    }
    if (!hasValue(values.user_name)) {
      errors.user_name = "User Name is required.";
    }
    if (!hasValue(values.email)) {
      errors.email = "Email is required.";
    }
    if (!hasValue(values.payroll_role)) {
      errors.payroll_role = "Role is required.";
    }
    if (!hasValue(values.status)) {
      errors.status = "Status is required.";
    }
    if (!hasValue(values.entity_access)) {
      errors.entity_access = "Select at least one entity.";
    }
    if (!hasValue(values.department_access)) {
      errors.department_access = "Select at least one department.";
    }
  }

  if (config.id === "payroll-designation") {
    const departmentMapping = typeof values.department_mapping === "string" ? values.department_mapping.trim() : "";
    const savedDepartmentMapping = typeof options.savedValues?.department_mapping === "string" ? options.savedValues.department_mapping.trim() : "";
    const activeDepartmentValues = new Set((options.departmentMappingOptions || []).map((option) => String(option.value)));
    if (!departmentMapping) {
      errors.department_mapping = "Department Mapping is required.";
    } else if (!activeDepartmentValues.has(departmentMapping) && departmentMapping !== savedDepartmentMapping) {
      errors.department_mapping = "Select a valid active department from Department Master.";
    }

    const gradeLevel = typeof values.grade_level === "string" ? values.grade_level.trim() : "";
    if (!gradeLevel) {
      errors.grade_level = "Grade Level is required.";
    } else if (gradeLevel === GRADE_LEVEL_OTHER) {
      errors.grade_level = "Enter a custom grade level.";
    }
  }

  if (config.id === "shifts") {
    const startMinutes = timeToMinutes(values.start_time);
    const endMinutes = timeToMinutes(values.end_time);
    const nightShift = Boolean(values.night_shift) || String(values.shift_type || "").trim().toLowerCase() === "night";

    if (hasValue(values.start_time) && startMinutes === null) {
      errors.start_time = "Enter a valid start time.";
    }
    if (hasValue(values.end_time) && endMinutes === null) {
      errors.end_time = "Enter a valid end time.";
    }
    if (startMinutes !== null && endMinutes !== null) {
      if (startMinutes === endMinutes) {
        errors.end_time = "End time cannot be same as start time.";
      } else if (!nightShift && endMinutes <= startMinutes) {
        errors.end_time = "End time must be after start time unless Night Shift is enabled.";
      }
    }

    const minimumWorkingHours = Number(values.minimum_working_hours || 0);
    const halfDayHours = Number(values.half_day_hours || 0);
    if (hasValue(values.minimum_working_hours) && (!Number.isFinite(minimumWorkingHours) || minimumWorkingHours < 0)) {
      errors.minimum_working_hours = "Enter valid non-negative minimum working hours.";
    }
    if (hasValue(values.half_day_hours) && (!Number.isFinite(halfDayHours) || halfDayHours < 0)) {
      errors.half_day_hours = "Enter valid non-negative half-day hours.";
    }
    if (hasValue(values.minimum_working_hours) && hasValue(values.half_day_hours) && halfDayHours > minimumWorkingHours) {
      errors.half_day_hours = "Half-Day Hours cannot be greater than Minimum Working Hours.";
    }
  }

  if (config.id === "employee-shift-mapping") {
    const employeeName = typeof values.employee_name === "string" ? values.employee_name.trim() : "";
    const effectiveFrom = typeof values.effective_from === "string" ? values.effective_from.trim() : "";
    const effectiveTo = typeof values.effective_to === "string" && values.effective_to.trim() ? values.effective_to.trim() : "9999-12-31";
    if (employeeName && effectiveFrom) {
      const overlapping = records.some((record) => {
        if (record.id === recordId || record.is_active === false) return false;
        const payload = record.payload || {};
        if (String(payload.employee_name || "").trim() !== employeeName) return false;
        const existingFrom = String(payload.effective_from || "").trim();
        if (!existingFrom) return false;
        const existingTo = String(payload.effective_to || "").trim() || "9999-12-31";
        return effectiveFrom <= existingTo && existingFrom <= effectiveTo;
      });
      if (overlapping) {
        errors.effective_from = "An active shift mapping already exists for this employee in the selected date range.";
      }
    }
  }

  if (saveMode === "completed") {
    for (const field of config.fields) {
      if (field.required && !hasValue(values[field.name])) {
        errors[field.name] = `${field.label} is required to mark setup completed.`;
      }
    }
  }

  if (config.codeField && typeof values[config.codeField] === "string" && values[config.codeField]) {
    const code = String(values[config.codeField]).trim().toUpperCase();
    const duplicate = records.some((record) => {
      const existingCode = String(record.record_code || record.payload?.[config.codeField || ""] || "").trim().toUpperCase();
      return record.id !== recordId && existingCode === code;
    });
    if (duplicate) {
      errors[config.codeField] = "Code already exists for this entity.";
    }
  }

  for (const field of config.fields) {
    const raw = values[field.name];
    if (!hasValue(raw)) continue;
    const text = String(raw).trim();
    const lowerName = field.name.toLowerCase();

    if ((field.type === "email" || lowerName.includes("email")) && !EMAIL_RE.test(text)) {
      errors[field.name] = "Enter a valid email address.";
    }
    if ((lowerName.includes("mobile") || lowerName.includes("phone")) && !MOBILE_RE.test(text.replace(/\D/g, ""))) {
      errors[field.name] = "Mobile number must be 10 digits.";
    }
    if (lowerName === "pan" && !PAN_RE.test(text.toUpperCase())) {
      errors[field.name] = "PAN format must be AAAAA9999A.";
    }
    if (lowerName === "aadhaar" && !TWELVE_DIGIT_RE.test(text.replace(/\D/g, ""))) {
      errors[field.name] = "Aadhaar must be exactly 12 digits.";
    }
    if (lowerName === "uan" && !TWELVE_DIGIT_RE.test(text.replace(/\D/g, ""))) {
      errors[field.name] = "UAN must be exactly 12 digits.";
    }
    if (lowerName === "esic_ip_number" && !ESIC_IP_RE.test(text.replace(/\s/g, ""))) {
      errors[field.name] = "ESIC IP number must contain digits only.";
    }
    if ((lowerName.includes("pin_code") || lowerName === "pin") && !PIN_RE.test(text)) {
      errors[field.name] = "PIN code must be 6 digits.";
    }
    if (field.type === "date") {
      if (!DATE_RE.test(text)) {
        errors[field.name] = "Enter a valid date.";
      } else if (text > currentDate()) {
        errors[field.name] = "Future dates are not allowed.";
      }
    }
    if (field.type === "month" && !MONTH_RE.test(text)) {
      errors[field.name] = "Enter a valid month.";
    }
    if (field.type === "number") {
      const numberValue = Number(text);
      if (!Number.isFinite(numberValue) || numberValue < 0) {
        errors[field.name] = "Enter a valid non-negative number.";
      }
    }
  }

  const effectiveFrom = values.effective_from || values.from_date;
  const effectiveTo = values.effective_to || values.to_date;
  if (typeof effectiveFrom === "string" && typeof effectiveTo === "string" && effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) {
    errors[values.effective_to !== undefined ? "effective_to" : "to_date"] = "End date cannot be before start date.";
  }

  return errors;
}

function serializeForApi(config: MasterSetupPageConfig, values: FormValues): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  const allowedKeys = new Set([...config.fields.map((field) => field.name), "is_active"]);
  if (config.id === "payroll-users") {
    [
      "linked_employee",
      "employee_id",
      "employee_code",
      "employee_name",
      "linked_user_email",
      "user_account_linked",
    ].forEach((key) => allowedKeys.add(key));
  }
  for (const key of allowedKeys) {
    const value = values[key];
    if (Array.isArray(value)) {
      payload[key] = value;
    } else if (typeof value === "string") {
      payload[key] = value.trim() ? value.trim() : null;
    } else if (value !== undefined) {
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

function normalizeSelectedValues(value: FormValue): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (typeof value === "string") return parseStringArray(value);
  return [];
}

function mergeMissingSelectedOptions(options: MasterFieldOption[], selectedValues: string[]): MasterFieldOption[] {
  const existing = new Set(options.map((option) => String(option.value)));
  const missing = selectedValues
    .filter((value) => value && !existing.has(value))
    .map((value) => ({ value, label: `${value} (saved)` }));
  return [...options, ...missing];
}

function uniqueOptions(options: MasterFieldOption[]): MasterFieldOption[] {
  const seen = new Set<string>();
  return options.filter((option) => {
    const value = String(option.value || "").trim();
    if (!value || seen.has(value.toLowerCase())) return false;
    seen.add(value.toLowerCase());
    return true;
  });
}

function addLinkedEmployeeKey(keys: Set<string>, prefix: string, value: unknown) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text) keys.add(`${prefix}:${text}`);
}

function employeeLinkKeys(record: PayrollMasterRecord): Set<string> {
  const keys = new Set<string>();
  const payload = record.payload || {};
  addLinkedEmployeeKey(keys, "id", record.id);
  addLinkedEmployeeKey(keys, "code", record.record_code);
  addLinkedEmployeeKey(keys, "code", payload.employee_code);
  addLinkedEmployeeKey(keys, "email", payload.work_email);
  addLinkedEmployeeKey(keys, "email", payload.personal_email);
  addLinkedEmployeeKey(keys, "email", payload.email);
  return keys;
}

function payrollUserLinkedEmployeeKeys(records: PayrollMasterRecord[], excludeRecordId?: number | null): Set<string> {
  const keys = new Set<string>();
  for (const record of records) {
    if (excludeRecordId && record.id === excludeRecordId) continue;
    const payload = record.payload || {};
    addLinkedEmployeeKey(keys, "id", payload.linked_employee_id);
    addLinkedEmployeeKey(keys, "id", payload.employee_id);
    addLinkedEmployeeKey(keys, "code", payload.employee_code);
    addLinkedEmployeeKey(keys, "email", payload.linked_user_email);
    addLinkedEmployeeKey(keys, "email", payload.email);
  }
  return keys;
}

function isEmployeeLinkedToPayrollUser(record: PayrollMasterRecord, linkedKeys: Set<string>): boolean {
  if (!linkedKeys.size) return false;
  for (const key of employeeLinkKeys(record)) {
    if (linkedKeys.has(key)) return true;
  }
  return false;
}

function employeeOptionMeta(record: PayrollMasterRecord): Record<string, unknown> {
  const payload = record.payload || {};
  const employeeName = String(payload.display_name || payload.employee_name || record.display_name || "").trim();
  const employeeCode = String(payload.employee_code || record.record_code || "").trim().toUpperCase();
  const workEmail = String(payload.work_email || payload.email || payload.linked_user_email || "").trim();
  return {
    id: record.id,
    employeeCode,
    employeeName,
    workEmail,
    mobile: String(payload.mobile_number || payload.mobile || "").trim(),
    department: String(payload.department || payload.department_name || "").trim(),
    designation: String(payload.designation || payload.designation_name || "").trim(),
    payrollRole: String(payload.payroll_role || "").trim(),
    linkedUserEmail: String(payload.linked_user_email || payload.user_email || payload.login_email || "").trim(),
  };
}

async function fetchDepartmentOptionsForEntities(entityIds: number[]): Promise<MasterFieldOption[]> {
  const optionRows = await Promise.all(
    entityIds.map(async (entityId) => {
      const rows = await fetchMasterRecords("/payroll/business-settings/departments", entityId);
      return rows
        .filter((record) => record.is_active !== false)
        .map((record) => {
          const departmentName = String(record.payload?.department_name || record.display_name || `Department ${record.id}`);
          const departmentCode = String(record.payload?.department_code || record.record_code || "").trim();
          return {
            value: String(record.id),
            label: `${departmentName}${departmentCode ? ` (${departmentCode})` : ""}`,
          } satisfies MasterFieldOption;
        });
    }),
  );
  const seen = new Set<string>();
  return optionRows.flat().filter((option) => {
    if (seen.has(option.value)) return false;
    seen.add(option.value);
    return true;
  });
}

async function fetchDepartmentSelectOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/business-settings/departments", entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const departmentName = String(record.payload?.department_name || record.display_name || `Department ${record.id}`).trim();
      const departmentCode = String(record.payload?.department_code || record.record_code || "").trim();
      return {
        value: departmentName,
        label: `${departmentName}${departmentCode ? ` (${departmentCode})` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchDepartmentReferenceOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/business-settings/departments", entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const departmentName = String(record.payload?.department_name || record.display_name || `Department ${record.id}`).trim();
      const departmentCode = String(record.payload?.department_code || record.record_code || "").trim();
      return {
        value: String(record.id),
        label: `${departmentName}${departmentCode ? ` (${departmentCode})` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchDesignationOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/business-settings/designations", entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const designationName = String(record.payload?.designation_name || record.display_name || `Designation ${record.id}`).trim();
      const designationCode = String(record.payload?.designation_code || record.record_code || "").trim();
      return {
        value: designationName,
        label: `${designationName}${designationCode ? ` (${designationCode})` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchRoleOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/business-settings/roles", entityId);
  const seen = new Set<string>();
  const dynamicOptions = rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const roleName = String(record.payload?.role_name || record.display_name || "").trim();
      const roleCode = String(record.payload?.role_code || record.record_code || "").trim();
      const value = roleName || roleCode || `Role ${record.id}`;
      return {
        value,
        label: `${value}${roleCode && roleCode !== value ? ` (${roleCode})` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
  return uniqueOptions([...PAYROLL_USER_ROLE_FALLBACK_OPTIONS, ...dynamicOptions]);
}

async function fetchEmployeeOptionsForEntity(
  entityId: number,
  options: { managerOnly?: boolean; excludeRecordId?: number | null; forPayrollUserLink?: boolean; excludePayrollUserRecordId?: number | null } = {},
): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/employee-management/employees", entityId);
  const linkedEmployeeKeys = options.forPayrollUserLink
    ? payrollUserLinkedEmployeeKeys(
      await fetchMasterRecords("/payroll/business-settings/users", entityId),
      options.excludePayrollUserRecordId,
    )
    : new Set<string>();
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .filter((record) => record.id !== options.excludeRecordId)
    .filter((record) => !options.managerOnly || isManagerEligibleEmployee(record))
    .map((record) => {
      const workEmail = String(record.payload?.work_email || "").trim();
      const value = options.forPayrollUserLink ? String(record.id) : formatEmployeeOption(record);
      const displayValue = formatEmployeeOption(record);
      const linked = options.forPayrollUserLink && isEmployeeLinkedToPayrollUser(record, linkedEmployeeKeys);
      const meta = employeeOptionMeta(record);
      return {
        value,
        label: `${displayValue}${workEmail ? ` (${workEmail})` : ""}`,
        note: linked ? "Already Linked" : undefined,
        disabled: linked,
        meta,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchSalaryStructureOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchSalaryStructures(entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const structureName = String(record.structure_name || "").trim();
      const structureCode = String(record.structure_code || "").trim();
      const employeeCategory = String(record.employee_category || "").trim();
      const value = structureName || structureCode || `Salary Structure ${record.id}`;
      return {
        value,
        label: `${value}${structureCode && structureCode !== value ? ` (${structureCode})` : ""}${employeeCategory ? ` - ${employeeCategory.replace(/_/g, " ")}` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchNamedMasterOptionsForEntity(
  apiPath: string,
  entityId: number,
  nameField: string,
  codeField: string,
  fallbackLabel: string,
): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords(apiPath, entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const name = String(record.payload?.[nameField] || record.display_name || "").trim();
      const code = String(record.payload?.[codeField] || record.record_code || "").trim();
      const value = name || code || `${fallbackLabel} ${record.id}`;
      return {
        value,
        label: `${value}${code && code !== value ? ` (${code})` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchShiftOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/attendance-management/shifts", entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .map((record) => {
      const shiftName = String(record.payload?.shift_name || record.display_name || "").trim();
      const shiftCode = String(record.payload?.shift_code || record.record_code || "").trim();
      const startTime = formatTime12(record.payload?.start_time);
      const endTime = formatTime12(record.payload?.end_time);
      const value = shiftName || shiftCode || `Shift ${record.id}`;
      const codeText = shiftCode && shiftCode !== value ? ` (${shiftCode})` : "";
      const timeText = startTime && endTime ? ` - ${startTime} to ${endTime}` : "";
      return {
        value,
        label: `${value}${codeText}${timeText}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

async function fetchOrganizationUnitOptionsForEntity(entityId: number): Promise<MasterFieldOption[]> {
  const rows = await fetchMasterRecords("/payroll/business-settings/organization-units", entityId);
  const seen = new Set<string>();
  return rows
    .filter((record) => record.is_active !== false)
    .filter((record) => {
      const unitType = String(record.payload?.unit_type || "").toLowerCase();
      return unitType.includes("branch") || unitType.includes("location") || unitType.includes("unit") || unitType.includes("state") || unitType.includes("region");
    })
    .map((record) => {
      const unitName = String(record.payload?.unit_name || record.display_name || "").trim();
      const unitCode = String(record.payload?.unit_code || record.record_code || "").trim();
      const unitType = String(record.payload?.unit_type || "").trim();
      const value = unitName || unitCode || `Organization Unit ${record.id}`;
      return {
        value,
        label: `${value}${unitCode && unitCode !== value ? ` (${unitCode})` : ""}${unitType ? ` - ${unitType}` : ""}`,
      } satisfies MasterFieldOption;
    })
    .filter((option) => {
      if (!option.value || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
}

function MultiSelectInput({
  field,
  value,
  options,
  disabled,
  error,
  loading,
  onChange,
}: {
  field: MasterFieldConfig;
  value: FormValue;
  options: MasterFieldOption[];
  disabled?: boolean;
  error?: string;
  loading?: boolean;
  onChange: (value: string[]) => void;
}) {
  const selectedValues = normalizeSelectedValues(value);
  const mergedOptions = mergeMissingSelectedOptions(options, selectedValues);

  function setSelected(nextValues: string[]) {
    if (field.selectionMode === "single") {
      onChange(nextValues.slice(-1));
      return;
    }
    onChange(Array.from(new Set(nextValues)));
  }

  return (
    <label className={`block ${field.dynamicSource ? "" : "sm:col-span-2"}`}>
      <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
      <PayrollMultiSelect
        value={selectedValues}
        options={mergedOptions}
        disabled={disabled || loading}
        loading={loading}
        selectionMode={field.selectionMode === "single" ? "single" : "multiple"}
        placeholder={field.placeholder || `Select ${field.label.toLowerCase()}`}
        onChange={setSelected}
      />
      <FieldError message={error} />
    </label>
  );
}

function SearchSelectInput({
  field,
  value,
  options,
  disabled,
  error,
  loading,
  onChange,
}: {
  field: MasterFieldConfig;
  value: FormValue;
  options: MasterFieldOption[];
  disabled?: boolean;
  error?: string;
  loading?: boolean;
  onChange: (value: string) => void;
}) {
  const selectedValue = String(value || "");
  const displayOptions = selectedValue && !options.some((option) => String(option.value) === selectedValue)
    ? [{ value: selectedValue, label: `${selectedValue} (saved)` }, ...options]
    : options;
  const emptyText = field.name === "reporting_manager" ? "No active manager-eligible employees found." : "No options found.";
  const searchLabel = field.label.toLowerCase();

  return (
    <label className="block">
      <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
      <PayrollSelect
        value={selectedValue}
        disabled={disabled || loading}
        loading={loading}
        options={displayOptions}
        placeholder={displayOptions.length ? field.placeholder || "Select" : emptyText}
        emptyText={emptyText}
        searchable={Boolean(field.dynamicSource) || displayOptions.length > 10}
        searchPlaceholder={field.placeholder || `Search ${searchLabel}`}
        onChange={onChange}
      />
      <FieldError message={error} />
    </label>
  );
}

function GradeLevelInput({
  field,
  value,
  disabled,
  error,
  onChange,
}: {
  field: MasterFieldConfig;
  value: FormValue;
  disabled?: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  const rawValue = String(value || "").trim();
  const options = field.options || [];
  const selectedValue = rawValue && !GRADE_LEVEL_STANDARD_OPTIONS.has(rawValue) ? GRADE_LEVEL_OTHER : rawValue;
  const customValue = selectedValue === GRADE_LEVEL_OTHER && rawValue !== GRADE_LEVEL_OTHER ? rawValue : "";

  return (
    <div className="block">
      <label className="block">
        <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
        <PayrollSelect
          value={selectedValue}
          disabled={disabled}
          options={options}
          placeholder={field.placeholder || "Select grade level"}
          onChange={(nextValue) => onChange(nextValue)}
        />
      </label>
      {selectedValue === GRADE_LEVEL_OTHER ? (
        <label className="mt-3 block">
          <span className="text-[11px] font-medium text-slate-600">Enter Custom Grade Level *</span>
          <input
            type="text"
            value={customValue}
            disabled={disabled}
            placeholder="Enter custom grade level"
            onChange={(event) => {
              const nextValue = event.target.value;
              onChange(nextValue.trim() ? nextValue : GRADE_LEVEL_OTHER);
            }}
            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
          />
        </label>
      ) : null}
      <FieldError message={error} />
    </div>
  );
}

function TimeInput({
  field,
  value,
  disabled,
  error,
  onChange,
}: {
  field: MasterFieldConfig;
  value: FormValue;
  disabled?: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  const [parts, setParts] = useState(() => timePartsFromValue(value));

  useEffect(() => {
    setParts(timePartsFromValue(value));
  }, [value]);

  function updatePart(name: "hour" | "minute" | "period", nextValue: string) {
    const nextParts = { ...parts, [name]: nextValue };
    setParts(nextParts);
    const nextTime = timePartsTo24Hour(nextParts);
    if (nextTime) onChange(nextTime);
  }

  return (
    <label className="block">
      <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
      <div className="mt-1 grid grid-cols-[1fr_1fr_1fr] gap-2">
        <PayrollSelect
          value={parts.hour}
          disabled={disabled}
          options={HOUR_12_OPTIONS}
          placeholder="HH"
          onChange={(nextValue) => updatePart("hour", nextValue)}
        />
        <PayrollSelect
          value={parts.minute}
          disabled={disabled}
          options={MINUTE_OPTIONS}
          placeholder="MM"
          searchable
          searchPlaceholder="Minute"
          onChange={(nextValue) => updatePart("minute", nextValue)}
        />
        <PayrollSelect
          value={parts.period}
          disabled={disabled}
          options={PERIOD_OPTIONS}
          placeholder="AM/PM"
          onChange={(nextValue) => updatePart("period", nextValue)}
        />
      </div>
      <p className="mt-1 text-[10px] text-slate-500">{parseTimeTo24Hour(value) ? formatTime12(value) : "Select hour, minute, and AM/PM."}</p>
      <FieldError message={error} />
    </label>
  );
}

function MasterInput({
  field,
  value,
  options,
  disabled,
  error,
  loading,
  onChange,
}: {
  field: MasterFieldConfig;
  value: FormValue;
  options?: MasterFieldOption[];
  disabled?: boolean;
  error?: string;
  loading?: boolean;
  onChange: (value: FormValue) => void;
}) {
  const inputClass =
    "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";

  if (field.name === "grade_level") {
    return (
      <GradeLevelInput
        field={field}
        value={value}
        disabled={disabled}
        error={error}
        onChange={(nextValue) => onChange(nextValue)}
      />
    );
  }

  if (field.type === "toggle") {
    return (
      <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={disabled}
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

  if (field.type === "multi-select") {
    return (
      <MultiSelectInput
        field={field}
        value={value}
        options={options || field.options || []}
        disabled={disabled}
        error={error}
        loading={loading}
        onChange={onChange}
      />
    );
  }

  if (field.type === "search-select") {
    return (
      <SearchSelectInput
        field={field}
        value={value}
        options={options || field.options || []}
        disabled={disabled}
        error={error}
        loading={loading}
        onChange={onChange}
      />
    );
  }

  if (field.type === "textarea") {
    const compactTextarea = shouldUseCompactTextarea(field.name);
    return (
      <label className={`block ${compactTextarea ? "sm:col-span-2 xl:col-span-2" : "sm:col-span-2 xl:col-span-4"}`}>
        <span className="text-[11px] font-medium text-slate-600">{field.label}{field.required ? " *" : ""}</span>
        <textarea
          value={String(value || "")}
          disabled={disabled}
          rows={field.rows || (compactTextarea ? 2 : 3)}
          placeholder={field.placeholder}
          onChange={(event) => onChange(event.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
        />
        <FieldError message={error} />
      </label>
    );
  }

  if (field.type === "time") {
    return (
      <TimeInput
        field={field}
        value={value}
        disabled={disabled}
        error={error}
        onChange={(nextValue) => onChange(nextValue)}
      />
    );
  }

  if (field.type === "select") {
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
          disabled={disabled || loading}
          loading={loading}
          options={displayOptions}
          placeholder="Select"
          onChange={onChange}
        />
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
        disabled={disabled}
        placeholder={field.placeholder}
        max={field.type === "date" ? currentDate() : undefined}
        onChange={(event) => onChange(field.name.toLowerCase().includes("code") ? event.target.value.toUpperCase() : event.target.value)}
        className={inputClass}
      />
      <FieldError message={error} />
    </label>
  );
}

export default function PayrollMasterSetupPage({ config }: { config: MasterSetupPageConfig }) {
  const { user } = useAuth();
  const toast = useToast();
  const { entities, selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);

  const [records, setRecords] = useState<PayrollMasterRecord[]>([]);
  const [mode, setMode] = useState<Mode>("list");
  const [recordId, setRecordId] = useState<number | null>(null);
  const [values, setValues] = useState<FormValues>(() => initialValues(config));
  const [savedValues, setSavedValues] = useState<FormValues>(() => initialValues(config));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<PayrollMasterRecord | null>(null);
  const [loadError, setLoadError] = useState("");
  const [lastUpdatedText, setLastUpdatedText] = useState("");
  const [roleOptions, setRoleOptions] = useState<MasterFieldOption[]>([]);
  const [departmentOptions, setDepartmentOptions] = useState<MasterFieldOption[]>([]);
  const [departmentDisplayOptions, setDepartmentDisplayOptions] = useState<MasterFieldOption[]>([]);
  const [departmentSelectOptions, setDepartmentSelectOptions] = useState<MasterFieldOption[]>([]);
  const [departmentReferenceOptions, setDepartmentReferenceOptions] = useState<MasterFieldOption[]>([]);
  const [designationOptions, setDesignationOptions] = useState<MasterFieldOption[]>([]);
  const [employeeOptions, setEmployeeOptions] = useState<MasterFieldOption[]>([]);
  const [reportingManagerOptions, setReportingManagerOptions] = useState<MasterFieldOption[]>([]);
  const [employeeCategoryOptions, setEmployeeCategoryOptions] = useState<MasterFieldOption[]>([]);
  const [weeklyOffRuleOptions, setWeeklyOffRuleOptions] = useState<MasterFieldOption[]>([]);
  const [stateOptions, setStateOptions] = useState<MasterFieldOption[]>([]);
  const [salaryStructureOptions, setSalaryStructureOptions] = useState<MasterFieldOption[]>([]);
  const [leaveTemplateOptions, setLeaveTemplateOptions] = useState<MasterFieldOption[]>([]);
  const [shiftOptions, setShiftOptions] = useState<MasterFieldOption[]>([]);
  const [organizationUnitOptions, setOrganizationUnitOptions] = useState<MasterFieldOption[]>([]);
  const [loadingRoleOptions, setLoadingRoleOptions] = useState(false);
  const [loadingDepartmentOptions, setLoadingDepartmentOptions] = useState(false);
  const [loadingDepartmentSelectOptions, setLoadingDepartmentSelectOptions] = useState(false);
  const [loadingDepartmentReferenceOptions, setLoadingDepartmentReferenceOptions] = useState(false);
  const [loadingDesignationOptions, setLoadingDesignationOptions] = useState(false);
  const [loadingEmployeeOptions, setLoadingEmployeeOptions] = useState(false);
  const [loadingReportingManagerOptions, setLoadingReportingManagerOptions] = useState(false);
  const [loadingEmployeeCategoryOptions, setLoadingEmployeeCategoryOptions] = useState(false);
  const [loadingWeeklyOffRuleOptions, setLoadingWeeklyOffRuleOptions] = useState(false);
  const [loadingStateOptions, setLoadingStateOptions] = useState(false);
  const [loadingSalaryStructureOptions, setLoadingSalaryStructureOptions] = useState(false);
  const [loadingLeaveTemplateOptions, setLoadingLeaveTemplateOptions] = useState(false);
  const [loadingShiftOptions, setLoadingShiftOptions] = useState(false);
  const [loadingOrganizationUnitOptions, setLoadingOrganizationUnitOptions] = useState(false);
  const [departmentRefreshToken, setDepartmentRefreshToken] = useState(0);
  const [designationRefreshToken, setDesignationRefreshToken] = useState(0);
  const [lookupRefreshToken, setLookupRefreshToken] = useState(0);

  const entityOptions = useMemo<MasterFieldOption[]>(
    () => entities.map((entity) => ({
      value: String(entity.id),
      label: entity.display_name || entity.tally_company_name || `Entity ${entity.id}`,
    })),
    [entities],
  );

  const entityNameById = useMemo(
    () => new Map(entities.map((entity) => [String(entity.id), entity.display_name || entity.tally_company_name || `Entity ${entity.id}`])),
    [entities],
  );

  const selectedEntityAccessIds = useMemo(() => {
    const valuesList = normalizeSelectedValues(values.entity_access ?? []);
    return valuesList
      .map((item) => Number.parseInt(item, 10))
      .filter((item) => Number.isInteger(item) && item > 0);
  }, [values.entity_access]);

  const departmentEntityIds = useMemo(() => {
    if (config.id !== "payroll-users") return [];
    if (selectedEntityAccessIds.length) return selectedEntityAccessIds;
    return [];
  }, [config.id, selectedEntityAccessIds]);

  const departmentEntityKey = useMemo(() => departmentEntityIds.join(","), [departmentEntityIds]);

  const departmentDisplayEntityIds = useMemo(() => {
    if (config.id !== "payroll-users") return [];
    const entityIds = new Set<number>();
    for (const record of records) {
      for (const rawEntityId of parseStringArray(record.payload?.entity_access)) {
        const entityId = Number.parseInt(rawEntityId, 10);
        if (Number.isInteger(entityId) && entityId > 0) {
          entityIds.add(entityId);
        }
      }
    }
    return Array.from(entityIds).sort((first, second) => first - second);
  }, [config.id, records]);

  const departmentDisplayEntityKey = useMemo(() => departmentDisplayEntityIds.join(","), [departmentDisplayEntityIds]);

  const needsDepartmentSelectOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_departments" && field.name !== "department_access" && !DEPARTMENT_REFERENCE_FIELDS.has(field.name)),
    [config.fields],
  );

  const needsDepartmentReferenceOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_departments" && DEPARTMENT_REFERENCE_FIELDS.has(field.name)),
    [config.fields],
  );

  const needsRoleOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_roles"),
    [config.fields],
  );

  const needsDesignationOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_designations"),
    [config.fields],
  );

  const needsEmployeeOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_employees"),
    [config.fields],
  );

  const needsReportingManagerOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_reporting_managers"),
    [config.fields],
  );

  const needsEmployeeCategoryOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_employee_categories"),
    [config.fields],
  );

  const needsWeeklyOffRuleOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_weekly_off_rules"),
    [config.fields],
  );

  const needsStateOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_states"),
    [config.fields],
  );

  const needsSalaryStructureOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_salary_structures"),
    [config.fields],
  );

  const needsLeaveTemplateOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_leave_templates"),
    [config.fields],
  );

  const needsShiftOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_shifts"),
    [config.fields],
  );

  const needsOrganizationUnitOptions = useMemo(
    () => config.fields.some((field) => field.dynamicSource === "payroll_organization_units"),
    [config.fields],
  );

  const fieldOptionsByName = useMemo<Record<string, MasterFieldOption[]>>(() => ({
    payroll_role: roleOptions,
    entity_access: entityOptions,
    department_access: departmentOptions,
    department: departmentSelectOptions,
    applicable_department: departmentReferenceOptions,
    department_mapping: departmentReferenceOptions,
    designation: designationOptions,
    employee_category: employeeCategoryOptions,
    applicable_employee_category: employeeCategoryOptions,
    employee_category_applicability: employeeCategoryOptions,
    weekly_off_rule: weeklyOffRuleOptions,
    state: stateOptions,
    approval_authority: roleOptions,
    leave_approval_authority: roleOptions,
    branch_location: organizationUnitOptions,
    applicable_location: organizationUnitOptions,
    linked_employee_id: employeeOptions,
    employee_name: employeeOptions,
    reporting_manager: reportingManagerOptions,
    salary_structure_mapping: salaryStructureOptions,
    leave_template_mapping: leaveTemplateOptions,
    shift_mapping: shiftOptions,
    shift: shiftOptions,
  }), [departmentOptions, departmentReferenceOptions, departmentSelectOptions, designationOptions, employeeCategoryOptions, entityOptions, leaveTemplateOptions, organizationUnitOptions, reportingManagerOptions, roleOptions, salaryStructureOptions, shiftOptions, stateOptions, weeklyOffRuleOptions]);

  const fieldLoadingByName = useMemo<Record<string, boolean>>(() => ({
    payroll_role: loadingRoleOptions,
    department_access: loadingDepartmentOptions,
    department: loadingDepartmentSelectOptions,
    applicable_department: loadingDepartmentReferenceOptions,
    department_mapping: loadingDepartmentReferenceOptions,
    designation: loadingDesignationOptions,
    employee_category: loadingEmployeeCategoryOptions,
    applicable_employee_category: loadingEmployeeCategoryOptions,
    employee_category_applicability: loadingEmployeeCategoryOptions,
    weekly_off_rule: loadingWeeklyOffRuleOptions,
    state: loadingStateOptions,
    approval_authority: loadingRoleOptions,
    leave_approval_authority: loadingRoleOptions,
    branch_location: loadingOrganizationUnitOptions,
    applicable_location: loadingOrganizationUnitOptions,
    linked_employee_id: loadingEmployeeOptions,
    employee_name: loadingEmployeeOptions,
    reporting_manager: loadingReportingManagerOptions,
    salary_structure_mapping: loadingSalaryStructureOptions,
    leave_template_mapping: loadingLeaveTemplateOptions,
    shift_mapping: loadingShiftOptions,
    shift: loadingShiftOptions,
  }), [loadingDepartmentOptions, loadingDepartmentReferenceOptions, loadingDepartmentSelectOptions, loadingDesignationOptions, loadingEmployeeCategoryOptions, loadingLeaveTemplateOptions, loadingOrganizationUnitOptions, loadingReportingManagerOptions, loadingRoleOptions, loadingSalaryStructureOptions, loadingShiftOptions, loadingStateOptions, loadingWeeklyOffRuleOptions]);

  async function loadRecords(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      const rows = await fetchMasterRecords(config.apiPath, entityId);
      setRecords(rows);
      setLastUpdatedText(formatLastUpdated(rows[0]?.updated_at));
      if (config.singleton && rows[0]) {
        const mapped = valuesFromRecord(config, rows[0]);
        setRecordId(rows[0].id);
        setValues(mapped);
        setSavedValues(mapped);
      }
    } catch (error) {
      const parsed = parseMasterSetupError(error, `Unable to load ${config.title}. Please try again.`);
      setLoadError(parsed.message);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }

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
  }, [selectedEntityId, config]);

  useEffect(() => {
    if (!needsRoleOptions) return;
    if (!selectedEntityId) {
      setRoleOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadRoleOptions() {
      setLoadingRoleOptions(true);
      try {
        const options = await fetchRoleOptionsForEntity(entityId);
        if (!cancelled) setRoleOptions(options);
      } catch {
        if (!cancelled) setRoleOptions([]);
      } finally {
        if (!cancelled) setLoadingRoleOptions(false);
      }
    }

    void loadRoleOptions();
    return () => {
      cancelled = true;
    };
  }, [needsRoleOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsDepartmentSelectOptions) return;
    if (!selectedEntityId) {
      setDepartmentSelectOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadDepartmentSelectOptions() {
      setLoadingDepartmentSelectOptions(true);
      try {
        const options = await fetchDepartmentSelectOptionsForEntity(entityId);
        if (!cancelled) setDepartmentSelectOptions(options);
      } catch {
        if (!cancelled) setDepartmentSelectOptions([]);
      } finally {
        if (!cancelled) setLoadingDepartmentSelectOptions(false);
      }
    }

    void loadDepartmentSelectOptions();
    return () => {
      cancelled = true;
    };
  }, [needsDepartmentSelectOptions, selectedEntityId, departmentRefreshToken]);

  useEffect(() => {
    if (!needsDepartmentReferenceOptions) return;
    if (!selectedEntityId) {
      setDepartmentReferenceOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadDepartmentReferenceOptions() {
      setLoadingDepartmentReferenceOptions(true);
      try {
        const options = await fetchDepartmentReferenceOptionsForEntity(entityId);
        if (!cancelled) setDepartmentReferenceOptions(options);
      } catch {
        if (!cancelled) setDepartmentReferenceOptions([]);
      } finally {
        if (!cancelled) setLoadingDepartmentReferenceOptions(false);
      }
    }

    void loadDepartmentReferenceOptions();
    return () => {
      cancelled = true;
    };
  }, [needsDepartmentReferenceOptions, selectedEntityId, departmentRefreshToken]);

  useEffect(() => {
    if (!needsDesignationOptions) return;
    if (!selectedEntityId) {
      setDesignationOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadDesignationOptions() {
      setLoadingDesignationOptions(true);
      try {
        const options = await fetchDesignationOptionsForEntity(entityId);
        if (!cancelled) setDesignationOptions(options);
      } catch {
        if (!cancelled) setDesignationOptions([]);
      } finally {
        if (!cancelled) setLoadingDesignationOptions(false);
      }
    }

    void loadDesignationOptions();
    return () => {
      cancelled = true;
    };
  }, [needsDesignationOptions, selectedEntityId, designationRefreshToken]);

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
        const options = await fetchEmployeeOptionsForEntity(entityId, {
          forPayrollUserLink: config.id === "payroll-users",
          excludePayrollUserRecordId: config.id === "payroll-users" ? recordId : null,
        });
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
  }, [config.id, needsEmployeeOptions, recordId, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsReportingManagerOptions) return;
    if (!selectedEntityId) {
      setReportingManagerOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    const currentRecordId = recordId;
    let cancelled = false;
    async function loadReportingManagerOptions() {
      setLoadingReportingManagerOptions(true);
      try {
        const options = await fetchEmployeeOptionsForEntity(entityId, { managerOnly: true, excludeRecordId: currentRecordId });
        if (!cancelled) setReportingManagerOptions(options);
      } catch {
        if (!cancelled) setReportingManagerOptions([]);
      } finally {
        if (!cancelled) setLoadingReportingManagerOptions(false);
      }
    }

    void loadReportingManagerOptions();
    return () => {
      cancelled = true;
    };
  }, [needsReportingManagerOptions, recordId, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsEmployeeCategoryOptions) return;
    if (!selectedEntityId) {
      setEmployeeCategoryOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadEmployeeCategoryOptions() {
      setLoadingEmployeeCategoryOptions(true);
      try {
        const options = await fetchNamedMasterOptionsForEntity("/payroll/leave-management/employee-categories", entityId, "category_name", "category_code", "Employee Category");
        if (!cancelled) setEmployeeCategoryOptions(options);
      } catch {
        if (!cancelled) setEmployeeCategoryOptions([]);
      } finally {
        if (!cancelled) setLoadingEmployeeCategoryOptions(false);
      }
    }

    void loadEmployeeCategoryOptions();
    return () => {
      cancelled = true;
    };
  }, [needsEmployeeCategoryOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsWeeklyOffRuleOptions) return;
    if (!selectedEntityId) {
      setWeeklyOffRuleOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadWeeklyOffRuleOptions() {
      setLoadingWeeklyOffRuleOptions(true);
      try {
        const options = await fetchNamedMasterOptionsForEntity("/payroll/leave-management/weekly-off-rules", entityId, "rule_name", "rule_code", "Weekly Off Rule");
        if (!cancelled) setWeeklyOffRuleOptions(options);
      } catch {
        if (!cancelled) setWeeklyOffRuleOptions([]);
      } finally {
        if (!cancelled) setLoadingWeeklyOffRuleOptions(false);
      }
    }

    void loadWeeklyOffRuleOptions();
    return () => {
      cancelled = true;
    };
  }, [needsWeeklyOffRuleOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsStateOptions) return;
    if (!selectedEntityId) {
      setStateOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadStateOptions() {
      setLoadingStateOptions(true);
      try {
        const options = await fetchNamedMasterOptionsForEntity("/payroll/leave-management/states", entityId, "state_name", "state_code", "State");
        if (!cancelled) setStateOptions(options);
      } catch {
        if (!cancelled) setStateOptions([]);
      } finally {
        if (!cancelled) setLoadingStateOptions(false);
      }
    }

    void loadStateOptions();
    return () => {
      cancelled = true;
    };
  }, [needsStateOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsSalaryStructureOptions) return;
    if (!selectedEntityId) {
      setSalaryStructureOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadSalaryStructureOptions() {
      setLoadingSalaryStructureOptions(true);
      try {
        const options = await fetchSalaryStructureOptionsForEntity(entityId);
        if (!cancelled) setSalaryStructureOptions(options);
      } catch {
        if (!cancelled) setSalaryStructureOptions([]);
      } finally {
        if (!cancelled) setLoadingSalaryStructureOptions(false);
      }
    }

    void loadSalaryStructureOptions();
    return () => {
      cancelled = true;
    };
  }, [needsSalaryStructureOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsLeaveTemplateOptions) return;
    if (!selectedEntityId) {
      setLeaveTemplateOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadLeaveTemplateOptions() {
      setLoadingLeaveTemplateOptions(true);
      try {
        const options = await fetchNamedMasterOptionsForEntity("/payroll/leave-management/leave-templates", entityId, "template_name", "template_code", "Leave Template");
        if (!cancelled) setLeaveTemplateOptions(options);
      } catch {
        if (!cancelled) setLeaveTemplateOptions([]);
      } finally {
        if (!cancelled) setLoadingLeaveTemplateOptions(false);
      }
    }

    void loadLeaveTemplateOptions();
    return () => {
      cancelled = true;
    };
  }, [needsLeaveTemplateOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsShiftOptions) return;
    if (!selectedEntityId) {
      setShiftOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadShiftOptions() {
      setLoadingShiftOptions(true);
      try {
        const options = await fetchShiftOptionsForEntity(entityId);
        if (!cancelled) setShiftOptions(options);
      } catch {
        if (!cancelled) setShiftOptions([]);
      } finally {
        if (!cancelled) setLoadingShiftOptions(false);
      }
    }

    void loadShiftOptions();
    return () => {
      cancelled = true;
    };
  }, [needsShiftOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (!needsOrganizationUnitOptions) return;
    if (!selectedEntityId) {
      setOrganizationUnitOptions([]);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadOrganizationUnitOptions() {
      setLoadingOrganizationUnitOptions(true);
      try {
        const options = await fetchOrganizationUnitOptionsForEntity(entityId);
        if (!cancelled) setOrganizationUnitOptions(options);
      } catch {
        if (!cancelled) setOrganizationUnitOptions([]);
      } finally {
        if (!cancelled) setLoadingOrganizationUnitOptions(false);
      }
    }

    void loadOrganizationUnitOptions();
    return () => {
      cancelled = true;
    };
  }, [needsOrganizationUnitOptions, selectedEntityId, lookupRefreshToken]);

  useEffect(() => {
    if (config.id !== "payroll-users") return;
    if (!departmentEntityIds.length) {
      setDepartmentOptions([]);
      return;
    }

    let cancelled = false;
    async function loadDepartmentOptions() {
      setLoadingDepartmentOptions(true);
      try {
        const options = await fetchDepartmentOptionsForEntities(departmentEntityIds);
        if (!cancelled) setDepartmentOptions(options);
      } catch {
        if (!cancelled) setDepartmentOptions([]);
      } finally {
        if (!cancelled) setLoadingDepartmentOptions(false);
      }
    }

    void loadDepartmentOptions();
    return () => {
      cancelled = true;
    };
  }, [config.id, departmentEntityIds, departmentEntityKey, departmentRefreshToken]);

  useEffect(() => {
    if (config.id !== "payroll-users") return;
    if (!departmentDisplayEntityIds.length) {
      setDepartmentDisplayOptions([]);
      return;
    }

    let cancelled = false;
    async function loadDepartmentDisplayOptions() {
      try {
        const options = await fetchDepartmentOptionsForEntities(departmentDisplayEntityIds);
        if (!cancelled) setDepartmentDisplayOptions(options);
      } catch {
        if (!cancelled) setDepartmentDisplayOptions([]);
      }
    }

    void loadDepartmentDisplayOptions();
    return () => {
      cancelled = true;
    };
  }, [config.id, departmentDisplayEntityIds, departmentDisplayEntityKey, departmentRefreshToken]);

  useEffect(() => {
    if (config.id !== "payroll-users") return;
    const refresh = () => setDepartmentRefreshToken((current) => current + 1);
    window.addEventListener(PAYROLL_DEPARTMENTS_UPDATED_EVENT, refresh);
    window.addEventListener(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(PAYROLL_DEPARTMENTS_UPDATED_EVENT, refresh);
      window.removeEventListener(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [config.id]);

  useEffect(() => {
    if (!needsDepartmentSelectOptions && !needsDepartmentReferenceOptions && !needsDesignationOptions) return;
    const refreshDepartments = () => setDepartmentRefreshToken((current) => current + 1);
    const refreshDesignations = () => setDesignationRefreshToken((current) => current + 1);
    const refreshAll = () => {
      refreshDepartments();
      refreshDesignations();
    };
    window.addEventListener(PAYROLL_DEPARTMENTS_UPDATED_EVENT, refreshDepartments);
    window.addEventListener(PAYROLL_DESIGNATIONS_UPDATED_EVENT, refreshDesignations);
    window.addEventListener(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, refreshAll);
    window.addEventListener("focus", refreshAll);
    return () => {
      window.removeEventListener(PAYROLL_DEPARTMENTS_UPDATED_EVENT, refreshDepartments);
      window.removeEventListener(PAYROLL_DESIGNATIONS_UPDATED_EVENT, refreshDesignations);
      window.removeEventListener(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, refreshAll);
      window.removeEventListener("focus", refreshAll);
    };
  }, [needsDepartmentReferenceOptions, needsDepartmentSelectOptions, needsDesignationOptions]);

  useEffect(() => {
    const shouldRefreshLookups =
      needsRoleOptions ||
      needsEmployeeOptions ||
      needsReportingManagerOptions ||
      needsEmployeeCategoryOptions ||
      needsWeeklyOffRuleOptions ||
      needsStateOptions ||
      needsSalaryStructureOptions ||
      needsLeaveTemplateOptions ||
      needsShiftOptions ||
      needsOrganizationUnitOptions;
    if (!shouldRefreshLookups) return;
    const refresh = () => setLookupRefreshToken((current) => current + 1);
    window.addEventListener(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [needsEmployeeCategoryOptions, needsEmployeeOptions, needsLeaveTemplateOptions, needsOrganizationUnitOptions, needsReportingManagerOptions, needsRoleOptions, needsSalaryStructureOptions, needsShiftOptions, needsStateOptions, needsWeeklyOffRuleOptions]);

  const effectiveStatus = useMemo(() => {
    if (mode !== "list") return computeStatus(config, values, fieldErrors);
    return records.some((record) => record.setup_status === "completed") ? "completed" : "draft";
  }, [config, fieldErrors, mode, records, values]);

  const filteredRecords = useMemo(() => {
    const token = search.trim().toLowerCase();
    if (!token) return records;
    return records.filter((record) => {
      const haystack = [
        record.display_name,
        record.record_code,
        ...config.listFields.map((field) => record.payload?.[field]),
      ].join(" ").toLowerCase();
      return haystack.includes(token);
    });
  }, [config.listFields, records, search]);

  const canSelectShiftMappingEmployee = useMemo(() => canChooseEmployeeForShiftMapping(user), [user]);

  const currentUserEmployeeOption = useMemo(() => {
    if (config.id !== "employee-shift-mapping" || !user) return null;
    const lookupValues = [user.email, user.username, user.full_name]
      .map((value) => String(value || "").trim().toLowerCase())
      .filter(Boolean);
    if (!lookupValues.length) return null;
    return employeeOptions.find((option) => {
      const haystack = `${option.value} ${option.label}`.toLowerCase();
      return lookupValues.some((value) => haystack.includes(value));
    }) || null;
  }, [config.id, employeeOptions, user]);

  const lockShiftMappingEmployeeField = config.id === "employee-shift-mapping" && !canSelectShiftMappingEmployee;

  useEffect(() => {
    if (!lockShiftMappingEmployeeField || mode === "list" || !currentUserEmployeeOption) return;
    setValues((previous) => {
      if (previous.employee_name === String(currentUserEmployeeOption.value)) return previous;
      return { ...previous, employee_name: String(currentUserEmployeeOption.value) };
    });
    setFieldErrors((previous) => {
      if (!previous.employee_name) return previous;
      const next = { ...previous };
      delete next.employee_name;
      return next;
    });
  }, [currentUserEmployeeOption, lockShiftMappingEmployeeField, mode]);

  const employeeSuggestions = useMemo(() => {
    if (config.id !== "employees" || mode === "list") {
      return { designation: "", reportingManager: "" };
    }
    const department = typeof values.department === "string" ? values.department : "";
    return {
      designation: !hasValue(values.designation) ? suggestDesignationForDepartment(department, designationOptions) : "",
      reportingManager: !hasValue(values.reporting_manager) ? suggestReportingManagerForDepartment(records, department, recordId) : "",
    };
  }, [config.id, designationOptions, mode, recordId, records, values.department, values.designation, values.reporting_manager]);

  const tableColumns = useMemo(() => (
    [
      config.nameField,
      ...(config.codeField ? [config.codeField] : []),
      ...config.listFields.filter((field) => field !== config.nameField && field !== config.codeField),
    ].slice(0, 5)
  ), [config.codeField, config.listFields, config.nameField]);

  useEffect(() => {
    if (!config.singleton || !selectedEntityId || loading || loadError || mode !== "list") return;
    setMode(records[0] ? "edit" : "create");
  }, [config.singleton, loadError, loading, mode, records, selectedEntityId]);

  function openCreate() {
    const empty = initialValues(config);
    if (config.id === "payroll-users" && selectedEntityId) {
      empty.entity_access = [String(selectedEntityId)];
      empty.status = "active";
      empty.payroll_role = "Payroll User";
      empty.is_login_enabled = true;
    }
    setMode("create");
    setRecordId(null);
    setValues(empty);
    setSavedValues(empty);
    setFieldErrors({});
  }

  function openRecord(record: PayrollMasterRecord, nextMode: Mode) {
    const mapped = valuesFromRecord(config, record);
    setMode(nextMode);
    setRecordId(record.id);
    setValues(mapped);
    setSavedValues(mapped);
    setFieldErrors({});
    setLastUpdatedText(formatLastUpdated(record.updated_at));
  }

  function updateField(fieldName: string, value: FormValue) {
    setValues((previous) => {
      const next: FormValues = {
        ...previous,
        [fieldName]: value,
        ...(config.id === "payroll-users" && fieldName === "entity_access" ? { department_access: [] } : {}),
      };
      if (config.id === "payroll-users" && fieldName === "linked_employee_id") {
        const selectedOption = (fieldOptionsByName.linked_employee_id || []).find((option) => String(option.value) === String(value));
        const meta = selectedOption?.meta || {};
        const employeeName = String(meta.employeeName || "").trim();
        const employeeCode = String(meta.employeeCode || "").trim();
        const workEmail = String(meta.workEmail || "").trim();
        const mobile = String(meta.mobile || "").trim();
        const payrollRole = String(meta.payrollRole || "").trim();
        next.linked_employee = employeeName || selectedOption?.label || "";
        next.employee_id = String(value || "");
        next.employee_code = employeeCode;
        next.employee_name = employeeName;
        next.user_name = employeeName || previous.user_name || "";
        next.email = workEmail || previous.email || "";
        next.linked_user_email = workEmail || previous.linked_user_email || "";
        if (mobile) next.mobile = mobile;
        next.user_account_linked = "Linked";
        next.is_login_enabled = true;
        if (payrollRole && !hasValue(previous.payroll_role)) {
          next.payroll_role = payrollRole;
        }
      }
      if (config.id === "shifts" && fieldName === "shift_type" && String(value).trim().toLowerCase() === "night") {
        next.night_shift = true;
      }
      return next;
    });
    setFieldErrors((previous) => {
      const shouldClearDepartmentAccess = config.id === "payroll-users" && fieldName === "entity_access";
      if (!previous[fieldName] && !(shouldClearDepartmentAccess && previous.department_access)) return previous;
      const next = { ...previous };
      delete next[fieldName];
      if (shouldClearDepartmentAccess) {
        delete next.department_access;
      }
      return next;
    });
  }

  async function submit(saveMode: SaveMode) {
    if (!selectedEntityId) {
      toast.error(`Please select an entity to manage ${config.title}.`);
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save changes.");
      return;
    }
    if (lockShiftMappingEmployeeField && !currentUserEmployeeOption) {
      setFieldErrors({ employee_name: "No employee record is mapped to this user. Please contact Payroll Admin." });
      toast.error("No employee record is mapped to this user. Please contact Payroll Admin.");
      return;
    }

    const errors = validate(config, values, records, recordId, saveMode, {
      departmentMappingOptions: departmentReferenceOptions,
      savedValues,
    });
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      toast.error(saveMode === "completed" ? "Please fix required and validation errors before marking completed." : "Please fix validation errors before saving.");
      return;
    }

    setSaving(true);
    try {
      const response = await saveMasterRecord({
        apiPath: config.apiPath,
        entityId: selectedEntityId,
        saveMode,
        values: serializeForApi(config, values),
        recordId,
      });
      if (!response.data) throw new Error("Empty response from server.");
      const mapped = valuesFromRecord(config, response.data);
      setRecordId(response.data.id);
      setValues(mapped);
      setSavedValues(mapped);
      setLastUpdatedText(formatLastUpdated(response.data.updated_at));
      await loadRecords(selectedEntityId);
      setMode(config.singleton ? "edit" : "list");
      window.dispatchEvent(new CustomEvent(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, { detail: { configId: config.id, entityId: selectedEntityId } }));
      if (config.id === "payroll-department") {
        window.dispatchEvent(new CustomEvent(PAYROLL_DEPARTMENTS_UPDATED_EVENT, { detail: { entityId: selectedEntityId } }));
      }
      if (config.id === "payroll-designation") {
        window.dispatchEvent(new CustomEvent(PAYROLL_DESIGNATIONS_UPDATED_EVENT, { detail: { entityId: selectedEntityId } }));
      }
      toast.success(response.message || `${config.title} saved successfully.`);
    } catch (error) {
      const parsed = parseMasterSetupError(error, `Unable to save ${config.title}. Please try again.`);
      if (Object.keys(parsed.fieldErrors).length) {
        setFieldErrors(parsed.fieldErrors);
      }
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!selectedEntityId || !deleteCandidate) return;
    setSaving(true);
    try {
      const response = await deleteMasterRecord(config.apiPath, selectedEntityId, deleteCandidate.id);
      setDeleteCandidate(null);
      await loadRecords(selectedEntityId);
      window.dispatchEvent(new CustomEvent(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, { detail: { configId: config.id, entityId: selectedEntityId } }));
      if (config.id === "payroll-department") {
        window.dispatchEvent(new CustomEvent(PAYROLL_DEPARTMENTS_UPDATED_EVENT, { detail: { entityId: selectedEntityId } }));
      }
      if (config.id === "payroll-designation") {
        window.dispatchEvent(new CustomEvent(PAYROLL_DESIGNATIONS_UPDATED_EVENT, { detail: { entityId: selectedEntityId } }));
      }
      toast.success(response.message || `${config.title} deleted successfully.`);
    } catch (error) {
      const parsed = parseMasterSetupError(error, `Unable to delete ${config.title}.`);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  const deleteCandidateLabel = deleteCandidate
    ? displayCell(deleteCandidate.payload?.[config.nameField] ?? deleteCandidate.display_name ?? deleteCandidate.record_code)
    : "";

  const readOnlyForm = readOnly || mode === "view";
  const tablePagination = usePayrollPagination(filteredRecords);

  return (
    <div className="space-y-4">
      <BusinessSettingsHeader
        title={config.title}
        subtitle={config.subtitle}
        selectedEntityName={selectedEntityName}
        setupStatus={effectiveStatus}
        lastUpdatedText={lastUpdatedText}
      />

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Please select an entity to manage {config.title}.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm text-slate-600">Loading {config.title}...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : mode === "list" && !config.singleton ? (
        <>
          <section className="payroll-form-toolbar rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">{config.groupLabel}</p>
                <p className="mt-1 text-xs text-slate-500">Entity-wise master setup only. No payroll processing runs here.</p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search"
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
                {!readOnly && (
                  <>
                    {config.id === "employees" ? (
                      <button
                        type="button"
                        disabled
                        title="Bulk import will be enabled in a later phase."
                        className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-400"
                      >
                        Bulk Import
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={openCreate}
                      className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      {config.addButtonLabel}
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {filteredRecords.length ? (
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="payroll-table-scroll overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {[...tableColumns, "Status", "Actions"].map((field) => (
                        <th key={field} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          {field.replace(/_/g, " ")}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tablePagination.pageRows.map((record) => {
                      return (
                        <tr key={record.id} className="align-top">
                          {tableColumns.map((field) => {
                            const displayOptions = config.id === "payroll-users" && field === "department_access"
                              ? departmentDisplayOptions
                              : fieldOptionsByName[field];
                            return (
                              <td key={field} className="px-4 py-3 text-xs text-slate-700">
                                {displayCell(record.payload?.[field] ?? (field === config.codeField ? record.record_code : record.display_name), displayOptions)}
                              </td>
                            );
                          })}
                          <td className="px-4 py-3">
                            <div className="flex flex-col gap-1">
                              <span className={`w-fit rounded-full px-2 py-0.5 text-[10px] font-semibold ${record.setup_status === "completed" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                                {record.setup_status === "completed" ? "Completed" : "Draft"}
                              </span>
                              <span className="text-[10px] text-slate-500">{record.is_active ? "Active" : "Inactive"}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <button type="button" onClick={() => openRecord(record, "view")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50">View</button>
                              {!readOnly && (
                                <>
                                  <button type="button" onClick={() => openRecord(record, "edit")} className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50">Edit</button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteCandidate(record)}
                                    title={`Delete ${config.title}`}
                                    aria-label={`Delete ${config.title}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PayrollTablePagination pagination={tablePagination} />
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">{config.emptyStateText}</p>
              <p className="mt-2 text-xs text-slate-500">Create the first record for the selected entity.</p>
              {!readOnly && (
                <button type="button" onClick={openCreate} className="mt-4 h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800">
                  {config.addButtonLabel}
                </button>
              )}
            </section>
          )}
        </>
      ) : (
        <section className="payroll-sticky-form-shell rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="payroll-form-toolbar flex flex-col gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {mode === "view" ? "View" : recordId ? "Edit" : "Add"} {config.title}
              </p>
              <p className="mt-1 text-xs text-slate-500">Selected entity: {selectedEntityName || "Not selected"}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!config.singleton && (
                <button type="button" onClick={() => setMode("list")} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  Back to List
                </button>
              )}
              <button type="button" onClick={() => { setValues(savedValues); setFieldErrors({}); }} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Reset
              </button>
              {!readOnlyForm && (
                <>
                  <button type="button" disabled={saving} onClick={() => void submit("draft")} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    Save Draft
                  </button>
                  <button type="button" disabled={saving} onClick={() => void submit("completed")} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                    Save & Mark Completed
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="payroll-sticky-form-fields mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {config.fields.map((field) => {
              const fieldDisabled = readOnlyForm || saving || (lockShiftMappingEmployeeField && field.name === "employee_name");
              return (
                <MasterInput
                  key={field.name}
                  field={field}
                  value={values[field.name] ?? (field.type === "toggle" ? false : "")}
                  options={fieldOptionsByName[field.name]}
                  disabled={fieldDisabled}
                  error={fieldErrors[field.name]}
                  loading={fieldLoadingByName[field.name]}
                  onChange={(nextValue) => updateField(field.name, nextValue)}
                />
              );
            })}
            {lockShiftMappingEmployeeField && mode !== "list" && !currentUserEmployeeOption ? (
              <div className="sm:col-span-2 xl:col-span-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-800">
                No employee record is mapped to this user. Please contact Payroll Admin.
              </div>
            ) : null}
            {config.id === "employees" && (employeeSuggestions.designation || employeeSuggestions.reportingManager) ? (
              <div className="sm:col-span-2 xl:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-900">Smart suggestions</p>
                <p className="mt-1 text-[11px] text-slate-500">Suggestions are optional and will not overwrite values unless you apply them.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {employeeSuggestions.designation ? (
                    <button
                      type="button"
                      disabled={readOnlyForm || saving}
                      onClick={() => updateField("designation", employeeSuggestions.designation)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Use Designation: {employeeSuggestions.designation}
                    </button>
                  ) : null}
                  {employeeSuggestions.reportingManager ? (
                    <button
                      type="button"
                      disabled={readOnlyForm || saving}
                      onClick={() => updateField("reporting_manager", employeeSuggestions.reportingManager)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Use Reporting Manager: {employeeSuggestions.reportingManager}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
            <MasterInput
              field={{ name: "is_active", label: "Is Active", type: "toggle" }}
              value={values.is_active ?? true}
              disabled={readOnlyForm || saving}
              error={fieldErrors.is_active}
              onChange={(nextValue) => updateField("is_active", nextValue)}
            />
          </div>

        </section>
      )}

      {deleteCandidate ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <p className="text-sm font-semibold text-slate-900">Delete {config.title}?</p>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Are you sure you want to delete {deleteCandidateLabel !== "-" ? `"${deleteCandidateLabel}"` : "this row"}? This row will be removed from the list.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setDeleteCandidate(null)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void confirmDelete()}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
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


