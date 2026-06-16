import { Router } from "express";

import { pool } from "../config/db.js";
import {
  filterRowsByDepartmentAccess,
  filterRowsByPayrollEmployeeAccess,
  payloadMatchesDepartmentAccess
} from "../services/accessControl.js";
import { initializeLeaveBalancesForEmployeeRecord } from "../services/leaveBalanceService.js";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MOBILE_RE = /^\d{10}$/;
const PIN_RE = /^\d{6}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TWELVE_DIGIT_RE = /^\d{12}$/;
const ESIC_IP_RE = /^\d+$/;
const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TIME_12_RE = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/i;
const DEPARTMENT_SCOPED_MASTER_TYPES = new Set([
  "employee",
  "employee_tds",
  "employee_shift_mapping",
  "user_shift_specific_settings",
  "roster"
]);

function currentIndiaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const partValue = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${partValue("year")}-${partValue("month")}-${partValue("day")}`;
}

function isFutureDate(value) {
  const text = String(value || "").trim();
  return YYYY_MM_DD_RE.test(text) && text > currentIndiaDate();
}

function parseEntityId(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}

function parseUserId(req) {
  const value = Number.parseInt(String(req.header("x-payroll-user-id") || "").trim(), 10);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}

function parseWorkspaceId(req) {
  const value = Number.parseInt(String(req.header("x-license-id") || req.query.workspace_id || req.body?.workspace_id || "").trim(), 10);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}

function parseBoolean(raw, fallback = true) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  const text = String(raw).trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(text)) return true;
  if (["false", "0", "no", "n", "off"].includes(text)) return false;
  return fallback;
}

function normalizeSaveMode(raw) {
  return String(raw || "draft").trim().toLowerCase() === "completed" ? "completed" : "draft";
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function sanitizePayload(body) {
  const payload = { ...(body || {}) };
  delete payload.entity_id;
  delete payload.save_mode;
  delete payload.is_active;
  return payload;
}

function normalizeNullableString(value, { upper = false } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function normalizeEmail(value) {
  const text = normalizeNullableString(value);
  return text ? text.toLowerCase() : null;
}

function parseJsonish(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text || (!text.startsWith("[") && !text.startsWith("{"))) return value;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

function normalizeIntList(value) {
  const parsed = parseJsonish(value);
  const rawItems = Array.isArray(parsed) ? parsed : String(parsed ?? "").split(",");
  const values = [];
  for (const item of rawItems) {
    const parsedValue = Number.parseInt(String(item ?? "").trim(), 10);
    if (Number.isInteger(parsedValue) && parsedValue > 0 && !values.includes(parsedValue)) {
      values.push(parsedValue);
    }
  }
  return values;
}

function normalizeStringList(value) {
  const parsed = parseJsonish(value);
  const rawItems = Array.isArray(parsed) ? parsed : String(parsed ?? "").split(",");
  const values = [];
  for (const item of rawItems) {
    const text = String(item ?? "").trim();
    if (text && !values.includes(text)) values.push(text);
  }
  return values;
}

function hasValue(value) {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

function parseTimeTo24Hour(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (HH_MM_RE.test(text)) return text;
  const match = text.match(TIME_12_RE);
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = match[2];
  const period = match[3].toUpperCase();
  const hour24 = period === "AM" ? (hour === 12 ? 0 : hour) : (hour === 12 ? 12 : hour + 12);
  return `${String(hour24).padStart(2, "0")}:${minute}`;
}

function timeToMinutes(value) {
  const time = parseTimeTo24Hour(value);
  if (!time) return null;
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function isDateFieldName(field) {
  const lowerField = String(field || "").toLowerCase();
  return (
    lowerField === "date" ||
    lowerField.endsWith("_date") ||
    lowerField.startsWith("date_of_") ||
    ["effective_from", "effective_to", "from_date", "to_date"].includes(lowerField)
  );
}

function displayValue(payload, field) {
  const value = payload[field];
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function getRecordCode(definition, payload) {
  if (definition.singleton) return "DEFAULT";
  if (!definition.codeField) return null;
  return normalizeNullableString(payload[definition.codeField], { upper: true });
}

function getDisplayName(definition, payload, recordCode) {
  return displayValue(payload, definition.nameField) || recordCode || definition.label;
}

function buildValidationError(errors, message = "Please fix the validation errors.") {
  return {
    status: 422,
    body: {
      detail: {
        message,
        errors
      }
    }
  };
}

function normalizePayrollRoleToWorkspaceRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (role.includes("owner")) return "owner";
  if (role.includes("admin")) return "admin";
  if (role.includes("approver") || role.includes("reviewer")) return "reviewer";
  if (role.includes("editor") || role.includes("hr") || role.includes("manager")) return "editor";
  return "viewer";
}

function permissionsForWorkspaceRole(role) {
  if (role === "owner" || role === "admin") {
    return { view: true, open: true, create: true, edit: true, delete: true, export: true, import: true, approve: true, reject: true, configure: true };
  }
  if (role === "editor") {
    return { view: true, open: true, create: true, edit: true, export: true, import: true };
  }
  if (role === "reviewer") {
    return { view: true, open: true, export: true, approve: true, reject: true };
  }
  return { view: true, open: true, export: true };
}

function parseJsonObject(value, fallback = {}) {
  const parsed = parseJsonish(value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
}

function parseJsonArray(value, fallback = []) {
  const parsed = parseJsonish(value);
  return Array.isArray(parsed) ? parsed : fallback;
}

async function resolveWorkspaceIdForEntities(entityIds, fallbackWorkspaceId = null) {
  if (fallbackWorkspaceId) return fallbackWorkspaceId;
  if (!entityIds.length) return null;
  const { rows } = await pool.query(
    `SELECT workspace_id FROM companies WHERE id = $1 LIMIT 1`,
    [entityIds[0]]
  );
  const workspaceId = Number.parseInt(String(rows[0]?.workspace_id || ""), 10);
  return Number.isInteger(workspaceId) && workspaceId > 0 ? workspaceId : null;
}

async function resolveBusinessLicenseId(workspaceId) {
  if (!workspaceId) return null;
  const { rows } = await pool.query(
    `
      SELECT id
      FROM licenses
      WHERE workspace_id = $1
      ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id DESC
      LIMIT 1
    `,
    [workspaceId]
  );
  const licenseId = Number.parseInt(String(rows[0]?.id || ""), 10);
  return Number.isInteger(licenseId) && licenseId > 0 ? licenseId : null;
}

async function loadEmployeeRecord(entityId, employeeId) {
  if (!entityId || !employeeId) return null;
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE id = $1
        AND entity_id = $2
        AND master_type = 'employee'
        AND deleted_at IS NULL
      LIMIT 1
    `,
    [employeeId, entityId]
  );
  return rows[0] || null;
}

