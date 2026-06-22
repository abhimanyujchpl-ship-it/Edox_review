import { pool } from "../config/db.js";

const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeToken(value) {
  return String(value ?? "").trim().toLowerCase();
}

function nullableString(value, { upper = false } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseNumber(raw, fallback = 0) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const value = Number(String(raw).trim());
  return Number.isFinite(value) ? value : fallback;
}

function parseBoolean(raw, fallback = false) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  const value = normalizeToken(raw);
  if (["true", "1", "yes", "y", "on"].includes(value)) return true;
  if (["false", "0", "no", "n", "off"].includes(value)) return false;
  return fallback;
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

function dateRange(startDate, endDate) {
  if (!YYYY_MM_DD_RE.test(String(startDate || "")) || !YYYY_MM_DD_RE.test(String(endDate || ""))) return [];
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];

  const dates = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 370) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function isInactiveStatus(value) {
  return ["inactive", "disabled", "terminated", "resigned", "relieved", "deleted"].includes(normalizeToken(value));
}

function isActiveEmployee(row) {
  return row?.is_active !== false && !isInactiveStatus(row?.payload?.employee_status);
}

function isActiveLeaveType(row) {
  return row?.is_active !== false && !isInactiveStatus(row?.payload?.status);
}

function employeeFromRow(row) {
  if (!row) return null;
  const payload = row.payload || {};
  return {
    id: row.id,
    employeeCode: nullableString(payload.employee_code || row.record_code, { upper: true }),
    employeeName: nullableString(payload.display_name || payload.employee_name || row.display_name),
    department: nullableString(payload.department || payload.department_name),
    designation: nullableString(payload.designation || payload.designation_name),
    leaveTemplate: nullableString(payload.leave_template_mapping || payload.leave_template || payload.leave_template_name)
  };
}

function leaveTypeFromRow(row) {
  if (!row) return null;
  const payload = row.payload || {};
  const leaveTypeName = nullableString(payload.leave_type_name || row.display_name);
  const leaveTypeCode = nullableString(payload.leave_type_code || row.record_code, { upper: true });
  return {
    id: row.id,
    leaveTypeName,
    leaveTypeCode,
    paidUnpaid: nullableString(payload.paid_unpaid || "Paid"),
    annualQuota: parseNumber(payload.annual_quota, 0),
    monthlyAccrual: parseNumber(payload.monthly_accrual, 0),
    carryForwardAllowed: parseBoolean(payload.carry_forward_allowed, false),
    carryForwardLimit: parseNumber(payload.carry_forward_limit, 0),
    requiresAttachment: parseBoolean(payload.requires_attachment, false),
    requiresApproval: parseBoolean(payload.requires_approval, true),
    payload
  };
}

function employeeMatchesApplication(row, employee) {
  if (!row || !employee) return false;
  const rowEmployeeId = String(row.employee_id || row.payload?.employee_id || "").trim();
  const rowEmployeeCode = nullableString(row.employee_code || row.payload?.employee_code, { upper: true });
  const rowEmployeeName = normalizeToken(row.employee_name || row.payload?.employee_name);
  return Boolean(
    (employee.id && rowEmployeeId === String(employee.id)) ||
      (employee.employeeCode && rowEmployeeCode === employee.employeeCode) ||
      (employee.employeeName && rowEmployeeName === normalizeToken(employee.employeeName))
  );
}

function leaveTypeMatchesApplication(rowOrPayload, leaveType) {
  const payload = rowOrPayload?.payload || rowOrPayload || {};
  const token = normalizeToken(payload.leave_type);
  const code = normalizeToken(leaveType.leaveTypeCode);
  const name = normalizeToken(leaveType.leaveTypeName);
  return Boolean(token && (token === code || token === name || token.includes(code) || token.includes(name)));
}

function isUnpaidLeave(payload, leaveType = null) {
  const text = [
    payload.leave_type,
    payload.paid_unpaid,
    payload.leave_payment_type,
    leaveType?.paidUnpaid,
    leaveType?.leaveTypeName,
    leaveType?.leaveTypeCode
  ].map(normalizeToken).join(" ");
  return text.includes("unpaid") || text.includes("loss of pay") || /\blop\b/.test(text) || /\blwp\b/.test(text);
}

