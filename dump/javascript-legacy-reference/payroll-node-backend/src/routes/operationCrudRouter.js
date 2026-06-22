import { Router } from "express";

import { pool } from "../config/db.js";
import {
  applyPayrollEmployeeToPayload,
  filterRowsByDepartmentAccess,
  filterRowsByPayrollEmployeeAccess,
  isPayrollAdminContext,
  payloadMatchesDepartmentAccess
} from "../services/accessControl.js";
import {
  buildAttendanceSummary,
  dedupeAttendanceRows,
  duplicateAttendanceMessage,
  ensureCompletedAbsentRows,
  ensureCompletedMissedPunchRows,
  enrichAttendanceRows,
  findDuplicateAttendanceRecord,
  syncAttendanceRecordColumns
} from "../services/attendanceSummaryService.js";
import {
  syncLeaveBalancesForApplication,
  validateLeaveApplicationBusinessRules
} from "../services/leaveBalanceService.js";

const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MISSING_EMPLOYEE_MAPPING_MESSAGE = "No employee record is mapped to this user. Please contact Payroll Admin.";
const LEAVE_STATUS_UPDATE_FORBIDDEN_MESSAGE = "Only Payroll Admin, HR, or Manager can update leave application status.";
const PAYROLL_APPROVAL_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll approval resource.";
const SELF_SERVICE_APPROVAL_TABLES = new Set([
  "payroll_reimbursements",
  "payroll_missed_punch_requests",
  "payroll_comp_off_requests",
  "payroll_wfh_requests"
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

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseUserId(req) {
  return parsePositiveInteger(req.header("x-payroll-user-id"));
}

function hasValue(value) {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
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

function nullableString(value, { upper = false } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function firstNonEmpty(...values) {
  for (const value of values) {
    const text = nullableString(value);
    if (text) return text;
  }
  return null;
}

function normalizeDateText(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = String(value).trim();
  if (!text) return null;
  if (YYYY_MM_DD_RE.test(text)) return text;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function normalizeToken(value) {
  return String(value ?? "").trim().toLowerCase();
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

function normalizeIntList(value) {
  return normalizeStringList(value)
    .map((item) => Number.parseInt(item, 10))
    .filter((item, index, list) => Number.isInteger(item) && item > 0 && list.indexOf(item) === index);
}

function isInactiveStatus(value) {
  return ["inactive", "disabled", "terminated", "resigned", "relieved", "deleted"].includes(normalizeToken(value));
}

function roleAllowsEmployeeSelection(value) {
  const role = normalizeToken(value);
  if (!role) return false;
  return ["owner", "admin", "hr", "manager", "approver", "reviewer", "finance"].some((keyword) => role.includes(keyword));
}

function roleAllowsLeaveApproval(value) {
  const role = normalizeToken(value);
  if (!role) return false;
  return ["owner", "admin", "hr", "manager", "approver", "reviewer"].some((keyword) => role.includes(keyword));
}

function roleSeesAllLeaveApplications(value) {
  const role = normalizeToken(value);
  if (!role) return false;
  return ["owner", "admin", "hr"].some((keyword) => role.includes(keyword));
}

function payrollUserAppliesToEntity(row, entityId) {
  const entityIds = normalizeIntList(row.payload?.entity_access);
  return !entityIds.length || entityIds.includes(Number(entityId));
}

function isActivePayrollUserRow(row) {
  return row?.is_active !== false && !isInactiveStatus(row?.payload?.status);
}

function isActiveEmployeeRow(row) {
  return row?.is_active !== false && !isInactiveStatus(row?.payload?.employee_status);
}

function normalizeStatus(definition, raw) {
  const fallback = definition.defaultStatus || "draft";
  const value = nullableString(raw) || fallback;
  return value.trim().toLowerCase();
}

function normalizeDecimal(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return null;
  const parsed = Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeInteger(value) {
  const parsed = normalizeDecimal(value);
  return parsed === null ? null : Math.trunc(parsed);
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function routePath(base, suffix = "") {
  const cleanBase = base === "/" ? "" : base.replace(/\/+$/, "");
  return `${cleanBase}${suffix}` || "/";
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

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM companies WHERE id = $1 LIMIT 1`,
    [entityId]
  );
  return rowCount > 0;
}

function sanitizePayload(body) {
  const payload = { ...(body || {}) };
  delete payload.entity_id;
  delete payload.save_mode;
  return payload;
}

function resolveEmployeeId(payload) {
  return normalizeInteger(payload.employee_id);
}

function resolveEmployeeCode(payload) {
  return nullableString(payload.employee_code || payload.employeeCode, { upper: true });
}

function resolveEmployeeName(payload) {
  return nullableString(payload.employee_name || payload.employee || payload.employee_display_name);
}

function resolvePayrollMonth(payload) {
  return nullableString(payload.payroll_month || payload.month || payload.repayment_start_month);
}

function resolveOperationDate(definition, payload) {
  const field = definition.operationDateField;
  if (field && payload[field]) return nullableString(payload[field]);
  return nullableString(payload.operation_date || payload.date || payload.from_date || payload.claim_date || payload.requested_date);
}

function resolveAmount(definition, payload) {
  if (definition.amountField) return normalizeDecimal(payload[definition.amountField]);
  return normalizeDecimal(payload.amount || payload.approved_amount || payload.claim_amount);
}

function resolveOperationKey(definition, payload) {
  if (definition.operationKeyField) {
    return nullableString(payload[definition.operationKeyField], { upper: true });
  }
  return nullableString(payload.operation_key || payload.request_code || payload.record_code, { upper: true });
}

function validatePayload(definition, payload, status) {
  const errors = {};

  if (definition.allowedStatuses?.length && !definition.allowedStatuses.includes(status)) {
    errors.status = "Select a valid status.";
  }

  for (const field of definition.requiredFields || []) {
    if (!hasValue(payload[field])) {
      const label = field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
      errors[field] = `${label} is required.`;
    }
  }

  if (definition.employeeRequired && !resolveEmployeeId(payload) && !resolveEmployeeCode(payload) && !resolveEmployeeName(payload)) {
    errors.employee_name = "Employee is required.";
  }

  const payrollMonth = resolvePayrollMonth(payload);
  if (definition.payrollMonthRequired && !payrollMonth) {
    errors.payroll_month = "Payroll month is required.";
  }
  if (payrollMonth && !YYYY_MM_RE.test(payrollMonth)) {
    errors.payroll_month = "Payroll month must be in YYYY-MM format.";
  }

  for (const [field, rawValue] of Object.entries(payload)) {
    if (!hasValue(rawValue)) continue;
    const value = String(rawValue).trim();
    const lowerField = field.toLowerCase();

    if (isDateFieldName(lowerField)) {
      if (!YYYY_MM_DD_RE.test(value)) {
        errors[field] = "Enter a valid date.";
      } else if (isFutureDate(value)) {
        errors[field] = "Future dates are not allowed.";
      }
    }

    if (lowerField.includes("month") && !YYYY_MM_RE.test(value)) {
      errors[field] = "Enter a valid month in YYYY-MM format.";
    }

    if (lowerField.includes("amount") || lowerField.includes("days") || lowerField.includes("hours") || lowerField.includes("installments") || lowerField.includes("emi")) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0) {
        errors[field] = "Enter a valid non-negative number.";
      }
    }
  }

  const fromDate = payload.from_date || payload.effective_from;
  const toDate = payload.to_date || payload.effective_to;
  if (fromDate && toDate && String(toDate) < String(fromDate)) {
    errors[payload.to_date ? "to_date" : "effective_to"] = "End date cannot be before start date.";
  }

  const amount = resolveAmount(definition, payload);
  if (definition.amountField && (amount === null || amount <= 0)) {
    errors[definition.amountField] = "Amount must be greater than zero.";
  }

  const approvedAmount = normalizeDecimal(payload.approved_amount);
  const claimAmount = normalizeDecimal(payload.amount || payload.claim_amount);
  if (approvedAmount !== null && claimAmount !== null && approvedAmount > claimAmount) {
    errors.approved_amount = "Approved amount cannot exceed claim amount.";
  }

  const installments = normalizeInteger(payload.installments || payload.number_of_installments);
  if (hasValue(payload.installments || payload.number_of_installments) && (!installments || installments <= 0)) {
    errors.installments = "Installment count must be greater than zero.";
  }

  const emiAmount = normalizeDecimal(payload.emi_amount);
  if (hasValue(payload.emi_amount) && (emiAmount === null || emiAmount < 0)) {
    errors.emi_amount = "EMI amount must be valid.";
  }

  return errors;
}

function serializeRow(row) {
  if (!row) return null;
  const payload = normalizeMissedPunchPayload(row.payload || {});
  return {
    ...row,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    payload,
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

async function getOperationRow(definition, entityId, recordId) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM ${definition.tableName}
      WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
      LIMIT 1
    `,
    [recordId, entityId]
  );
  return rows[0] || null;
}

async function insertOperation(definition, entityId, payload, status, userId) {
  const result = await pool.query(
    `
      INSERT INTO ${definition.tableName} (
        entity_id,
        employee_id,
        employee_code,
        employee_name,
        operation_key,
        payroll_month,
        operation_date,
        amount,
        status,
        payload,
        created_by,
        updated_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
      RETURNING *
    `,
    [
      entityId,
      resolveEmployeeId(payload),
      resolveEmployeeCode(payload),
      resolveEmployeeName(payload),
      resolveOperationKey(definition, payload),
      resolvePayrollMonth(payload),
      resolveOperationDate(definition, payload),
      resolveAmount(definition, payload),
      status,
      JSON.stringify(payload),
      userId,
      userId
    ]
  );
  return result.rows[0];
}

async function updateOperation(definition, entityId, recordId, payload, status, userId) {
  const result = await pool.query(
    `
      UPDATE ${definition.tableName}
      SET employee_id = $1,
          employee_code = $2,
          employee_name = $3,
          operation_key = $4,
          payroll_month = $5,
          operation_date = $6,
          amount = $7,
          status = $8,
          payload = $9::jsonb,
          updated_by = $10,
          updated_at = NOW()
      WHERE id = $11 AND entity_id = $12 AND deleted_at IS NULL
      RETURNING *
    `,
    [
      resolveEmployeeId(payload),
      resolveEmployeeCode(payload),
      resolveEmployeeName(payload),
      resolveOperationKey(definition, payload),
      resolvePayrollMonth(payload),
      resolveOperationDate(definition, payload),
      resolveAmount(definition, payload),
      status,
      JSON.stringify(payload),
      userId,
      recordId,
      entityId
    ]
  );
  return result.rows[0] || null;
}

function dateRange(startDate, endDate) {
  if (!startDate || !endDate) return [];
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];

  const output = [];
  const cursor = new Date(start);
  while (cursor <= end && output.length < 62) {
    output.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() + 1);
  }
  return output;
}

function resolveLeaveAttendanceStatus(payload) {
  const leaveType = String(payload.leave_type || "").toLowerCase();
  const paidUnpaid = String(payload.paid_unpaid || payload.leave_payment_type || "").toLowerCase();
  return leaveType.includes("lop") || leaveType.includes("unpaid") || paidUnpaid.includes("unpaid") ? "lop" : "leave";
}

function isLeaveApplicationDefinition(definition) {
  return definition.tableName === "payroll_leave_applications";
}

function isAttendanceDefinition(definition) {
  return definition.tableName === "payroll_attendance_records";
}

function canOverwriteAttendanceOnCreate(req) {
  return !req.payrollAccess?.tracked || isPayrollAdminContext(req.payrollAccess);
}

function existingManualAttendanceKey(definition, payload = {}, duplicate = {}) {
  const keyField = definition.operationKeyField;
  const existingKey = firstNonEmpty(
    keyField ? payload[keyField] : null,
    keyField ? duplicate.payload?.[keyField] : null,
    duplicate.operation_key
  );
  return existingKey && !String(existingKey).toUpperCase().startsWith("AUTO-ABSENT-") ? existingKey : null;
}

function mergeManualAttendancePayload(definition, payload = {}, duplicate = {}) {
  const merged = {
    ...(duplicate.payload || {}),
    ...payload,
    source: payload.source || "manual_attendance"
  };
  const keyField = definition.operationKeyField;
  const existingKey = existingManualAttendanceKey(definition, payload, duplicate);
  if (keyField) {
    if (existingKey) {
      merged[keyField] = existingKey;
    } else {
      delete merged[keyField];
    }
  }
  if (!merged.payroll_month) {
    merged.payroll_month = firstNonEmpty(duplicate.payroll_month, duplicate.payload?.payroll_month);
  }
  return merged;
}

function isMissedPunchDefinition(definition) {
  return definition.tableName === "payroll_missed_punch_requests";
}

function isDecidedMissedPunchRow(definition, row) {
  return isMissedPunchDefinition(definition) && ["approved", "rejected", "send_back", "cancelled"].includes(normalizeToken(row?.status || row?.payload?.status));
}

function isMissedPunchDecisionStatus(definition, status) {
  return isMissedPunchDefinition(definition) && ["approved", "rejected", "send_back"].includes(normalizeToken(status));
}

function isSelfServiceApprovalDefinition(definition) {
  return SELF_SERVICE_APPROVAL_TABLES.has(definition.tableName);
}

function isSelfServiceApprovalRequest(req, definition) {
  return isSelfServiceApprovalDefinition(definition) && req.payrollAccess?.tracked && !isPayrollAdminContext(req.payrollAccess);
}

function isFinalLeaveStatus(status) {
  return ["approved", "rejected", "cancelled"].includes(String(status || "").toLowerCase());
}

function calculateSimpleLeaveDays(payload) {
  const dates = dateRange(payload.from_date, payload.to_date);
  if (!dates.length) return 0;
  if (payload.half_day === true || String(payload.half_day).toLowerCase() === "true") {
    return payload.from_date === payload.to_date ? 0.5 : 0;
  }
  return dates.filter((dateText) => new Date(`${dateText}T00:00:00`).getDay() !== 0).length;
}

function normalizeLeaveApplicationPayload(payload, existingPayload = {}) {
  delete payload.approver_remarks;
  if (hasValue(existingPayload.approver_remarks)) {
    payload.approver_remarks = existingPayload.approver_remarks;
  }
  const leaveDays = calculateSimpleLeaveDays(payload);
  if (leaveDays > 0) {
    payload.leave_days = leaveDays;
  }
  return payload;
}

function validateLeaveApplicationPayload(payload) {
  const errors = {};
  const reason = String(payload.reason || "").trim();
  if (reason.length > 500) {
    errors.reason = "Reason cannot exceed 500 characters.";
  }
  if ((payload.half_day === true || String(payload.half_day).toLowerCase() === "true") && payload.from_date && payload.to_date && payload.from_date !== payload.to_date) {
    errors.half_day = "Half-day is only allowed for a single date application.";
  }
  if (payload.from_date && payload.to_date && String(payload.to_date) >= String(payload.from_date)) {
    const leaveDays = normalizeDecimal(payload.leave_days ?? calculateSimpleLeaveDays(payload));
    if (leaveDays === null || leaveDays <= 0) {
      errors.leave_days = "Leave days must be greater than 0.";
    }
  }
  return errors;
}

function payrollUserMatchesReportingTo(row, reportingTo) {
  const token = normalizeToken(reportingTo);
  if (!token) return false;
  const payload = row?.payload || {};
  return [
    payload.email,
    payload.user_name,
    payload.username,
    row?.display_name,
    row?.record_code,
    row?.id
  ].map(normalizeToken).filter(Boolean).includes(token);
}

async function validateLeaveReportingToPayload(entityId, payload) {
  const errors = {};
  const reportingTo = nullableString(payload.reporting_to);
  if (!reportingTo) {
    errors.reporting_to = "Reporting To is required.";
    return errors;
  }

  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE master_type = 'payroll_user'
        AND deleted_at IS NULL
      ORDER BY updated_at DESC, id DESC
    `
  );

  const approver = rows
    .filter(isActivePayrollUserRow)
    .find((row) => (
      payrollUserAppliesToEntity(row, entityId) &&
      roleAllowsLeaveApproval(row.payload?.payroll_role) &&
      payrollUserMatchesReportingTo(row, reportingTo)
    ));

  if (!approver) {
    errors.reporting_to = "Select a valid Payroll Admin, HR, or Manager approver.";
  }
  return errors;
}

function employeeFromMasterRow(row) {
  if (!row) return null;
  const payload = row.payload || {};
  return {
    id: row.id,
    employeeCode: nullableString(payload.employee_code || row.record_code, { upper: true }),
    employeeName: nullableString(payload.display_name || payload.employee_name || row.display_name),
    department: nullableString(payload.department || payload.department_name),
    designation: nullableString(payload.designation || payload.designation_name),
    reportingManager: nullableString(payload.reporting_manager || payload.reporting_manager_name),
    reportingManagerId: parsePositiveInteger(payload.reporting_manager_id || payload.reporting_manager),
    workEmail: nullableString(payload.work_email || payload.email),
    personalEmail: nullableString(payload.personal_email)
  };
}

function employeeMatchesRequestUser(row, email, username) {
  const payload = row.payload || {};
  const emailCandidates = [
    payload.work_email,
    payload.personal_email,
    payload.email,
    payload.user_email,
    payload.login_email
  ].map(normalizeToken).filter(Boolean);
  if (email && emailCandidates.includes(email)) return true;

  const userCandidates = [
    payload.user_name,
    payload.username,
    payload.login_user_name,
    payload.login_username
  ].map(normalizeToken).filter(Boolean);
  return Boolean(username && userCandidates.includes(username));
}

async function findMappedEmployeeForRequestUser(entityId, email, username) {
  if (!entityId || (!email && !username)) return null;
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
      ORDER BY updated_at DESC, id DESC
    `,
    [entityId]
  );

  const matched = rows
    .filter(isActiveEmployeeRow)
    .find((row) => employeeMatchesRequestUser(row, email, username));
  return employeeFromMasterRow(matched);
}

async function getLeaveActorContext(req, entityId) {
  const email = normalizeToken(req.header("x-payroll-user-email"));
  const username = normalizeToken(req.header("x-payroll-username"));
  if (!email || !entityId) {
    return { tracked: false, canSelectEmployee: true, employee: null, payrollUser: null, email, username };
  }

  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE master_type = 'payroll_user'
        AND deleted_at IS NULL
        AND lower(payload->>'email') = lower($1)
      ORDER BY updated_at DESC, id DESC
    `,
    [email]
  );

  const payrollUser = rows
    .filter(isActivePayrollUserRow)
    .find((row) => payrollUserAppliesToEntity(row, entityId));

  if (!payrollUser) {
    return { tracked: false, canSelectEmployee: true, employee: null, payrollUser: null, email, username };
  }

  const employee = req.payrollAccess?.employee || await findMappedEmployeeForRequestUser(entityId, email, username);
  if (roleAllowsEmployeeSelection(payrollUser.payload?.payroll_role)) {
    return { tracked: true, canSelectEmployee: true, employee, payrollUser, email, username };
  }
  return { tracked: true, canSelectEmployee: false, employee, payrollUser, email, username };
}

function applyLeaveActorEmployee(payload, employee) {
  if (!employee) return payload;
  payload.employee_id = employee.id;
  payload.employee_code = employee.employeeCode;
  payload.employee_name = employee.employeeName;
  payload.department = employee.department;
  payload.designation = employee.designation;
  payload.reporting_manager = employee.reportingManager;
  payload.reporting_to = payload.reporting_to || employee.reportingManager || employee.reportingManagerId || null;
  payload.email = employee.workEmail;
  payload.employee_email = employee.workEmail || employee.personalEmail;
  return payload;
}

function operationRowMatchesEmployee(row, employee) {
  if (!row || !employee) return false;
  const rowEmployeeId = String(row.employee_id || row.payload?.employee_id || "").trim();
  const rowEmployeeCode = nullableString(row.employee_code || row.payload?.employee_code, { upper: true });
  const rowEmployeeName = normalizeToken(row.employee_name || row.payload?.employee_name);
  const employeeId = String(employee.id || "").trim();
  const employeeCode = nullableString(employee.employeeCode, { upper: true });
  const employeeName = normalizeToken(employee.employeeName);
  return Boolean(
    (employeeId && rowEmployeeId === employeeId) ||
      (employeeCode && rowEmployeeCode === employeeCode) ||
      (employeeName && rowEmployeeName === employeeName)
  );
}

function leaveActorSeesAllApplications(actor) {
  return roleSeesAllLeaveApplications(actor?.payrollUser?.payload?.payroll_role);
}

function leaveRowMatchesAssignedApprover(row, actor) {
  const reportingTo = normalizeToken(row?.payload?.reporting_to);
  if (!reportingTo) return false;
  const candidates = [
    actor?.email,
    actor?.username,
    actor?.payrollUser?.payload?.email,
    actor?.payrollUser?.payload?.user_name,
    actor?.payrollUser?.display_name
  ].map(normalizeToken).filter(Boolean);
  return candidates.includes(reportingTo);
}

function scopeLeaveRowsForActor(rows, actor) {
  if (!actor?.tracked) return rows;
  if (leaveActorSeesAllApplications(actor)) return rows;
  if (actor.canSelectEmployee && roleAllowsLeaveApproval(actor.payrollUser?.payload?.payroll_role)) {
    return rows.filter((row) => (
      leaveRowMatchesAssignedApprover(row, actor) ||
      operationRowMatchesEmployee(row, actor.employee)
    ));
  }
  if (!actor.canSelectEmployee) {
    return actor.employee ? rows.filter((row) => operationRowMatchesEmployee(row, actor.employee)) : [];
  }
  return actor.employee ? rows.filter((row) => operationRowMatchesEmployee(row, actor.employee)) : [];
}

function leaveActorMappingErrorResponse(res) {
  const validation = buildValidationError(
    { employee_name: MISSING_EMPLOYEE_MAPPING_MESSAGE },
    MISSING_EMPLOYEE_MAPPING_MESSAGE
  );
  res.status(validation.status).json(validation.body);
}

async function syncAttendanceFromApprovedLeave(definition, entityId, recordId, payload, userId) {
  if (definition.tableName !== "payroll_leave_applications") return;
  const dates = dateRange(payload.from_date, payload.to_date);
  if (!dates.length) return;

  const attendanceStatus = resolveLeaveAttendanceStatus(payload);
  const payrollMonth = nullableString(payload.payroll_month);
  await pool.query(
    `
      UPDATE payroll_attendance_records
      SET deleted_at = NOW(),
          updated_by = $3,
          updated_at = NOW()
      WHERE entity_id = $1
        AND operation_key LIKE $2
        AND payload->>'source' = 'leave_application'
        AND deleted_at IS NULL
    `,
    [entityId, `LEAVE-${recordId}-%`, userId]
  );

  for (const leaveDate of dates) {
    const month = payrollMonth || leaveDate.slice(0, 7);
    const attendancePayload = {
      source: "leave_application",
      leave_application_id: recordId,
      employee_code: resolveEmployeeCode(payload),
      employee_name: resolveEmployeeName(payload),
      attendance_date: leaveDate,
      payroll_month: month,
      status: attendanceStatus,
      in_time: null,
      out_time: null,
      check_in_time: null,
      check_out_time: null,
      work_hours: "00:00",
      ot_hours: "00:00",
      late_by: "-",
      early_exit: "-",
      remarks: attendanceStatus === "lop" ? "Approved unpaid leave marked as LOP." : "Approved paid leave marked as Leave."
    };

    const duplicate = await findDuplicateAttendanceRecord(entityId, attendancePayload);
    if (duplicate) {
      const mergedPayload = {
        ...(duplicate.payload || {}),
        ...attendancePayload
      };
      const { rows: updatedRows } = await pool.query(
        `
          UPDATE payroll_attendance_records
          SET status = $1,
              payload = $2::jsonb,
              updated_by = $3,
              updated_at = NOW()
          WHERE id = $4
            AND entity_id = $5
            AND deleted_at IS NULL
          RETURNING *
        `,
        [attendanceStatus, JSON.stringify(mergedPayload), userId, duplicate.id, entityId]
      );
      if (updatedRows[0]) {
        await syncAttendanceRecordColumns(updatedRows[0].id, entityId, mergedPayload, attendanceStatus, updatedRows[0]);
      }
      continue;
    }

    const { rows: attendanceRows } = await pool.query(
      `
        INSERT INTO payroll_attendance_records (
          entity_id, employee_id, employee_code, employee_name, operation_key, payroll_month,
          operation_date, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
        RETURNING *
      `,
      [
        entityId,
        resolveEmployeeId(payload),
        resolveEmployeeCode(payload),
        resolveEmployeeName(payload),
        `LEAVE-${recordId}-${leaveDate}`,
        month,
        leaveDate,
        attendanceStatus,
        JSON.stringify(attendancePayload),
        userId,
        userId
      ]
    );
    if (attendanceRows[0]) {
      await syncAttendanceRecordColumns(attendanceRows[0].id, entityId, attendancePayload, attendanceStatus, attendanceRows[0]);
    }
  }
}

async function syncAttendanceFromApprovedWfh(definition, entityId, recordId, payload, userId) {
  if (definition.tableName !== "payroll_wfh_requests") return;
  const dates = dateRange(payload.from_date, payload.to_date);
  if (!dates.length) return;

  await pool.query(
    `
      UPDATE payroll_attendance_records
      SET deleted_at = NOW(),
          updated_by = $3,
          updated_at = NOW()
      WHERE entity_id = $1
        AND operation_key LIKE $2
        AND payload->>'source' = 'wfh_approval'
        AND deleted_at IS NULL
    `,
    [entityId, `WFH-${recordId}-%`, userId]
  );

  for (const wfhDate of dates) {
    const month = wfhDate.slice(0, 7);
    const attendancePayload = {
      source: "wfh_approval",
      wfh_request_id: recordId,
      employee_code: resolveEmployeeCode(payload),
      employee_name: resolveEmployeeName(payload),
      attendance_date: wfhDate,
      payroll_month: month,
      status: "wfh",
      remarks: "Approved work-from-home request marked as WFH."
    };

    const duplicate = await findDuplicateAttendanceRecord(entityId, attendancePayload);
    if (duplicate) {
      const mergedPayload = {
        ...(duplicate.payload || {}),
        ...attendancePayload
      };
      const { rows: updatedRows } = await pool.query(
        `
          UPDATE payroll_attendance_records
          SET status = 'wfh',
              payload = $1::jsonb,
              updated_by = $2,
              updated_at = NOW()
          WHERE id = $3
            AND entity_id = $4
            AND deleted_at IS NULL
          RETURNING *
        `,
        [JSON.stringify(mergedPayload), userId, duplicate.id, entityId]
      );
      if (updatedRows[0]) {
        await syncAttendanceRecordColumns(updatedRows[0].id, entityId, mergedPayload, "wfh", updatedRows[0]);
      }
      continue;
    }

    const { rows: attendanceRows } = await pool.query(
      `
        INSERT INTO payroll_attendance_records (
          entity_id, employee_id, employee_code, employee_name, operation_key, payroll_month,
          operation_date, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'wfh', $8::jsonb, $9, $10)
        RETURNING *
      `,
      [
        entityId,
        resolveEmployeeId(payload),
        resolveEmployeeCode(payload),
        resolveEmployeeName(payload),
        `WFH-${recordId}-${wfhDate}`,
        month,
        wfhDate,
        JSON.stringify(attendancePayload),
        userId,
        userId
      ]
    );
    if (attendanceRows[0]) {
      await syncAttendanceRecordColumns(attendanceRows[0].id, entityId, attendancePayload, "wfh", attendanceRows[0]);
    }
  }
}

function missedPunchRequestedTimes(payload = {}) {
  const punchType = normalizeToken(payload.punch_type);
  const requestedTime = firstNonEmpty(payload.requested_time, payload.punch_time);
  const requestedInTime = firstNonEmpty(
    payload.requested_in_time,
    payload.requested_check_in_time,
    payload.in_time,
    payload.check_in_time,
    punchType === "check_in" ? requestedTime : null
  );
  const requestedOutTime = firstNonEmpty(
    payload.requested_out_time,
    payload.requested_check_out_time,
    payload.out_time,
    payload.check_out_time,
    punchType === "check_out" || punchType === "both" ? requestedTime : null
  );
  return { requestedInTime, requestedOutTime };
}

function normalizeMissedPunchPayload(payload = {}) {
  const normalized = { ...(payload || {}) };
  const { requestedInTime, requestedOutTime } = missedPunchRequestedTimes(normalized);
  if (!hasValue(normalized.punch_type)) {
    if (requestedInTime && requestedOutTime) {
      normalized.punch_type = "both";
    } else if (requestedOutTime) {
      normalized.punch_type = "check_out";
    } else if (requestedInTime) {
      normalized.punch_type = "check_in";
    }
  }
  if (!hasValue(normalized.requested_in_time) && requestedInTime) {
    normalized.requested_in_time = requestedInTime;
  }
  if (!hasValue(normalized.requested_out_time) && requestedOutTime) {
    normalized.requested_out_time = requestedOutTime;
  }
  return normalized;
}

function approvedMissedPunchAttendancePayload(existingPayload = {}, payload = {}, recordId, punchDate) {
  const { requestedInTime, requestedOutTime } = missedPunchRequestedTimes(payload);
  const checkInTime = requestedInTime || firstNonEmpty(existingPayload.check_in_time, existingPayload.in_time);
  const checkOutTime = requestedOutTime || firstNonEmpty(existingPayload.check_out_time, existingPayload.out_time);
  return {
    ...existingPayload,
    employee_id: resolveEmployeeId(payload) || resolveEmployeeId(existingPayload),
    employee_code: resolveEmployeeCode(payload) || resolveEmployeeCode(existingPayload),
    employee_name: resolveEmployeeName(payload) || resolveEmployeeName(existingPayload),
    attendance_date: punchDate,
    check_date: firstNonEmpty(existingPayload.check_date, punchDate),
    payroll_month: firstNonEmpty(existingPayload.payroll_month, punchDate.slice(0, 7)),
    check_in_time: checkInTime,
    in_time: checkInTime,
    check_out_time: checkOutTime,
    out_time: checkOutTime,
    requested_in_time: requestedInTime || existingPayload.requested_in_time || null,
    requested_out_time: requestedOutTime || existingPayload.requested_out_time || null,
    status: "present",
    final_status: "present",
    final_attendance_status: "present",
    missed_punch_request_id: recordId,
    missed_punch_status: "approved",
    correction_source: "missed_punch_approval",
    remarks: firstNonEmpty(payload.approver_remarks, existingPayload.remarks, "Approved missed punch correction applied.")
  };
}

async function upsertApprovedMissedPunchAttendance(entityId, recordId, payload, userId) {
  const punchDate = normalizeDateText(payload.punch_date || payload.operation_date || payload.date);
  if (!entityId || !recordId || !punchDate) return null;

  const lookupPayload = {
    ...payload,
    attendance_date: punchDate,
    check_date: punchDate,
    payroll_month: punchDate.slice(0, 7)
  };
  const duplicate = await findDuplicateAttendanceRecord(entityId, lookupPayload);
  const existingPayload = duplicate?.payload || {};
  const attendancePayload = approvedMissedPunchAttendancePayload(existingPayload, lookupPayload, recordId, punchDate);

  if (duplicate) {
    const { rows } = await pool.query(
      `
        UPDATE payroll_attendance_records
        SET employee_id = $1,
            employee_code = $2,
            employee_name = $3,
            payroll_month = $4,
            operation_date = $5,
            status = 'present',
            attendance_status = 'present',
            payload = $6::jsonb,
            updated_by = $7,
            updated_at = NOW()
        WHERE id = $8
          AND entity_id = $9
          AND deleted_at IS NULL
        RETURNING *
      `,
      [
        resolveEmployeeId(attendancePayload) || duplicate.employee_id,
        resolveEmployeeCode(attendancePayload) || duplicate.employee_code,
        resolveEmployeeName(attendancePayload) || duplicate.employee_name,
        attendancePayload.payroll_month,
        punchDate,
        JSON.stringify(attendancePayload),
        userId,
        duplicate.id,
        entityId
      ]
    );
    if (rows[0]) {
      await syncAttendanceRecordColumns(rows[0].id, entityId, attendancePayload, "present", rows[0]);
    }
    return rows[0] || duplicate;
  }

  const { rows } = await pool.query(
    `
      INSERT INTO payroll_attendance_records (
        entity_id, employee_id, employee_code, employee_name, operation_key, payroll_month,
        operation_date, status, payload, created_by, updated_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'present', $8::jsonb, $9, $10)
      RETURNING *
    `,
    [
      entityId,
      resolveEmployeeId(attendancePayload),
      resolveEmployeeCode(attendancePayload),
      resolveEmployeeName(attendancePayload),
      `MISSED-PUNCH-${recordId}-${punchDate}`,
      attendancePayload.payroll_month,
      punchDate,
      JSON.stringify(attendancePayload),
      userId,
      userId
    ]
  );
  if (rows[0]) {
    await syncAttendanceRecordColumns(rows[0].id, entityId, attendancePayload, "present", rows[0]);
  }
  return rows[0] || null;
}

async function syncAttendanceFromApprovedMissedPunch(definition, entityId, recordId, payload, userId) {
  if (!isMissedPunchDefinition(definition)) return;
  await upsertApprovedMissedPunchAttendance(entityId, recordId, payload, userId);
}

async function syncApprovedMissedPunchesForPeriod(entityId, { date, month, updatedBy = null } = {}) {
  if (!entityId) return { syncedCount: 0 };
  const dateExpression = `
    COALESCE(
      NULLIF(payload->>'punch_date', ''),
      to_char(operation_date, 'YYYY-MM-DD')
    )
  `;
  const params = [entityId];
  const where = ["entity_id = $1", "deleted_at IS NULL", "status = 'approved'"];
  const normalizedDate = normalizeDateText(date);
  if (normalizedDate) {
    params.push(normalizedDate);
    where.push(`${dateExpression} = $${params.length}`);
  } else if (month) {
    params.push(String(month));
    where.push(`left(${dateExpression}, 7) = $${params.length}`);
  }

  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_missed_punch_requests
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC, id DESC
    `,
    params
  );

  let syncedCount = 0;
  for (const row of rows) {
    const payload = {
      ...(row.payload || {}),
      employee_id: row.employee_id || row.payload?.employee_id,
      employee_code: row.employee_code || row.payload?.employee_code,
      employee_name: row.employee_name || row.payload?.employee_name,
      operation_date: row.operation_date
    };
    await upsertApprovedMissedPunchAttendance(entityId, row.id, payload, updatedBy);
    syncedCount += 1;
  }
  return { syncedCount };
}

export function createOperationCrudRouter(definitions) {
  const router = Router();
  const orderedDefinitions = [...definitions].sort((left, right) => right.route.length - left.route.length);

  for (const definition of orderedDefinitions) {
    router.get(routePath(definition.route), async (req, res, next) => {
      try {
        const entityId = parsePositiveInteger(req.query.entity_id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!(await assertEntityExists(entityId))) {
          res.status(400).json({ detail: "Selected entity does not exist." });
          return;
        }

        const params = [entityId];
        const where = ["entity_id = $1", "deleted_at IS NULL"];

        const attendanceDateExpression = `
          COALESCE(
            to_char(attendance_date, 'YYYY-MM-DD'),
            NULLIF(payload->>'attendance_date', ''),
            NULLIF(payload->>'check_date', ''),
            to_char(operation_date, 'YYYY-MM-DD')
          )
        `;

        const requestedMonth = req.query.month ? String(req.query.month) : "";
        const requestedDate = req.query.date ? String(req.query.date) : "";
        if (isAttendanceDefinition(definition)) {
          await ensureCompletedAbsentRows(entityId, {
            date: requestedDate || undefined,
            month: requestedMonth || undefined,
            updatedBy: parseUserId(req)
          });
          await syncApprovedMissedPunchesForPeriod(entityId, {
            date: requestedDate || undefined,
            month: requestedMonth || undefined,
            updatedBy: parseUserId(req)
          });
          await ensureCompletedMissedPunchRows(entityId, {
            date: requestedDate || undefined,
            month: requestedMonth || undefined,
            updatedBy: parseUserId(req)
          });
          await dedupeAttendanceRows(entityId, {
            date: requestedDate || undefined,
            month: requestedMonth || undefined,
            updatedBy: parseUserId(req)
          });
        }

        if (req.query.month) {
          params.push(String(req.query.month));
          where.push(isAttendanceDefinition(definition)
            ? `left(${attendanceDateExpression}, 7) = $${params.length}`
            : `payroll_month = $${params.length}`);
        }

        if (req.query.date) {
          params.push(String(req.query.date));
          where.push(isAttendanceDefinition(definition)
            ? `${attendanceDateExpression} = $${params.length}`
            : `operation_date = $${params.length}`);
        }

        if (req.query.status && !isAttendanceDefinition(definition)) {
          params.push(String(req.query.status).toLowerCase());
          where.push(`status = $${params.length}`);
        }

        const { rows } = await pool.query(
          `
            SELECT *
            FROM ${definition.tableName}
            WHERE ${where.join(" AND ")}
            ORDER BY updated_at DESC, id DESC
          `,
          params
        );

        let scopedRows = await filterRowsByDepartmentAccess(req, entityId, rows);
        if (isLeaveApplicationDefinition(definition)) {
          const leaveActor = await getLeaveActorContext(req, entityId);
          scopedRows = scopeLeaveRowsForActor(scopedRows, leaveActor);
        } else {
          scopedRows = await filterRowsByPayrollEmployeeAccess(req, entityId, scopedRows);
        }
        let data = scopedRows.map(serializeRow);
        if (isAttendanceDefinition(definition)) {
          data = await enrichAttendanceRows(entityId, data);
          if (req.query.status) {
            const requestedStatus = String(req.query.status).toLowerCase();
            data = data.filter((row) => String(row.status || row.payload?.status || "").toLowerCase() === requestedStatus);
          }
          const summary = await buildAttendanceSummary(entityId, data, { date: req.query.date ? String(req.query.date) : undefined });
          res.json({ success: true, data, summary });
          return;
        }

        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    });

    router.post(routePath(definition.route), async (req, res, next) => {
      try {
        const entityId = parsePositiveInteger(req.body?.entity_id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!(await assertEntityExists(entityId))) {
          res.status(400).json({ detail: "Selected entity does not exist." });
          return;
        }

        let payload = sanitizePayload(req.body);
        if (isLeaveApplicationDefinition(definition)) {
          const leaveActor = await getLeaveActorContext(req, entityId);
          if (!leaveActor.canSelectEmployee) {
            if (!leaveActor.employee) {
              leaveActorMappingErrorResponse(res);
              return;
            }
            applyLeaveActorEmployee(payload, leaveActor.employee);
          }
          normalizeLeaveApplicationPayload(payload);
        } else if (definition.employeeRequired) {
          const applied = await applyPayrollEmployeeToPayload(req, entityId, payload);
          if (applied.error) {
            const validation = buildValidationError({ employee_name: applied.error }, applied.error);
            res.status(validation.status).json(validation.body);
            return;
          }
        }
        if (definition.tableName === "payroll_missed_punch_requests") {
          payload = normalizeMissedPunchPayload(payload);
        }
        const status = isLeaveApplicationDefinition(definition) || isSelfServiceApprovalRequest(req, definition)
          ? definition.defaultStatus || "pending"
          : normalizeStatus(definition, req.body?.status);
        payload.status = status;
        const errors = validatePayload(definition, payload, status);
        if (isLeaveApplicationDefinition(definition)) {
          Object.assign(errors, validateLeaveApplicationPayload(payload));
          Object.assign(errors, await validateLeaveReportingToPayload(entityId, payload));
          Object.assign(errors, await validateLeaveApplicationBusinessRules(entityId, payload));
        }
        if (!(await payloadMatchesDepartmentAccess(req, entityId, payload))) {
          errors.department_access = "You do not have access to this department.";
        }
        if (Object.keys(errors).length) {
          const validation = buildValidationError(errors);
          res.status(validation.status).json(validation.body);
          return;
        }
        if (isAttendanceDefinition(definition)) {
          const duplicate = await findDuplicateAttendanceRecord(entityId, payload);
          if (duplicate) {
            if (!canOverwriteAttendanceOnCreate(req)) {
              res.status(422).json({ detail: duplicateAttendanceMessage(payload) });
              return;
            }
            const mergedPayload = mergeManualAttendancePayload(definition, payload, duplicate);
            const updated = await updateOperation(definition, entityId, duplicate.id, mergedPayload, status, parseUserId(req));
            await syncAttendanceRecordColumns(duplicate.id, entityId, mergedPayload, status, updated);
            const responseData = (await enrichAttendanceRows(entityId, [serializeRow(updated)]))[0];
            res.json({ success: true, data: responseData, message: `${definition.label} updated successfully.` });
            return;
          }
        }

        const inserted = await insertOperation(definition, entityId, payload, status, parseUserId(req));
        if (isAttendanceDefinition(definition)) {
          await syncAttendanceRecordColumns(inserted.id, entityId, payload, status, inserted);
        }
        if (status === "approved") {
          await syncAttendanceFromApprovedLeave(definition, entityId, inserted.id, payload, parseUserId(req));
          await syncAttendanceFromApprovedMissedPunch(definition, entityId, inserted.id, payload, parseUserId(req));
          await syncAttendanceFromApprovedWfh(definition, entityId, inserted.id, payload, parseUserId(req));
        }
        if (isLeaveApplicationDefinition(definition)) {
          await syncLeaveBalancesForApplication(entityId, { ...payload, id: inserted.id }, parseUserId(req));
        }
        const responseData = isAttendanceDefinition(definition)
          ? (await enrichAttendanceRows(entityId, [serializeRow(inserted)]))[0]
          : serializeRow(inserted);
        res.json({ success: true, data: responseData, message: `${definition.label} saved successfully.` });
      } catch (error) {
        next(error);
      }
    });
  }

  for (const definition of orderedDefinitions) {
    router.get(routePath(definition.route, "/:id"), async (req, res, next) => {
      try {
        const entityId = parsePositiveInteger(req.query.entity_id);
        const recordId = parsePositiveInteger(req.params.id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }

        const row = await getOperationRow(definition, entityId, recordId);
        const scopedRows = row ? await filterRowsByDepartmentAccess(req, entityId, [row]) : [];
        let scopedRow = scopedRows[0] || null;
        if (scopedRow && isLeaveApplicationDefinition(definition)) {
          const leaveActor = await getLeaveActorContext(req, entityId);
          scopedRow = scopeLeaveRowsForActor([scopedRow], leaveActor)[0] || null;
        } else if (scopedRow) {
          scopedRow = (await filterRowsByPayrollEmployeeAccess(req, entityId, [scopedRow]))[0] || null;
        }
        if (!scopedRow) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }

        let responseData = serializeRow(scopedRow);
        if (isAttendanceDefinition(definition)) {
          responseData = (await enrichAttendanceRows(entityId, [responseData]))[0];
        }
        res.json({ success: true, data: responseData });
      } catch (error) {
        next(error);
      }
    });

    router.put(routePath(definition.route, "/:id"), async (req, res, next) => {
      try {
        const entityId = parsePositiveInteger(req.body?.entity_id);
        const recordId = parsePositiveInteger(req.params.id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }
        if (!(await assertEntityExists(entityId))) {
          res.status(400).json({ detail: "Selected entity does not exist." });
          return;
        }

        const current = await getOperationRow(definition, entityId, recordId);
        const scopedRows = current ? await filterRowsByDepartmentAccess(req, entityId, [current]) : [];
        if (!scopedRows[0]) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }
        const leaveActor = isLeaveApplicationDefinition(definition)
          ? await getLeaveActorContext(req, entityId)
          : null;
        if (leaveActor) {
          if (!leaveActor.canSelectEmployee && !leaveActor.employee) {
            leaveActorMappingErrorResponse(res);
            return;
          }
          if (!scopeLeaveRowsForActor([current], leaveActor).length) {
            res.status(404).json({ detail: `${definition.label} record not found.` });
            return;
          }
        } else if (!(await filterRowsByPayrollEmployeeAccess(req, entityId, [current])).length) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }
        if (isDecidedMissedPunchRow(definition, current)) {
          res.status(403).json({ detail: "Decided missed punch requests are view-only." });
          return;
        }
        if (isLeaveApplicationDefinition(definition) && isFinalLeaveStatus(current.status)) {
          const validation = buildValidationError({ status: "Approved, rejected, and cancelled leave applications cannot be modified." });
          res.status(validation.status).json(validation.body);
          return;
        }
        if (isSelfServiceApprovalRequest(req, definition) && !["draft", "pending"].includes(normalizeToken(current.status))) {
          res.status(403).json({ detail: PAYROLL_APPROVAL_FORBIDDEN_MESSAGE });
          return;
        }

        let payload = sanitizePayload(req.body);
        if (isLeaveApplicationDefinition(definition)) {
          if (leaveActor && !leaveActor.canSelectEmployee) {
            applyLeaveActorEmployee(payload, leaveActor.employee);
          }
          normalizeLeaveApplicationPayload(payload, current.payload || {});
        } else if (definition.employeeRequired) {
          const applied = await applyPayrollEmployeeToPayload(req, entityId, payload);
          if (applied.error) {
            const validation = buildValidationError({ employee_name: applied.error }, applied.error);
            res.status(validation.status).json(validation.body);
            return;
          }
        }
        if (definition.tableName === "payroll_missed_punch_requests") {
          payload = normalizeMissedPunchPayload(payload);
        }
        const status = isLeaveApplicationDefinition(definition)
          ? current.status || definition.defaultStatus || "pending"
          : normalizeStatus(definition, req.body?.status || current.status);
        if (isSelfServiceApprovalRequest(req, definition) && !["draft", "pending"].includes(status)) {
          res.status(403).json({ detail: PAYROLL_APPROVAL_FORBIDDEN_MESSAGE });
          return;
        }
        payload.status = status;
        const errors = validatePayload(definition, payload, status);
        if (isLeaveApplicationDefinition(definition)) {
          Object.assign(errors, validateLeaveApplicationPayload(payload));
          Object.assign(errors, await validateLeaveReportingToPayload(entityId, payload));
          Object.assign(errors, await validateLeaveApplicationBusinessRules(entityId, payload, { recordId }));
        }
        if (!(await payloadMatchesDepartmentAccess(req, entityId, payload))) {
          errors.department_access = "You do not have access to this department.";
        }
        if (Object.keys(errors).length) {
          const validation = buildValidationError(errors);
          res.status(validation.status).json(validation.body);
          return;
        }
        if (isAttendanceDefinition(definition)) {
          const duplicate = await findDuplicateAttendanceRecord(entityId, payload, { excludeRecordId: recordId, row: current });
          if (duplicate) {
            res.status(422).json({ detail: duplicateAttendanceMessage(payload, current) });
            return;
          }
        }

        const updated = await updateOperation(definition, entityId, recordId, payload, status, parseUserId(req));
        if (isAttendanceDefinition(definition)) {
          await syncAttendanceRecordColumns(recordId, entityId, payload, status, updated);
        }
        if (status === "approved") {
          await syncAttendanceFromApprovedLeave(definition, entityId, recordId, payload, parseUserId(req));
          await syncAttendanceFromApprovedMissedPunch(definition, entityId, recordId, payload, parseUserId(req));
          await syncAttendanceFromApprovedWfh(definition, entityId, recordId, payload, parseUserId(req));
        }
        if (isLeaveApplicationDefinition(definition)) {
          await syncLeaveBalancesForApplication(entityId, { ...payload, id: recordId }, parseUserId(req));
        }
        const responseData = isAttendanceDefinition(definition)
          ? (await enrichAttendanceRows(entityId, [serializeRow(updated)]))[0]
          : serializeRow(updated);
        res.json({ success: true, data: responseData, message: `${definition.label} updated successfully.` });
      } catch (error) {
        next(error);
      }
    });

    router.patch(routePath(definition.route, "/:id/status"), async (req, res, next) => {
      try {
        const entityId = parsePositiveInteger(req.body?.entity_id ?? req.query.entity_id);
        const recordId = parsePositiveInteger(req.params.id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }

        const current = await getOperationRow(definition, entityId, recordId);
        const scopedRows = current ? await filterRowsByDepartmentAccess(req, entityId, [current]) : [];
        if (!scopedRows[0]) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }
        const status = normalizeStatus(definition, req.body?.status);
        if (isLeaveApplicationDefinition(definition)) {
          const leaveActor = await getLeaveActorContext(req, entityId);
          const actorCanSeeRecord = scopeLeaveRowsForActor([current], leaveActor).length > 0;
          const selfCancelPendingLeave = leaveActor.tracked && status === "cancelled" && current.status === "pending" && actorCanSeeRecord;
          if (!selfCancelPendingLeave) {
            if (leaveActor.tracked && (!leaveActor.canSelectEmployee || !roleAllowsLeaveApproval(leaveActor.payrollUser?.payload?.payroll_role))) {
              res.status(403).json({ detail: LEAVE_STATUS_UPDATE_FORBIDDEN_MESSAGE });
              return;
            }
            if (
              ["approved", "rejected", "send_back"].includes(status) &&
              operationRowMatchesEmployee(current, leaveActor.employee)
            ) {
              res.status(403).json({ detail: "You cannot approve or reject your own leave application." });
              return;
            }
            if (
              leaveActor.tracked &&
              !leaveActorSeesAllApplications(leaveActor) &&
              !leaveRowMatchesAssignedApprover(current, leaveActor)
            ) {
              res.status(403).json({ detail: "Only the selected Reporting To approver can update this leave application." });
              return;
            }
          }
          if (!actorCanSeeRecord) {
            res.status(404).json({ detail: `${definition.label} record not found.` });
            return;
          }
        } else if (!(await filterRowsByPayrollEmployeeAccess(req, entityId, [current])).length) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }
        if (isDecidedMissedPunchRow(definition, current)) {
          res.status(403).json({ detail: "Decided missed punch requests are view-only." });
          return;
        }
        if (isSelfServiceApprovalRequest(req, definition) && (status !== "cancelled" || normalizeToken(current.status) !== "pending")) {
          res.status(403).json({ detail: PAYROLL_APPROVAL_FORBIDDEN_MESSAGE });
          return;
        }

        if (definition.allowedStatuses?.length && !definition.allowedStatuses.includes(status)) {
          const validation = buildValidationError({ status: "Select a valid status." });
          res.status(validation.status).json(validation.body);
          return;
        }
        if (isMissedPunchDecisionStatus(definition, status) && !hasValue(req.body?.remarks)) {
          const validation = buildValidationError({ remarks: "Remark is required." });
          res.status(validation.status).json(validation.body);
          return;
        }

        const payload = {
          ...(current.payload || {}),
          ...(req.body?.remarks ? { approver_remarks: String(req.body.remarks) } : {}),
          status
        };

        const updated = await pool.query(
          `
            UPDATE ${definition.tableName}
            SET status = $1,
                payload = $2::jsonb,
                updated_by = $3,
                updated_at = NOW()
            WHERE id = $4 AND entity_id = $5 AND deleted_at IS NULL
            RETURNING *
          `,
          [status, JSON.stringify(payload), parseUserId(req), recordId, entityId]
        );

        if (isAttendanceDefinition(definition)) {
          await syncAttendanceRecordColumns(recordId, entityId, payload, status, updated.rows[0]);
        }

        if (status === "approved") {
          await syncAttendanceFromApprovedLeave(definition, entityId, recordId, payload, parseUserId(req));
          await syncAttendanceFromApprovedMissedPunch(definition, entityId, recordId, payload, parseUserId(req));
          await syncAttendanceFromApprovedWfh(definition, entityId, recordId, payload, parseUserId(req));
        }
        if (isLeaveApplicationDefinition(definition)) {
          await syncLeaveBalancesForApplication(entityId, { ...payload, id: recordId }, parseUserId(req));
        }

        const responseData = isAttendanceDefinition(definition)
          ? (await enrichAttendanceRows(entityId, [serializeRow(updated.rows[0])]))[0]
          : serializeRow(updated.rows[0]);
        res.json({ success: true, data: responseData, message: `${definition.label} status updated successfully.` });
      } catch (error) {
        next(error);
      }
    });

    router.delete(routePath(definition.route, "/:id"), async (req, res, next) => {
      try {
        const entityId = parsePositiveInteger(req.query.entity_id ?? req.body?.entity_id);
        const recordId = parsePositiveInteger(req.params.id);
        if (!entityId) {
          res.status(400).json({ detail: "entity_id is required." });
          return;
        }
        if (!recordId) {
          res.status(400).json({ detail: "Valid record id is required." });
          return;
        }

        const current = await getOperationRow(definition, entityId, recordId);
        const scopedRows = current ? await filterRowsByDepartmentAccess(req, entityId, [current]) : [];
        let scopedRow = scopedRows[0] || null;
        if (scopedRow && isLeaveApplicationDefinition(definition)) {
          const leaveActor = await getLeaveActorContext(req, entityId);
          scopedRow = scopeLeaveRowsForActor([scopedRow], leaveActor)[0] || null;
        } else if (scopedRow) {
          scopedRow = (await filterRowsByPayrollEmployeeAccess(req, entityId, [scopedRow]))[0] || null;
        }
        if (!scopedRow) {
          res.status(404).json({ detail: `${definition.label} record not found.` });
          return;
        }
        if (isDecidedMissedPunchRow(definition, scopedRow)) {
          res.status(403).json({ detail: "Decided missed punch requests are view-only." });
          return;
        }

        const updated = await pool.query(
          `
            UPDATE ${definition.tableName}
            SET deleted_at = NOW(),
                updated_by = $3,
                updated_at = NOW()
            WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
            RETURNING *
          `,
          [recordId, entityId, parseUserId(req)]
        );

        if (isLeaveApplicationDefinition(definition)) {
          await syncLeaveBalancesForApplication(entityId, scopedRow, parseUserId(req));
        }

        res.json({
          success: true,
          data: serializeRow(updated.rows[0]),
          message: `${definition.label} deleted successfully.`
        });
      } catch (error) {
        next(error);
      }
    });
  }

  return router;
}