function employeeSummary(row) {
  if (!row) return null;
  const payload = row.payload || {};
  const employeeCode = normalizeNullableString(payload.employee_code || row.record_code, { upper: true });
  const employeeName = normalizeNullableString(payload.display_name || payload.employee_name || row.display_name);
  const workEmail = normalizeEmail(payload.work_email || payload.email || payload.linked_user_email);
  return {
    id: row.id,
    employeeCode,
    employeeName,
    workEmail,
    mobile: normalizeNullableString(payload.mobile_number || payload.mobile),
    department: normalizeNullableString(payload.department || payload.department_name),
    designation: normalizeNullableString(payload.designation || payload.designation_name),
    reportingManager: normalizeNullableString(payload.reporting_manager || payload.reporting_manager_name),
    linkedUserEmail: normalizeEmail(payload.linked_user_email || payload.user_email || payload.login_email),
    payrollRole: normalizeNullableString(payload.payroll_role),
    isActive: row.is_active !== false
  };
}

async function validateEmployeePayload(payload, { entityId, recordId = null }) {
  const errors = {};
  const employeeCode = normalizeNullableString(payload.employee_code, { upper: true });
  const workEmail = normalizeEmail(payload.work_email || payload.email);
  const linkedUserEmail = normalizeEmail(payload.linked_user_email);
  const displayName = normalizeNullableString(payload.display_name);

  if (employeeCode) payload.employee_code = employeeCode;
  if (workEmail) payload.work_email = workEmail;

  if (String(payload.user_account_linked || "").trim().toLowerCase() === "linked" && !linkedUserEmail && workEmail) {
    payload.linked_user_email = workEmail;
  } else if (linkedUserEmail) {
    payload.linked_user_email = linkedUserEmail;
    payload.user_account_linked = "Linked";
  } else if (!payload.user_account_linked) {
    payload.user_account_linked = "Not Linked";
  }

  if (payload.is_login_enabled !== undefined && payload.is_login_enabled !== null) {
    payload.is_login_enabled = parseBoolean(payload.is_login_enabled, false);
  }

  const reportingManager = normalizeNullableString(payload.reporting_manager);
  if (reportingManager) {
    const managerToken = reportingManager.toLowerCase();
    const ownTokens = [employeeCode, displayName]
      .map((value) => String(value || "").trim().toLowerCase())
      .filter(Boolean);
    if (ownTokens.some((token) => managerToken === token || managerToken.startsWith(`${token} - `))) {
      errors.reporting_manager = "Employee cannot be their own reporting manager.";
    }
  }

  const emailToCheck = normalizeEmail(payload.work_email || payload.linked_user_email);
  if (emailToCheck) {
    const { rows } = await pool.query(
      `
        SELECT id
        FROM payroll_master_records
        WHERE master_type = 'employee'
          AND deleted_at IS NULL
          AND ($1::integer IS NULL OR id <> $1::integer)
          AND (
            lower(payload->>'work_email') = lower($2)
            OR lower(payload->>'email') = lower($2)
            OR lower(payload->>'linked_user_email') = lower($2)
          )
        LIMIT 1
      `,
      [recordId, emailToCheck]
    );
    if (rows.length) {
      errors.work_email = "Employee email already exists.";
    }
  }

  const linkedEmailToCheck = normalizeEmail(payload.linked_user_email);
  if (linkedEmailToCheck) {
    const { rows } = await pool.query(
      `
        SELECT id
        FROM payroll_master_records
        WHERE master_type = 'employee'
          AND deleted_at IS NULL
          AND ($1::integer IS NULL OR id <> $1::integer)
          AND lower(payload->>'linked_user_email') = lower($2)
        LIMIT 1
      `,
      [recordId, linkedEmailToCheck]
    );
    if (rows.length) {
      errors.linked_user_email = "This user is already linked to another employee.";
    }
  }

  return errors;
}

