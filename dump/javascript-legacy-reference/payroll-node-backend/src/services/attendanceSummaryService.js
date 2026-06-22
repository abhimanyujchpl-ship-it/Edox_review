import { pool } from "../config/db.js";

const DEFAULT_SHIFT_MINUTES = 9 * 60;
const DEFAULT_SHIFT_START_TIME = "09:00";
const DEFAULT_SHIFT_END_TIME = "18:00";
const DEFAULT_FULL_DAY_MINUTES = 8 * 60;
const DEFAULT_HALF_DAY_MINUTES = 4 * 60;
const INDIA_TIMEZONE = "Asia/Kolkata";

function normalizeToken(value) {
  return String(value ?? "").trim().toLowerCase();
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function nullableInteger(value) {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function nullableDecimal(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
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

function parseStringList(value) {
  if (value === null || value === undefined || value === "") return [];
  const parsed = parseJsonish(value);
  if (Array.isArray(parsed)) {
    return parsed.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (typeof parsed === "object" && parsed !== null) {
    return Object.values(parsed).map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  return String(parsed).split(",").map((item) => item.trim()).filter(Boolean);
}

function currentIndiaDate() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: INDIA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(dateText, offsetDays) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateText || ""))) return null;
  const date = new Date(`${dateText}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function previousIndiaDate() {
  return addDays(currentIndiaDate(), -1);
}

function isCompletedAttendanceDate(dateText) {
  const normalized = normalizeDateText(dateText);
  return Boolean(normalized && normalized < currentIndiaDate());
}

function firstValue(...values) {
  for (const value of values) {
    if (value !== null && value !== undefined && String(value).trim() !== "") return value;
  }
  return null;
}

function firstText(...values) {
  return nullableString(firstValue(...values));
}

function formatDateInIndia(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function normalizeDateText(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return formatDateInIndia(value);
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return formatDateInIndia(parsed);
  return text.slice(0, 10);
}

function firstNumber(...values) {
  for (const value of values) {
    const parsed = nullableDecimal(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

export function parseTimeToMinutes(value) {
  const text = String(value ?? "").trim();
  if (!text || text === "-") return null;

  if (text.includes("T")) {
    const parsedDate = new Date(text);
    if (!Number.isNaN(parsedDate.getTime())) {
      return parsedDate.getHours() * 60 + parsedDate.getMinutes();
    }
  }

  const match = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return null;
  let hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const meridiem = match[4]?.toUpperCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  if (hour < 0 || hour > 23) return null;
  return hour * 60 + minute;
}

function parseDurationToMinutes(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 24 ? Math.round(value) : Math.round(value * 60);
  }
  const text = String(value).trim();
  if (!text) return null;

  const hhmm = text.match(/^(\d{1,3}):(\d{2})$/);
  if (hhmm) {
    return Number.parseInt(hhmm[1], 10) * 60 + Number.parseInt(hhmm[2], 10);
  }

  const human = text.match(/(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?/i);
  if (human && (human[1] || human[2])) {
    const hours = human[1] ? Number(human[1]) : 0;
    const minutes = human[2] ? Number.parseInt(human[2], 10) : 0;
    return Math.round(hours * 60 + minutes);
  }

  const numeric = Number(text);
  if (Number.isFinite(numeric)) return numeric > 24 ? Math.round(numeric) : Math.round(numeric * 60);
  return null;
}

function minutesBetween(startTime, endTime) {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null) return null;
  return end >= start ? end - start : end + 24 * 60 - start;
}

function dateRange(startDate, endDate) {
  const startText = normalizeDateText(startDate);
  const endText = normalizeDateText(endDate || startDate);
  if (!startText || !endText || endText < startText) return [];
  const start = new Date(`${startText}T12:00:00.000Z`);
  const end = new Date(`${endText}T12:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  const output = [];
  const cursor = new Date(start);
  while (cursor <= end && output.length < 370) {
    output.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return output;
}

export function formatDuration(minutes) {
  const safe = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function stripCoordinates(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return text
    .replace(/\s*\|\s*Lat:.*$/i, "")
    .replace(/\s*Lat:\s*[-.\d]+,\s*Long:\s*[-.\d]+.*$/i, "")
    .trim();
}

function shortLocation(value) {
  const withoutCoords = stripCoordinates(value);
  if (!withoutCoords) return null;
  const parts = withoutCoords
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^\d{5,6}$/.test(part));
  if (!parts.length) return withoutCoords;
  return parts.slice(0, 4).join(", ");
}

function recordDate(row, payload) {
  for (const value of [
    row.attendance_date,
    payload.attendance_date,
    payload.check_date,
    row.operation_date,
    payload.date
  ]) {
    const normalized = normalizeDateText(value);
    if (normalized) return normalized;
  }
  return null;
}

function attendanceDateExpression() {
  return `
    COALESCE(
      to_char(attendance_date, 'YYYY-MM-DD'),
      NULLIF(payload->>'attendance_date', ''),
      NULLIF(payload->>'check_date', ''),
      to_char(operation_date, 'YYYY-MM-DD')
    )
  `;
}

function attendanceIdentityClauses(params, source, { alias = "" } = {}) {
  const prefix = alias ? `${alias}.` : "";
  const clauses = [];
  const employeeId = nullableInteger(firstValue(source.employee_id, source.payload?.employee_id));
  const employeeCode = firstText(source.employee_code, source.payload?.employee_code)?.toUpperCase() || null;
  const employeeName = firstText(source.employee_name, source.payload?.employee_name, source.payload?.display_name);

  if (employeeId) {
    params.push(employeeId);
    clauses.push(`${prefix}employee_id = $${params.length}`);
  }
  if (employeeCode) {
    params.push(employeeCode);
    clauses.push(`upper(coalesce(${prefix}employee_code, ${prefix}payload->>'employee_code', '')) = upper($${params.length})`);
  }
  if (employeeName) {
    params.push(employeeName);
    clauses.push(`lower(coalesce(${prefix}employee_name, ${prefix}payload->>'employee_name', ${prefix}payload->>'display_name', '')) = lower($${params.length})`);
  }

  return clauses;
}

function operationPayloadSource(payload = {}, row = {}) {
  return {
    employee_id: firstValue(payload.employee_id, row.employee_id),
    employee_code: firstText(payload.employee_code, row.employee_code),
    employee_name: firstText(payload.employee_name, row.employee_name, payload.display_name),
    payload
  };
}

function recordEmployeeKeys(row, payload) {
  return {
    id: nullableInteger(firstValue(row.employee_id, payload.employee_id)),
    code: firstText(row.employee_code, payload.employee_code)?.toUpperCase() || null,
    name: firstText(row.employee_name, payload.employee_name, payload.display_name)
  };
}

function weeklyOffRuleValue(payload = {}) {
  return firstText(
    payload.weekly_off_rule,
    payload.week_off_rule,
    payload.weekly_off,
    payload.week_off,
    payload.weekly_off_rule_name,
    payload.weekly_off_rule_code,
    payload.weekly_off_code
  );
}

function addEmployeeToMaps(maps, employee) {
  if (!employee) return;
  if (employee.id) maps.byId.set(String(employee.id), employee);
  if (employee.code) maps.byCode.set(normalizeToken(employee.code), employee);
  if (employee.name) maps.byName.set(normalizeToken(employee.name), employee);
}

async function loadDepartmentMap(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'payroll_department'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const map = new Map();
  for (const row of rows) {
    const name = firstText(row.payload?.department_name, row.display_name);
    const code = firstText(row.payload?.department_code, row.record_code);
    const label = name && code ? `${name} (${code})` : name || code;
    for (const key of [row.id, row.record_code, row.display_name, row.payload?.department_name, row.payload?.department_code]) {
      if (key !== null && key !== undefined && String(key).trim()) {
        map.set(normalizeToken(key), label);
      }
    }
  }
  return map;
}

function resolveDepartmentLabel(rawValue, departmentMap) {
  const raw = firstText(rawValue);
  if (!raw) return null;
  return departmentMap.get(normalizeToken(raw)) || raw;
}

async function loadEmployeeMaps(entityId, departmentMap) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const maps = { byId: new Map(), byCode: new Map(), byName: new Map(), activeCount: 0 };
  for (const row of rows) {
    const payload = row.payload || {};
    if (row.is_active !== false && !["inactive", "terminated", "resigned", "deleted"].includes(normalizeToken(payload.employee_status))) {
      maps.activeCount += 1;
    }
    const employee = {
      id: row.id,
      code: firstText(payload.employee_code, row.record_code)?.toUpperCase() || null,
      name: firstText(payload.display_name, payload.employee_name, row.display_name),
      departmentId: nullableInteger(firstValue(payload.department_id, payload.department)),
      department: resolveDepartmentLabel(firstValue(payload.department, payload.department_name, payload.employee_department), departmentMap),
      designation: firstText(payload.designation, payload.designation_name),
      shift: firstText(payload.shift_mapping, payload.shift),
      locationId: nullableInteger(firstValue(payload.branch_location_id, payload.location_id, payload.branch_id)),
      location: firstText(payload.branch_location, payload.location, payload.branch, payload.work_location),
      state: firstText(payload.state, payload.work_state, payload.location_state),
      weeklyOffRule: weeklyOffRuleValue(payload),
      leaveTemplate: firstText(payload.leave_template_mapping, payload.leave_template, payload.leave_template_id)
    };
    addEmployeeToMaps(maps, employee);
  }
  return maps;
}

async function loadShiftContext(entityId) {
  const [shiftResult, mappingResult] = await Promise.all([
    pool.query(
      `
        SELECT id, record_code, display_name, payload, is_active
        FROM payroll_master_records
        WHERE entity_id = $1
          AND master_type = 'attendance_shift'
          AND deleted_at IS NULL
      `,
      [entityId]
    ),
    pool.query(
      `
        SELECT id, record_code, display_name, payload, is_active
        FROM payroll_master_records
        WHERE entity_id = $1
          AND master_type = 'employee_shift_mapping'
          AND deleted_at IS NULL
      `,
      [entityId]
    )
  ]);

  const shiftsByKey = new Map();
  for (const row of shiftResult.rows) {
    if (row.is_active === false) continue;
    const payload = row.payload || {};
    const shift = {
      id: row.id,
      label: firstText(payload.shift_name, row.display_name, payload.shift_code, row.record_code) || "Shift",
      startTime: firstText(payload.start_time),
      endTime: firstText(payload.end_time),
      weeklyOffRule: weeklyOffRuleValue(payload),
      fullDayMinutes: explicitMinutes(payload.minimum_working_hours, payload.full_day_minimum_hours),
      halfDayMinutes: explicitMinutes(payload.half_day_hours, payload.half_day_minimum_hours)
    };
    for (const key of [row.id, row.record_code, row.display_name, payload.shift_name, payload.shift_code]) {
      if (key !== null && key !== undefined && String(key).trim()) shiftsByKey.set(normalizeToken(key), shift);
    }
  }

  const mappings = [];
  for (const row of mappingResult.rows) {
    if (row.is_active === false) continue;
    const payload = row.payload || {};
    const shiftKey = firstText(payload.shift_id, payload.shift, payload.shift_name, payload.shift_code);
    mappings.push({
      employeeId: nullableInteger(firstValue(payload.employee_id, payload.employee)),
      employeeCode: firstText(payload.employee_code)?.toUpperCase() || null,
      employeeName: firstText(payload.employee_name, payload.employee),
      effectiveFrom: firstText(payload.effective_from),
      effectiveTo: firstText(payload.effective_to),
      shift: shiftKey ? shiftsByKey.get(normalizeToken(shiftKey)) || { label: shiftKey, startTime: null, endTime: null } : null
    });
  }

  return { shiftsByKey, mappings };
}

function findEmployee(row, payload, employeeMaps) {
  const keys = recordEmployeeKeys(row, payload);
  if (keys.id && employeeMaps.byId.has(String(keys.id))) return employeeMaps.byId.get(String(keys.id));
  if (keys.code && employeeMaps.byCode.has(normalizeToken(keys.code))) return employeeMaps.byCode.get(normalizeToken(keys.code));
  if (keys.name && employeeMaps.byName.has(normalizeToken(keys.name))) return employeeMaps.byName.get(normalizeToken(keys.name));
  return {
    id: keys.id,
    code: keys.code,
    name: keys.name,
    departmentId: nullableInteger(firstValue(payload.department_id, payload.department)),
    department: firstText(payload.department_name, payload.department),
    designation: firstText(payload.designation, payload.designation_name),
    shift: firstText(payload.shift_mapping, payload.shift),
    locationId: nullableInteger(firstValue(payload.branch_location_id, payload.location_id, payload.branch_id)),
    location: firstText(payload.branch_location, payload.location, payload.branch, payload.work_location),
    state: firstText(payload.state, payload.work_state, payload.location_state),
    weeklyOffRule: weeklyOffRuleValue(payload),
    leaveTemplate: firstText(payload.leave_template_mapping, payload.leave_template, payload.leave_template_id)
  };
}

function mappingMatchesEmployee(mapping, employee, dateText) {
  if (!mapping || !employee) return false;
  if (mapping.effectiveFrom && dateText && mapping.effectiveFrom > dateText) return false;
  if (mapping.effectiveTo && dateText && mapping.effectiveTo < dateText) return false;
  return Boolean(
    (employee.id && mapping.employeeId && employee.id === mapping.employeeId) ||
      (employee.code && mapping.employeeCode && normalizeToken(employee.code) === normalizeToken(mapping.employeeCode)) ||
      (employee.name && mapping.employeeName && normalizeToken(employee.name) === normalizeToken(mapping.employeeName))
  );
}

function findShift(payload, employee, dateText, shiftContext) {
  const directKey = firstText(payload.shift_id, payload.shift, payload.shift_name, payload.shift_code, employee?.shift);
  if (directKey && shiftContext.shiftsByKey.has(normalizeToken(directKey))) {
    return shiftContext.shiftsByKey.get(normalizeToken(directKey));
  }
  if (directKey) {
    return { label: directKey, startTime: null, endTime: null };
  }
  const mapping = shiftContext.mappings.find((item) => mappingMatchesEmployee(item, employee, dateText));
  return mapping?.shift || null;
}

function addRecordToDateStatusMap(map, dateText, row, status) {
  const payload = row.payload || {};
  const keys = recordEmployeeKeys(row, payload);
  const keyParts = [];
  if (keys.id) keyParts.push(`id:${keys.id}`);
  if (keys.code) keyParts.push(`code:${normalizeToken(keys.code)}`);
  if (keys.name) keyParts.push(`name:${normalizeToken(keys.name)}`);
  for (const keyPart of keyParts) {
    map.set(`${dateText}|${keyPart}`, status);
  }
}

function lookupDateStatus(map, dateText, employee) {
  if (!map || !dateText || !employee) return null;
  const keyParts = [];
  if (employee.id) keyParts.push(`id:${employee.id}`);
  if (employee.code) keyParts.push(`code:${normalizeToken(employee.code)}`);
  if (employee.name) keyParts.push(`name:${normalizeToken(employee.name)}`);
  for (const keyPart of keyParts) {
    const status = map.get(`${dateText}|${keyPart}`);
    if (status) return status;
  }
  return null;
}

function resolveLeaveAttendanceStatus(payload = {}) {
  const leaveType = normalizeToken(payload.leave_type);
  const paidUnpaid = normalizeToken(payload.paid_unpaid || payload.leave_payment_type);
  return leaveType.includes("lop") || leaveType.includes("unpaid") || paidUnpaid.includes("unpaid") ? "lop" : "leave";
}

async function loadApprovedLeaveStatusMap(entityId) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_leave_applications
      WHERE entity_id = $1
        AND status = 'approved'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const map = new Map();
  for (const row of rows) {
    const payload = row.payload || {};
    const status = resolveLeaveAttendanceStatus(payload);
    for (const dateText of dateRange(payload.from_date || row.operation_date, payload.to_date || payload.from_date || row.operation_date)) {
      addRecordToDateStatusMap(map, dateText, row, status);
    }
  }
  return map;
}

async function loadApprovedWfhStatusMap(entityId) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_wfh_requests
      WHERE entity_id = $1
        AND status = 'approved'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const map = new Map();
  for (const row of rows) {
    const payload = row.payload || {};
    for (const dateText of dateRange(payload.from_date || row.operation_date, payload.to_date || payload.from_date || row.operation_date)) {
      addRecordToDateStatusMap(map, dateText, row, "wfh");
    }
  }
  return map;
}

