import { Router } from "express";

import { pool } from "../config/db.js";
import { calculatePayrollAttendanceSummary } from "../services/payrollAttendanceSummaryService.js";

const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseUserId(req) {
  return parsePositiveInteger(req.header("x-payroll-user-id"));
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function normalizeDecimal(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return fallback;
  const parsed = Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(`SELECT 1 FROM companies WHERE id = $1 LIMIT 1`, [entityId]);
  return rowCount > 0;
}

function serializeBatch(row, lines = []) {
  if (!row) return null;
  return {
    ...row,
    payload: row.payload || {},
    lines,
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

function serializeLine(row) {
  if (!row) return null;
  return {
    ...row,
    pay_days: Number(row.pay_days || 0),
    lop_days: Number(row.lop_days || 0),
    earnings_placeholder: Number(row.earnings_placeholder || 0),
    deductions_placeholder: Number(row.deductions_placeholder || 0),
    reimbursements: Number(row.reimbursements || 0),
    loan_advance_recovery_placeholder: Number(row.loan_advance_recovery_placeholder || 0),
    draft_net_payable_placeholder: Number(row.draft_net_payable_placeholder || 0),
    payload: row.payload || {},
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

async function loadBatchWithLines(entityId, batchId) {
  const batchResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_advice_batches
      WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
      LIMIT 1
    `,
    [batchId, entityId]
  );
  if (!batchResult.rows[0]) return null;

  const lineResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_advice_lines
      WHERE batch_id = $1 AND entity_id = $2
      ORDER BY employee_name ASC, id ASC
    `,
    [batchId, entityId]
  );

  return serializeBatch(batchResult.rows[0], lineResult.rows.map(serializeLine));
}

async function loadEmployees(entityId, department) {
  const params = [entityId];
  const where = ["entity_id = $1", "master_type = 'employee'", "deleted_at IS NULL", "is_active = TRUE"];
  if (department) {
    params.push(department);
    where.push(`payload->>'department' = $${params.length}`);
  }

  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload
      FROM payroll_master_records
      WHERE ${where.join(" AND ")}
      ORDER BY display_name ASC, id ASC
    `,
    params
  );
  return rows;
}

function validateMonth(raw) {
  const payrollMonth = nullableString(raw);
  if (!payrollMonth) return { payrollMonth: null, error: "Payroll month is required." };
  if (!YYYY_MM_RE.test(payrollMonth)) return { payrollMonth, error: "Payroll month must be in YYYY-MM format." };
  return { payrollMonth, error: "" };
}

const PAYMENT_STATUS_VALUES = new Set(["pending", "processed", "failed", "hold"]);
const LOP_BASIS_VALUES = new Set(["calendar_days", "working_days"]);
const MISSED_PUNCH_TREATMENT_VALUES = new Set(["treat_as_lop", "hold", "present_until_approval"]);
const PROCESSING_SETTING_CODE = "DEFAULT";

class PayrollValidationError extends Error {
  constructor(message, errors = {}) {
    super(message);
    this.name = "PayrollValidationError";
    this.status = 422;
    this.errors = errors;
  }
}

function handlePayrollRouteError(error, res, next) {
  if (error instanceof PayrollValidationError) {
    res.status(error.status).json({ detail: { message: error.message, errors: error.errors || {} } });
    return;
  }
  if (error?.status === 422) {
    res.status(422).json({ detail: { message: error.message || "Payroll validation failed.", errors: error.errors || {} } });
    return;
  }
  next(error);
}

const MONTHLY_PROCESSING_WRITE_FIELDS = [
  "entity_id",
  "payroll_month",
  "employee_id",
  "employee_code",
  "employee_name",
  "department_id",
  "department_name",
  "designation_id",
  "designation_name",
  "salary_structure_id",
  "salary_structure_name",
  "employee_category",
  "calendar_days",
  "working_days",
  "present_days",
  "half_day_count",
  "leave_days",
  "paid_leave_days",
  "unpaid_leave_days",
  "lop_days",
  "holiday_days",
  "week_off_days",
  "absent_days",
  "missed_punch_days",
  "not_recorded_days",
  "payable_days",
  "ot_hours",
  "fixed_monthly_salary",
  "gross_salary",
  "basic",
  "basic_da",
  "hra",
  "medical_allowance",
  "travel_allowance",
  "conveyance",
  "special_allowance",
  "bonus_incentive",
  "ot_amount",
  "gross_earnings",
  "worked_days",
  "basic_da_earned",
  "basic_da_for_pf",
  "per_day_salary",
  "gross_earned",
  "lop_deduction",
  "pf_employee",
  "pf_employer",
  "employee_pf",
  "employer_pf",
  "esi_employee",
  "esi_employer",
  "professional_tax",
  "tds",
  "food_other_deduction",
  "advance_deduction",
  "loan_recovery",
  "other_deduction",
  "total_deductions",
  "payable_after_deduction",
  "total_earnings",
  "net_payable",
  "payment_status",
  "processing_status",
  "lop_calculation_basis",
  "remarks",
  "payload"
];

const MONTHLY_PROCESSING_NUMERIC_FIELDS = [
  "calendar_days",
  "working_days",
  "present_days",
  "half_day_count",
  "leave_days",
  "paid_leave_days",
  "unpaid_leave_days",
  "lop_days",
  "holiday_days",
  "week_off_days",
  "absent_days",
  "missed_punch_days",
  "not_recorded_days",
  "payable_days",
  "ot_hours",
  "fixed_monthly_salary",
  "gross_salary",
  "basic",
  "basic_da",
  "hra",
  "medical_allowance",
  "travel_allowance",
  "conveyance",
  "special_allowance",
  "bonus_incentive",
  "ot_amount",
  "gross_earnings",
  "worked_days",
  "basic_da_earned",
  "basic_da_for_pf",
  "per_day_salary",
  "gross_earned",
  "lop_deduction",
  "pf_employee",
  "pf_employer",
  "employee_pf",
  "employer_pf",
  "esi_employee",
  "esi_employer",
  "professional_tax",
  "tds",
  "food_other_deduction",
  "advance_deduction",
  "loan_recovery",
  "other_deduction",
  "total_deductions",
  "payable_after_deduction",
  "total_earnings",
  "net_payable"
];

function normalizeToken(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function roundMoney(value, precision = 2) {
  const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
  const factor = 10 ** precision;
  return Math.round(amount * factor) / factor;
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

function defaultWorkingDays(payrollMonth) {
  const [yearText, monthText] = payrollMonth.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  let days = 0;
  for (let day = 1; day <= lastDay; day += 1) {
    const date = new Date(Date.UTC(year, monthIndex, day));
    if (date.getUTCDay() !== 0) days += 1;
  }
  return days;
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

function weekNumberInMonth(dateText) {
  return Math.ceil(Number(String(dateText).slice(8, 10)) / 7);
}

function weeklyOffRuleText(payload = {}) {
  return nullableString(
    payload.weekly_off_rule ||
    payload.week_off_rule ||
    payload.weekly_off ||
    payload.week_off ||
    payload.weekly_off_rule_name ||
    payload.weekly_off_rule_code ||
    payload.weekly_off_code
  ) || "Sunday Only";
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
  return false;
}

function parseDateOnly(value) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).trim();
  if (!text) return "";
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? text.slice(0, 10) : parsed.toISOString().slice(0, 10);
}

function dateOverlapsMonth(fromDate, toDate, monthRange) {
  const start = parseDateOnly(fromDate);
  const end = parseDateOnly(toDate || fromDate);
  if (!start && !end) return false;
  return (start || end) <= monthRange.end && (end || start) >= monthRange.start;
}

function daysBetweenInclusive(fromDate, toDate) {
  const start = new Date(`${parseDateOnly(fromDate)}T00:00:00.000Z`);
  const end = new Date(`${parseDateOnly(toDate || fromDate)}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
}

function parseHours(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const text = String(value).trim();
  if (!text) return 0;
  const hhmm = text.match(/^(\d{1,3}):(\d{1,2})(?::\d{1,2})?$/);
  if (hhmm) {
    return Number(hhmm[1]) + Number(hhmm[2]) / 60;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeAttendanceStatus(value) {
  const status = normalizeToken(value);
  if (status === "week_off") return "weekly_off";
  if (["checked_in", "checked_out", "late", "wfh"].includes(status)) return "present";
  if (["halfday", "half_day_present"].includes(status)) return "half_day";
  if (status === "unpaid_leave") return "lop";
  return status;
}

function attendanceStatusPriority(status) {
  return {
    lop: 90,
    leave: 80,
    holiday: 70,
    weekly_off: 60,
    absent: 50,
    missed_punch: 40,
    half_day: 30,
    present: 20
  }[status] || 0;
}

function parseBooleanFlag(value) {
  return ["true", "1", "yes", "y", "half_day", "half day", "half-day"].includes(normalizeToken(value));
}

function processingStatusLabel(value) {
  return value === "hold" ? "Hold (Manually Paused)" : value.charAt(0).toUpperCase() + value.slice(1);
}

function serializeProcessingRow(row) {
  if (!row) return null;
  const serialized = {
    ...row,
    payload: row.payload || {},
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
  for (const field of MONTHLY_PROCESSING_NUMERIC_FIELDS) {
    serialized[field] = Number(row[field] || 0);
  }
  const divisor = serialized.lop_calculation_basis === "working_days"
    ? serialized.working_days
    : serialized.calendar_days;
  if (serialized.per_day_salary <= 0 && serialized.fixed_monthly_salary > 0 && divisor > 0) {
    serialized.per_day_salary = roundMoney(serialized.fixed_monthly_salary / divisor);
  }
  if (serialized.lop_deduction <= 0 && serialized.per_day_salary > 0 && serialized.lop_days > 0) {
    serialized.lop_deduction = roundMoney(serialized.per_day_salary * serialized.lop_days);
  }
  return recalculateProcessingRow(serialized);
}

function compOffRequestDays(row) {
  const payload = row?.payload || {};
  const explicitDays = normalizeDecimal(
    payload.comp_off_days ??
    payload.compOffDays ??
    payload.days ??
    payload.requested_days ??
    payload.requestedDays,
    0
  );
  if (explicitDays > 0) return explicitDays;
  return parseBooleanFlag(payload.half_day || payload.is_half_day) ? 0.5 : 1;
}

function attendanceCompOffEarnedDays(row, employeePayload = {}, holidayDates = new Set()) {
  const payload = row?.payload || {};
  const dateText = parseDateOnly(row?.attendance_date || row?.operation_date || payload.attendance_date || payload.check_date || payload.date);
  if (!dateText) return 0;
  const explicitEarnedDays = normalizeDecimal(
    payload.comp_off_earned_days ??
    payload.compOffEarnedDays ??
    payload.earned_comp_off_days ??
    payload.earnedCompOffDays ??
    payload.comp_off_days ??
    payload.compOffDays,
    0
  );
  if (explicitEarnedDays > 0) return explicitEarnedDays;

  const statusValues = [
    row?.final_attendance_status,
    row?.attendance_status,
    payload.final_attendance_status,
    payload.attendance_status,
    payload.final_status,
    payload.status,
    payload.day_status,
    payload.day_type,
    payload.attendance_type,
    payload.test_scenario,
    row?.status
  ];
  const hasHalfDayMarker = statusValues.some((value) => normalizeAttendanceStatus(value) === "half_day")
    || parseBooleanFlag(payload.half_day || payload.is_half_day)
    || normalizeDecimal(payload.half_day_count ?? payload.halfDayCount, 0) > 0
    || (normalizeDecimal(payload.lop_days ?? payload.lopDays, 0) > 0 && normalizeDecimal(payload.lop_days ?? payload.lopDays, 0) < 1);
  const rawStatus = statusValues.map((value) => normalizeAttendanceStatus(value)).find(Boolean);
  const status = hasHalfDayMarker && ["present", "half_day", "checked_in", "checked_out"].includes(rawStatus || "")
    ? "half_day"
    : rawStatus;
  if (!["present", "half_day"].includes(status)) return 0;
  const workedHours = Math.max(
    parseHours(row?.work_hours),
    parseHours(payload.work_hours),
    parseHours(payload.total_work_hours),
    parseHours(payload.worked_hours)
  );
  const hasWorkedPunch = Boolean(
    row?.check_in_time ||
    row?.check_out_time ||
    payload.check_in_time ||
    payload.check_out_time ||
    payload.in_time ||
    payload.out_time
  );
  if (!workedHours && !hasWorkedPunch) return 0;
  const weeklyRule = weeklyOffRuleText(payload) || weeklyOffRuleText(employeePayload);
  if (!isWeeklyOffDateByRule(dateText, weeklyRule) && !holidayDates.has(dateText)) return 0;
  return status === "half_day" ? 0.5 : 1;
}

function employeeSummaryKey(row) {
  const payload = row?.payload || {};
  const id = parsePositiveInteger(row?.employee_id || payload.employee_id);
  if (id) return `id:${id}`;
  const code = nullableString(row?.employee_code || payload.employee_code);
  if (code) return `code:${normalizeToken(code)}`;
  const name = nullableString(row?.employee_name || payload.employee_name);
  if (name) return `name:${normalizeToken(name)}`;
  return "";
}

async function loadCompOffSummaryMap(entityId, payrollMonth, rows = []) {
  const monthRange = monthDateRange(payrollMonth);
  const employeeIds = [...new Set(rows.map((row) => parsePositiveInteger(row?.employee_id)).filter(Boolean))];
  if (!employeeIds.length) return new Map();
  const employeeCodes = [...new Set(rows.map((row) => nullableString(row?.employee_code)).filter(Boolean).map((value) => normalizeToken(value)))];
  const employeeNames = [...new Set(rows.map((row) => nullableString(row?.employee_name)).filter(Boolean).map((value) => normalizeToken(value)))];

  const [attendanceResult, requestResult, employeeResult, holidayDates] = await Promise.all([
    pool.query(
      `
        SELECT *
        FROM payroll_attendance_records
        WHERE entity_id = $1
          AND employee_id = ANY($2::int[])
          AND deleted_at IS NULL
          AND (
            attendance_date IS NULL
            OR attendance_date <= $3::date
          )
      `,
      [entityId, employeeIds, monthRange.end]
    ),
    pool.query(
      `
        SELECT *
        FROM payroll_comp_off_requests
        WHERE entity_id = $1
          AND deleted_at IS NULL
          AND lower(status) IN ('approved', 'completed')
          AND (
            employee_id = ANY($2::int[])
            OR lower(COALESCE(employee_code, payload->>'employee_code', '')) = ANY($3::text[])
            OR lower(regexp_replace(COALESCE(employee_name, payload->>'employee_name', ''), '[^a-z0-9]+', '_', 'g')) = ANY($4::text[])
          )
      `,
      [entityId, employeeIds, employeeCodes, employeeNames]
    ),
    pool.query(
      `
        SELECT id, payload
        FROM payroll_master_records
        WHERE entity_id = $1
          AND id = ANY($2::int[])
          AND master_type = 'employee'
          AND deleted_at IS NULL
      `,
      [entityId, employeeIds]
    ),
    loadHolidayDates(entityId, monthRange)
  ]);

  const employeePayloadById = new Map(employeeResult.rows.map((row) => [Number(row.id), row.payload || {}]));
  const summaryByEmployee = new Map();
  const keyToEmployeeId = new Map();
  for (const row of rows) {
    const employeeId = parsePositiveInteger(row?.employee_id);
    if (!employeeId || summaryByEmployee.has(employeeId)) continue;
    summaryByEmployee.set(employeeId, { earnedByDate: new Map(), claimedThroughMonth: 0, claimedThisMonth: 0 });
    for (const key of [
      `id:${employeeId}`,
      nullableString(row?.employee_code) ? `code:${normalizeToken(row.employee_code)}` : "",
      nullableString(row?.employee_name) ? `name:${normalizeToken(row.employee_name)}` : ""
    ].filter(Boolean)) {
      keyToEmployeeId.set(key, employeeId);
    }
  }

  for (const row of attendanceResult.rows) {
    const employeeId = parsePositiveInteger(row.employee_id);
    const summary = summaryByEmployee.get(employeeId);
    if (!summary) continue;
    const dateText = parseDateOnly(row.attendance_date || row.operation_date || row.payload?.attendance_date || row.payload?.date);
    if (!dateText || dateText > monthRange.end) continue;
    const earnedDays = attendanceCompOffEarnedDays(row, employeePayloadById.get(employeeId) || {}, holidayDates);
    if (earnedDays > 0) {
      summary.earnedByDate.set(dateText, Math.max(summary.earnedByDate.get(dateText) || 0, earnedDays));
    }
  }

  for (const row of requestResult.rows) {
    const employeeId = keyToEmployeeId.get(employeeSummaryKey(row));
    const summary = summaryByEmployee.get(employeeId);
    if (!summary) continue;
    const payload = row.payload || {};
    const earnedDate = parseDateOnly(payload.worked_date || payload.comp_off_worked_date || row.operation_date);
    const claimedDate = parseDateOnly(payload.requested_comp_off_date || payload.claimed_date || payload.comp_off_date);
    const requestDays = compOffRequestDays(row);
    if (earnedDate && earnedDate <= monthRange.end) {
      summary.earnedByDate.set(earnedDate, Math.max(summary.earnedByDate.get(earnedDate) || 0, requestDays));
    }
    if (claimedDate && claimedDate <= monthRange.end) {
      summary.claimedThroughMonth += requestDays;
      if (claimedDate >= monthRange.start && claimedDate <= monthRange.end) {
        summary.claimedThisMonth += requestDays;
      }
    }
  }

  const result = new Map();
  for (const [employeeId, summary] of summaryByEmployee.entries()) {
    const earnedTotal = [...summary.earnedByDate.values()].reduce((total, value) => total + normalizeDecimal(value, 0), 0);
    const claimedThroughMonth = roundMoney(summary.claimedThroughMonth);
    const claimedThisMonth = roundMoney(summary.claimedThisMonth);
    const balance = roundMoney(Math.max(0, earnedTotal - claimedThroughMonth));
    result.set(employeeId, {
      comp_off_earned_total: roundMoney(earnedTotal),
      comp_off_claimed: claimedThisMonth,
      comp_off_claimed_total: claimedThroughMonth,
      comp_off_balance: balance
    });
  }
  return result;
}

async function enrichProcessingRowsWithCompOff(entityId, payrollMonth, rows = []) {
  const summaryMap = await loadCompOffSummaryMap(entityId, payrollMonth, rows);
  return rows.map((row) => {
    const summary = summaryMap.get(parsePositiveInteger(row.employee_id)) || {
      comp_off_earned_total: 0,
      comp_off_claimed: 0,
      comp_off_claimed_total: 0,
      comp_off_balance: 0
    };
    return {
      ...row,
      ...summary,
      comp_off: summary.comp_off_balance,
      payload: {
        ...(row.payload || {}),
        attendance_summary: {
          ...((row.payload || {}).attendance_summary || {}),
          ...summary,
          comp_off: summary.comp_off_balance
        }
      }
    };
  });
}

function normalizeImportHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function readImportValue(row, ...keys) {
  const normalized = {};
  for (const [key, value] of Object.entries(row || {})) {
    normalized[normalizeImportHeader(key)] = value;
  }
  for (const key of keys) {
    const value = normalized[normalizeImportHeader(key)];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return "";
}

function calculateAnnualTaxEstimate(taxableIncome, taxRegime) {
  const income = Math.max(0, taxableIncome);
  if (taxRegime === "old") {
    const oldSlabs = [
      [250000, 0],
      [500000, 0.05],
      [1000000, 0.2],
      [Number.POSITIVE_INFINITY, 0.3]
    ];
    let previousLimit = 0;
    let tax = 0;
    for (const [limit, rate] of oldSlabs) {
      if (income > previousLimit) tax += (Math.min(income, limit) - previousLimit) * rate;
      previousLimit = limit;
      if (income <= limit) break;
    }
    return tax * 1.04;
  }

  if (income <= 1200000) return 0;
  const newSlabs = [
    [400000, 0],
    [800000, 0.05],
    [1200000, 0.1],
    [1600000, 0.15],
    [2000000, 0.2],
    [2400000, 0.25],
    [Number.POSITIVE_INFINITY, 0.3]
  ];
  let previousLimit = 0;
  let tax = 0;
  for (const [limit, rate] of newSlabs) {
    if (income > previousLimit) tax += (Math.min(income, limit) - previousLimit) * rate;
    previousLimit = limit;
    if (income <= limit) break;
  }
  return tax * 1.04;
}

async function loadProcessingSettings(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'payroll_processing_settings'
        AND lower(record_code) = lower($2)
        AND deleted_at IS NULL
      ORDER BY id DESC
      LIMIT 1
    `,
    [entityId, PROCESSING_SETTING_CODE]
  );
  const payload = rows[0]?.payload || {};
  const basis = LOP_BASIS_VALUES.has(payload.lop_calculation_basis) ? payload.lop_calculation_basis : "calendar_days";
  const missedPunchTreatment = MISSED_PUNCH_TREATMENT_VALUES.has(payload.missed_punch_payroll_treatment)
    ? payload.missed_punch_payroll_treatment
    : "treat_as_lop";
  return {
    id: rows[0]?.id || null,
    lop_calculation_basis: basis,
    missed_punch_payroll_treatment: missedPunchTreatment
  };
}

async function saveProcessingSettings({ entityId, lopCalculationBasis, missedPunchTreatment, userId }) {
  const existing = await loadProcessingSettings(entityId);
  const basis = LOP_BASIS_VALUES.has(lopCalculationBasis) ? lopCalculationBasis : "calendar_days";
  const treatment = MISSED_PUNCH_TREATMENT_VALUES.has(missedPunchTreatment)
    ? missedPunchTreatment
    : existing.missed_punch_payroll_treatment || "treat_as_lop";
  const payload = { lop_calculation_basis: basis, missed_punch_payroll_treatment: treatment };
  if (existing.id) {
    const { rows } = await pool.query(
      `
        UPDATE payroll_master_records
        SET display_name = 'Payroll Processing Settings',
            payload = $1::jsonb,
            setup_status = 'completed',
            is_active = TRUE,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4
        RETURNING id, payload
      `,
      [JSON.stringify(payload), userId, existing.id, entityId]
    );
    return {
      id: rows[0].id,
      lop_calculation_basis: rows[0].payload.lop_calculation_basis,
      missed_punch_payroll_treatment: rows[0].payload.missed_punch_payroll_treatment
    };
  }
  const { rows } = await pool.query(
    `
      INSERT INTO payroll_master_records (
        entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_by, updated_by
      )
      VALUES ($1, 'payroll_processing_settings', $2, 'Payroll Processing Settings', $3::jsonb, 'completed', TRUE, $4, $4)
      RETURNING id, payload
    `,
    [entityId, PROCESSING_SETTING_CODE, JSON.stringify(payload), userId]
  );
  return {
    id: rows[0].id,
    lop_calculation_basis: rows[0].payload.lop_calculation_basis,
    missed_punch_payroll_treatment: rows[0].payload.missed_punch_payroll_treatment
  };
}

async function refreshProcessingRowAttendanceForDisplay(row, settings) {
  const serialized = serializeProcessingRow(row);
  if (!serialized || !serialized.employee_id || !serialized.entity_id || !serialized.payroll_month) {
    return serialized;
  }

  const assignment = await loadActiveAssignmentForEmployee(serialized.entity_id, serialized.payroll_month, serialized.employee_id);
  const fixedMonthlySalary = normalizeDecimal(assignment?.fixed_monthly_salary, serialized.fixed_monthly_salary);
  const summary = await calculatePayrollAttendanceSummary(
    serialized.employee_id,
    serialized.entity_id,
    serialized.payroll_month,
    settings?.lop_calculation_basis || serialized.lop_calculation_basis || "calendar_days",
    {
      fixedMonthlySalary,
      employeePayload: assignment?.employee_payload || {},
      missedPunchTreatment: settings?.missed_punch_payroll_treatment || "treat_as_lop"
    }
  );
  const savedAttendanceSummary = serialized.payload?.attendance_summary || {};
  const halfDayCount = Math.max(
    normalizeDecimal(summary.halfDayCount, 0),
    normalizeDecimal(serialized.half_day_count, 0),
    normalizeDecimal(savedAttendanceSummary.halfDayCount ?? savedAttendanceSummary.half_day_count, 0)
  );
  const attendanceSummaryPayload = {
    ...summary,
    fullPresentDays: summary.fullPresentDays,
    full_present_days: summary.fullPresentDays,
    halfDayCount,
    half_day_count: halfDayCount
  };

  if (serialized.payment_status === "processed") {
    return {
      ...serialized,
      absent_days: summary.absentDays,
      payload: {
        ...(serialized.payload || {}),
        lop_basis: summary.lopBasis,
        per_day_salary: summary.perDaySalary,
        attendance_summary: attendanceSummaryPayload
      }
    };
  }

  return recalculateProcessingRow({
    ...serialized,
    fixed_monthly_salary: fixedMonthlySalary || serialized.fixed_monthly_salary,
    calendar_days: summary.calendarDays,
    working_days: summary.workingDays,
    present_days: summary.presentDays,
    half_day_count: halfDayCount,
    leave_days: summary.leaveDays,
    paid_leave_days: summary.paidLeaveDays,
    unpaid_leave_days: summary.unpaidLeaveDays,
    lop_days: summary.lopDays,
    holiday_days: summary.holidayDays,
    week_off_days: summary.weekOffDays,
    absent_days: summary.absentDays,
    missed_punch_days: summary.missedPunchDays,
    not_recorded_days: summary.notRecordedDays,
    payable_days: summary.payableDays,
    ot_hours: summary.otHours,
    per_day_salary: summary.perDaySalary,
    lop_deduction: summary.lopDeduction,
    lop_calculation_basis: summary.lopBasis,
    payment_status: summary.requiresAttention ? "hold" : serialized.payment_status,
    processing_status: summary.requiresAttention
      ? "attention_required"
      : serialized.processing_status === "attention_required" ? "generated" : serialized.processing_status,
    payload: {
      ...(serialized.payload || {}),
      lop_basis: summary.lopBasis,
      per_day_salary: summary.perDaySalary,
      attendance_summary: attendanceSummaryPayload
    }
  });
}

async function loadProcessingRows({ entityId, payrollMonth, department, employeeCategory, paymentStatus, settings }) {
  const params = [entityId, payrollMonth];
  const where = ["entity_id = $1", "payroll_month = $2"];
  if (department) {
    params.push(`%${department.toLowerCase()}%`);
    where.push(`lower(COALESCE(department_name, '')) LIKE $${params.length}`);
  }
  if (employeeCategory) {
    params.push(employeeCategory.toLowerCase());
    where.push(`lower(COALESCE(employee_category, '')) = $${params.length}`);
  }
  if (paymentStatus) {
    params.push(paymentStatus);
    where.push(`payment_status = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_monthly_processing
      WHERE ${where.join(" AND ")}
      ORDER BY employee_name ASC, employee_code ASC, id ASC
    `,
    params
  );
  const processingSettings = settings || await loadProcessingSettings(entityId);
  const refreshedRows = await Promise.all(rows.map((row) => refreshProcessingRowAttendanceForDisplay(row, processingSettings)));
  return enrichProcessingRowsWithCompOff(entityId, payrollMonth, refreshedRows);
}

async function getProcessingRow(entityId, recordId) {
  const { rows } = await pool.query(
    `SELECT * FROM payroll_monthly_processing WHERE id = $1 AND entity_id = $2 LIMIT 1`,
    [recordId, entityId]
  );
  if (!rows[0]) return null;
  const refreshedRow = await refreshProcessingRowAttendanceForDisplay(rows[0], await loadProcessingSettings(entityId));
  const [enrichedRow] = await enrichProcessingRowsWithCompOff(entityId, refreshedRow.payroll_month, [refreshedRow]);
  return enrichedRow || refreshedRow;
}

async function auditProcessingChange(client, { entityId, payrollMonth, rowId, employeeId, action, previousValue = {}, newValue = {}, remarks = null, userId = null }) {
  await client.query(
    `
      INSERT INTO payroll_processing_audit_logs (
        entity_id, payroll_month, monthly_processing_id, employee_id, action, previous_value, new_value, remarks, created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
    `,
    [entityId, payrollMonth, rowId, employeeId, action, JSON.stringify(previousValue), JSON.stringify(newValue), remarks, userId]
  );
}

async function loadActiveAssignments(entityId, payrollMonth) {
  const { rows } = await pool.query(
    `
      SELECT a.*,
             s.employee_category AS structure_employee_category,
             s.round_off_rule,
             s.decimal_precision,
             e.payload AS employee_payload
      FROM payroll_employee_salary_assignments a
      JOIN payroll_master_records e
        ON e.id = a.employee_id
       AND e.entity_id = a.entity_id
       AND e.master_type = 'employee'
       AND e.deleted_at IS NULL
       AND e.is_active = TRUE
      LEFT JOIN payroll_salary_structures s
        ON s.id = a.salary_structure_id
       AND s.entity_id = a.entity_id
       AND s.deleted_at IS NULL
      WHERE a.entity_id = $1
        AND a.status = 'active'
        AND a.deleted_at IS NULL
        AND a.payroll_start_month <= $2
        AND a.effective_from <= $2
        AND COALESCE(a.effective_to, '9999-12') >= $2
      ORDER BY a.employee_name ASC, a.id ASC
    `,
    [entityId, payrollMonth]
  );
  return rows;
}

async function loadActiveAssignmentForEmployee(entityId, payrollMonth, employeeId) {
  const { rows } = await pool.query(
    `
      SELECT a.*,
             s.employee_category AS structure_employee_category,
             s.round_off_rule,
             s.decimal_precision,
             e.payload AS employee_payload
      FROM payroll_employee_salary_assignments a
      JOIN payroll_master_records e
        ON e.id = a.employee_id
       AND e.entity_id = a.entity_id
       AND e.master_type = 'employee'
       AND e.deleted_at IS NULL
       AND e.is_active = TRUE
      LEFT JOIN payroll_salary_structures s
        ON s.id = a.salary_structure_id
       AND s.entity_id = a.entity_id
       AND s.deleted_at IS NULL
      WHERE a.entity_id = $1
        AND a.employee_id = $3
        AND a.status = 'active'
        AND a.deleted_at IS NULL
        AND a.payroll_start_month <= $2
        AND a.effective_from <= $2
        AND COALESCE(a.effective_to, '9999-12') >= $2
      ORDER BY a.updated_at DESC, a.id DESC
      LIMIT 1
    `,
    [entityId, payrollMonth, employeeId]
  );
  return rows[0] || null;
}

async function loadComponentsByStructure(entityId, structureIds) {
  if (!structureIds.length) return new Map();
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_salary_components
      WHERE entity_id = $1
        AND salary_structure_id = ANY($2::int[])
        AND is_active = TRUE
      ORDER BY salary_structure_id ASC, display_order ASC, id ASC
    `,
    [entityId, structureIds]
  );
  const grouped = new Map();
  for (const row of rows) {
    const key = row.salary_structure_id;
    grouped.set(key, [...(grouped.get(key) || []), row]);
  }
  return grouped;
}

async function loadHolidayDates(entityId, monthRange) {
  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'holiday'
        AND deleted_at IS NULL
        AND is_active = TRUE
    `,
    [entityId]
  );
  return new Set(
    rows
      .map((row) => parseDateOnly(row.payload?.holiday_date || row.payload?.date))
      .filter((dateText) => dateText && dateText >= monthRange.start && dateText <= monthRange.end)
  );
}

async function loadAttendanceSummary(entityId, payrollMonth, monthRange) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_attendance_records
      WHERE entity_id = $1
        AND deleted_at IS NULL
        AND (
          payroll_month = $2
          OR (attendance_date IS NOT NULL AND attendance_date BETWEEN $3::date AND $4::date)
        )
    `,
    [entityId, payrollMonth, monthRange.start, monthRange.end]
  );

  const byEmployee = new Map();
  for (const row of rows) {
    const employeeId = parsePositiveInteger(row.employee_id);
    if (!employeeId) continue;
    const payload = row.payload || {};
    const dateKey = parseDateOnly(row.attendance_date || row.operation_date || payload.attendance_date || payload.date) || `row-${row.id}`;
    if (!dateKey || dateKey < monthRange.start || dateKey > monthRange.end) continue;
    const summary = byEmployee.get(employeeId) || { byDate: new Map() };
    const status = normalizeAttendanceStatus(row.final_attendance_status || row.attendance_status || payload.final_attendance_status || payload.attendance_status || payload.status || row.status);
    const otHours = Math.max(parseHours(row.ot_hours), parseHours(payload.ot_hours), parseHours(payload.ot_minutes) / 60);
    const explicitLop = normalizeDecimal(payload.lop_days, 0);
    const existing = summary.byDate.get(dateKey) || { status: "", otHours: 0, lopDays: 0, statuses: [] };
    const nextStatus = attendanceStatusPriority(status) >= attendanceStatusPriority(existing.status) ? status : existing.status;
    summary.byDate.set(dateKey, {
      status: nextStatus,
      otHours: Math.max(existing.otHours, otHours),
      lopDays: Math.max(existing.lopDays, explicitLop),
      statuses: [...existing.statuses, status].filter(Boolean)
    });
    byEmployee.set(employeeId, summary);
  }
  return byEmployee;
}

async function loadLeaveSummary(entityId, payrollMonth, monthRange) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_leave_applications
      WHERE entity_id = $1
        AND deleted_at IS NULL
        AND lower(status) IN ('approved', 'completed')
    `,
    [entityId]
  );
  const result = new Map();
  for (const row of rows) {
    const employeeId = parsePositiveInteger(row.employee_id);
    if (!employeeId) continue;
    const payload = row.payload || {};
    const fromDate = row.operation_date || payload.from_date || payload.start_date || payload.leave_from;
    const toDate = payload.to_date || payload.end_date || payload.leave_to || fromDate;
    const rowMonth = nullableString(row.payroll_month || payload.payroll_month);
    if (rowMonth !== payrollMonth && !dateOverlapsMonth(fromDate, toDate, monthRange)) continue;
    const fromText = parseDateOnly(fromDate);
    const toText = parseDateOnly(toDate) || fromText;
    if (!fromText || !toText) continue;
    const effectiveStart = fromText > monthRange.start ? fromText : monthRange.start;
    const effectiveEnd = toText < monthRange.end ? toText : monthRange.end;
    const dates = monthDateList(payrollMonth).filter((dateText) => dateText >= effectiveStart && dateText <= effectiveEnd);
    if (!dates.length) continue;
    const requestedDays = normalizeDecimal(payload.requested_days ?? payload.leave_days ?? payload.days, daysBetweenInclusive(fromDate, toDate));
    const isHalfDay = parseBooleanFlag(payload.half_day);
    const unpaidLeave = normalizeToken(payload.leave_payment_type || payload.leave_type || payload.leave_category || payload.pay_type).includes("lop") ||
      normalizeToken(payload.leave_payment_type || payload.leave_type || payload.leave_category || payload.pay_type).includes("unpaid");
    let remainingLop = normalizeDecimal(payload.lop_days, unpaidLeave ? requestedDays : 0);
    let remainingPaid = Math.max(0, requestedDays - remainingLop);
    const current = result.get(employeeId) || { byDate: new Map() };
    for (const dateText of dates) {
      const dayValue = isHalfDay && dates.length === 1 ? 0.5 : 1;
      const lopPart = Math.min(dayValue, remainingLop);
      const paidPart = Math.min(dayValue - lopPart, remainingPaid);
      remainingLop = Math.max(0, remainingLop - lopPart);
      remainingPaid = Math.max(0, remainingPaid - paidPart);
      if (lopPart <= 0 && paidPart <= 0) continue;
      const existing = current.byDate.get(dateText) || { leaveDays: 0, lopDays: 0 };
      current.byDate.set(dateText, {
        leaveDays: Math.min(1, existing.leaveDays + paidPart),
        lopDays: Math.min(1, existing.lopDays + lopPart)
      });
    }
    result.set(employeeId, current);
  }
  return result;
}

async function loadRecoverySummary(entityId, payrollMonth) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_employee_loans_advances
      WHERE entity_id = $1
        AND deleted_at IS NULL
        AND lower(status) IN ('approved', 'disbursed', 'recovery_in_progress', 'pending_recovery')
    `,
    [entityId]
  );
  const result = new Map();
  for (const row of rows) {
    const employeeId = parsePositiveInteger(row.employee_id);
    if (!employeeId) continue;
    const payload = row.payload || {};
    const startMonth = nullableString(payload.repayment_start_month || payload.recovery_start_month || payload.start_month || row.payroll_month);
    const endMonth = nullableString(payload.end_month || payload.repayment_end_month);
    if (startMonth && startMonth > payrollMonth) continue;
    if (endMonth && endMonth < payrollMonth) continue;
    const requestType = normalizeToken(payload.request_type || payload.type || row.operation_key);
    const amount = normalizeDecimal(payload.monthly_recovery_amount ?? payload.emi_amount ?? payload.monthly_emi ?? row.amount, 0);
    const current = result.get(employeeId) || { advance: 0, loan: 0 };
    if (requestType.includes("loan")) current.loan += amount;
    else current.advance += amount;
    result.set(employeeId, current);
  }
  return result;
}

function componentAmount(component, context) {
  const value = normalizeDecimal(component.calculation_value, 0);
  const method = component.calculation_method;
  if (method === "fixed_amount") return value;
  if (method === "percentage_of_fixed_monthly_salary") return context.fixedMonthlySalary * value / 100;
  if (method === "percentage_of_basic") return context.basic * value / 100;
  if (method === "percentage_of_ctc") return (context.annualCtc / 12) * value / 100;
  if (method === "percentage_of_gross") return (context.grossSoFar || context.fixedMonthlySalary) * value / 100;
  return 0;
}

function componentToken(component) {
  return normalizeToken(`${component.component_code || ""} ${component.component_name || ""}`);
}

function componentTokenParts(component) {
  return componentToken(component).split("_").filter(Boolean);
}

function calculateEarningsFromComponents({ assignment, components, otHours, workingDays }) {
  const fixedMonthlySalary = normalizeDecimal(assignment.fixed_monthly_salary, 0);
  const annualCtc = normalizeDecimal(assignment.annual_ctc, fixedMonthlySalary * 12);
  const earningComponents = components.filter((component) => component.component_type === "earning");
  const findComponent = (...needles) => earningComponents.find((component) => {
    const token = componentToken(component);
    const tokenParts = componentTokenParts(component);
    return needles.some((needle) => token.includes(needle) || tokenParts.includes(needle));
  });
  const basicComponent = findComponent("basic");
  const daComponent = earningComponents.find((component) => {
    const token = componentToken(component);
    const tokenParts = componentTokenParts(component);
    return tokenParts.includes("da") || token.includes("dearness_allowance") || token.includes("dearness");
  });
  const context = { fixedMonthlySalary, annualCtc, basic: 0, grossSoFar: 0 };
  const basic = basicComponent ? componentAmount(basicComponent, context) : fixedMonthlySalary * 0.4;
  context.basic = basic;
  context.grossSoFar += basic;
  const da = daComponent ? componentAmount(daComponent, context) : 0;
  context.grossSoFar += da;
  const hraComponent = findComponent("hra");
  const medicalComponent = findComponent("medical");
  const travelComponent = findComponent("travel", "travelling");
  const conveyanceComponent = findComponent("conveyance");
  const specialComponent = findComponent("special");
  const bonusComponent = findComponent("bonus", "incentive");
  const otComponent = findComponent("overtime", "ot");
  const hra = hraComponent ? componentAmount(hraComponent, context) : basic * 0.4;
  context.grossSoFar += hra;
  const medicalAllowance = medicalComponent ? componentAmount(medicalComponent, context) : 0;
  context.grossSoFar += medicalAllowance;
  const travelAllowance = travelComponent ? componentAmount(travelComponent, context) : 0;
  context.grossSoFar += travelAllowance;
  const conveyance = conveyanceComponent ? componentAmount(conveyanceComponent, context) : 0;
  context.grossSoFar += conveyance;
  let specialAllowance = specialComponent ? componentAmount(specialComponent, context) : 0;
  context.grossSoFar += specialAllowance;
  const bonusIncentive = bonusComponent ? componentAmount(bonusComponent, context) : 0;
  context.grossSoFar += bonusIncentive;
  const baseWithoutSpecial = basic + da + hra + medicalAllowance + travelAllowance + conveyance;
  if (baseWithoutSpecial + specialAllowance < fixedMonthlySalary) {
    specialAllowance += fixedMonthlySalary - baseWithoutSpecial - specialAllowance;
  }
  const configuredOtRate = otComponent ? normalizeDecimal(otComponent.calculation_value, 0) : 0;
  const fallbackOtRate = workingDays > 0 ? fixedMonthlySalary / (workingDays * 8) : 0;
  const otRate = configuredOtRate > 0 ? configuredOtRate : fallbackOtRate;
  const otAmount = assignment.ot_applicable ? otHours * otRate : 0;
  return {
    basic: roundMoney(basic),
    basic_da: roundMoney(basic + da),
    hra: roundMoney(hra),
    medical_allowance: roundMoney(medicalAllowance),
    travel_allowance: roundMoney(travelAllowance),
    conveyance: roundMoney(conveyance),
    special_allowance: roundMoney(specialAllowance),
    bonus_incentive: roundMoney(bonusIncentive),
    ot_amount: roundMoney(otAmount),
    ot_rate: roundMoney(otRate)
  };
}

function salaryRegisterPayableDays(row, lopBasis) {
  const basis = lopBasis === "working_days" ? "working_days" : "calendar_days";
  const calendarDays = normalizeDecimal(row.calendar_days, 0);
  const workedDays = Math.max(0, normalizeDecimal(row.working_days, 0) - normalizeDecimal(row.lop_days, 0));
  const weekOffDays = normalizeDecimal(row.week_off_days, 0);
  const payableDays = basis === "calendar_days" ? workedDays + weekOffDays : workedDays;
  return roundMoney(calendarDays > 0 ? Math.min(payableDays, calendarDays) : payableDays);
}

function recalculateProcessingRow(row) {
  const grossSalary = roundMoney(normalizeDecimal(row.gross_salary, normalizeDecimal(row.fixed_monthly_salary, 0)));
  const calendarDays = normalizeDecimal(row.calendar_days, 0);
  const workingDays = normalizeDecimal(row.working_days, 0);
  const lopDays = normalizeDecimal(row.lop_days, 0);
  const lopBasis = row.lop_calculation_basis === "working_days" ? "working_days" : "calendar_days";
  const salaryDivisor = lopBasis === "working_days" ? workingDays : calendarDays;
  const salaryWorkedDays = roundMoney(Math.max(0, salaryDivisor - lopDays));
  const payableDays = salaryRegisterPayableDays(row, lopBasis);
  const basicDa = roundMoney(normalizeDecimal(row.basic_da, normalizeDecimal(row.basic, 0)));
  const perDaySalary = salaryDivisor > 0 ? roundMoney(grossSalary / salaryDivisor) : roundMoney(normalizeDecimal(row.per_day_salary, 0));
  const basicDaEarned = salaryDivisor > 0 ? roundMoney(basicDa * salaryWorkedDays / salaryDivisor) : 0;
  const pfEmployeeRate = normalizeDecimal(row.payload?.pf_employee_rate, 12) / 100;
  const pfEmployerRate = normalizeDecimal(row.payload?.pf_employer_rate, 12) / 100;
  const pfWageLimit = normalizeDecimal(row.payload?.pf_wage_limit, 15000);
  const pfDeductOn = normalizeToken(row.payload?.pf_deduct_on || row.pf_deduct_on || "wage_ceiling");
  const explicitPfApplicable = row.payload?.pf_applicable ?? row.pf_applicable;
  const pfApplicable = explicitPfApplicable === undefined
    ? normalizeDecimal(row.pf_employee, normalizeDecimal(row.employee_pf, 0)) > 0
    : Boolean(explicitPfApplicable);
  const wageCeilingBase = salaryDivisor > 0 ? roundMoney(pfWageLimit * salaryWorkedDays / salaryDivisor) : 0;
  const basicDaForPf = pfApplicable ? roundMoney(pfDeductOn === "actual_salary" || pfDeductOn === "actual_basic_da" ? basicDaEarned : wageCeilingBase) : 0;
  const employeePf = pfApplicable ? roundMoney(basicDaForPf * pfEmployeeRate) : 0;
  const employerPf = pfApplicable ? roundMoney(basicDaForPf * pfEmployerRate) : 0;
  const grossEarned = roundMoney(perDaySalary * salaryWorkedDays);
  const bonusIncentive = roundMoney(normalizeDecimal(row.bonus_incentive, 0));
  const otAmount = roundMoney(normalizeDecimal(row.ot_amount, 0));
  const foodOtherDeduction = roundMoney(normalizeDecimal(row.food_other_deduction, 0));
  const otherDeduction = roundMoney(normalizeDecimal(row.other_deduction, 0));
  const totalDeductions = roundMoney(
    employeePf +
    normalizeDecimal(row.esi_employee) +
    normalizeDecimal(row.professional_tax) +
    normalizeDecimal(row.tds) +
    foodOtherDeduction +
    normalizeDecimal(row.advance_deduction) +
    normalizeDecimal(row.loan_recovery)
  );
  const payableAfterDeduction = roundMoney(grossEarned - totalDeductions);
  const netPayable = roundMoney(payableAfterDeduction + bonusIncentive + otAmount - otherDeduction);
  return {
    ...row,
    gross_salary: grossSalary,
    basic_da: basicDa,
    worked_days: payableDays,
    basic_da_earned: basicDaEarned,
    basic_da_for_pf: basicDaForPf,
    per_day_salary: perDaySalary,
    gross_earned: grossEarned,
    gross_earnings: roundMoney(grossEarned + bonusIncentive + otAmount),
    pf_employee: employeePf,
    pf_employer: employerPf,
    employee_pf: employeePf,
    employer_pf: employerPf,
    food_other_deduction: foodOtherDeduction,
    other_deduction: otherDeduction,
    total_deductions: totalDeductions,
    payable_after_deduction: payableAfterDeduction,
    total_earnings: grossEarned,
    net_payable: netPayable
  };
}

function calculateStatutory({ assignment, grossEarned, fixedMonthlySalary }) {
  const grossForEsi = grossEarned || fixedMonthlySalary;
  const esiAllowed = assignment.esi_applicable && grossForEsi <= 21000;
  const esiEmployee = esiAllowed ? grossForEsi * 0.0075 : 0;
  const esiEmployer = esiAllowed ? grossForEsi * 0.0325 : 0;
  const isKarnataka = String(assignment.work_state || "").trim().toLowerCase() === "karnataka";
  const professionalTax = assignment.pt_applicable && isKarnataka && fixedMonthlySalary >= 25000 ? 200 : 0;
  const annualEstimate = normalizeDecimal(assignment.annual_ctc, fixedMonthlySalary * 12);
  const annualTax = assignment.tds_applicable ? calculateAnnualTaxEstimate(annualEstimate, assignment.tax_regime || "new") : 0;
  const tds = assignment.tds_applicable ? annualTax / 12 : 0;
  return {
    esi_employee: roundMoney(esiEmployee),
    esi_employer: roundMoney(esiEmployer),
    professional_tax: roundMoney(professionalTax),
    tds: roundMoney(tds)
  };
}

function buildValidatedAttendanceSummary({ assignment, attendance, leave, holidayDates, payrollMonth }) {
  const monthRange = monthDateRange(payrollMonth);
  const dates = monthDateList(payrollMonth);
  const weeklyRule = weeklyOffRuleText(assignment.employee_payload || {});
  let presentDays = 0;
  let fullPresentDays = 0;
  let leaveDays = 0;
  let lopDays = 0;
  let holidayDays = 0;
  let weekOffDays = 0;
  let otHours = 0;
  const conflicts = [];
  const byDate = [];

  for (const dateText of dates) {
    const attendanceItem = attendance.byDate?.get(dateText) || null;
    const leaveItem = leave.byDate?.get(dateText) || null;
    const isHoliday = holidayDates.has(dateText);
    const isWeekOff = !isHoliday && isWeeklyOffDateByRule(dateText, weeklyRule);
    let finalStatus = isHoliday ? "holiday" : isWeekOff ? "weekly_off" : "absent";
    let dayPresent = 0;
    let dayFullPresent = 0;
    let dayLeave = 0;
    let dayLop = 0;
    let dayHoliday = isHoliday ? 1 : 0;
    let dayWeekOff = isWeekOff ? 1 : 0;

    if (attendanceItem) otHours += attendanceItem.otHours || 0;

    if (!isHoliday && !isWeekOff) {
      const attendanceStatus = attendanceItem?.status || "";
      const leaveDay = Math.min(1, normalizeDecimal(leaveItem?.leaveDays, 0));
      const leaveLopDay = Math.min(1, normalizeDecimal(leaveItem?.lopDays, 0));

      if (leaveItem && ["present", "half_day"].includes(attendanceStatus)) {
        conflicts.push(`Date ${dateText} has both attendance (${attendanceStatus}) and approved leave/LOP.`);
      }

      if (leaveLopDay > 0) {
        dayLop = leaveLopDay;
        finalStatus = leaveLopDay >= 1 ? "lop" : "partial_lop";
      } else if (leaveDay > 0) {
        dayLeave = leaveDay;
        finalStatus = leaveDay >= 1 ? "leave" : "partial_leave";
      } else if (attendanceStatus === "lop") {
        dayLop = Math.min(1, normalizeDecimal(attendanceItem?.lopDays, 1));
        finalStatus = "lop";
      } else if (attendanceStatus === "leave") {
        dayLeave = 1;
        finalStatus = "leave";
      } else if (attendanceStatus === "half_day") {
        dayPresent = 0.5;
        dayLop = Math.min(0.5, normalizeDecimal(attendanceItem?.lopDays, 0.5));
        finalStatus = "half_day";
      } else if (attendanceStatus === "present") {
        dayFullPresent = 1;
        dayPresent = 1;
        finalStatus = "present";
      } else if (attendanceStatus === "missed_punch") {
        finalStatus = "missed_punch";
      } else if (attendanceStatus === "absent") {
        dayLop = Math.min(1, normalizeDecimal(attendanceItem?.lopDays, 0));
        finalStatus = dayLop > 0 ? "lop" : "absent";
      }
    }

    presentDays += dayPresent;
    fullPresentDays += dayFullPresent;
    leaveDays += dayLeave;
    lopDays += dayLop;
    holidayDays += dayHoliday;
    weekOffDays += dayWeekOff;
    byDate.push({
      date: dateText,
      final_status: finalStatus,
      full_present_days: dayFullPresent,
      present_days: dayPresent,
      leave_days: dayLeave,
      lop_days: dayLop,
      holiday_days: dayHoliday,
      week_off_days: dayWeekOff,
      ot_hours: roundMoney(attendanceItem?.otHours || 0)
    });
  }

  const calendarDays = monthRange.totalDays;
  const workingDays = Math.max(0, calendarDays - weekOffDays - holidayDays);
  const payableDays = roundMoney(presentDays + leaveDays + holidayDays + weekOffDays);
  const accountedWorkingDays = roundMoney(presentDays + leaveDays + lopDays);
  const validationLimit = roundMoney(workingDays);
  if (accountedWorkingDays > validationLimit) {
    conflicts.push(`Present + Leave + LOP (${accountedWorkingDays}) exceeds Working Days (${validationLimit}).`);
  }

  if (conflicts.length) {
    throw new PayrollValidationError(
      `Attendance summary mismatch detected for employee ${assignment.employee_code || assignment.employee_name}. Please review attendance and leave data before generating payroll.`,
      { employee_code: assignment.employee_code || "", conflicts }
    );
  }

  return {
    calendarDays,
    workingDays,
    fullPresentDays: roundMoney(fullPresentDays),
    presentDays: roundMoney(presentDays),
    leaveDays: roundMoney(leaveDays),
    lopDays: roundMoney(lopDays),
    holidayDays: roundMoney(holidayDays),
    weekOffDays: roundMoney(weekOffDays),
    payableDays,
    otHours: roundMoney(otHours),
    accountedWorkingDays,
    byDate
  };
}

async function buildPayrollRow({ assignment, components, recovery, payrollMonth, lopBasis, missedPunchTreatment }) {
  const fixedMonthlySalary = normalizeDecimal(assignment.fixed_monthly_salary, 0);
  let attendanceSummary;
  try {
    attendanceSummary = await calculatePayrollAttendanceSummary(
      assignment.employee_id,
      assignment.entity_id,
      payrollMonth,
      lopBasis,
      {
        fixedMonthlySalary,
        employeePayload: assignment.employee_payload || {},
        missedPunchTreatment
      }
    );
  } catch (error) {
    if (error?.status === 422) {
      throw new PayrollValidationError(
        `Attendance/payroll summary validation failed for employee ${assignment.employee_code || assignment.employee_name}.`,
        {
          employee_code: assignment.employee_code || "",
          employee_name: assignment.employee_name || "",
          conflicts: error.errors || []
        }
      );
    }
    throw error;
  }
  const workingDays = attendanceSummary.workingDays;
  const presentDays = attendanceSummary.presentDays;
  const leaveDays = attendanceSummary.leaveDays;
  const lopDays = attendanceSummary.lopDays;
  const otHours = assignment.ot_applicable ? normalizeDecimal(attendanceSummary.otHours, 0) : 0;
  const earnings = calculateEarningsFromComponents({ assignment, components, otHours, workingDays });
  const lopDeduction = roundMoney(attendanceSummary.lopDeduction);
  const salaryDivisor = attendanceSummary.lopBasis === "working_days" ? workingDays : attendanceSummary.calendarDays;
  const workedDays = roundMoney(Math.max(0, salaryDivisor - lopDays));
  const grossEarned = salaryDivisor > 0 ? roundMoney(attendanceSummary.perDaySalary * workedDays) : 0;
  const statutory = calculateStatutory({ assignment, grossEarned, fixedMonthlySalary });
  return recalculateProcessingRow({
    entity_id: assignment.entity_id,
    payroll_month: payrollMonth,
    employee_id: assignment.employee_id,
    employee_code: assignment.employee_code,
    employee_name: assignment.employee_name,
    department_id: assignment.department_id,
    department_name: assignment.department_name,
    designation_id: assignment.designation_id,
    designation_name: assignment.designation_name,
    salary_structure_id: assignment.salary_structure_id,
    salary_structure_name: assignment.salary_structure_name,
    employee_category: assignment.structure_employee_category || assignment.employee_payload?.employee_category || null,
    calendar_days: attendanceSummary.calendarDays,
    working_days: workingDays,
    present_days: presentDays,
    half_day_count: attendanceSummary.halfDayCount,
    leave_days: leaveDays,
    paid_leave_days: attendanceSummary.paidLeaveDays,
    unpaid_leave_days: attendanceSummary.unpaidLeaveDays,
    lop_days: lopDays,
    holiday_days: attendanceSummary.holidayDays,
    week_off_days: attendanceSummary.weekOffDays,
    absent_days: attendanceSummary.absentDays,
    missed_punch_days: attendanceSummary.missedPunchDays,
    not_recorded_days: attendanceSummary.notRecordedDays,
    payable_days: attendanceSummary.payableDays,
    ot_hours: roundMoney(otHours),
    fixed_monthly_salary: fixedMonthlySalary,
    gross_salary: fixedMonthlySalary,
    ...earnings,
    gross_earnings: 0,
    worked_days: workedDays,
    gross_earned: grossEarned,
    per_day_salary: attendanceSummary.perDaySalary,
    lop_deduction: lopDeduction,
    ...statutory,
    advance_deduction: roundMoney(recovery.advance || 0),
    loan_recovery: roundMoney(recovery.loan || 0),
    food_other_deduction: 0,
    other_deduction: 0,
    total_deductions: 0,
    net_payable: 0,
    payment_status: attendanceSummary.paymentStatus,
    processing_status: attendanceSummary.processingStatus,
    lop_calculation_basis: attendanceSummary.lopBasis,
    remarks: attendanceSummary.requiresAttention ? "Missed punch attendance requires payroll review." : null,
    payload: {
      calculation_method: "option_b",
      lop_basis: attendanceSummary.lopBasis,
      missed_punch_payroll_treatment: missedPunchTreatment,
      per_day_salary: attendanceSummary.perDaySalary,
      ot_rate: earnings.ot_rate,
      pf_applicable: Boolean(assignment.pf_applicable),
      pf_deduct_on: assignment.pf_deduct_on || "wage_ceiling",
      pf_wage_limit: 15000,
      pf_employee_rate: 12,
      pf_employer_rate: 12,
      attendance_summary: {
        ...attendanceSummary,
        full_present_days: attendanceSummary.fullPresentDays
      },
      recovery_summary: recovery
    }
  });
}

async function upsertGeneratedPayrollRow(client, row, userId) {
  const columns = [...MONTHLY_PROCESSING_WRITE_FIELDS, "created_by", "updated_by"];
  const values = [
    ...MONTHLY_PROCESSING_WRITE_FIELDS.map((field) => field === "payload" ? JSON.stringify(row.payload || {}) : row[field] ?? null),
    userId,
    userId
  ];
  const updateFields = MONTHLY_PROCESSING_WRITE_FIELDS.filter((field) => !["entity_id", "employee_id", "payroll_month"].includes(field));
  const { rows } = await client.query(
    `
      INSERT INTO payroll_monthly_processing (${columns.join(", ")})
      VALUES (${values.map((_, index) => `$${index + 1}`).join(", ")})
      ON CONFLICT (entity_id, employee_id, payroll_month)
      DO UPDATE SET
        ${updateFields.map((field) => `${field} = EXCLUDED.${field}`).join(", ")},
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
      WHERE payroll_monthly_processing.payment_status <> 'processed'
      RETURNING *
    `,
    values
  );
  return serializeProcessingRow(rows[0]);
}

async function generatePayroll({ entityId, payrollMonth, department, employeeCategory, lopBasis, missedPunchTreatment, userId }) {
  const [assignments, recoveryByEmployee] = await Promise.all([
    loadActiveAssignments(entityId, payrollMonth),
    loadRecoverySummary(entityId, payrollMonth)
  ]);
  const filteredAssignments = assignments.filter((assignment) => {
    if (department && !String(assignment.department_name || "").toLowerCase().includes(department.toLowerCase())) return false;
    const category = String(assignment.structure_employee_category || assignment.employee_payload?.employee_category || "").toLowerCase();
    if (employeeCategory && category !== employeeCategory.toLowerCase()) return false;
    return true;
  });
  const structureIds = [...new Set(filteredAssignments.map((assignment) => assignment.salary_structure_id).filter(Boolean))];
  const componentsByStructure = await loadComponentsByStructure(entityId, structureIds);
  const client = await pool.connect();
  const generated = [];
  let skippedProcessed = 0;
  try {
    await client.query("BEGIN");
    for (const assignment of filteredAssignments) {
      const row = await buildPayrollRow({
        assignment,
        components: componentsByStructure.get(assignment.salary_structure_id) || [],
        recovery: recoveryByEmployee.get(assignment.employee_id) || { advance: 0, loan: 0 },
        payrollMonth,
        lopBasis,
        missedPunchTreatment
      });
      const saved = await upsertGeneratedPayrollRow(client, row, userId);
      if (saved) {
        generated.push(saved);
        await auditProcessingChange(client, {
          entityId,
          payrollMonth,
          rowId: saved.id,
          employeeId: saved.employee_id,
          action: "generate_payroll",
          newValue: saved,
          remarks: "Payroll row generated or regenerated.",
          userId
        });
      } else {
        skippedProcessed += 1;
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return { generated, skipped_processed: skippedProcessed, total_assignments: filteredAssignments.length };
}

async function createPayrollRowForImport(client, { entityId, payrollMonth, assignment, lopBasis, missedPunchTreatment, userId }) {
  const [componentsByStructure, recoveryByEmployee] = await Promise.all([
    loadComponentsByStructure(entityId, assignment.salary_structure_id ? [assignment.salary_structure_id] : []),
    loadRecoverySummary(entityId, payrollMonth)
  ]);
  const row = await buildPayrollRow({
    assignment,
    components: componentsByStructure.get(assignment.salary_structure_id) || [],
    recovery: recoveryByEmployee.get(assignment.employee_id) || { advance: 0, loan: 0 },
    payrollMonth,
    lopBasis,
    missedPunchTreatment
  });
  return upsertGeneratedPayrollRow(client, row, userId);
}

function exportProcessingRows(rows, lopBasis = "calendar_days") {
  const columns = [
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
    "Remarks"
  ];
  return {
    columns,
    rows: rows.map((row, index) => ({
      "SL No": index + 1,
      "Emp. Code": row.employee_code || "",
      "Emp. Name": row.employee_name || "",
      "Department": row.department_name || "",
      "Designation": row.designation_name || "",
      "Salary Structure": row.salary_structure_name || "",
      "Payroll Month": row.payroll_month || "",
      "Gross Salary": row.gross_salary,
      "Basic + DA": row.basic_da,
      "HRA": row.hra,
      "Medical Allowance": row.medical_allowance,
      "Travel Allowance": row.travel_allowance,
      "Special Allowance": row.special_allowance,
      "Conveyance": row.conveyance,
      "Calendar Days": row.calendar_days,
      "Payable Days": salaryRegisterPayableDays(row, lopBasis || row.lop_calculation_basis),
      "Basic + DA Earned": row.basic_da_earned,
      "Basic + DA for PF": row.basic_da_for_pf,
      "Per Day Salary": row.per_day_salary,
      "Gross Earned": row.gross_earned,
      "Employee PF": row.employee_pf || row.pf_employee,
      "Employer PF": row.employer_pf || row.pf_employer,
      "ESI": row.esi_employee,
      "PT": row.professional_tax,
      "TDS": row.tds,
      "Food & Other Deduction": row.food_other_deduction,
      "Advance": row.advance_deduction,
      "Total Deductions": row.total_deductions,
      "Payable After Deduction": row.payable_after_deduction,
      "Total Earnings": row.total_earnings,
      "Bonus / Incentive": row.bonus_incentive,
      "OT Amount": row.ot_amount,
      "Other Deductions": row.other_deduction,
      "Net Payable": row.net_payable,
      "Payment Status": processingStatusLabel(row.payment_status),
      "Remarks": row.remarks || ""
    }))
  };
}

router.get("/processing-settings", async (req, res, next) => {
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
    res.json({ success: true, data: await loadProcessingSettings(entityId) });
  } catch (error) {
    handlePayrollRouteError(error, res, next);
  }
});

router.put("/processing-settings", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    const basis = normalizeToken(req.body?.lop_calculation_basis || "calendar_days");
    if (!LOP_BASIS_VALUES.has(basis)) {
      res.status(422).json({ detail: { message: "Select a valid LOP Calculation Basis.", errors: { lop_calculation_basis: "Select Calendar Days or Working Days." } } });
      return;
    }
    const existingSettings = await loadProcessingSettings(entityId);
    const treatment = MISSED_PUNCH_TREATMENT_VALUES.has(normalizeToken(req.body?.missed_punch_payroll_treatment))
      ? normalizeToken(req.body?.missed_punch_payroll_treatment)
      : existingSettings.missed_punch_payroll_treatment;
    res.json({
      success: true,
      data: await saveProcessingSettings({
        entityId,
        lopCalculationBasis: basis,
        missedPunchTreatment: treatment,
        userId: parseUserId(req)
      }),
      message: "Payroll processing settings saved successfully."
    });
  } catch (error) {
    handlePayrollRouteError(error, res, next);
  }
});

router.get("/monthly-processing", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    const { payrollMonth, error } = validateMonth(req.query.month || req.query.payroll_month);
    if (error) {
      res.status(422).json({ detail: { message: error, errors: { payroll_month: error } } });
      return;
    }
    const paymentStatus = nullableString(req.query.payment_status);
    if (paymentStatus && !PAYMENT_STATUS_VALUES.has(paymentStatus)) {
      res.status(422).json({ detail: { message: "Select a valid payment status.", errors: { payment_status: "Invalid payment status." } } });
      return;
    }
    const settings = await loadProcessingSettings(entityId);
    const rows = await loadProcessingRows({
      entityId,
      payrollMonth,
      department: nullableString(req.query.department),
      employeeCategory: nullableString(req.query.employee_category),
      paymentStatus,
      settings
    });
    res.json({ success: true, data: rows, settings });
  } catch (error) {
    handlePayrollRouteError(error, res, next);
  }
});

router.post("/generate-payroll", async (req, res, next) => {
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
    const { payrollMonth, error } = validateMonth(req.body?.payroll_month);
    if (error) {
      res.status(422).json({ detail: { message: error, errors: { payroll_month: error } } });
      return;
    }
    const settings = await loadProcessingSettings(entityId);
    const basis = LOP_BASIS_VALUES.has(normalizeToken(req.body?.lop_calculation_basis))
      ? normalizeToken(req.body?.lop_calculation_basis)
      : settings.lop_calculation_basis;
    const missedPunchTreatment = MISSED_PUNCH_TREATMENT_VALUES.has(normalizeToken(req.body?.missed_punch_payroll_treatment))
      ? normalizeToken(req.body?.missed_punch_payroll_treatment)
      : settings.missed_punch_payroll_treatment;
    await saveProcessingSettings({ entityId, lopCalculationBasis: basis, missedPunchTreatment, userId: parseUserId(req) });
    const result = await generatePayroll({
      entityId,
      payrollMonth,
      department: nullableString(req.body?.department),
      employeeCategory: nullableString(req.body?.employee_category),
      lopBasis: basis,
      missedPunchTreatment,
      userId: parseUserId(req)
    });
    res.json({
      success: true,
      data: result,
      message: result.skipped_processed
        ? `Payroll generated. ${result.skipped_processed} processed row(s) were not overwritten.`
        : "Payroll generated successfully."
    });
  } catch (error) {
    handlePayrollRouteError(error, res, next);
  }
});

router.post("/regenerate-payroll", async (req, res, next) => {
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
    const { payrollMonth, error } = validateMonth(req.body?.payroll_month);
    if (error) {
      res.status(422).json({ detail: { message: error, errors: { payroll_month: error } } });
      return;
    }
    const settings = await loadProcessingSettings(entityId);
    const basis = LOP_BASIS_VALUES.has(normalizeToken(req.body?.lop_calculation_basis))
      ? normalizeToken(req.body?.lop_calculation_basis)
      : settings.lop_calculation_basis;
    const missedPunchTreatment = MISSED_PUNCH_TREATMENT_VALUES.has(normalizeToken(req.body?.missed_punch_payroll_treatment))
      ? normalizeToken(req.body?.missed_punch_payroll_treatment)
      : settings.missed_punch_payroll_treatment;
    await saveProcessingSettings({ entityId, lopCalculationBasis: basis, missedPunchTreatment, userId: parseUserId(req) });
    const result = await generatePayroll({
      entityId,
      payrollMonth,
      department: nullableString(req.body?.department),
      employeeCategory: nullableString(req.body?.employee_category),
      lopBasis: basis,
      missedPunchTreatment,
      userId: parseUserId(req)
    });
    res.json({
      success: true,
      data: result,
      message: result.skipped_processed
        ? `Payroll regenerated. ${result.skipped_processed} processed row(s) were not overwritten.`
        : "Payroll regenerated successfully."
    });
  } catch (error) {
    handlePayrollRouteError(error, res, next);
  }
});

router.get("/monthly-processing/export", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.query.entity_id);
    const { payrollMonth, error } = validateMonth(req.query.month || req.query.payroll_month);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (error) {
      res.status(422).json({ detail: { message: error, errors: { payroll_month: error } } });
      return;
    }
    const settings = await loadProcessingSettings(entityId);
    const rows = await loadProcessingRows({
      entityId,
      payrollMonth,
      department: nullableString(req.query.department),
      employeeCategory: nullableString(req.query.employee_category),
      paymentStatus: nullableString(req.query.payment_status),
      settings
    });
    res.json({ success: true, data: exportProcessingRows(rows, settings.lop_calculation_basis) });
  } catch (error) {
    next(error);
  }
});