async function validatePayrollUserMappingPayload(payload, { entityId, recordId = null }) {
  const errors = {};
  const employeeId = parseEntityId(payload.linked_employee_id || payload.employee_id);
  if (!employeeId) {
    errors.linked_employee_id = "Employee selection is required.";
    return errors;
  }

  const employeeRow = await loadEmployeeRecord(entityId, employeeId);
  const employee = employeeSummary(employeeRow);
  if (!employee || !employee.isActive) {
    errors.linked_employee_id = "Select a valid active employee.";
    return errors;
  }

  const email = normalizeEmail(payload.email || employee.workEmail);
  payload.linked_employee_id = String(employee.id);
  payload.employee_id = String(employee.id);
  payload.employee_code = employee.employeeCode;
  payload.employee_name = employee.employeeName;
  payload.linked_employee = employee.employeeName;
  payload.email = email;
  payload.linked_user_email = email;
  payload.user_name = normalizeNullableString(payload.user_name) || employee.employeeName;
  payload.mobile = normalizeNullableString(payload.mobile) || employee.mobile;
  payload.department = normalizeNullableString(payload.department) || employee.department;
  payload.designation = normalizeNullableString(payload.designation) || employee.designation;
  payload.reporting_manager = normalizeNullableString(payload.reporting_manager) || employee.reportingManager;
  payload.user_account_linked = "Linked";
  payload.is_login_enabled = parseBoolean(payload.is_login_enabled, true);

  if (!email) {
    errors.email = "Email is required.";
  }
  if (!normalizeNullableString(payload.payroll_role)) {
    errors.payroll_role = "Role is required.";
  }
  if (!normalizeNullableString(payload.user_name)) {
    errors.user_name = "User Name is required.";
  }
  if (!normalizeNullableString(payload.status)) {
    errors.status = "Status is required.";
  }

  if (employee.linkedUserEmail && email && employee.linkedUserEmail !== email) {
    errors.linked_employee_id = "This employee is already linked to a user.";
  }

  const duplicateUser = await pool.query(
    `
      SELECT id
      FROM payroll_master_records
      WHERE master_type = 'payroll_user'
        AND deleted_at IS NULL
        AND ($1::integer IS NULL OR id <> $1::integer)
        AND lower(payload->>'email') = lower($2)
      LIMIT 1
    `,
    [recordId, email || ""]
  );
  if (duplicateUser.rows.length) {
    errors.email = "This user is already linked to another employee.";
  }

  const duplicateEmployee = await pool.query(
    `
      SELECT id
      FROM payroll_master_records
      WHERE master_type = 'payroll_user'
        AND deleted_at IS NULL
        AND ($1::integer IS NULL OR id <> $1::integer)
        AND (
          payload->>'linked_employee_id' = $2
          OR payload->>'employee_id' = $2
          OR lower(payload->>'employee_code') = lower($3)
        )
      LIMIT 1
    `,
    [recordId, String(employee.id), employee.employeeCode || ""]
  );
  if (duplicateEmployee.rows.length) {
    errors.linked_employee_id = "This employee is already linked to a user.";
  }

  return errors;
}

async function syncEmployeePayload(employeeId, entityId, updater) {
  const row = await loadEmployeeRecord(entityId, employeeId);
  if (!row) return;
  const payload = { ...(row.payload || {}) };
  updater(payload);
  await pool.query(
    `
      UPDATE payroll_master_records
      SET payload = $1::jsonb,
          updated_at = NOW()
      WHERE id = $2
        AND entity_id = $3
        AND master_type = 'employee'
        AND deleted_at IS NULL
    `,
    [JSON.stringify(payload), employeeId, entityId]
  );
}

async function syncPayrollUserEmployeeLink({ payload, entityId, previousPayload = null }) {
  const employeeId = parseEntityId(payload.linked_employee_id || payload.employee_id);
  const previousEmployeeId = parseEntityId(previousPayload?.linked_employee_id || previousPayload?.employee_id);
  const email = normalizeEmail(payload.email);
  const statusText = String(payload.status || "active").trim().toLowerCase();
  const loginEnabled = statusText === "active" && parseBoolean(payload.is_login_enabled, true);

  if (previousEmployeeId && previousEmployeeId !== employeeId) {
    await syncEmployeePayload(previousEmployeeId, entityId, (employeePayload) => {
      if (!email || normalizeEmail(employeePayload.linked_user_email) === email) {
        delete employeePayload.linked_user_email;
        delete employeePayload.login_user_name;
        employeePayload.user_account_linked = "Not Linked";
        employeePayload.is_login_enabled = false;
      }
    });
  }

  if (!employeeId) return;
  await syncEmployeePayload(employeeId, entityId, (employeePayload) => {
    employeePayload.linked_user_email = email;
    employeePayload.login_user_name = normalizeNullableString(payload.user_name);
    employeePayload.user_account_linked = "Linked";
    employeePayload.payroll_role = normalizeNullableString(payload.payroll_role);
    employeePayload.is_login_enabled = loginEnabled;
  });
}

async function validatePayrollUserAccessPayload(payload, { workspaceId, entityId }) {
  const errors = {};
  const entityIds = normalizeIntList(payload.entity_access);
  const departmentValues = normalizeStringList(payload.department_access);
  const departmentIds = departmentValues
    .map((value) => Number.parseInt(value, 10))
    .filter((value) => Number.isInteger(value) && value > 0);
  payload.entity_access = entityIds.map(String);
  payload.department_access = departmentValues;

  if (!entityIds.length) {
    errors.entity_access = "Select at least one entity.";
  }
  if (!departmentValues.length) {
    errors.department_access = "Select at least one department.";
  }

  if (entityIds.length) {
    const resolvedWorkspaceId = await resolveWorkspaceIdForEntities(entityIds, workspaceId);
    if (!resolvedWorkspaceId) {
      errors.entity_access = "Selected entity license could not be resolved.";
    } else {
      const { rows } = await pool.query(
        `
          SELECT id
          FROM companies
          WHERE workspace_id = $1
            AND id = ANY($2::int[])
        `,
        [resolvedWorkspaceId, entityIds]
      );
      if (rows.length !== entityIds.length) {
        errors.entity_access = "One or more selected entities are invalid for this license.";
      }
    }
  }

  if (departmentIds.length) {
    const { rows } = await pool.query(
      `
        SELECT id
        FROM payroll_master_records
        WHERE master_type = 'payroll_department'
          AND id = ANY($1::int[])
          AND entity_id = ANY($2::int[])
          AND deleted_at IS NULL
      `,
      [departmentIds, entityIds.length ? entityIds : [Number(entityId || 0)]]
    );
    if (rows.length !== departmentIds.length) {
      errors.department_access = "One or more selected departments are invalid for the selected entity access.";
    }
  }

  return errors;
}

async function isActiveDepartmentRecord(entityId, departmentId) {
  const { rowCount } = await pool.query(
    `
      SELECT 1
      FROM payroll_master_records
      WHERE id = $1
        AND entity_id = $2
        AND master_type = 'payroll_department'
        AND is_active = TRUE
        AND deleted_at IS NULL
      LIMIT 1
    `,
    [departmentId, entityId]
  );
  return rowCount > 0;
}