async function loadAttendanceSettings(entityId) {
  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'attendance_general_settings'
        AND deleted_at IS NULL
        AND is_active = TRUE
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `,
    [entityId]
  );
  const payload = rows[0]?.payload || {};
  return {
    weeklyOffRule: weeklyOffRuleValue(payload),
    fullDayMinutes: explicitMinutes(payload.full_day_minimum_hours),
    halfDayMinutes: explicitMinutes(payload.half_day_minimum_hours)
  };
}

function addWeeklyOffRuleReference(map, value, ruleText) {
  const text = firstText(value);
  if (!text || !ruleText) return;
  map.set(normalizeToken(text), ruleText);
  map.set(text, ruleText);
}

async function loadWeeklyOffRuleMap(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'weekly_off_rule'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const map = new Map();
  for (const row of rows) {
    if (row.is_active === false) continue;
    const payload = row.payload || {};
    const ruleName = firstText(payload.rule_name, row.display_name);
    const ruleCode = firstText(payload.rule_code, row.record_code);
    const ruleText = [ruleName, ruleCode].filter(Boolean).join(" ");
    for (const key of [row.id, row.record_code, row.display_name, ruleName, ruleCode]) {
      addWeeklyOffRuleReference(map, key, ruleText);
    }
  }
  return map;
}

async function loadLeaveTemplateMap(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'leave_template'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const map = new Map();
  for (const row of rows) {
    if (row.is_active === false) continue;
    const payload = row.payload || {};
    const template = {
      weeklyOffRule: weeklyOffRuleValue(payload)
    };
    for (const key of [row.id, row.record_code, row.display_name, payload.template_name, payload.template_code]) {
      if (key !== null && key !== undefined && String(key).trim()) map.set(normalizeToken(key), template);
    }
  }
  return map;
}

async function loadHolidayRules(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'holiday'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  return rows
    .filter((row) => row.is_active !== false)
    .map((row) => {
      const payload = row.payload || {};
      return {
        date: normalizeDateText(payload.holiday_date),
        departments: parseStringList(payload.applicable_department),
        locations: parseStringList(firstValue(payload.branch_location, payload.applicable_location)),
        states: parseStringList(payload.state),
        payload
      };
    })
    .filter((rule) => rule.date);
}

async function loadAttendanceRuleContext(entityId) {
  const [leaveStatusMap, wfhStatusMap, settings, leaveTemplatesByKey, holidayRules, weeklyOffRuleMap] = await Promise.all([
    loadApprovedLeaveStatusMap(entityId),
    loadApprovedWfhStatusMap(entityId),
    loadAttendanceSettings(entityId),
    loadLeaveTemplateMap(entityId),
    loadHolidayRules(entityId),
    loadWeeklyOffRuleMap(entityId)
  ]);

  return {
    leaveStatusMap,
    wfhStatusMap,
    settings,
    leaveTemplatesByKey,
    holidayRules,
    weeklyOffRuleMap
  };
}

function matchesAnyReference(allowedValues, candidates) {
  const allowed = parseStringList(allowedValues).map(normalizeToken).filter(Boolean);
  if (!allowed.length) return true;
  const normalizedCandidates = candidates.map(normalizeToken).filter(Boolean);
  if (!normalizedCandidates.length) return true;
  const allowedNumericOnly = allowed.every((item) => /^\d+$/.test(item));
  const candidateHasNumeric = normalizedCandidates.some((item) => /^\d+$/.test(item));
  if (allowedNumericOnly && !candidateHasNumeric) return true;
  const candidateSet = new Set(normalizedCandidates);
  return allowed.some((item) => candidateSet.has(item));
}

function holidayMatchesEmployee(rule, employee) {
  if (!rule || !employee) return false;
  return (
    matchesAnyReference(rule.departments, [employee.departmentId, employee.department]) &&
    matchesAnyReference(rule.locations, [employee.locationId, employee.location]) &&
    matchesAnyReference(rule.states, [employee.state])
  );
}

function isHolidayDate(dateText, employee, attendanceContext) {
  if (!dateText) return false;
  return Boolean(attendanceContext?.holidayRules?.some((rule) => rule.date === dateText && holidayMatchesEmployee(rule, employee)));
}

function weekNumberInMonth(dateText) {
  const day = Number.parseInt(String(dateText || "").slice(8, 10), 10);
  return Number.isInteger(day) ? Math.ceil(day / 7) : 0;
}

function isWeeklyOffDateByRule(dateText, ruleText) {
  if (!dateText) return false;
  const date = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(date.getTime())) return false;
  const day = date.getDay();
  const rule = normalizeToken(ruleText || "Sunday Only").replace(/&/g, " ");
  if (!rule || rule.includes("no fixed") || rule.includes("no_fixed") || rule.includes("rotational")) return false;
  if (rule.includes("sat_sun") || (rule.includes("saturday") && rule.includes("sunday"))) return day === 0 || day === 6;
  if (rule.includes("fri_sat") || (rule.includes("friday") && rule.includes("saturday"))) return day === 5 || day === 6;
  if (rule.includes("alt_sat") || rule.includes("alternate_saturday") || (rule.includes("alternate") && rule.includes("saturday"))) {
    return day === 0 || (day === 6 && [2, 4].includes(weekNumberInMonth(dateText)));
  }
  if (rule.includes("sun_only") || rule.includes("sunday")) return day === 0;
  return false;
}

function resolveWeeklyOffRuleReference(value, attendanceContext) {
  const text = firstText(value);
  if (!text) return null;
  return attendanceContext?.weeklyOffRuleMap?.get(normalizeToken(text))
    || attendanceContext?.weeklyOffRuleMap?.get(text)
    || text;
}

function resolveWeeklyOffRule(employee, shift, attendanceContext) {
  const template = employee?.leaveTemplate
    ? attendanceContext?.leaveTemplatesByKey?.get(normalizeToken(employee.leaveTemplate))
    : null;
  const rawRule = firstText(
    shift?.weeklyOffRule,
    employee?.weeklyOffRule,
    template?.weeklyOffRule,
    attendanceContext?.settings?.weeklyOffRule,
    "Sunday Only"
  );
  return resolveWeeklyOffRuleReference(rawRule, attendanceContext) || "Sunday Only";
}

function resolveAttendanceThresholds(shift, attendanceContext) {
  const shiftMinutes = minutesBetween(shift?.startTime || DEFAULT_SHIFT_START_TIME, shift?.endTime || DEFAULT_SHIFT_END_TIME) ?? DEFAULT_SHIFT_MINUTES;
  const fullDayMinutes = firstValue(attendanceContext?.settings?.fullDayMinutes, shift?.fullDayMinutes, DEFAULT_FULL_DAY_MINUTES);
  const halfDayMinutes = firstValue(attendanceContext?.settings?.halfDayMinutes, shift?.halfDayMinutes, DEFAULT_HALF_DAY_MINUTES);
  return {
    shiftMinutes,
    fullDayMinutes: Number(fullDayMinutes) || DEFAULT_FULL_DAY_MINUTES,
    halfDayMinutes: Number(halfDayMinutes) || DEFAULT_HALF_DAY_MINUTES
  };
}

function explicitMinutes(...values) {
  for (const value of values) {
    const minutes = parseDurationToMinutes(value);
    if (minutes !== null) return minutes;
  }
  return null;
}

function explicitOverrideMinutes(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === "" || value === "-") continue;
    const minutes = parseDurationToMinutes(value);
    if (minutes !== null) return minutes;
  }
  return null;
}

function calculateActivityStatus(rawStatus, {
  checkInTime,
  checkOutTime
} = {}) {
  const status = normalizeToken(rawStatus);
  if (checkInTime && checkOutTime) return "checked_out";
  if (checkInTime && !checkOutTime) return "checked_in";
  if (!checkInTime && checkOutTime) return "checked_out";
  if (["checked_in", "checked_out"].includes(status)) return status;
  return null;
}

function statusFromWorkedMinutes(workMinutes, fullDayMinutes, halfDayMinutes, { nonWorkingDay = false } = {}) {
  const minutes = Number(workMinutes) || 0;
  if (nonWorkingDay) {
    if (minutes >= halfDayMinutes) return "present";
    if (minutes > 0) return "half_day";
    return "absent";
  }
  if (minutes >= fullDayMinutes) return "present";
  if (minutes >= halfDayMinutes) return "half_day";
  return "absent";
}

export function calculateFinalAttendanceStatus(record = {}, currentDate = currentIndiaDate(), rules = {}) {
  const payload = record.payload || {};
  const attendanceDate = normalizeDateText(firstValue(
    record.attendanceDate,
    record.attendance_date,
    payload.attendance_date,
    record.checkDate,
    record.check_date,
    payload.check_date,
    record.operation_date,
    payload.date
  ));
  const rawStatus = normalizeToken(firstValue(record.rawStatus, record.attendance_status, record.status, payload.status));
  const checkInTime = firstText(record.checkInTime, record.check_in_time, record.in_time, payload.check_in_time, payload.in_time);
  const checkOutTime = firstText(record.checkOutTime, record.check_out_time, record.out_time, payload.check_out_time, payload.out_time);
  const workMinutes = Number.isFinite(Number(record.workMinutes))
    ? Number(record.workMinutes)
    : (explicitMinutes(record.work_hours, payload.work_hours, payload.total_hours) || 0);
  const fullDayMinutes = Number(firstValue(record.fullDayMinutes, rules.fullDayMinutes, DEFAULT_FULL_DAY_MINUTES)) || DEFAULT_FULL_DAY_MINUTES;
  const halfDayMinutes = Number(firstValue(record.halfDayMinutes, rules.halfDayMinutes, DEFAULT_HALF_DAY_MINUTES)) || DEFAULT_HALF_DAY_MINUTES;
  const explicitFinalStatus = new Set(["holiday", "weekly_off", "week_off", "leave", "lop"]);
  const normalizedExplicitStatus = rawStatus === "week_off" ? "weekly_off" : rawStatus;
  const leaveStatus = normalizeToken(record.leaveStatus || rules.leaveStatus);
  const isHoliday = Boolean(record.isHoliday ?? rules.isHoliday);
  const isWeekOff = Boolean(record.isWeekOff ?? rules.isWeekOff);
  const hasSinglePunch = Boolean((checkInTime && !checkOutTime) || (!checkInTime && checkOutTime));
  const nonWorkingStatus = isHoliday || normalizedExplicitStatus === "holiday"
    ? "holiday"
    : (isWeekOff || normalizedExplicitStatus === "weekly_off" ? "weekly_off" : "");
  const hasWorkedTime = workMinutes > 0 && Boolean(checkInTime || checkOutTime);

  if (!attendanceDate || attendanceDate >= currentDate) {
    if (leaveStatus === "leave" || normalizedExplicitStatus === "leave") return "leave";
    if (leaveStatus === "lop" || normalizedExplicitStatus === "lop") return "lop";
    if (nonWorkingStatus && !hasWorkedTime) return nonWorkingStatus;
    if (nonWorkingStatus && hasWorkedTime) return statusFromWorkedMinutes(workMinutes, fullDayMinutes, halfDayMinutes, { nonWorkingDay: true });
    return normalizedExplicitStatus && !["checked_in", "checked_out"].includes(normalizedExplicitStatus)
      ? normalizedExplicitStatus
      : statusFromWorkedMinutes(workMinutes, fullDayMinutes, halfDayMinutes);
  }

  if (leaveStatus === "leave" || normalizedExplicitStatus === "leave") return "leave";
  if (leaveStatus === "lop" || normalizedExplicitStatus === "lop") return "lop";
  if (hasSinglePunch) return "missed_punch";
  if (nonWorkingStatus && !hasWorkedTime) return nonWorkingStatus;
  if (nonWorkingStatus && hasWorkedTime) return statusFromWorkedMinutes(workMinutes, fullDayMinutes, halfDayMinutes, { nonWorkingDay: true });
  if (explicitFinalStatus.has(normalizedExplicitStatus)) return normalizedExplicitStatus;
  return statusFromWorkedMinutes(workMinutes, fullDayMinutes, halfDayMinutes);
}

function deriveAttendanceStatus(rawStatus, {
  workMinutes,
  attendanceDate,
  checkInTime,
  checkOutTime,
  employee,
  shift,
  attendanceContext,
  fullDayMinutes,
  halfDayMinutes
} = {}) {
  const status = normalizeToken(rawStatus) || "present";
  const leaveStatus = lookupDateStatus(attendanceContext?.leaveStatusMap, attendanceDate, employee);
  const wfhStatus = lookupDateStatus(attendanceContext?.wfhStatusMap, attendanceDate, employee);
  const weeklyOffRule = resolveWeeklyOffRule(employee, shift, attendanceContext);
  const finalStatus = calculateFinalAttendanceStatus(
    {
      attendanceDate,
      rawStatus: status,
      checkInTime,
      checkOutTime,
      workMinutes: workMinutes ?? 0,
      leaveStatus,
      isHoliday: isHolidayDate(attendanceDate, employee, attendanceContext),
      isWeekOff: isWeeklyOffDateByRule(attendanceDate, weeklyOffRule),
      fullDayMinutes,
      halfDayMinutes
    },
    currentIndiaDate(),
    { fullDayMinutes, halfDayMinutes }
  );

  if (attendanceDate === currentIndiaDate()) {
    const activityStatus = calculateActivityStatus(status, {
      attendanceDate,
      currentDate: currentIndiaDate(),
      checkInTime,
      checkOutTime
    });
    if (activityStatus) return activityStatus;
  }
  if (wfhStatus && !["holiday", "weekly_off", "leave", "lop", "missed_punch"].includes(finalStatus)) return wfhStatus;
  return finalStatus;
}

function buildAttendanceMetrics(row, employee, shift, attendanceContext = {}) {
  const payload = row.payload || {};
  const dateText = recordDate(row, payload);
  const checkInTime = firstText(
    payload.check_in_time,
    payload.in_time,
    payload.action_type === "check_in" ? payload.check_time : null,
    row.check_in_time
  );
  const checkOutTime = firstText(
    payload.check_out_time,
    payload.out_time,
    payload.action_type === "check_out" ? payload.check_time : null,
    row.check_out_time
  );
  const computedWorkMinutes = minutesBetween(checkInTime, checkOutTime);
  const storedWorkMinutes = explicitMinutes(payload.work_minutes, payload.work_hours, payload.total_hours, row.work_hours);
  const workMinutes = computedWorkMinutes ?? storedWorkMinutes;
  const shiftStartTime = firstText(payload.shift_start_time, shift?.startTime, DEFAULT_SHIFT_START_TIME);
  const shiftEndTime = firstText(payload.shift_end_time, shift?.endTime, DEFAULT_SHIFT_END_TIME);
  const thresholds = resolveAttendanceThresholds({ ...shift, startTime: shiftStartTime, endTime: shiftEndTime }, attendanceContext);
  const shiftMinutes = thresholds.shiftMinutes;
  const computedOtMinutes = Math.max((workMinutes ?? 0) - shiftMinutes, 0);
  const explicitOtMinutes = explicitOverrideMinutes(payload.ot_minutes, payload.ot_hours);
  const storedOtMinutes = computedWorkMinutes === null ? explicitOverrideMinutes(row.ot_hours) : null;
  const otMinutes = explicitOtMinutes && explicitOtMinutes > 0
    ? explicitOtMinutes
    : (storedOtMinutes && storedOtMinutes > 0 ? storedOtMinutes : computedOtMinutes);
  const lateByMinutes = explicitOverrideMinutes(payload.late_by_minutes, payload.late_by)
    ?? (() => {
      const start = parseTimeToMinutes(shiftStartTime);
      const checkIn = parseTimeToMinutes(checkInTime);
      return start !== null && checkIn !== null && checkIn > start ? checkIn - start : 0;
    })();
  const earlyExitMinutes = explicitOverrideMinutes(payload.early_exit_minutes, payload.early_exit)
    ?? (() => {
      const end = parseTimeToMinutes(shiftEndTime);
      const checkOut = parseTimeToMinutes(checkOutTime);
      return end !== null && checkOut !== null && checkOut < end ? end - checkOut : 0;
    })();
  const locationName = shortLocation(firstText(
    row.location_name,
    payload.location_name,
    payload.location_address,
    payload.check_in_location_address,
    payload.check_out_location_address,
    payload.location_placeholder,
    payload.location,
    payload.check_in_location,
    payload.check_out_location
  ));

  const rawStatus = firstText(row.attendance_status, row.status, payload.status) || "present";
  const currentDate = currentIndiaDate();
  const contextualStatus = deriveAttendanceStatus(rawStatus, {
      workMinutes: workMinutes ?? 0,
      attendanceDate: dateText,
      checkInTime,
      checkOutTime,
      employee,
      shift,
      attendanceContext,
      fullDayMinutes: thresholds.fullDayMinutes,
      halfDayMinutes: thresholds.halfDayMinutes
    });
  const leaveStatus = lookupDateStatus(attendanceContext?.leaveStatusMap, dateText, employee);
  const weeklyOffRule = resolveWeeklyOffRule(employee, shift, attendanceContext);
  const finalAttendanceStatus = calculateFinalAttendanceStatus(
    {
      attendanceDate: dateText,
      rawStatus,
      checkInTime,
      checkOutTime,
      workMinutes: workMinutes ?? 0,
      leaveStatus,
      isHoliday: isHolidayDate(dateText, employee, attendanceContext),
      isWeekOff: isWeeklyOffDateByRule(dateText, weeklyOffRule),
      fullDayMinutes: thresholds.fullDayMinutes,
      halfDayMinutes: thresholds.halfDayMinutes
    },
    currentDate,
    {
      fullDayMinutes: thresholds.fullDayMinutes,
      halfDayMinutes: thresholds.halfDayMinutes
    }
  );
  const activityStatus = calculateActivityStatus(rawStatus, {
    attendanceDate: dateText,
    currentDate,
    checkInTime,
    checkOutTime
  });
  const displayStatus = dateText === currentDate && activityStatus ? activityStatus : finalAttendanceStatus;

  return {
    attendanceDate: dateText,
    checkDate: firstText(payload.check_date, dateText),
    checkInTime,
    checkOutTime,
    inTime: firstText(payload.in_time, checkInTime),
    outTime: firstText(payload.out_time, checkOutTime),
    workMinutes: workMinutes ?? 0,
    otMinutes: otMinutes ?? 0,
    lateByMinutes: lateByMinutes ?? 0,
    earlyExitMinutes: earlyExitMinutes ?? 0,
    shiftStartTime,
    shiftEndTime,
    shiftMinutes,
    fullDayMinutes: thresholds.fullDayMinutes,
    halfDayMinutes: thresholds.halfDayMinutes,
    locationName,
    latitude: firstNumber(row.latitude, payload.latitude, payload.check_in_latitude, payload.check_out_latitude),
    longitude: firstNumber(row.longitude, payload.longitude, payload.check_in_longitude, payload.check_out_longitude),
    status: displayStatus || contextualStatus,
    activityStatus,
    finalAttendanceStatus,
    weeklyOffRule,
    department: firstText(payload.department_name, employee?.department, payload.department),
    departmentId: nullableInteger(firstValue(row.department_id, payload.department_id, employee?.departmentId)),
    shiftId: nullableInteger(firstValue(row.shift_id, payload.shift_id, shift?.id)),
    shiftLabel: firstText(payload.shift_name, shift?.label, payload.shift)
  };
}

export function buildAttendanceColumnPatch(payload = {}, status = "present", row = {}, attendanceContext = {}) {
  const metricsPayload = { status, ...payload };
  const metricsRow = { ...row, status: firstText(row.status, status), payload: metricsPayload };
  const metrics = buildAttendanceMetrics(
    metricsRow,
    {
      id: nullableInteger(firstValue(row.employee_id, metricsPayload.employee_id)),
      code: firstText(row.employee_code, metricsPayload.employee_code),
      name: firstText(row.employee_name, metricsPayload.employee_name),
      department: firstText(metricsPayload.department_name, metricsPayload.department),
      departmentId: nullableInteger(firstValue(metricsPayload.department_id, metricsPayload.department))
    },
    {
      id: nullableInteger(firstValue(metricsPayload.shift_id)),
      label: firstText(metricsPayload.shift_name, metricsPayload.shift),
      startTime: null,
      endTime: null
    },
    attendanceContext
  );
  return {
    department_id: metrics.departmentId,
    shift_id: metrics.shiftId,
    attendance_date: metrics.attendanceDate,
    check_in_time: metrics.checkInTime,
    check_out_time: metrics.checkOutTime,
    work_hours: metrics.workMinutes ? formatDuration(metrics.workMinutes) : null,
    ot_hours: formatDuration(metrics.otMinutes),
    late_by_minutes: metrics.lateByMinutes || 0,
    early_exit_minutes: metrics.earlyExitMinutes || 0,
    location_name: metrics.locationName,
    latitude: metrics.latitude,
    longitude: metrics.longitude,
    attendance_status: metrics.status,
    activity_status: metrics.activityStatus,
    final_attendance_status: metrics.finalAttendanceStatus
  };
}

export async function syncAttendanceRecordColumns(recordId, entityId, payload = {}, status = "present", row = {}) {
  if (!recordId || !entityId) return;
  const attendanceContext = await loadAttendanceRuleContext(entityId);
  const patch = buildAttendanceColumnPatch(payload, status, row, attendanceContext);
  await pool.query(
    `
      UPDATE payroll_attendance_records
      SET department_id = $1,
          shift_id = $2,
          attendance_date = $3,
          check_in_time = $4,
          check_out_time = $5,
          work_hours = $6,
          ot_hours = $7,
          late_by_minutes = $8,
          early_exit_minutes = $9,
          location_name = $10,
          latitude = $11,
          longitude = $12,
          attendance_status = $13,
          activity_status = $14,
          final_attendance_status = $15,
          status = $13,
          updated_at = NOW()
      WHERE id = $16
        AND entity_id = $17
    `,
    [
      patch.department_id,
      patch.shift_id,
      patch.attendance_date,
      patch.check_in_time,
      patch.check_out_time,
      patch.work_hours,
      patch.ot_hours,
      patch.late_by_minutes,
      patch.early_exit_minutes,
      patch.location_name,
      patch.latitude,
      patch.longitude,
      patch.attendance_status,
      patch.activity_status,
      patch.final_attendance_status,
      recordId,
      entityId
    ]
  );
}

export async function enrichAttendanceRows(entityId, rows) {
  if (!rows.length) return rows;
  const departmentMap = await loadDepartmentMap(entityId);
  const [employeeMaps, shiftContext, attendanceContext] = await Promise.all([
    loadEmployeeMaps(entityId, departmentMap),
    loadShiftContext(entityId),
    loadAttendanceRuleContext(entityId)
  ]);

  const statusUpdates = [];
  const enrichedRows = rows.map((row) => {
    const payload = row.payload || {};
    const employee = findEmployee(row, payload, employeeMaps);
    const dateText = recordDate(row, payload);
    const shift = findShift(payload, employee, dateText, shiftContext);
    const metrics = buildAttendanceMetrics(row, employee, shift, attendanceContext);
    const enrichedPayload = {
      ...payload,
      employee_id: employee?.id || row.employee_id || payload.employee_id || null,
      employee_code: employee?.code || row.employee_code || payload.employee_code || null,
      employee_name: employee?.name || row.employee_name || payload.employee_name || null,
      department: metrics.department || payload.department || null,
      department_id: metrics.departmentId,
      shift: metrics.shiftLabel || null,
      shift_id: metrics.shiftId,
      weekly_off_rule: metrics.weeklyOffRule || null,
      attendance_date: metrics.attendanceDate,
      check_date: metrics.checkDate,
      check_in_time: metrics.checkInTime,
      check_out_time: metrics.checkOutTime,
      in_time: metrics.inTime,
      out_time: metrics.outTime,
      work_hours: formatDuration(metrics.workMinutes),
      ot_hours: formatDuration(metrics.otMinutes),
      late_by: metrics.lateByMinutes ? formatDuration(metrics.lateByMinutes) : "-",
      early_exit: metrics.earlyExitMinutes ? formatDuration(metrics.earlyExitMinutes) : "-",
      late_by_minutes: metrics.lateByMinutes,
      early_exit_minutes: metrics.earlyExitMinutes,
      shift_start_time: metrics.shiftStartTime,
      shift_end_time: metrics.shiftEndTime,
      shift_minutes: metrics.shiftMinutes,
      full_day_minutes: metrics.fullDayMinutes,
      half_day_minutes: metrics.halfDayMinutes,
      location_name: metrics.locationName || null,
      latitude: metrics.latitude,
      longitude: metrics.longitude,
      activity_status: metrics.activityStatus,
      final_attendance_status: metrics.finalAttendanceStatus,
      final_status: metrics.status,
      status: metrics.status
    };

    if (Number(row.id || 0) > 0) {
      const currentStatus = normalizeToken(row.status);
      const currentAttendanceStatus = normalizeToken(row.attendance_status);
      const currentActivityStatus = normalizeToken(row.activity_status);
      const currentFinalAttendanceStatus = normalizeToken(row.final_attendance_status);
      const currentPayloadStatus = normalizeToken(payload.status);
      const currentPayloadFinalStatus = normalizeToken(payload.final_status);
      const nextStatus = normalizeToken(metrics.status);
      const nextActivityStatus = normalizeToken(metrics.activityStatus);
      const nextFinalAttendanceStatus = normalizeToken(metrics.finalAttendanceStatus);

      if (
        currentStatus !== nextStatus ||
        currentAttendanceStatus !== nextStatus ||
        currentActivityStatus !== nextActivityStatus ||
        currentFinalAttendanceStatus !== nextFinalAttendanceStatus ||
        currentPayloadStatus !== nextStatus ||
        currentPayloadFinalStatus !== nextStatus
      ) {
        statusUpdates.push({
          id: row.id,
          status: metrics.status,
          activityStatus: metrics.activityStatus,
          finalAttendanceStatus: metrics.finalAttendanceStatus,
          payload: enrichedPayload
        });
      }
    }

    return {
      ...row,
      employee_id: enrichedPayload.employee_id,
      employee_code: enrichedPayload.employee_code,
      employee_name: enrichedPayload.employee_name,
      attendance_date: metrics.attendanceDate,
      check_date: metrics.checkDate,
      check_in_time: metrics.checkInTime,
      check_out_time: metrics.checkOutTime,
      in_time: metrics.inTime,
      out_time: metrics.outTime,
      work_hours: enrichedPayload.work_hours,
      ot_hours: enrichedPayload.ot_hours,
      late_by: enrichedPayload.late_by,
      early_exit: enrichedPayload.early_exit,
      department: enrichedPayload.department,
      shift: enrichedPayload.shift,
      location_name: enrichedPayload.location_name,
      attendance_status: metrics.status,
      activity_status: metrics.activityStatus,
      final_attendance_status: metrics.finalAttendanceStatus,
      final_status: metrics.status,
      status: metrics.status,
      payload: enrichedPayload
    };
  });

  if (statusUpdates.length) {
    await Promise.all(statusUpdates.map((update) => pool.query(
      `
        UPDATE payroll_attendance_records
        SET status = $1,
            attendance_status = $1,
            activity_status = $2,
            final_attendance_status = $3,
            payload = $4::jsonb,
            updated_at = NOW()
        WHERE id = $5
          AND entity_id = $6
          AND deleted_at IS NULL
      `,
      [
        update.status,
        update.activityStatus,
        update.finalAttendanceStatus,
        JSON.stringify(update.payload),
        update.id,
        entityId
      ]
    )));
  }

  return enrichedRows;
}

export async function findDuplicateAttendanceRecord(entityId, payload = {}, { excludeRecordId = null, row = {} } = {}) {
  const attendanceDate = normalizeDateText(firstValue(
    payload.attendance_date,
    payload.check_date,
    payload.date,
    payload.operation_date,
    row.attendance_date,
    row.operation_date
  ));
  if (!entityId || !attendanceDate) return null;

  const params = [entityId, attendanceDate];
  const where = [
    "entity_id = $1",
    "deleted_at IS NULL",
    `${attendanceDateExpression()} = $2`
  ];
  const identityClauses = attendanceIdentityClauses(params, operationPayloadSource(payload, row));
  if (!identityClauses.length) return null;
  where.push(`(${identityClauses.join(" OR ")})`);

  if (excludeRecordId) {
    params.push(excludeRecordId);
    where.push(`id <> $${params.length}`);
  }

  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_attendance_records
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `,
    params
  );
  return rows[0] || null;
}