function calculateLeaveDays(payload, holidayDates = new Set()) {
  const dates = dateRange(payload.from_date, payload.to_date);
  if (!dates.length) return 0;
  if (parseBoolean(payload.half_day, false) && payload.from_date === payload.to_date) return 0.5;
  return dates.filter((dateText) => {
    const day = new Date(`${dateText}T00:00:00`).getDay();
    return day !== 0 && !holidayDates.has(dateText);
  }).length;
}

function overlapDates(leftFrom, leftTo, rightFrom, rightTo) {
  if (!leftFrom || !leftTo || !rightFrom || !rightTo) return false;
  return String(leftFrom) <= String(rightTo) && String(rightFrom) <= String(leftTo);
}

function currentBalanceYear() {
  return new Date().getFullYear();
}

async function loadEmployee(entityId, payload) {
  const employeeId = parsePositiveInteger(payload.employee_id);
  const employeeCode = nullableString(payload.employee_code, { upper: true });
  const employeeName = nullableString(payload.employee_name);
  const params = [entityId];
  const where = ["entity_id = $1", "master_type = 'employee'", "deleted_at IS NULL"];

  if (employeeId) {
    params.push(employeeId);
    where.push(`id = $${params.length}`);
  } else if (employeeCode) {
    params.push(employeeCode);
    where.push(`upper(COALESCE(payload->>'employee_code', record_code, '')) = upper($${params.length})`);
  } else if (employeeName) {
    params.push(employeeName);
    where.push(`lower(COALESCE(payload->>'display_name', payload->>'employee_name', display_name, '')) = lower($${params.length})`);
  } else {
    return null;
  }

  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `,
    params
  );
  return rows[0] || null;
}

async function loadActiveLeaveTypes(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'leave_type'
        AND deleted_at IS NULL
      ORDER BY display_name ASC, id ASC
    `,
    [entityId]
  );
  return rows.filter(isActiveLeaveType).map(leaveTypeFromRow).filter(Boolean);
}

async function loadHolidayDates(entityId) {
  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'holiday'
        AND is_active = TRUE
        AND deleted_at IS NULL
    `,
    [entityId]
  );
  return new Set(rows.map((row) => String(row.payload?.holiday_date || "").trim()).filter((value) => YYYY_MM_DD_RE.test(value)));
}

async function loadLeaveTemplateQuotaMap(entityId, templateValue) {
  const templateToken = normalizeToken(templateValue);
  if (!templateToken) return new Map();
  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'leave_template'
        AND deleted_at IS NULL
        AND (
          lower(display_name) = lower($2)
          OR lower(record_code) = lower($2)
          OR lower(payload->>'template_name') = lower($2)
          OR lower(payload->>'template_code') = lower($2)
        )
      ORDER BY is_active DESC, updated_at DESC, id DESC
      LIMIT 1
    `,
    [entityId, templateValue]
  );

  const quotas = parseJsonish(rows[0]?.payload?.leave_type_quotas || rows[0]?.payload?.leave_types);
  const quotaMap = new Map();
  const entries = Array.isArray(quotas)
    ? quotas
    : quotas && typeof quotas === "object"
      ? Object.entries(quotas).map(([key, value]) => ({ leave_type: key, quota: value }))
      : [];

  for (const item of entries) {
    const key = normalizeToken(item.leave_type || item.leave_type_code || item.code || item.name);
    if (!key) continue;
    quotaMap.set(key, parseNumber(item.quota ?? item.annual_quota ?? item.days, 0));
  }
  return quotaMap;
}

function resolveOpeningAndAccrual(leaveType, quotaMap, monthNumber) {
  const quotaKeyCode = normalizeToken(leaveType.leaveTypeCode);
  const quotaKeyName = normalizeToken(leaveType.leaveTypeName);
  const templateQuota = quotaMap.get(quotaKeyCode) ?? quotaMap.get(quotaKeyName);
  if (templateQuota !== undefined && templateQuota !== null) {
    return { openingBalance: templateQuota, accruedLeave: 0 };
  }
  if (leaveType.annualQuota > 0) return { openingBalance: leaveType.annualQuota, accruedLeave: 0 };
  return { openingBalance: 0, accruedLeave: leaveType.monthlyAccrual > 0 ? leaveType.monthlyAccrual * monthNumber : 0 };
}