async function isUnchangedLegacyDesignationDepartment({ entityId, recordId, departmentMapping }) {
  if (!recordId || !departmentMapping) return false;
  const { rows } = await pool.query(
    `
      SELECT payload->>'department_mapping' AS department_mapping
      FROM payroll_master_records
      WHERE id = $1
        AND entity_id = $2
        AND master_type = 'payroll_designation'
        AND deleted_at IS NULL
      LIMIT 1
    `,
    [recordId, entityId]
  );
  return String(rows[0]?.department_mapping || "").trim() === departmentMapping;
}

async function validatePayrollDesignationPayload(payload, { entityId, recordId = null }) {
  const errors = {};
  const departmentMapping = normalizeNullableString(payload.department_mapping);
  const gradeLevel = normalizeNullableString(payload.grade_level);

  if (!departmentMapping) {
    errors.department_mapping = "Department Mapping is required.";
  } else {
    const departmentId = Number.parseInt(departmentMapping, 10);
    const isValidDepartmentId = Number.isInteger(departmentId) && departmentId > 0 && String(departmentId) === departmentMapping;
    const isValidDepartment = isValidDepartmentId && await isActiveDepartmentRecord(entityId, departmentId);
    const isLegacyUnchanged = !isValidDepartment && await isUnchangedLegacyDesignationDepartment({ entityId, recordId, departmentMapping });

    if (isValidDepartment) {
      payload.department_mapping = String(departmentId);
    } else if (!isLegacyUnchanged) {
      errors.department_mapping = "Select a valid active department from Department Master.";
    }
  }

  if (!gradeLevel) {
    errors.grade_level = "Grade Level is required.";
  } else if (gradeLevel.toLowerCase() === "others") {
    errors.grade_level = "Enter a custom grade level.";
  } else {
    payload.grade_level = gradeLevel;
  }

  return errors;
}

function validateAttendanceShiftPayload(payload) {
  const errors = {};
  const startTime = parseTimeTo24Hour(payload.start_time);
  const endTime = parseTimeTo24Hour(payload.end_time);
  const nightShift = parseBoolean(payload.night_shift, false) || String(payload.shift_type || "").trim().toLowerCase() === "night";

  if (hasValue(payload.start_time) && !startTime) {
    errors.start_time = "Enter a valid start time.";
  } else if (startTime) {
    payload.start_time = startTime;
  }

  if (hasValue(payload.end_time) && !endTime) {
    errors.end_time = "Enter a valid end time.";
  } else if (endTime) {
    payload.end_time = endTime;
  }

  if (String(payload.shift_type || "").trim().toLowerCase() === "night") {
    payload.night_shift = true;
  }

  const startMinutes = timeToMinutes(payload.start_time);
  const endMinutes = timeToMinutes(payload.end_time);
  if (startMinutes !== null && endMinutes !== null) {
    if (startMinutes === endMinutes) {
      errors.end_time = "End time cannot be same as start time.";
    } else if (!nightShift && endMinutes <= startMinutes) {
      errors.end_time = "End time must be after start time unless Night Shift is enabled.";
    }
  }

  for (const field of ["break_duration", "grace_period", "minimum_working_hours", "half_day_hours"]) {
    if (!hasValue(payload[field])) continue;
    const numeric = Number(payload[field]);
    if (!Number.isFinite(numeric) || numeric < 0) {
      const label = field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
      errors[field] = `${label} must be a non-negative number.`;
    }
  }

  if (hasValue(payload.minimum_working_hours) && hasValue(payload.half_day_hours)) {
    const minimumWorkingHours = Number(payload.minimum_working_hours);
    const halfDayHours = Number(payload.half_day_hours);
    if (Number.isFinite(minimumWorkingHours) && Number.isFinite(halfDayHours) && halfDayHours > minimumWorkingHours) {
      errors.half_day_hours = "Half-Day Hours cannot be greater than Minimum Working Hours.";
    }
  }

  return errors;
}

async function validateEmployeeShiftMappingPayload(payload, { entityId, recordId = null, isActive = true }) {
  const errors = {};
  const employeeName = normalizeNullableString(payload.employee_name);
  const shift = normalizeNullableString(payload.shift);
  const effectiveFrom = normalizeNullableString(payload.effective_from);
  const effectiveTo = normalizeNullableString(payload.effective_to);

  if (employeeName) payload.employee_name = employeeName;
  if (shift) payload.shift = shift;

  if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) {
    errors.effective_to = "End date cannot be before start date.";
  }

  if (!isActive || !employeeName || !effectiveFrom) return errors;

  const requestedTo = effectiveTo || "9999-12-31";
  const { rows } = await pool.query(
    `
      SELECT id, payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee_shift_mapping'
        AND is_active = TRUE
        AND deleted_at IS NULL
        AND ($2::integer IS NULL OR id <> $2::integer)
    `,
    [entityId, recordId]
  );

  const overlapping = rows.some((row) => {
    const existing = row.payload || {};
    if (String(existing.employee_name || "").trim() !== employeeName) return false;
    const existingFrom = String(existing.effective_from || "").trim();
    if (!existingFrom) return false;
    const existingTo = String(existing.effective_to || "").trim() || "9999-12-31";
    return effectiveFrom <= existingTo && existingFrom <= requestedTo;
  });

  if (overlapping) {
    errors.effective_from = "An active shift mapping already exists for this employee in the selected date range.";
  }

  return errors;
}