export function duplicateAttendanceMessage(payload = {}, row = {}) {
  const employeeName = firstText(payload.employee_name, row.employee_name, payload.display_name) || "this employee";
  const attendanceDate = normalizeDateText(firstValue(payload.attendance_date, payload.check_date, payload.date, payload.operation_date, row.attendance_date, row.operation_date)) || "this date";
  return `Attendance already exists for ${employeeName} on ${attendanceDate}. Please edit the existing row instead of creating a duplicate.`;
}

function attendanceRowScore(row) {
  const payload = row.payload || {};
  const status = statusToken(row);
  const source = normalizeToken(payload.source);
  const workMinutes = parseDurationToMinutes(payload.work_hours || row.work_hours) || 0;
  let score = workMinutes;
  if (["leave", "lop"].includes(status)) score += 1000;
  if (status === "wfh") score += 900;
  if (["holiday", "weekly_off"].includes(status)) score += 800;
  if (status === "missed_punch") score += 700;
  if (payload.out_time || payload.check_out_time || row.check_out_time) score += 300;
  if (payload.in_time || payload.check_in_time || row.check_in_time) score += 150;
  if (["present", "checked_out", "late", "wfh"].includes(status)) score += 100;
  if (status === "half_day") score += 40;
  if (status === "absent") score += 10;
  if (source === "auto_absent") score -= 500;
  return score;
}