router.post("/monthly-processing/import", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const commit = Boolean(req.body?.commit);
    const rowErrors = [];
    const validRows = [];
    for (const [index, row] of rows.entries()) {
      const rowNumber = index + 2;
      const employeeCode = nullableString(readImportValue(row, "Employee Code"));
      const payrollMonth = nullableString(readImportValue(row, "Payroll Month"));
      const { error } = validateMonth(payrollMonth);
      const errors = [];
      if (!employeeCode) errors.push("Employee Code is required.");
      if (error) errors.push(error);
      const parseImportAmount = (label, value) => {
        const token = String(value ?? "").trim();
        if (!token) return 0;
        const parsed = Number(token);
        if (!Number.isFinite(parsed) || parsed < 0) {
          errors.push(`${label} must be a valid non-negative number.`);
          return 0;
        }
        return parsed;
      };
      const normalized = {};
      const combinedBonus = readImportValue(row, "Bonus / Incentive", "Bonus Incentive");
      normalized.bonus_incentive = combinedBonus
        ? parseImportAmount("Bonus / Incentive", combinedBonus)
        : parseImportAmount("Bonus", readImportValue(row, "Bonus")) + parseImportAmount("Incentive", readImportValue(row, "Incentive"));
      normalized.ot_amount = parseImportAmount("OT Amount", readImportValue(row, "OT Amount"));
      normalized.food_other_deduction = parseImportAmount("Food & Other Deduction", readImportValue(row, "Food & Other Deduction", "Food Other Deduction", "Food Deduction"));
      normalized.advance_deduction = parseImportAmount("Advance", readImportValue(row, "Advance"));
      normalized.loan_recovery = parseImportAmount("Loan Recovery", readImportValue(row, "Loan Recovery"));
      normalized.other_deduction = parseImportAmount("Other Deductions", readImportValue(row, "Other Deductions", "Other Deduction"));
      let processingRow = null;
      let assignmentRow = null;
      if (!errors.length) {
        const employeeResult = await pool.query(
          `
            SELECT id
            FROM payroll_master_records
            WHERE entity_id = $1
              AND master_type = 'employee'
              AND deleted_at IS NULL
              AND (lower(record_code) = lower($2) OR lower(payload->>'employee_code') = lower($2))
            LIMIT 1
          `,
          [entityId, employeeCode]
        );
        if (!employeeResult.rows[0]) {
          errors.push("Employee Code does not exist.");
        } else {
          const employeeId = employeeResult.rows[0].id;
          processingRow = (await pool.query(
            `
              SELECT *
              FROM payroll_monthly_processing
              WHERE entity_id = $1 AND employee_id = $2 AND payroll_month = $3
              LIMIT 1
            `,
            [entityId, employeeId, payrollMonth]
          )).rows[0];
          if (processingRow?.payment_status === "processed") {
            errors.push("Processed payroll row cannot be imported.");
          }
          if (!processingRow) {
            assignmentRow = await loadActiveAssignmentForEmployee(entityId, payrollMonth, employeeId);
            if (!assignmentRow) errors.push("Active salary assignment does not exist for employee and month.");
          }
        }
      }
      if (errors.length) rowErrors.push({ row_number: rowNumber, employee_code: employeeCode || "", errors });
      else validRows.push({ row_number: rowNumber, payroll_month: payrollMonth, row: processingRow, assignment: assignmentRow, values: normalized });
    }

    const imported = [];
    if (commit && validRows.length) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const settings = await loadProcessingSettings(entityId);
        for (const item of validRows) {
          let sourceRow = item.row;
          if (!sourceRow && item.assignment) {
            sourceRow = await createPayrollRowForImport(client, {
              entityId,
              payrollMonth: item.payroll_month,
              assignment: item.assignment,
              lopBasis: settings.lop_calculation_basis,
              missedPunchTreatment: settings.missed_punch_payroll_treatment,
              userId: parseUserId(req)
            });
          }
          if (!sourceRow) continue;
          const nextRow = recalculateProcessingRow({ ...sourceRow, ...item.values });
          const { rows: updated } = await client.query(
            `
              UPDATE payroll_monthly_processing
              SET bonus_incentive = $1,
                  ot_amount = $2,
                  advance_deduction = $3,
                  loan_recovery = $4,
                  food_other_deduction = $5,
                  other_deduction = $6,
                  gross_earnings = $7,
                  gross_salary = $8,
                  basic_da = $9,
                  worked_days = $10,
                  basic_da_earned = $11,
                  basic_da_for_pf = $12,
                  per_day_salary = $13,
                  gross_earned = $14,
                  employee_pf = $15,
                  employer_pf = $16,
                  pf_employee = $17,
                  pf_employer = $18,
                  total_deductions = $19,
                  payable_after_deduction = $20,
                  total_earnings = $21,
                  net_payable = $22,
                  processing_status = 'import_adjusted',
                  updated_by = $23,
                  updated_at = NOW()
              WHERE id = $24 AND entity_id = $25 AND payment_status <> 'processed'
              RETURNING *
            `,
            [
              nextRow.bonus_incentive,
              nextRow.ot_amount,
              nextRow.advance_deduction,
              nextRow.loan_recovery,
              nextRow.food_other_deduction,
              nextRow.other_deduction,
              nextRow.gross_earnings,
              nextRow.gross_salary,
              nextRow.basic_da,
              nextRow.worked_days,
              nextRow.basic_da_earned,
              nextRow.basic_da_for_pf,
              nextRow.per_day_salary,
              nextRow.gross_earned,
              nextRow.employee_pf,
              nextRow.employer_pf,
              nextRow.pf_employee,
              nextRow.pf_employer,
              nextRow.total_deductions,
              nextRow.payable_after_deduction,
              nextRow.total_earnings,
              nextRow.net_payable,
              parseUserId(req),
              sourceRow.id,
              entityId
            ]
          );
          if (updated[0]) {
            const serialized = serializeProcessingRow(updated[0]);
            imported.push(serialized);
            await auditProcessingChange(client, {
              entityId,
              payrollMonth: serialized.payroll_month,
              rowId: serialized.id,
              employeeId: serialized.employee_id,
              action: "import_adjustment",
              previousValue: sourceRow,
              newValue: serialized,
              userId: parseUserId(req)
            });
          }
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
    res.json({
      success: true,
      data: {
        total_rows: rows.length,
        valid_rows: validRows.length,
        error_rows: rowErrors.length,
        row_errors: rowErrors,
        imported
      },
      message: commit ? "Payroll import completed." : "Payroll import preview completed."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/monthly-processing/:id", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.query.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    if (!entityId || !recordId) {
      res.status(400).json({ detail: "entity_id and valid payroll row id are required." });
      return;
    }
    const row = await getProcessingRow(entityId, recordId);
    if (!row) {
      res.status(404).json({ detail: "Payroll row not found." });
      return;
    }
    res.json({ success: true, data: row });
  } catch (error) {
    next(error);
  }
});

