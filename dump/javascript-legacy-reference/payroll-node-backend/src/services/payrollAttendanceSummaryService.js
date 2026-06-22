import { pool } from "../config/db.js";

const LOP_BASIS_VALUES = new Set(["calendar_days", "working_days"]);
const MISSED_PUNCH_TREATMENTS = new Set(["treat_as_lop", "hold", "present_until_approval"]);

function normalizeToken(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function normalizeDecimal(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return fallback;
  const parsed = Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function roundMoney(value, precision = 2) {
  const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
  const factor = 10 ** precision;
  return Math.round(amount * factor) / factor;
}

function firstText(...values) {
  for (const value of values) {
    const text = nullableString(value);
    if (text) return text;
  }
  return "";
}

function parseStringList(raw) {
  if (Array.isArray(raw)) return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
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

function referenceKeys(...values) {
  return values
    .flatMap((value) => parseStringList(value))
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .flatMap((value) => [value, normalizeToken(value)])
    .filter(Boolean);
}

function hasMatchingReference(configuredValues, actualValues) {
  const configuredKeys = referenceKeys(configuredValues);
  const configured = new Set(configuredKeys);
  if (!configured.size) return true;
  const actualKeys = referenceKeys(actualValues);
  if (!actualKeys.length) return true;
  const configuredNumericOnly = configuredKeys.every((key) => /^\d+$/.test(key));
  const actualHasNumeric = actualKeys.some((key) => /^\d+$/.test(key));
  if (configuredNumericOnly && !actualHasNumeric) return true;
  return actualKeys.some((key) => configured.has(key));
}

function currentIndiaDate() {
  return formatIndiaDate(new Date());
}

function formatIndiaDate(value) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(value);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function monthDateRange(payrollMonth) {
  const [yearText, monthText] = payrollMonth.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const last = new Date(Date.UTC(year, monthIndex + 1, 0));
  return {
    start: first.toISOString().slice(0, 10),
    end: last.toISOString().slice(0, 10),
    totalDays: last.getUTCDate()
  };
}

function monthDateList(payrollMonth) {
  const range = monthDateRange(payrollMonth);
  const dates = [];
  const cursor = new Date(`${range.start}T12:00:00.000Z`);
  const end = new Date(`${range.end}T12:00:00.000Z`);
  while (cursor <= end && dates.length < 31) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function parseDateOnly(value) {
  if (!value) return "";
  if (value instanceof Date) return formatIndiaDate(value);
  const text = String(value).trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? text.slice(0, 10) : formatIndiaDate(parsed);
}

function dateOverlapsMonth(fromDate, toDate, monthRange) {
  const start = parseDateOnly(fromDate);
  const end = parseDateOnly(toDate || fromDate);
  if (!start && !end) return false;
  return (start || end) <= monthRange.end && (end || start) >= monthRange.start;
}

function dateListBetween(fromDate, toDate, monthRange) {
  const fromText = parseDateOnly(fromDate);
  const toText = parseDateOnly(toDate) || fromText;
  if (!fromText || !toText) return [];
  const effectiveStart = fromText > monthRange.start ? fromText : monthRange.start;
  const effectiveEnd = toText < monthRange.end ? toText : monthRange.end;
  if (effectiveEnd < effectiveStart) return [];
  const dates = [];
  const cursor = new Date(`${effectiveStart}T12:00:00.000Z`);
  const end = new Date(`${effectiveEnd}T12:00:00.000Z`);
  while (cursor <= end && dates.length < 31) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function daysBetweenInclusive(fromDate, toDate) {
  const start = new Date(`${parseDateOnly(fromDate)}T00:00:00.000Z`);
  const end = new Date(`${parseDateOnly(toDate || fromDate)}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
}

function weekNumberInMonth(dateText) {
  return Math.ceil(Number(String(dateText).slice(8, 10)) / 7);
}

function weeklyOffRuleText(payload = {}) {
  return firstText(
    payload.weekly_off_rule,
    payload.week_off_rule,
    payload.weekly_off,
    payload.week_off,
    payload.weekly_off_rule_name,
    payload.weekly_off_rule_code,
    payload.weekly_off_code
  ) || "Sunday Only";
}

function buildWeeklyOffRuleMap(rows) {
  const map = new Map();
  for (const row of rows) {
    if (row.is_active === false) continue;
    const payload = row.payload || {};
    const ruleName = firstText(payload.rule_name, row.display_name);
    const ruleCode = firstText(payload.rule_code, row.record_code);
    const ruleText = [ruleName, ruleCode].filter(Boolean).join(" ");
    for (const key of referenceKeys(row.id, row.record_code, row.display_name, ruleName, ruleCode)) {
      if (ruleText) map.set(key, ruleText);
    }
  }
  return map;
}

function resolveRuleReference(rawRule, ruleMap) {
  const text = firstText(rawRule);
  if (!text) return "";
  for (const key of referenceKeys(text)) {
    const resolved = ruleMap.get(key);
    if (resolved) return resolved;
  }
  return text;
}

function buildRecordWeeklyOffMap(rows, ruleMap, nameFields, codeFields) {
  const map = new Map();
  for (const row of rows) {
    if (row.is_active === false) continue;
    const payload = row.payload || {};
    const rule = resolveRuleReference(weeklyOffRuleText(payload), ruleMap);
    if (!rule) continue;
    const nameValues = nameFields.map((field) => payload[field]);
    const codeValues = codeFields.map((field) => payload[field]);
    for (const key of referenceKeys(row.id, row.record_code, row.display_name, ...nameValues, ...codeValues)) {
      map.set(key, rule);
    }
  }
  return map;
}

function mappingMatchesEmployee(payload, employeePayload, employeeId) {
  return hasMatchingReference(
    [payload.employee_id, payload.employee_code, payload.employee_name],
    [employeeId, employeePayload.employee_id, employeePayload.employee_code, employeePayload.display_name, employeePayload.employee_name]
  );
}

function mappingOverlapsMonth(payload, monthRange) {
  const effectiveFrom = parseDateOnly(payload.effective_from || payload.from_date || payload.start_date) || monthRange.start;
  const effectiveTo = parseDateOnly(payload.effective_to || payload.to_date || payload.end_date) || monthRange.end;
  return effectiveFrom <= monthRange.end && effectiveTo >= monthRange.start;
}

async function resolveEmployeeWeeklyOffRule(entityId, employeeId, employeePayload, monthRange) {
  const { rows } = await pool.query(
    `
      SELECT id, master_type, record_code, display_name, payload, is_active, updated_at
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type IN ('weekly_off_rule', 'attendance_shift', 'employee_shift_mapping', 'leave_template', 'attendance_general_settings')
        AND deleted_at IS NULL
        AND is_active = TRUE
        AND lower(COALESCE(setup_status, 'completed')) IN ('completed', 'active')
    `,
    [entityId]
  );
  const weeklyRows = rows.filter((row) => row.master_type === "weekly_off_rule");
  const shiftRows = rows.filter((row) => row.master_type === "attendance_shift");
  const mappingRows = rows.filter((row) => row.master_type === "employee_shift_mapping");
  const leaveTemplateRows = rows.filter((row) => row.master_type === "leave_template");
  const settingsRows = rows
    .filter((row) => row.master_type === "attendance_general_settings")
    .sort((left, right) => new Date(String(right.updated_at || "")).getTime() - new Date(String(left.updated_at || "")).getTime());

  const ruleMap = buildWeeklyOffRuleMap(weeklyRows);
  const shiftRuleMap = buildRecordWeeklyOffMap(shiftRows, ruleMap, ["shift_name"], ["shift_code"]);
  const leaveTemplateRuleMap = buildRecordWeeklyOffMap(leaveTemplateRows, ruleMap, ["template_name"], ["template_code"]);
  const activeMapping = mappingRows
    .filter((row) => mappingMatchesEmployee(row.payload || {}, employeePayload, employeeId))
    .filter((row) => mappingOverlapsMonth(row.payload || {}, monthRange))
    .sort((left, right) => {
      const leftFrom = parseDateOnly(left.payload?.effective_from) || monthRange.start;
      const rightFrom = parseDateOnly(right.payload?.effective_from) || monthRange.start;
      return rightFrom.localeCompare(leftFrom) || Number(right.id || 0) - Number(left.id || 0);
    })[0]?.payload || {};

  const mappedShift = firstText(activeMapping.shift, activeMapping.shift_id, activeMapping.shift_name, activeMapping.shift_code);
  const employeeShift = firstText(employeePayload.shift_mapping, employeePayload.shift, employeePayload.shift_id, employeePayload.shift_name, employeePayload.shift_code);
  const leaveTemplate = firstText(employeePayload.leave_template_mapping, employeePayload.leave_template, employeePayload.leave_template_id);
  const settingsRule = resolveRuleReference(weeklyOffRuleText(settingsRows[0]?.payload || {}), ruleMap);
  const mappedShiftRule = referenceKeys(mappedShift).map((key) => shiftRuleMap.get(key)).find(Boolean) || "";
  const employeeShiftRule = referenceKeys(employeeShift).map((key) => shiftRuleMap.get(key)).find(Boolean) || "";
  const leaveTemplateRule = referenceKeys(leaveTemplate).map((key) => leaveTemplateRuleMap.get(key)).find(Boolean) || "";
  const employeeRule = resolveRuleReference(weeklyOffRuleText(employeePayload), ruleMap);

  return firstText(mappedShiftRule, employeeShiftRule, employeeRule, leaveTemplateRule, settingsRule, "Sunday Only");
}

function isWeeklyOffDateByRule(dateText, ruleText = "Sunday Only") {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return false;
  const day = date.getUTCDay();
  const rule = normalizeToken(ruleText || "Sunday Only");
  if (!rule || rule.includes("no_fixed") || rule.includes("rotational")) return false;
  if (rule.includes("sat_sun") || (rule.includes("saturday") && rule.includes("sunday"))) return day === 0 || day === 6;
  if (rule.includes("fri_sat") || (rule.includes("friday") && rule.includes("saturday"))) return day === 5 || day === 6;
  if (rule.includes("alt_sat") || rule.includes("alternate_saturday") || (rule.includes("alternate") && rule.includes("saturday"))) {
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

function parseHours(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const text = String(value).trim();
  if (!text) return 0;
  const hhmm = text.match(/^(\d{1,3}):(\d{1,2})(?::\d{1,2})?$/);
  if (hhmm) return Number(hhmm[1]) + Number(hhmm[2]) / 60;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseBooleanFlag(value) {
  return ["true", "1", "yes", "y", "half_day", "half day", "half-day"].includes(normalizeToken(value));
}

function normalizeAttendanceStatus(value) {
  const status = normalizeToken(value);
  if (status === "week_off") return "weekly_off";
  if (["checked_out", "late", "wfh"].includes(status)) return "present";
  if (status === "checked_in") return "checked_in";
  if (["halfday", "half_day_present"].includes(status)) return "half_day";
  if (["unpaid_leave", "unpaid"].includes(status)) return "lop";
  if (["not_recorded", "no_record", "notrecorded"].includes(status)) return "not_recorded";
  return status;
}

function attendanceStatusPriority(status) {
  return {
    holiday: 90,
    weekly_off: 80,
    leave: 70,
    lop: 60,
    missed_punch: 50,
    present: 40,
    checked_in: 40,
    half_day: 30,
    absent: 20,
    not_recorded: 10
  }[status] || 0;
}

function attendanceRecordDate(row) {
  const payload = row.payload || {};
  return parseDateOnly(
    payload.attendance_date ||
    payload.check_date ||
    payload.date ||
    payload.operation_date ||
    row.attendance_date ||
    row.check_date ||
    row.operation_date
  );
}

function attendanceRecordStatus(row, dateText) {
  const payload = row.payload || {};
  const statusValues = [
    row.final_attendance_status,
    row.attendance_status,
    payload.final_attendance_status,
    payload.attendance_status,
    payload.final_status,
    payload.status,
    payload.day_status,
    payload.day_type,
    payload.attendance_type,
    payload.test_scenario,
    row.status
  ];
  const rawStatus = firstText(...statusValues);
  const status = normalizeAttendanceStatus(rawStatus);
  const inTime = firstText(row.check_in_time, row.in_time, payload.check_in_time, payload.in_time);
  const outTime = firstText(row.check_out_time, row.out_time, payload.check_out_time, payload.out_time);
  const explicitHalfDayCount = Math.max(
    normalizeDecimal(row.half_day_count, 0),
    normalizeDecimal(payload.half_day_count, 0),
    normalizeDecimal(payload.halfDayCount, 0)
  );
  const explicitLopDays = Math.max(
    normalizeDecimal(row.lop_days, 0),
    normalizeDecimal(payload.lop_days, 0),
    normalizeDecimal(payload.lopDays, 0)
  );
  const hasHalfDayMarker = statusValues.some((value) => normalizeAttendanceStatus(value) === "half_day")
    || parseBooleanFlag(payload.half_day || payload.is_half_day)
    || explicitHalfDayCount > 0
    || (explicitLopDays > 0 && explicitLopDays < 1 && (inTime || outTime));
  if (hasHalfDayMarker && ["present", "checked_in", "half_day", ""].includes(status)) return "half_day";
  if (status === "checked_in" && inTime && !outTime && dateText < currentIndiaDate()) return "missed_punch";
  if (status === "checked_in") return "present";
  if (!status && inTime && !outTime && dateText < currentIndiaDate()) return "missed_punch";
  if (!status && inTime && outTime) return "present";
  return status || "not_recorded";
}

function attendanceOtHours(row) {
  const payload = row.payload || {};
  return Math.max(
    parseHours(row.ot_hours),
    parseHours(payload.ot_hours),
    parseHours(payload.ot_minutes) / 60
  );
}

function attendanceExplicitLop(row) {
  const payload = row.payload || {};
  return Math.min(1, normalizeDecimal(payload.lop_days ?? row.lop_days, 0));
}

function leaveRowStatus(row) {
  const payload = row.payload || {};
  return normalizeToken(payload.approval_status || payload.status || row.status);
}

function isApprovedLeaveStatus(status) {
  return ["approved", "completed"].includes(normalizeToken(status));
}

function leaveTypeToken(row) {
  const payload = row.payload || {};
  return normalizeToken(payload.leave_type || payload.leave_category || payload.leave_name || row.leave_type);
}

function leavePaymentToken(row) {
  const payload = row.payload || {};
  return normalizeToken(payload.leave_payment_type || payload.paid_unpaid || payload.pay_type || payload.leave_category);
}

function leaveRequestedDaysInMonth(row, monthRange) {
  const payload = row.payload || {};
  const fromDate = payload.from_date || payload.start_date || payload.leave_from || row.operation_date;
  const toDate = payload.to_date || payload.end_date || payload.leave_to || fromDate;
  const dates = dateListBetween(fromDate, toDate, monthRange);
  if (!dates.length) return 0;
  const requestedDays = normalizeDecimal(payload.requested_days ?? payload.leave_days ?? payload.days, 0);
  if (requestedDays > 0 && dates.length === daysBetweenInclusive(fromDate, toDate)) {
    return requestedDays;
  }
  return parseBooleanFlag(payload.half_day) && dates.length === 1 ? 0.5 : dates.length;
}

async function loadEmployeePayload(entityId, employeeId, fallbackPayload = {}) {
  if (fallbackPayload && Object.keys(fallbackPayload).length) return fallbackPayload;
  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND id = $2
        AND master_type = 'employee'
        AND deleted_at IS NULL
      LIMIT 1
    `,
    [entityId, employeeId]
  );
  return rows[0]?.payload || {};
}

function holidayAppliesToEmployee(payload, employeePayload) {
  const stateValues = [employeePayload.state, employeePayload.work_state, employeePayload.location_state];
  const locationValues = [employeePayload.branch_location, employeePayload.location, employeePayload.branch, employeePayload.work_location, employeePayload.branch_location_id, employeePayload.location_id, employeePayload.branch_id];
  const departmentValues = [employeePayload.department_id, employeePayload.department, employeePayload.department_name, employeePayload.employee_department];
  return (
    hasMatchingReference([payload.state, payload.state_code], stateValues) &&
    hasMatchingReference([payload.branch_location, payload.location, payload.branch_location_id, payload.location_id], locationValues) &&
    hasMatchingReference([payload.applicable_department, payload.department, payload.department_id], departmentValues)
  );
}

async function loadHolidayDates(entityId, monthRange, employeePayload = {}) {
  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'holiday'
        AND deleted_at IS NULL
        AND is_active = TRUE
        AND lower(COALESCE(setup_status, 'completed')) IN ('completed', 'active')
    `,
    [entityId]
  );
  return new Set(
    rows
      .filter((row) => holidayAppliesToEmployee(row.payload || {}, employeePayload))
      .map((row) => parseDateOnly(row.payload?.holiday_date || row.payload?.date))
      .filter((dateText) => dateText && dateText >= monthRange.start && dateText <= monthRange.end)
  );
}

async function loadAttendanceByDate(entityId, employeeId, payrollMonth, monthRange, employeePayload = {}) {
  const employeeCode = firstText(employeePayload.employee_code, employeePayload.record_code);
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_attendance_records
      WHERE entity_id = $1
        AND (
          employee_id = $2
          OR payload->>'employee_id' = $2::text
          OR ($3::text <> '' AND (employee_code = $3::text OR payload->>'employee_code' = $3::text))
        )
        AND deleted_at IS NULL
        AND (
          payroll_month = $4
          OR (attendance_date IS NOT NULL AND attendance_date BETWEEN $5::date AND $6::date)
          OR (operation_date IS NOT NULL AND operation_date BETWEEN $5::date AND $6::date)
        )
      ORDER BY updated_at DESC, id DESC
    `,
    [entityId, employeeId, employeeCode, payrollMonth, monthRange.start, monthRange.end]
  );

  const byDate = new Map();
  for (const row of rows) {
    const dateText = attendanceRecordDate(row);
    if (!dateText || dateText < monthRange.start || dateText > monthRange.end) continue;
    const status = attendanceRecordStatus(row, dateText);
    const current = byDate.get(dateText) || { status: "not_recorded", otHours: 0, lopDays: 0, statuses: [] };
    const nextStatus = attendanceStatusPriority(status) >= attendanceStatusPriority(current.status) ? status : current.status;
    byDate.set(dateText, {
      status: nextStatus,
      otHours: Math.max(current.otHours, attendanceOtHours(row)),
      lopDays: Math.max(current.lopDays, attendanceExplicitLop(row)),
      statuses: [...current.statuses, status].filter(Boolean)
    });
  }
  return byDate;
}

function emptyLeaveBreakdown() {
  return {
    casualLeaveDays: 0,
    casualLeaveApprovedDays: 0,
    casualLeaveAllApproved: false,
    sickLeaveDays: 0,
    sickLeaveApprovedDays: 0,
    sickLeaveAllApproved: false,
    paidLeavesClaimed: 0
  };
}

async function loadLeaveByDate(entityId, employeeId, payrollMonth, monthRange, employeePayload = {}) {
  const employeeCode = firstText(employeePayload.employee_code, employeePayload.record_code);
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_leave_applications
      WHERE entity_id = $1
        AND (
          employee_id = $2
          OR payload->>'employee_id' = $2::text
          OR ($3::text <> '' AND (employee_code = $3::text OR payload->>'employee_code' = $3::text))
        )
        AND deleted_at IS NULL
    `,
    [entityId, employeeId, employeeCode]
  );

  const byDate = new Map();
  const breakdown = emptyLeaveBreakdown();
  let casualApplicationCount = 0;
  let casualApprovedApplicationCount = 0;
  let sickApplicationCount = 0;
  let sickApprovedApplicationCount = 0;

  for (const row of rows) {
    const payload = row.payload || {};
    const fromDate = payload.from_date || payload.start_date || payload.leave_from || row.operation_date;
    const toDate = payload.to_date || payload.end_date || payload.leave_to || fromDate;
    const rowMonth = nullableString(row.payroll_month || payload.payroll_month);
    if (rowMonth !== payrollMonth && !dateOverlapsMonth(fromDate, toDate, monthRange)) continue;
    const dates = dateListBetween(fromDate, toDate, monthRange);
    if (!dates.length) continue;

    const requestedDays = normalizeDecimal(payload.requested_days ?? payload.leave_days ?? payload.days, daysBetweenInclusive(fromDate, toDate));
    const applicationDays = leaveRequestedDaysInMonth(row, monthRange);
    const status = leaveRowStatus(row);
    const approved = isApprovedLeaveStatus(status);
    const typeToken = leaveTypeToken(row);
    const paymentToken = leavePaymentToken(row);
    const paidLeave = !paymentToken.includes("lop") && !paymentToken.includes("unpaid");
    if (typeToken.includes("casual")) {
      breakdown.casualLeaveDays += applicationDays;
      casualApplicationCount += 1;
      if (approved) {
        breakdown.casualLeaveApprovedDays += applicationDays;
        casualApprovedApplicationCount += 1;
      }
    }
    if (typeToken.includes("sick")) {
      breakdown.sickLeaveDays += applicationDays;
      sickApplicationCount += 1;
      if (approved) {
        breakdown.sickLeaveApprovedDays += applicationDays;
        sickApprovedApplicationCount += 1;
      }
    }
    if (approved && paidLeave) {
      breakdown.paidLeavesClaimed += applicationDays;
    }

    if (!approved) continue;

    const isHalfDay = parseBooleanFlag(payload.half_day);
    const leaveToken = normalizeToken(payload.leave_payment_type || payload.leave_type || payload.leave_category || payload.pay_type || payload.paid_unpaid);
    const unpaidLeave = leaveToken.includes("lop") || leaveToken.includes("unpaid");
    let remainingUnpaid = normalizeDecimal(payload.lop_days, unpaidLeave ? requestedDays : 0);
    let remainingPaid = Math.max(0, requestedDays - remainingUnpaid);

    for (const dateText of dates) {
      const dayValue = isHalfDay && dates.length === 1 ? 0.5 : 1;
      const unpaidPart = Math.min(dayValue, remainingUnpaid);
      const paidPart = Math.min(dayValue - unpaidPart, remainingPaid);
      remainingUnpaid = Math.max(0, remainingUnpaid - unpaidPart);
      remainingPaid = Math.max(0, remainingPaid - paidPart);
      if (paidPart <= 0 && unpaidPart <= 0) continue;
      const existing = byDate.get(dateText) || { paidLeaveDays: 0, unpaidLeaveDays: 0 };
      byDate.set(dateText, {
        paidLeaveDays: Math.min(1, existing.paidLeaveDays + paidPart),
        unpaidLeaveDays: Math.min(1, existing.unpaidLeaveDays + unpaidPart)
      });
    }
  }
  breakdown.casualLeaveAllApproved = casualApplicationCount > 0 && casualApprovedApplicationCount === casualApplicationCount;
  breakdown.sickLeaveAllApproved = sickApplicationCount > 0 && sickApprovedApplicationCount === sickApplicationCount;
  for (const key of Object.keys(breakdown)) {
    if (typeof breakdown[key] === "number") breakdown[key] = roundMoney(breakdown[key]);
  }
  return { byDate, breakdown };
}

function emptyDaySummary(dateText, finalStatus) {
  return {
    date: dateText,
    final_status: finalStatus,
    full_present_days: 0,
    present_days: 0,
    half_day_count: 0,
    leave_days: 0,
    paid_leave_days: 0,
    unpaid_leave_days: 0,
    lop_days: 0,
    holiday_days: 0,
    week_off_days: 0,
    absent_days: 0,
    missed_punch_days: 0,
    not_recorded_days: 0,
    payable_days: 0,
    ot_hours: 0
  };
}

function applyMissedPunchTreatment(day, treatment) {
  day.missed_punch_days = 1;
  if (treatment === "present_until_approval") {
    day.present_days = 1;
    day.payable_days = 1;
    day.final_status = "missed_punch_present";
    return;
  }
  if (treatment === "hold") {
    day.final_status = "missed_punch_hold";
    return;
  }
  day.lop_days = 1;
  day.final_status = "missed_punch";
}

function calculateDaySummary({ dateText, attendanceItem, leaveItem, isHoliday, isWeekOff, today, missedPunchTreatment }) {
  const attendanceStatus = attendanceItem?.status || "not_recorded";
  const day = emptyDaySummary(dateText, isHoliday ? "holiday" : isWeekOff ? "weekly_off" : attendanceStatus);
  day.ot_hours = roundMoney(attendanceItem?.otHours || 0);

  if (isHoliday) {
    day.holiday_days = 1;
    day.payable_days = 1;
    day.final_status = "holiday";
    return day;
  }

  if (isWeekOff) {
    day.week_off_days = 1;
    day.payable_days = 1;
    day.final_status = "weekly_off";
    return day;
  }

  const paidLeave = Math.min(1, normalizeDecimal(leaveItem?.paidLeaveDays, 0));
  const unpaidLeave = Math.min(1, normalizeDecimal(leaveItem?.unpaidLeaveDays, 0));
  const totalLeave = Math.min(1, paidLeave + unpaidLeave);
  const hasHalfDayAttendance = attendanceStatus === "half_day";
  const hasPresentAttendance = attendanceStatus === "present" || attendanceStatus === "checked_in";

  if (totalLeave > 0) {
    day.paid_leave_days = paidLeave;
    day.unpaid_leave_days = unpaidLeave;
    day.leave_days = roundMoney(paidLeave + unpaidLeave);
    day.lop_days = unpaidLeave;

    const remainingDay = roundMoney(Math.max(0, 1 - totalLeave));
    if (remainingDay > 0 && (hasHalfDayAttendance || hasPresentAttendance)) {
      day.present_days = remainingDay;
      if (hasHalfDayAttendance) day.half_day_count = 1;
    } else if (remainingDay > 0 && dateText < today) {
      day.lop_days = roundMoney(day.lop_days + remainingDay);
    } else if (remainingDay > 0) {
      day.not_recorded_days = remainingDay;
    }

    day.payable_days = roundMoney(day.present_days + paidLeave);
    day.final_status = unpaidLeave >= 1 ? "unpaid_leave" : paidLeave >= 1 ? "paid_leave" : "partial_leave";
    return day;
  }

  if (attendanceStatus === "lop") {
    day.unpaid_leave_days = 1;
    day.leave_days = 1;
    day.lop_days = 1;
    day.final_status = "lop";
    return day;
  }

  if (attendanceStatus === "missed_punch") {
    applyMissedPunchTreatment(day, missedPunchTreatment);
    return day;
  }

  if (attendanceStatus === "present" || attendanceStatus === "checked_in") {
    day.full_present_days = 1;
    day.present_days = 1;
    day.payable_days = 1;
    day.final_status = "present";
    return day;
  }

  if (attendanceStatus === "half_day") {
    day.present_days = 0.5;
    day.half_day_count = 1;
    day.lop_days = Math.min(0.5, normalizeDecimal(attendanceItem?.lopDays, 0.5));
    day.payable_days = 0.5;
    day.final_status = "half_day";
    return day;
  }

  if (attendanceStatus === "absent" || dateText < today) {
    day.absent_days = 1;
    day.lop_days = 1;
    day.final_status = "absent";
    return day;
  }

  day.not_recorded_days = 1;
  day.final_status = "not_recorded";
  return day;
}

function sumDay(summary, day) {
  summary.fullPresentDays += day.full_present_days;
  summary.presentDays += day.present_days;
  summary.halfDayCount += day.half_day_count;
  summary.leaveDays += day.leave_days;
  summary.paidLeaveDays += day.paid_leave_days;
  summary.unpaidLeaveDays += day.unpaid_leave_days;
  summary.lopDays += day.lop_days;
  summary.holidayDays += day.holiday_days;
  summary.weekOffDays += day.week_off_days;
  summary.absentDays += day.absent_days;
  summary.missedPunchDays += day.missed_punch_days;
  summary.notRecordedDays += day.not_recorded_days;
  summary.payableDays += day.payable_days;
  summary.otHours += day.ot_hours;
}

export async function calculatePayrollAttendanceSummary(employeeId, entityId, payrollMonth, lopBasis = "calendar_days", options = {}) {
  const safeEmployeeId = parsePositiveInteger(employeeId);
  const safeEntityId = parsePositiveInteger(entityId);
  if (!safeEmployeeId || !safeEntityId) {
    throw new Error("employeeId and entityId are required for payroll attendance summary.");
  }

  const monthRange = monthDateRange(payrollMonth);
  const basis = LOP_BASIS_VALUES.has(normalizeToken(lopBasis)) ? normalizeToken(lopBasis) : "calendar_days";
  const missedPunchTreatment = MISSED_PUNCH_TREATMENTS.has(normalizeToken(options.missedPunchTreatment))
    ? normalizeToken(options.missedPunchTreatment)
    : "treat_as_lop";
  const fixedMonthlySalary = normalizeDecimal(options.fixedMonthlySalary, 0);

  const employeePayload = await loadEmployeePayload(safeEntityId, safeEmployeeId, options.employeePayload || {});
  const [holidayDates, attendanceByDate, leaveData, weeklyRule] = await Promise.all([
    loadHolidayDates(safeEntityId, monthRange, employeePayload),
    loadAttendanceByDate(safeEntityId, safeEmployeeId, payrollMonth, monthRange, employeePayload),
    loadLeaveByDate(safeEntityId, safeEmployeeId, payrollMonth, monthRange, employeePayload),
    resolveEmployeeWeeklyOffRule(safeEntityId, safeEmployeeId, employeePayload, monthRange)
  ]);
  const leaveByDate = leaveData.byDate;
  const leaveBreakdown = leaveData.breakdown || emptyLeaveBreakdown();

  const today = currentIndiaDate();
  const summary = {
    calendarDays: monthRange.totalDays,
    workingDays: 0,
    fullPresentDays: 0,
    presentDays: 0,
    halfDayCount: 0,
    leaveDays: 0,
    paidLeaveDays: 0,
    unpaidLeaveDays: 0,
    casualLeaveDays: leaveBreakdown.casualLeaveDays,
    casualLeaveApprovedDays: leaveBreakdown.casualLeaveApprovedDays,
    casualLeaveAllApproved: leaveBreakdown.casualLeaveAllApproved,
    sickLeaveDays: leaveBreakdown.sickLeaveDays,
    sickLeaveApprovedDays: leaveBreakdown.sickLeaveApprovedDays,
    sickLeaveAllApproved: leaveBreakdown.sickLeaveAllApproved,
    paidLeavesClaimed: leaveBreakdown.paidLeavesClaimed,
    lopDays: 0,
    holidayDays: 0,
    weekOffDays: 0,
    absentDays: 0,
    missedPunchDays: 0,
    notRecordedDays: 0,
    payableDays: 0,
    otHours: 0,
    lopBasis: basis,
    perDaySalary: 0,
    lopDeduction: 0,
    processingStatus: "generated",
    paymentStatus: "pending",
    requiresAttention: false,
    byDate: []
  };

  for (const dateText of monthDateList(payrollMonth)) {
    const isHoliday = holidayDates.has(dateText);
    const isWeekOff = !isHoliday && isWeeklyOffDateByRule(dateText, weeklyRule);
    const day = calculateDaySummary({
      dateText,
      attendanceItem: attendanceByDate.get(dateText) || null,
      leaveItem: leaveByDate.get(dateText) || null,
      isHoliday,
      isWeekOff,
      today,
      missedPunchTreatment
    });
    if (day.final_status === "missed_punch_hold") summary.requiresAttention = true;
    summary.byDate.push(day);
    sumDay(summary, day);
  }

  summary.workingDays = Math.max(0, summary.calendarDays - summary.weekOffDays - summary.holidayDays);
  const divisor = basis === "working_days" ? Math.max(summary.workingDays, 1) : Math.max(summary.calendarDays, 1);
  summary.perDaySalary = roundMoney(fixedMonthlySalary / divisor);
  summary.lopDeduction = roundMoney(summary.perDaySalary * summary.lopDays);
  summary.processingStatus = summary.requiresAttention ? "attention_required" : "generated";
  summary.paymentStatus = summary.requiresAttention ? "hold" : "pending";

  const payablePlusLop = roundMoney(summary.payableDays + summary.lopDays);
  const dateCount = summary.byDate.length;
  const accountedDays = roundMoney(summary.byDate.reduce((total, day) => {
    if (day.holiday_days > 0 || day.week_off_days > 0 || day.absent_days > 0 || day.missed_punch_days > 0 || day.not_recorded_days > 0) {
      return total + 1;
    }
    return total + Math.min(1, day.present_days + day.leave_days + day.lop_days);
  }, 0));
  const validationErrors = [];
  if (summary.calendarDays <= 0) validationErrors.push("Calendar Days must be greater than zero.");
  if (summary.workingDays <= 0) validationErrors.push("Working Days must be greater than zero.");
  if (fixedMonthlySalary <= 0) validationErrors.push("Fixed Monthly Salary must be greater than zero.");
  if (summary.perDaySalary <= 0) validationErrors.push("Per Day Salary must be greater than zero.");
  if (dateCount > summary.calendarDays) {
    validationErrors.push(`Accounted date count (${dateCount}) exceeds Calendar Days (${summary.calendarDays}).`);
  }
  if (accountedDays > summary.calendarDays) {
    validationErrors.push(`Attendance bucket total (${accountedDays}) exceeds Calendar Days (${summary.calendarDays}).`);
  }
  if (payablePlusLop > summary.calendarDays) {
    validationErrors.push(`Payable Days + LOP Days (${payablePlusLop}) exceeds Calendar Days (${summary.calendarDays}).`);
  }
  if (validationErrors.length) {
    const error = new Error("Attendance summary validation failed.");
    error.status = 422;
    error.errors = validationErrors;
    throw error;
  }

  for (const key of [
    "presentDays",
    "fullPresentDays",
    "halfDayCount",
    "leaveDays",
    "paidLeaveDays",
    "unpaidLeaveDays",
    "casualLeaveDays",
    "casualLeaveApprovedDays",
    "sickLeaveDays",
    "sickLeaveApprovedDays",
    "paidLeavesClaimed",
    "lopDays",
    "holidayDays",
    "weekOffDays",
    "absentDays",
    "missedPunchDays",
    "notRecordedDays",
    "payableDays",
    "otHours"
  ]) {
    summary[key] = roundMoney(summary[key]);
  }

  return summary;
}

export { normalizeToken as normalizePayrollAttendanceToken };