function rowUpdatedAtTime(row) {
  const date = row.updated_at instanceof Date ? row.updated_at : new Date(String(row.updated_at || ""));
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function dedupeKey(row) {
  const payload = row.payload || {};
  const dateText = recordDate(row, payload);
  const keys = recordEmployeeKeys(row, payload);
  const employeeKey = keys.code ? `code:${normalizeToken(keys.code)}` : keys.id ? `id:${keys.id}` : keys.name ? `name:${normalizeToken(keys.name)}` : null;
  return dateText && employeeKey ? `${dateText}|${employeeKey}` : null;
}

function pickAttendanceRowToKeep(rows) {
  return rows.reduce((best, row) => {
    if (!best) return row;
    const score = attendanceRowScore(row);
    const bestScore = attendanceRowScore(best);
    if (score !== bestScore) return score > bestScore ? row : best;
    const updated = rowUpdatedAtTime(row);
    const bestUpdated = rowUpdatedAtTime(best);
    if (updated !== bestUpdated) return updated > bestUpdated ? row : best;
    return Number(row.id || 0) > Number(best.id || 0) ? row : best;
  }, null);
}

export async function dedupeAttendanceRows(entityId, { date, month, updatedBy = null } = {}) {
  if (!entityId) return { deletedCount: 0 };
  const params = [entityId];
  const where = ["entity_id = $1", "deleted_at IS NULL"];
  if (date) {
    params.push(date);
    where.push(`${attendanceDateExpression()} = $${params.length}`);
  } else if (month) {
    params.push(month);
    where.push(`left(${attendanceDateExpression()}, 7) = $${params.length}`);
  }

  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_attendance_records
      WHERE ${where.join(" AND ")}
    `,
    params
  );

  const groups = new Map();
  for (const row of rows) {
    const key = dedupeKey(row);
    if (!key) continue;
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }

  const duplicateIds = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const keep = pickAttendanceRowToKeep(group);
    for (const row of group) {
      if (row.id !== keep?.id) duplicateIds.push(row.id);
    }
  }

  if (!duplicateIds.length) return { deletedCount: 0 };
  await pool.query(
    `
      UPDATE payroll_attendance_records
      SET deleted_at = NOW(),
          updated_by = $3,
          updated_at = NOW()
      WHERE entity_id = $1
        AND id = ANY($2::int[])
    `,
    [entityId, duplicateIds, updatedBy]
  );
  return { deletedCount: duplicateIds.length };
}

function employeeIsActive(row) {
  const payload = row.payload || {};
  return row.is_active !== false && !["inactive", "terminated", "resigned", "deleted"].includes(normalizeToken(payload.employee_status));
}

function absentPayloadForEmployee(row, attendanceDate) {
  const payload = row.payload || {};
  const employeeCode = firstText(payload.employee_code, row.record_code)?.toUpperCase() || null;
  const employeeName = firstText(payload.display_name, payload.employee_name, row.display_name) || employeeCode || "Employee";
  return {
    source: "auto_absent",
    employee_id: row.id,
    employee_code: employeeCode,
    employee_name: employeeName,
    department: firstText(payload.department_name, payload.department),
    designation: firstText(payload.designation_name, payload.designation),
    attendance_date: attendanceDate,
    check_date: attendanceDate,
    payroll_month: attendanceDate.slice(0, 7),
    status: "absent",
    remarks: "Auto-marked absent after day completion."
  };
}

export async function ensureCompletedAbsentRows(entityId, { date, month, updatedBy = null } = {}) {
  if (!entityId) return { insertedCount: 0, date: null };
  const targetDate = normalizeDateText(date) || previousIndiaDate();
  if (!targetDate || !isCompletedAttendanceDate(targetDate)) return { insertedCount: 0, date: targetDate };
  if (month && targetDate.slice(0, 7) !== String(month)) return { insertedCount: 0, date: targetDate };

  const { rows: employeeRows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  let insertedCount = 0;
  for (const employeeRow of employeeRows.filter(employeeIsActive)) {
    const payload = absentPayloadForEmployee(employeeRow, targetDate);
    const duplicate = await findDuplicateAttendanceRecord(entityId, payload);
    if (duplicate) continue;

    const operationKey = `AUTO-ABSENT-${payload.employee_code || employeeRow.id}-${targetDate}`;
    const { rows } = await pool.query(
      `
        INSERT INTO payroll_attendance_records (
          entity_id, employee_id, employee_code, employee_name, operation_key, payroll_month,
          operation_date, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'absent', $8::jsonb, $9, $10)
        RETURNING *
      `,
      [
        entityId,
        employeeRow.id,
        payload.employee_code,
        payload.employee_name,
        operationKey,
        targetDate.slice(0, 7),
        targetDate,
        JSON.stringify(payload),
        updatedBy,
        updatedBy
      ]
    );
    if (rows[0]) {
      await syncAttendanceRecordColumns(rows[0].id, entityId, payload, "absent", rows[0]);
      insertedCount += 1;
    }
  }

  return { insertedCount, date: targetDate };
}

export async function ensureCompletedMissedPunchRows(entityId, { date, month, updatedBy = null } = {}) {
  if (!entityId) return { updatedCount: 0, date: null };
  const targetDate = normalizeDateText(date) || previousIndiaDate();
  if (!targetDate || !isCompletedAttendanceDate(targetDate)) return { updatedCount: 0, date: targetDate };
  if (month && targetDate.slice(0, 7) !== String(month)) return { updatedCount: 0, date: targetDate };

  const dateExpression = attendanceDateExpression();
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_attendance_records
      WHERE entity_id = $1
        AND deleted_at IS NULL
        AND ${dateExpression} = $2
        AND COALESCE(NULLIF(check_in_time, ''), NULLIF(payload->>'check_in_time', ''), NULLIF(payload->>'in_time', '')) IS NOT NULL
        AND COALESCE(NULLIF(check_out_time, ''), NULLIF(payload->>'check_out_time', ''), NULLIF(payload->>'out_time', '')) IS NULL
        AND status NOT IN ('missed_punch', 'leave', 'lop', 'holiday', 'weekly_off', 'wfh', 'absent', 'cancelled')
    `,
    [entityId, targetDate]
  );

  let updatedCount = 0;
  for (const row of rows) {
    const payload = {
      ...(row.payload || {}),
      status: "missed_punch",
      activity_status: calculateActivityStatus(row.status, {
        checkInTime: firstText(row.check_in_time, row.payload?.check_in_time, row.payload?.in_time),
        checkOutTime: firstText(row.check_out_time, row.payload?.check_out_time, row.payload?.out_time)
      }),
      final_attendance_status: "missed_punch",
      final_status: "missed_punch",
      remarks: firstText(row.payload?.remarks, "Auto-marked missed punch after day completion.")
    };
    await pool.query(
      `
        UPDATE payroll_attendance_records
        SET status = 'missed_punch',
            attendance_status = 'missed_punch',
            activity_status = $1,
            final_attendance_status = 'missed_punch',
            payload = $2::jsonb,
            updated_by = $3,
            updated_at = NOW()
        WHERE id = $4
          AND entity_id = $5
      `,
      [payload.activity_status, JSON.stringify(payload), updatedBy, row.id, entityId]
    );
    updatedCount += 1;
  }

  return { updatedCount, date: targetDate };
}