async function syncPayrollUserLicenseAssignment({ req, payload, entityId }) {
  const adminUserId = parseUserId(req);
  const email = normalizeNullableString(payload.email);
  const entityIds = normalizeIntList(payload.entity_access);
  if (!adminUserId || !email || !entityIds.length) return;

  const workspaceId = await resolveWorkspaceIdForEntities(entityIds, parseWorkspaceId(req));
  const licenseId = await resolveBusinessLicenseId(workspaceId);
  if (!workspaceId || !licenseId) return;

  const role = normalizePayrollRoleToWorkspaceRole(payload.payroll_role);
  const permissions = permissionsForWorkspaceRole(role);
  const statusText = String(payload.status || "active").trim().toLowerCase();
  const assignmentStatus = statusText === "active" ? "active" : "disabled";

  const linkedUser = await pool.query(
    `SELECT id FROM global_users WHERE lower(email) = lower($1) LIMIT 1`,
    [email]
  );
  const assignedUserId = linkedUser.rows[0]?.id || null;

  const existing = await pool.query(
    `
      SELECT id, module_keys, module_entities, group_ids, permissions
      FROM business_user_assignments
      WHERE lower(trim(assigned_email)) = lower(trim($1))
        AND workspace_id = $2
        AND status IN ('pending', 'invited', 'active', 'disabled')
      ORDER BY CASE WHEN status = 'active' THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END, updated_at DESC, id DESC
      LIMIT 1
    `,
    [email, workspaceId]
  );

  const params = {
    existingRow: existing.rows[0] || null,
    adminUserId,
    licenseId,
    workspaceId,
    email: email.toLowerCase(),
    name: normalizeNullableString(payload.user_name),
    assignedUserId,
    assignmentStatus,
    role,
    moduleKeys: JSON.stringify(Array.from(new Set([...parseJsonArray(existing.rows[0]?.module_keys), "payroll"]))),
    moduleEntities: JSON.stringify(parseJsonObject(existing.rows[0]?.module_entities)),
    groupIds: JSON.stringify(parseJsonArray(existing.rows[0]?.group_ids)),
    entityIds: JSON.stringify(entityIds),
    permissions: JSON.stringify({ ...parseJsonObject(existing.rows[0]?.permissions), ...permissions })
  };

  if (existing.rowCount) {
    await pool.query(
      `
        UPDATE business_user_assignments
        SET admin_user_id = $1,
            license_id = $2,
            workspace_id = $3,
            assigned_email = $14,
            assigned_name = $4,
            assigned_user_id = COALESCE($5, assigned_user_id),
            status = $6,
            workspace_role = $7,
            module_keys = $8::jsonb,
            module_entities = $9::jsonb,
            group_ids = $10::jsonb,
            entity_ids = $11::jsonb,
            permissions = $12::jsonb,
            activated_at = CASE WHEN $15::boolean THEN COALESCE(activated_at, NOW()) ELSE activated_at END,
            disabled_at = CASE WHEN $16::boolean THEN NOW() ELSE disabled_at END,
            updated_at = NOW()
        WHERE id = $13
      `,
      [
        params.adminUserId,
        params.licenseId,
        params.workspaceId,
        params.name,
        params.assignedUserId,
        params.assignmentStatus,
        params.role,
        params.moduleKeys,
        params.moduleEntities,
        params.groupIds,
        params.entityIds,
        params.permissions,
        existing.rows[0].id,
        params.email,
        params.assignmentStatus === "active",
        params.assignmentStatus === "disabled"
      ]
    );
  } else {
    await pool.query(
      `
        INSERT INTO business_user_assignments (
          admin_user_id,
          license_id,
          workspace_id,
          assigned_email,
          assigned_name,
          assigned_user_id,
          status,
          workspace_role,
          module_keys,
          module_entities,
          group_ids,
          entity_ids,
          permissions,
          created_by,
          activated_at,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14, CASE WHEN $15::boolean THEN NOW() ELSE NULL END, NOW(), NOW())
      `,
      [
        params.adminUserId,
        params.licenseId,
        params.workspaceId,
        params.email,
        params.name,
        params.assignedUserId,
        params.assignmentStatus,
        params.role,
        params.moduleKeys,
        params.moduleEntities,
        params.groupIds,
        params.entityIds,
        params.permissions,
        params.adminUserId,
        params.assignmentStatus === "active"
      ]
    );
  }

  if (assignedUserId) {
    await pool.query(
      `
        INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
        VALUES ($1, $2, $3, NOW(), NOW())
        ON CONFLICT (user_id, workspace_id)
        DO UPDATE SET is_active = EXCLUDED.is_active, updated_at = NOW()
      `,
      [assignedUserId, workspaceId, assignmentStatus === "active"]
    );
    await pool.query(
      `
        INSERT INTO workspace_user_links (workspace_id, user_id, role, created_at)
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (workspace_id, user_id)
        DO UPDATE SET role = EXCLUDED.role
      `,
      [workspaceId, assignedUserId, role]
    );
  }
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM companies WHERE id = $1 LIMIT 1`,
    [entityId]
  );
  return rowCount > 0;
}

function validatePayload(definition, payload, saveMode) {
  const errors = {};

  if (saveMode === "completed") {
    for (const field of definition.requiredFields || []) {
      if (!hasValue(payload[field])) {
        const label = field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
        errors[field] = `${label} is required to mark setup completed.`;
      }
    }
  }

  for (const [field, rawValue] of Object.entries(payload)) {
    if (!hasValue(rawValue)) continue;
    const value = String(rawValue).trim();
    const lowerField = field.toLowerCase();

    if (lowerField.includes("email") && !EMAIL_RE.test(value)) {
      errors[field] = "Enter a valid email address.";
    }

    if ((lowerField.includes("mobile") || lowerField.includes("phone")) && !MOBILE_RE.test(value.replace(/\D/g, ""))) {
      errors[field] = "Mobile number must be 10 digits.";
    }

    if (lowerField === "pan" && !PAN_RE.test(value.toUpperCase())) {
      errors[field] = "PAN format must be AAAAA9999A.";
    }

    if (lowerField === "aadhaar" && !TWELVE_DIGIT_RE.test(value.replace(/\D/g, ""))) {
      errors[field] = "Aadhaar must be exactly 12 digits.";
    }

    if (lowerField === "uan" && !TWELVE_DIGIT_RE.test(value.replace(/\D/g, ""))) {
      errors[field] = "UAN must be exactly 12 digits.";
    }

    if (lowerField === "esic_ip_number" && !ESIC_IP_RE.test(value.replace(/\s/g, ""))) {
      errors[field] = "ESIC IP number must contain digits only.";
    }

    if ((lowerField.includes("pin_code") || lowerField === "pin") && !PIN_RE.test(value)) {
      errors[field] = "PIN code must be 6 digits.";
    }

    if (isDateFieldName(lowerField)) {
      if (!YYYY_MM_DD_RE.test(value) && !YYYY_MM_RE.test(value)) {
        errors[field] = "Enter a valid date.";
      } else if (isFutureDate(value)) {
        errors[field] = "Future dates are not allowed.";
      }
    }

    if (lowerField.includes("amount") || lowerField.includes("hours") || lowerField.includes("days") || lowerField.includes("radius") || lowerField.includes("multiplier") || lowerField.includes("quota") || lowerField.includes("accrual") || lowerField.includes("grace")) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0) {
        errors[field] = "Enter a valid non-negative number.";
      }
    }
  }

  const from = payload.effective_from || payload.from_date;
  const to = payload.effective_to || payload.to_date;
  if (from && to && String(to) < String(from)) {
    const field = payload.effective_to ? "effective_to" : "to_date";
    errors[field] = "End date cannot be before start date.";
  }

  return errors;
}

function serializeRow(row) {
  if (!row) return null;
  return {
    ...row,
    payload: row.payload || {},
    is_active: Boolean(row.is_active),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

async function hasDuplicateCode({ entityId, masterType, recordCode, recordId = null }) {
  if (!recordCode) return false;
  const { rowCount } = await pool.query(
    `
      SELECT 1
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = $2
        AND lower(record_code) = lower($3)
        AND deleted_at IS NULL
        AND ($4::integer IS NULL OR id <> $4::integer)
      LIMIT 1
    `,
    [entityId, masterType, recordCode, recordId]
  );
  return rowCount > 0;
}

async function getSingletonRecord(definition, entityId) {
  if (!definition.singleton) return null;
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_master_records
      WHERE entity_id = $1 AND master_type = $2 AND deleted_at IS NULL
      ORDER BY id DESC
      LIMIT 1
    `,
    [entityId, definition.masterType]
  );
  return rows[0] || null;
}