async function loadEmployeeLeaveApplications(entityId, employee, year) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_leave_applications
      WHERE entity_id = $1
        AND deleted_at IS NULL
        AND (
          employee_id = $2
          OR upper(COALESCE(employee_code, payload->>'employee_code', '')) = upper($3)
          OR lower(COALESCE(employee_name, payload->>'employee_name', '')) = lower($4)
        )
        AND COALESCE(payload->>'from_date', to_char(operation_date, 'YYYY-MM-DD'), '') LIKE $5
      ORDER BY created_at ASC, id ASC
    `,
    [entityId, employee.id || 0, employee.employeeCode || "", employee.employeeName || "", `${year}-%`]
  );
  return rows;
}

async function upsertOpeningLedger({ entityId, employee, leaveType, openingBalance, balance, userId }) {
  if (openingBalance <= 0) return;
  const exists = await pool.query(
    `
      SELECT 1
      FROM payroll_leave_ledger
      WHERE entity_id = $1
        AND employee_id = $2
        AND lower(COALESCE(leave_type_code, '')) = lower($3)
        AND transaction_type = 'Opening Balance'
        AND reference_type = 'leave_balance'
      LIMIT 1
    `,
    [entityId, employee.id, leaveType.leaveTypeCode || ""]
  );
  if (exists.rowCount) return;
  await pool.query(
    `
      INSERT INTO payroll_leave_ledger (
        entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
        leave_type_name, transaction_type, credit, debit, balance, reference_type, remarks, created_by, updated_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'Opening Balance', $8, 0, $9, 'leave_balance', 'Opening balance initialized from leave setup.', $10, $11)
    `,
    [
      entityId,
      employee.id,
      employee.employeeCode,
      employee.employeeName,
      leaveType.id,
      leaveType.leaveTypeCode,
      leaveType.leaveTypeName,
      openingBalance,
      balance,
      userId || null,
      userId || null
    ]
  );
}

async function writeApplicationLedger({ entityId, employee, leaveType, applicationId, status, days, balance, userId }) {
  const statusToken = normalizeToken(status);
  const typeByStatus = {
    pending: "Leave Applied",
    approved: "Leave Approved",
    rejected: "Leave Rejected",
    cancelled: "Leave Cancelled"
  };
  const transactionType = typeByStatus[statusToken];
  if (!transactionType) return;

  const exists = await pool.query(
    `
      SELECT 1
      FROM payroll_leave_ledger
      WHERE entity_id = $1
        AND reference_type = 'leave_application'
        AND reference_id = $2
        AND transaction_type = $3
      LIMIT 1
    `,
    [entityId, applicationId, transactionType]
  );
  if (exists.rowCount) return;

  await pool.query(
    `
      INSERT INTO payroll_leave_ledger (
        entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
        leave_type_name, transaction_type, credit, debit, balance, reference_type, reference_id,
        remarks, created_by, updated_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'leave_application', $12, $13, $14, $15)
    `,
    [
      entityId,
      employee.id,
      employee.employeeCode,
      employee.employeeName,
      leaveType.id,
      leaveType.leaveTypeCode,
      leaveType.leaveTypeName,
      transactionType,
      statusToken === "rejected" || statusToken === "cancelled" ? days : 0,
      statusToken === "pending" || statusToken === "approved" ? days : 0,
      balance,
      applicationId,
      `${transactionType} for ${days} day(s).`,
      userId || null,
      userId || null
    ]
  );
}

export async function recalculateLeaveBalancesForEmployee(entityId, employeeInput, userId = null) {
  const employeeRow = await loadEmployee(entityId, employeeInput?.id ? { employee_id: employeeInput.id } : (employeeInput || {}));
  if (!isActiveEmployee(employeeRow)) return [];
  const employee = employeeFromRow(employeeRow);
  if (!employee?.id) return [];

  const year = currentBalanceYear();
  const monthNumber = new Date().getMonth() + 1;
  const leaveTypes = await loadActiveLeaveTypes(entityId);
  const applications = await loadEmployeeLeaveApplications(entityId, employee, year);
  const quotaMap = await loadLeaveTemplateQuotaMap(entityId, employee.leaveTemplate);
  const holidayDates = await loadHolidayDates(entityId);
  const balances = [];

  for (const leaveType of leaveTypes) {
    const { openingBalance, accruedLeave } = resolveOpeningAndAccrual(leaveType, quotaMap, monthNumber);
    let usedLeave = 0;
    let pendingLeave = 0;
    let lopDays = 0;

    const matchingApplications = applications.filter((row) => leaveTypeMatchesApplication(row, leaveType));
    for (const row of matchingApplications) {
      const payload = row.payload || {};
      const days = parseNumber(payload.leave_days, calculateLeaveDays(payload, holidayDates));
      const status = normalizeToken(row.status || payload.status);
      const unpaid = isUnpaidLeave(payload, leaveType);
      const rowLopDays = parseNumber(payload.lop_days, unpaid ? days : 0);

      if (status === "pending") {
        pendingLeave += unpaid ? 0 : days;
      }
      if (status === "approved") {
        lopDays += rowLopDays;
        usedLeave += unpaid ? 0 : Math.max(days - rowLopDays, 0);
      }
    }

    const availableBalance = Math.max(openingBalance + accruedLeave - usedLeave - pendingLeave, 0);
    const payload = {
      formula: "Opening + Accrued - Approved Used - Pending Blocked",
      leave_template: employee.leaveTemplate || null
    };
    const { rows } = await pool.query(
      `
        INSERT INTO payroll_leave_balances (
          entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
          leave_type_name, balance_year, opening_balance, accrued_leave, used_leave, pending_leave,
          available_balance, lop_days, payload, is_active, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, TRUE, $16, $17)
        ON CONFLICT (entity_id, employee_id, lower(leave_type_code), balance_year)
        WHERE leave_type_code IS NOT NULL
        DO UPDATE SET
          employee_code = EXCLUDED.employee_code,
          employee_name = EXCLUDED.employee_name,
          leave_type_id = EXCLUDED.leave_type_id,
          leave_type_name = EXCLUDED.leave_type_name,
          opening_balance = EXCLUDED.opening_balance,
          accrued_leave = EXCLUDED.accrued_leave,
          used_leave = EXCLUDED.used_leave,
          pending_leave = EXCLUDED.pending_leave,
          available_balance = EXCLUDED.available_balance,
          lop_days = EXCLUDED.lop_days,
          payload = EXCLUDED.payload,
          is_active = TRUE,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
        RETURNING *
      `,
      [
        entityId,
        employee.id,
        employee.employeeCode,
        employee.employeeName,
        leaveType.id,
        leaveType.leaveTypeCode,
        leaveType.leaveTypeName,
        year,
        openingBalance,
        accruedLeave,
        usedLeave,
        pendingLeave,
        availableBalance,
        lopDays,
        JSON.stringify(payload),
        userId,
        userId
      ]
    );
    const balanceRow = rows[0];
    balances.push(balanceRow);
    await upsertOpeningLedger({ entityId, employee, leaveType, openingBalance, balance: Number(balanceRow.available_balance || 0), userId });

    for (const row of matchingApplications) {
      const days = parseNumber(row.payload?.leave_days, calculateLeaveDays(row.payload || {}, holidayDates));
      await writeApplicationLedger({
        entityId,
        employee,
        leaveType,
        applicationId: row.id,
        status: row.status,
        days,
        balance: Number(balanceRow.available_balance || 0),
        userId
      });
    }
  }

  return balances;
}

export async function initializeLeaveBalancesForEmployeeRecord(entityId, employeePayload, userId = null) {
  const row = await loadEmployee(entityId, employeePayload || {});
  if (!isActiveEmployee(row)) return [];
  return recalculateLeaveBalancesForEmployee(entityId, employeeFromRow(row), userId);
}

export async function syncLeaveBalancesForApplication(entityId, applicationRowOrPayload, userId = null) {
  const payload = applicationRowOrPayload?.payload || applicationRowOrPayload || {};
  const row = await loadEmployee(entityId, payload);
  if (!isActiveEmployee(row)) return [];
  return recalculateLeaveBalancesForEmployee(entityId, employeeFromRow(row), userId);
}

export async function validateLeaveApplicationBusinessRules(entityId, payload, { recordId = null } = {}) {
  const errors = {};
  const employeeRow = await loadEmployee(entityId, payload);
  const employee = employeeFromRow(employeeRow);
  if (!employeeRow || !employee) {
    errors.employee_name = "Select a valid employee.";
    return errors;
  }
  if (!isActiveEmployee(employeeRow)) {
    errors.employee_name = "Cannot apply leave for an inactive employee.";
    return errors;
  }

  const leaveTypes = await loadActiveLeaveTypes(entityId);
  const leaveType = leaveTypes.find((row) => leaveTypeMatchesApplication(payload, row));
  if (!leaveType) {
    errors.leave_type = "Select a valid active leave type.";
    return errors;
  }

  if (leaveType.requiresAttachment && !nullableString(payload.attachment_placeholder || payload.attachment || payload.attachment_name)) {
    errors.attachment_placeholder = "Attachment is required for this leave type.";
  }

  const { rows } = await pool.query(
    `
      SELECT id, employee_id, employee_code, employee_name, status, payload
      FROM payroll_leave_applications
      WHERE entity_id = $1
        AND deleted_at IS NULL
        AND status IN ('pending', 'approved')
        AND ($2::integer IS NULL OR id <> $2::integer)
      ORDER BY id DESC
    `,
    [entityId, recordId]
  );
  const overlaps = rows.some((row) => (
    employeeMatchesApplication(row, employee) &&
    overlapDates(payload.from_date, payload.to_date, row.payload?.from_date, row.payload?.to_date)
  ));
  if (overlaps) {
    errors.from_date = "Leave overlaps an existing pending or approved leave request.";
  }

  const holidayDates = await loadHolidayDates(entityId);
  const requestedDays = parseNumber(payload.leave_days, calculateLeaveDays(payload, holidayDates));
  payload.leave_days = requestedDays;

  const currentBalances = await recalculateLeaveBalancesForEmployee(entityId, employee);
  const balanceRow = currentBalances.find((row) => normalizeToken(row.leave_type_code) === normalizeToken(leaveType.leaveTypeCode));
  const availableBalance = parseNumber(balanceRow?.available_balance, 0);
  if (!isUnpaidLeave(payload, leaveType) && requestedDays > availableBalance) {
    payload.insufficient_balance = true;
    payload.leave_payment_type = "partially_lop";
    payload.lop_days = Number((requestedDays - availableBalance).toFixed(2));
  } else if (isUnpaidLeave(payload, leaveType)) {
    payload.leave_payment_type = "unpaid";
    payload.lop_days = requestedDays;
  } else {
    payload.leave_payment_type = "paid";
    payload.lop_days = 0;
  }

  return errors;
}

export async function listLeaveBalances(entityId, { employee = null } = {}) {
  const params = [entityId, currentBalanceYear()];
  const where = ["entity_id = $1", "balance_year = $2"];
  if (employee?.id) {
    params.push(employee.id);
    where.push(`employee_id = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_leave_balances
      WHERE ${where.join(" AND ")}
      ORDER BY employee_name ASC, leave_type_name ASC
    `,
    params
  );
  return rows;
}

export async function listLeaveLedger(entityId, { employee = null } = {}) {
  const params = [entityId];
  const where = ["entity_id = $1"];
  if (employee?.id) {
    params.push(employee.id);
    where.push(`employee_id = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_leave_ledger
      WHERE ${where.join(" AND ")}
      ORDER BY transaction_date DESC, id DESC
    `,
    params
  );
  return rows;
}