function statusToken(row) {
  return normalizeToken(row.final_status || row.payload?.final_status || row.status || row.payload?.status || row.payload?.current_status);
}

function isPresentLike(row) {
  const status = statusToken(row);
  return ["present", "checked_in", "checked_out", "late", "wfh", "half_day"].includes(status);
}

export async function buildAttendanceSummary(entityId, rows, { date } = {}) {
  const summaryDate = date || currentIndiaDate();
  const summaryRows = date ? rows.filter((row) => {
    const payload = row.payload || {};
    const dateText = normalizeDateText(firstValue(row.attendance_date, payload.attendance_date, row.check_date, payload.check_date, row.operation_date));
    return dateText === summaryDate;
  }) : rows;

  const { rows: employeeRows } = await pool.query(
    `
      SELECT COUNT(*)::integer AS count
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
        AND is_active = TRUE
    `,
    [entityId]
  );
  const activeEmployees = Number(employeeRows[0]?.count || 0);
  const present = summaryRows.filter(isPresentLike).length;
  const absent = summaryRows.filter((row) => statusToken(row) === "absent").length;
  const leave = summaryRows.filter((row) => ["leave", "lop"].includes(statusToken(row))).length;
  const checkedIn = summaryRows.filter((row) => statusToken(row) === "checked_in").length;
  const checkedOut = summaryRows.filter((row) => statusToken(row) === "checked_out").length;
  const lateArrivals = summaryRows.filter((row) => Number(row.payload?.late_by_minutes || 0) > 0 || statusToken(row) === "late" || row.payload?.late_flag === true).length;
  const earlyExit = summaryRows.filter((row) => Number(row.payload?.early_exit_minutes || 0) > 0 || row.payload?.early_exit_flag === true).length;
  const totalWorkMinutes = summaryRows.reduce((total, row) => total + (parseDurationToMinutes(row.payload?.work_hours || row.work_hours) || 0), 0);
  const totalOtMinutes = summaryRows.reduce((total, row) => total + (parseDurationToMinutes(row.payload?.ot_hours || row.ot_hours) || 0), 0);
  const denominator = summaryRows.length || activeEmployees;
  const attendancePercentage = denominator ? Math.round((present / denominator) * 100) : 0;

  return {
    date: summaryDate,
    present_today: present,
    absent_today: absent,
    on_leave: leave,
    checked_in: checkedIn,
    checked_out: checkedOut,
    late_arrivals: lateArrivals,
    early_exit: earlyExit,
    total_work_minutes: totalWorkMinutes,
    total_work_hours: formatDuration(totalWorkMinutes),
    total_ot_minutes: totalOtMinutes,
    total_ot_hours: formatDuration(totalOtMinutes),
    active_employees: activeEmployees,
    attendance_percentage: attendancePercentage
  };
}