router.put("/monthly-processing/:id", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    if (!entityId || !recordId) {
      res.status(400).json({ detail: "entity_id and valid payroll row id are required." });
      return;
    }
    const current = await getProcessingRow(entityId, recordId);
    if (!current) {
      res.status(404).json({ detail: "Payroll row not found." });
      return;
    }
    if (current.payment_status === "processed") {
      res.status(409).json({ detail: "Processed payroll row cannot be edited." });
      return;
    }
    const nextRow = recalculateProcessingRow({
      ...current,
      bonus_incentive: normalizeDecimal(req.body?.bonus_incentive, current.bonus_incentive),
      ot_amount: normalizeDecimal(req.body?.ot_amount, current.ot_amount),
      food_other_deduction: normalizeDecimal(req.body?.food_other_deduction, current.food_other_deduction),
      other_deduction: normalizeDecimal(req.body?.other_deduction, current.other_deduction),
      remarks: nullableString(req.body?.remarks)
    });
    await client.query("BEGIN");
    const { rows } = await client.query(
      `
        UPDATE payroll_monthly_processing
        SET bonus_incentive = $1,
            ot_amount = $2,
            gross_earnings = $3,
            food_other_deduction = $4,
            other_deduction = $5,
            gross_salary = $6,
            basic_da = $7,
            worked_days = $8,
            basic_da_earned = $9,
            basic_da_for_pf = $10,
            per_day_salary = $11,
            gross_earned = $12,
            employee_pf = $13,
            employer_pf = $14,
            pf_employee = $15,
            pf_employer = $16,
            total_deductions = $17,
            payable_after_deduction = $18,
            total_earnings = $19,
            net_payable = $20,
            remarks = $21,
            processing_status = 'manual_adjusted',
            updated_by = $22,
            updated_at = NOW()
        WHERE id = $23 AND entity_id = $24
        RETURNING *
      `,
      [
        nextRow.bonus_incentive,
        nextRow.ot_amount,
        nextRow.gross_earnings,
        nextRow.food_other_deduction,
        nextRow.other_deduction,
        nextRow.gross_salary,
        nextRow.basic_da,
        nextRow.worked_days,
        nextRow.basic_da_earned,
        nextRow.basic_da_for_pf,
        nextRow.per_day_salary,
        nextRow.gross_earned,
        nextRow.employee_pf,
        nextRow.employer_pf,
        nextRow.pf_employee,
        nextRow.pf_employer,
        nextRow.total_deductions,
        nextRow.payable_after_deduction,
        nextRow.total_earnings,
        nextRow.net_payable,
        nextRow.remarks,
        parseUserId(req),
        recordId,
        entityId
      ]
    );
    const updated = serializeProcessingRow(rows[0]);
    await auditProcessingChange(client, {
      entityId,
      payrollMonth: updated.payroll_month,
      rowId: updated.id,
      employeeId: updated.employee_id,
      action: "edit_payroll_row",
      previousValue: current,
      newValue: updated,
      remarks: updated.remarks,
      userId: parseUserId(req)
    });
    await client.query("COMMIT");
    res.json({ success: true, data: updated, message: "Payroll row updated successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.patch("/monthly-processing/:id/payment-status", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    const paymentStatus = normalizeToken(req.body?.payment_status);
    if (!entityId || !recordId) {
      res.status(400).json({ detail: "entity_id and valid payroll row id are required." });
      return;
    }
    if (!PAYMENT_STATUS_VALUES.has(paymentStatus)) {
      res.status(422).json({ detail: { message: "Select a valid payment status.", errors: { payment_status: "Invalid payment status." } } });
      return;
    }
    const current = await getProcessingRow(entityId, recordId);
    if (!current) {
      res.status(404).json({ detail: "Payroll row not found." });
      return;
    }
    await client.query("BEGIN");
    const { rows } = await client.query(
      `
        UPDATE payroll_monthly_processing
        SET payment_status = $1,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4
        RETURNING *
      `,
      [paymentStatus, parseUserId(req), recordId, entityId]
    );
    const updated = serializeProcessingRow(rows[0]);
    await auditProcessingChange(client, {
      entityId,
      payrollMonth: updated.payroll_month,
      rowId: updated.id,
      employeeId: updated.employee_id,
      action: "update_payment_status",
      previousValue: { payment_status: current.payment_status },
      newValue: { payment_status: updated.payment_status },
      remarks: nullableString(req.body?.remarks),
      userId: parseUserId(req)
    });
    await client.query("COMMIT");
    res.json({ success: true, data: updated, message: "Payment status updated successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.delete("/monthly-processing/:id", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.query.entity_id ?? req.body?.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    if (!entityId || !recordId) {
      res.status(400).json({ detail: "entity_id and valid payroll row id are required." });
      return;
    }
    const current = await getProcessingRow(entityId, recordId);
    if (!current) {
      res.status(404).json({ detail: "Payroll row not found." });
      return;
    }
    if (current.payment_status !== "pending") {
      res.status(409).json({ detail: "Payroll already processed and cannot be deleted." });
      return;
    }
    await client.query("BEGIN");
    await client.query(`DELETE FROM payroll_monthly_processing WHERE id = $1 AND entity_id = $2`, [recordId, entityId]);
    await auditProcessingChange(client, {
      entityId,
      payrollMonth: current.payroll_month,
      rowId: null,
      employeeId: current.employee_id,
      action: "delete_payroll_row",
      previousValue: current,
      remarks: "Pending payroll row deleted.",
      userId: parseUserId(req)
    });
    await client.query("COMMIT");
    res.json({ success: true, data: current, message: "Payroll row deleted successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.get("/", async (req, res, next) => {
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
    if (req.query.month) {
      params.push(String(req.query.month));
      where.push(`payroll_month = $${params.length}`);
    }

    const { rows } = await pool.query(
      `
        SELECT *
        FROM payroll_salary_advice_batches
        WHERE ${where.join(" AND ")}
        ORDER BY updated_at DESC, id DESC
      `,
      params
    );

    const batches = rows.map((row) => serializeBatch(row));
    const activeBatch = rows[0] ? await loadBatchWithLines(entityId, rows[0].id) : null;

    res.json({ success: true, data: { batches, active_batch: activeBatch } });
  } catch (error) {
    next(error);
  }
});

router.post("/generate-draft", async (req, res, next) => {
  const client = await pool.connect();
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

    const { payrollMonth, error } = validateMonth(req.body?.payroll_month);
    if (error) {
      res.status(422).json({ detail: { message: error, errors: { payroll_month: error } } });
      return;
    }

    const department = nullableString(req.body?.department);
    const employeeGroup = nullableString(req.body?.employee_group);
    const employees = await loadEmployees(entityId, department);

    await client.query("BEGIN");
    const batchResult = await client.query(
      `
        INSERT INTO payroll_salary_advice_batches (
          entity_id, payroll_month, department, employee_group, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, 'draft', $5::jsonb, $6, $7)
        RETURNING *
      `,
      [
        entityId,
        payrollMonth,
        department,
        employeeGroup,
        JSON.stringify({
          note: "Draft salary advice only. Final payout, payslip, and statutory filing are not triggered.",
          generated_from: ["employee_master", "salary_structure", "attendance_summary", "approved_inputs"]
        }),
        parseUserId(req),
        parseUserId(req)
      ]
    );
    const batch = batchResult.rows[0];

    for (const employee of employees) {
      const payload = employee.payload || {};
      const payDays = normalizeDecimal(payload.pay_days, 0);
      const lopDays = normalizeDecimal(payload.lop_days, 0);
      await client.query(
        `
          INSERT INTO payroll_salary_advice_lines (
            batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
            pay_days, lop_days, earnings_placeholder, deductions_placeholder, reimbursements,
            loan_advance_recovery_placeholder, draft_net_payable_placeholder, status, payload
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, 0, 0, 0, 'draft_advice', $10::jsonb)
        `,
        [
          batch.id,
          entityId,
          employee.id,
          employee.record_code,
          employee.display_name || payload.display_name || payload.employee_name,
          payload.department || null,
          payload.designation || null,
          payDays,
          lopDays,
          JSON.stringify({
            source_employee_payload: payload,
            draft_note: "Values are editable placeholders. Salary calculation is intentionally not finalized in Phase 2."
          })
        ]
      );
    }

    await client.query("COMMIT");
    const fullBatch = await loadBatchWithLines(entityId, batch.id);
    res.json({ success: true, data: fullBatch, message: "Draft salary advice generated successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.post("/:id/save-draft", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!batchId) {
      res.status(400).json({ detail: "Valid salary advice batch id is required." });
      return;
    }

    const batch = await loadBatchWithLines(entityId, batchId);
    if (!batch) {
      res.status(404).json({ detail: "Salary advice batch not found." });
      return;
    }

    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE payroll_salary_advice_batches
        SET status = 'draft',
            payload = COALESCE(payload, '{}'::jsonb) || $1::jsonb,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4 AND deleted_at IS NULL
      `,
      [JSON.stringify({ last_action: "save_draft" }), parseUserId(req), batchId, entityId]
    );

    for (const line of lines) {
      const lineId = parsePositiveInteger(line?.id);
      if (!lineId) continue;
      await client.query(
        `
          UPDATE payroll_salary_advice_lines
          SET pay_days = $1,
              lop_days = $2,
              earnings_placeholder = $3,
              deductions_placeholder = $4,
              reimbursements = $5,
              loan_advance_recovery_placeholder = $6,
              draft_net_payable_placeholder = $7,
              status = 'draft_advice',
              payload = COALESCE(payload, '{}'::jsonb) || $8::jsonb,
              updated_at = NOW()
          WHERE id = $9 AND batch_id = $10 AND entity_id = $11
        `,
        [
          normalizeDecimal(line.pay_days),
          normalizeDecimal(line.lop_days),
          normalizeDecimal(line.earnings_placeholder),
          normalizeDecimal(line.deductions_placeholder),
          normalizeDecimal(line.reimbursements),
          normalizeDecimal(line.loan_advance_recovery_placeholder),
          normalizeDecimal(line.draft_net_payable_placeholder),
          JSON.stringify({ manual_adjustment_remarks: line.manual_adjustment_remarks || null }),
          lineId,
          batchId,
          entityId
        ]
      );
    }

    await client.query("COMMIT");
    const fullBatch = await loadBatchWithLines(entityId, batchId);
    res.json({ success: true, data: fullBatch, message: "Draft salary advice saved successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.post("/:id/lock-draft", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!batchId) {
      res.status(400).json({ detail: "Valid salary advice batch id is required." });
      return;
    }

    const updated = await pool.query(
      `
        UPDATE payroll_salary_advice_batches
        SET status = 'locked_for_review',
            payload = COALESCE(payload, '{}'::jsonb) || $1::jsonb,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4 AND deleted_at IS NULL
        RETURNING *
      `,
      [
        JSON.stringify({
          last_action: "lock_draft_for_review",
          note: "Draft locked for review only. Final payout is still not triggered."
        }),
        parseUserId(req),
        batchId,
        entityId
      ]
    );

    if (!updated.rowCount) {
      res.status(404).json({ detail: "Salary advice batch not found." });
      return;
    }

    await pool.query(
      `
        UPDATE payroll_salary_advice_lines
        SET status = 'locked_for_review',
            updated_at = NOW()
        WHERE batch_id = $1 AND entity_id = $2
      `,
      [batchId, entityId]
    );

    const fullBatch = await loadBatchWithLines(entityId, batchId);
    res.json({ success: true, data: fullBatch, message: "Draft salary advice locked for review successfully." });
  } catch (error) {
    next(error);
  }
});

export default router;