async function ensureDefaultMasterRecords(definition, entityId) {
  if (!Array.isArray(definition.defaultRecords) || !definition.defaultRecords.length) return;

  for (const defaultPayload of definition.defaultRecords) {
    const payload = { ...defaultPayload };
    const recordCode = getRecordCode(definition, payload);
    if (!recordCode) continue;

    const exists = await hasDuplicateCode({ entityId, masterType: definition.masterType, recordCode });
    if (exists) continue;

    const displayName = getDisplayName(definition, payload, recordCode);
    const missingRequired = (definition.requiredFields || []).filter((field) => !hasValue(payload[field]));
    const setupStatus = missingRequired.length ? "draft" : "completed";

    try {
      await pool.query(
        `
          INSERT INTO payroll_master_records (
            entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_by, updated_by
          )
          VALUES ($1, $2, $3, $4, $5::jsonb, $6, TRUE, NULL, NULL)
        `,
        [entityId, definition.masterType, recordCode, displayName, JSON.stringify(payload), setupStatus]
      );
    } catch (error) {
      if (error?.code !== "23505") throw error;
    }
  }
}

export function createMasterCrudRouter(definitions) {
  const router = Router();

  for (const definition of definitions) {
    router.get(definition.route, async (req, res, next) => {
      try {
        const entityId = parseEntityId(req.query.entity_id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!(await assertEntityExists(entityId))) {
          res.status(400).json({ detail: "Selected entity does not exist." });
          return;
        }

        await ensureDefaultMasterRecords(definition, entityId);

        const { rows } = await pool.query(
          `
            SELECT *
            FROM payroll_master_records
            WHERE entity_id = $1 AND master_type = $2 AND deleted_at IS NULL
            ORDER BY is_active DESC, updated_at DESC, id DESC
          `,
          [entityId, definition.masterType]
        );
        let scopedRows = DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType)
          ? await filterRowsByDepartmentAccess(req, entityId, rows)
          : rows;
        if (definition.masterType === "employee") {
          scopedRows = await filterRowsByPayrollEmployeeAccess(req, entityId, scopedRows);
        }
        res.json({ success: true, data: scopedRows.map(serializeRow) });
      } catch (error) {
        next(error);
      }
    });

    router.get(`${definition.route}/:id`, async (req, res, next) => {
      try {
        const recordId = parseEntityId(req.params.id);
        const entityId = parseEntityId(req.query.entity_id);
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }

        const { rows } = await pool.query(
          `
            SELECT *
            FROM payroll_master_records
            WHERE id = $1 AND entity_id = $2 AND master_type = $3 AND deleted_at IS NULL
            LIMIT 1
          `,
          [recordId, entityId, definition.masterType]
        );
        let scopedRows = DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType)
          ? await filterRowsByDepartmentAccess(req, entityId, rows)
          : rows;
        if (definition.masterType === "employee") {
          scopedRows = await filterRowsByPayrollEmployeeAccess(req, entityId, scopedRows);
        }
        if (!scopedRows[0]) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }
        res.json({ success: true, data: serializeRow(scopedRows[0]) });
      } catch (error) {
        next(error);
      }
    });

    router.post(definition.route, async (req, res, next) => {
      try {
        const entityId = parseEntityId(req.body?.entity_id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!(await assertEntityExists(entityId))) {
          res.status(400).json({ detail: "Selected entity does not exist." });
          return;
        }

        const payload = sanitizePayload(req.body);
        const saveMode = normalizeSaveMode(req.body?.save_mode);
        const errors = validatePayload(definition, payload, saveMode);
        if (definition.masterType === "employee") {
          Object.assign(errors, await validateEmployeePayload(payload, { entityId }));
        }
        if (DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType) && !(await payloadMatchesDepartmentAccess(req, entityId, payload))) {
          errors.department_access = "You do not have access to this department.";
        }
        if (definition.masterType === "payroll_user") {
          Object.assign(errors, await validatePayrollUserMappingPayload(payload, { entityId }));
          if (payload.email) delete errors.email;
          Object.assign(errors, await validatePayrollUserAccessPayload(payload, { workspaceId: parseWorkspaceId(req), entityId }));
        }
        if (definition.masterType === "payroll_designation") {
          Object.assign(errors, await validatePayrollDesignationPayload(payload, { entityId }));
        }
        if (definition.masterType === "attendance_shift") {
          Object.assign(errors, validateAttendanceShiftPayload(payload));
        }
        if (definition.masterType === "employee_shift_mapping") {
          Object.assign(errors, await validateEmployeeShiftMappingPayload(payload, { entityId, isActive: parseBoolean(req.body?.is_active, true) }));
        }
        if (Object.keys(errors).length) {
          const validation = buildValidationError(errors);
          res.status(validation.status).json(validation.body);
          return;
        }

        const singletonRow = await getSingletonRecord(definition, entityId);
        const recordCode = getRecordCode(definition, payload);
        if (!singletonRow && await hasDuplicateCode({ entityId, masterType: definition.masterType, recordCode })) {
          const validation = buildValidationError({ [definition.codeField || "record_code"]: "Code already exists for this entity." }, "Code already exists for this entity.");
          res.status(validation.status).json(validation.body);
          return;
        }

        const missingRequired = (definition.requiredFields || []).filter((field) => !hasValue(payload[field]));
        const setupStatus = !missingRequired.length && !Object.keys(errors).length ? "completed" : "draft";
        const displayName = getDisplayName(definition, payload, recordCode);
        const isActive = parseBoolean(req.body?.is_active, true);
        const userId = parseUserId(req);

        if (singletonRow) {
          const updated = await pool.query(
            `
              UPDATE payroll_master_records
              SET record_code = $1,
                  display_name = $2,
                  payload = $3::jsonb,
                  setup_status = $4,
                  is_active = $5,
                  updated_by = $6,
                  updated_at = NOW()
              WHERE id = $7 AND entity_id = $8
              RETURNING *
            `,
            [recordCode, displayName, JSON.stringify(payload), setupStatus, isActive, userId, singletonRow.id, entityId]
          );
        if (definition.masterType === "payroll_user") {
          await syncPayrollUserLicenseAssignment({ req, payload, entityId });
          await syncPayrollUserEmployeeLink({ payload, entityId });
        }
        if (definition.masterType === "employee") {
          await initializeLeaveBalancesForEmployeeRecord(entityId, { ...payload, employee_id: updated.rows[0].id }, userId);
        }
        res.json({ success: true, data: serializeRow(updated.rows[0]), message: `${definition.label} saved successfully.` });
        return;
        }

        const inserted = await pool.query(
          `
            INSERT INTO payroll_master_records (
              entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_by, updated_by
            )
            VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
            RETURNING *
          `,
          [entityId, definition.masterType, recordCode, displayName, JSON.stringify(payload), setupStatus, isActive, userId, userId]
        );
        if (definition.masterType === "payroll_user") {
          await syncPayrollUserLicenseAssignment({ req, payload, entityId });
          await syncPayrollUserEmployeeLink({ payload, entityId });
        }
        if (definition.masterType === "employee") {
          await initializeLeaveBalancesForEmployeeRecord(entityId, { ...payload, employee_id: inserted.rows[0].id }, userId);
        }
        res.json({ success: true, data: serializeRow(inserted.rows[0]), message: `${definition.label} saved successfully.` });
      } catch (error) {
        if (error?.code === "23505") {
          const validation = buildValidationError({ [definition.codeField || "record_code"]: "Code already exists for this entity." }, "Code already exists for this entity.");
          res.status(validation.status).json(validation.body);
          return;
        }
        next(error);
      }
    });

    router.put(`${definition.route}/:id`, async (req, res, next) => {
      try {
        const recordId = parseEntityId(req.params.id);
        const entityId = parseEntityId(req.body?.entity_id);
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!(await assertEntityExists(entityId))) {
          res.status(400).json({ detail: "Selected entity does not exist." });
          return;
        }

        const payload = sanitizePayload(req.body);
        const saveMode = normalizeSaveMode(req.body?.save_mode);
        const errors = validatePayload(definition, payload, saveMode);
        if (definition.masterType === "employee") {
          Object.assign(errors, await validateEmployeePayload(payload, { entityId, recordId }));
        }
        if (DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType) && !(await payloadMatchesDepartmentAccess(req, entityId, payload))) {
          errors.department_access = "You do not have access to this department.";
        }
        if (definition.masterType === "payroll_user") {
          Object.assign(errors, await validatePayrollUserMappingPayload(payload, { entityId, recordId }));
          if (payload.email) delete errors.email;
          Object.assign(errors, await validatePayrollUserAccessPayload(payload, { workspaceId: parseWorkspaceId(req), entityId }));
        }
        if (definition.masterType === "payroll_designation") {
          Object.assign(errors, await validatePayrollDesignationPayload(payload, { entityId, recordId }));
        }
        if (definition.masterType === "attendance_shift") {
          Object.assign(errors, validateAttendanceShiftPayload(payload));
        }
        if (definition.masterType === "employee_shift_mapping") {
          Object.assign(errors, await validateEmployeeShiftMappingPayload(payload, { entityId, recordId, isActive: parseBoolean(req.body?.is_active, true) }));
        }
        if (Object.keys(errors).length) {
          const validation = buildValidationError(errors);
          res.status(validation.status).json(validation.body);
          return;
        }

        const current = await pool.query(
          `
            SELECT *
            FROM payroll_master_records
            WHERE id = $1 AND entity_id = $2 AND master_type = $3 AND deleted_at IS NULL
            LIMIT 1
          `,
          [recordId, entityId, definition.masterType]
        );
        const scopedCurrentRows = DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType)
          ? await filterRowsByDepartmentAccess(req, entityId, current.rows)
          : current.rows;
        if (!scopedCurrentRows.length) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }

        const recordCode = getRecordCode(definition, payload);
        if (await hasDuplicateCode({ entityId, masterType: definition.masterType, recordCode, recordId })) {
          const validation = buildValidationError({ [definition.codeField || "record_code"]: "Code already exists for this entity." }, "Code already exists for this entity.");
          res.status(validation.status).json(validation.body);
          return;
        }

        const missingRequired = (definition.requiredFields || []).filter((field) => !hasValue(payload[field]));
        const setupStatus = !missingRequired.length && !Object.keys(errors).length ? "completed" : "draft";
        const displayName = getDisplayName(definition, payload, recordCode);
        const isActive = parseBoolean(req.body?.is_active, true);
        const updated = await pool.query(
          `
            UPDATE payroll_master_records
            SET record_code = $1,
                display_name = $2,
                payload = $3::jsonb,
                setup_status = $4,
                is_active = $5,
                updated_by = $6,
                updated_at = NOW()
            WHERE id = $7 AND entity_id = $8 AND master_type = $9
            RETURNING *
          `,
          [recordCode, displayName, JSON.stringify(payload), setupStatus, isActive, parseUserId(req), recordId, entityId, definition.masterType]
        );
        if (definition.masterType === "payroll_user") {
          await syncPayrollUserLicenseAssignment({ req, payload, entityId });
          await syncPayrollUserEmployeeLink({ payload, entityId, previousPayload: scopedCurrentRows[0].payload || {} });
        }
        if (definition.masterType === "employee") {
          await initializeLeaveBalancesForEmployeeRecord(entityId, { ...payload, employee_id: recordId }, parseUserId(req));
        }
        res.json({ success: true, data: serializeRow(updated.rows[0]), message: `${definition.label} updated successfully.` });
      } catch (error) {
        if (error?.code === "23505") {
          const validation = buildValidationError({ [definition.codeField || "record_code"]: "Code already exists for this entity." }, "Code already exists for this entity.");
          res.status(validation.status).json(validation.body);
          return;
        }
        next(error);
      }
    });

    router.patch(`${definition.route}/:id/status`, async (req, res, next) => {
      try {
        const recordId = parseEntityId(req.params.id);
        const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }

        const isActive = parseBoolean(req.body?.is_active, true);
        const current = await pool.query(
          `
            SELECT *
            FROM payroll_master_records
            WHERE id = $1 AND entity_id = $2 AND master_type = $3 AND deleted_at IS NULL
            LIMIT 1
          `,
          [recordId, entityId, definition.masterType]
        );
        const scopedCurrentRows = DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType)
          ? await filterRowsByDepartmentAccess(req, entityId, current.rows)
          : current.rows;
        if (!scopedCurrentRows.length) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }

        const updated = await pool.query(
          `
            UPDATE payroll_master_records
            SET is_active = $1, updated_by = $5, updated_at = NOW()
            WHERE id = $2 AND entity_id = $3 AND master_type = $4 AND deleted_at IS NULL
            RETURNING *
          `,
          [isActive, recordId, entityId, definition.masterType, parseUserId(req)]
        );

        if (!updated.rowCount) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }

        if (definition.masterType === "payroll_user") {
          await syncPayrollUserLicenseAssignment({
            req,
            payload: {
              ...(updated.rows[0].payload || {}),
              status: isActive ? (updated.rows[0].payload?.status || "active") : "inactive",
              is_login_enabled: isActive ? updated.rows[0].payload?.is_login_enabled : false
            },
            entityId
          });
          await syncPayrollUserEmployeeLink({
            payload: {
              ...(updated.rows[0].payload || {}),
              status: isActive ? (updated.rows[0].payload?.status || "active") : "inactive",
              is_login_enabled: isActive ? updated.rows[0].payload?.is_login_enabled : false
            },
            entityId
          });
        }

        res.json({
          success: true,
          data: serializeRow(updated.rows[0]),
          message: `${definition.label} ${isActive ? "activated" : "deactivated"} successfully.`
        });
      } catch (error) {
        next(error);
      }
    });

    router.delete(`${definition.route}/:id`, async (req, res, next) => {
      try {
        const recordId = parseEntityId(req.params.id);
        const entityId = parseEntityId(req.query.entity_id ?? req.body?.entity_id);
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }

        const current = await pool.query(
          `
            SELECT *
            FROM payroll_master_records
            WHERE id = $1 AND entity_id = $2 AND master_type = $3 AND deleted_at IS NULL
            LIMIT 1
          `,
          [recordId, entityId, definition.masterType]
        );
        const scopedCurrentRows = DEPARTMENT_SCOPED_MASTER_TYPES.has(definition.masterType)
          ? await filterRowsByDepartmentAccess(req, entityId, current.rows)
          : current.rows;
        if (!scopedCurrentRows.length) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }

        if (definition.masterType === "payroll_user") {
          await syncPayrollUserLicenseAssignment({
            req,
            payload: {
              ...(scopedCurrentRows[0].payload || {}),
              status: "inactive",
              is_login_enabled: false
            },
            entityId
          });
          await syncPayrollUserEmployeeLink({
            payload: {
              ...(scopedCurrentRows[0].payload || {}),
              status: "inactive",
              is_login_enabled: false
            },
            entityId
          });
        }

        const deleted = await pool.query(
          `
            UPDATE payroll_master_records
            SET deleted_at = NOW(),
                is_active = FALSE,
                updated_by = $4,
                updated_at = NOW()
            WHERE id = $1 AND entity_id = $2 AND master_type = $3 AND deleted_at IS NULL
            RETURNING *
          `,
          [recordId, entityId, definition.masterType, parseUserId(req)]
        );

        if (!deleted.rowCount) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }

        res.json({
          success: true,
          data: serializeRow(deleted.rows[0]),
          message: `${definition.label} deleted successfully.`
        });
      } catch (error) {
        next(error);
      }
    });
  }

  return router;
}
