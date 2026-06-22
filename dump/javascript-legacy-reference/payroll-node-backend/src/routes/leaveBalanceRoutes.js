import { Router } from "express";

import { pool } from "../config/db.js";
import { getPayrollAccessContext, isPayrollAdminContext } from "../services/accessControl.js";
import {
  listLeaveBalances,
  listLeaveLedger,
  recalculateLeaveBalancesForEmployee
} from "../services/leaveBalanceService.js";

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseNumber(value) {
  const parsed = Number(String(value ?? "0"));
  return Number.isFinite(parsed) ? parsed : 0;
}

function serializeDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function serializeRow(row) {
  return {
    ...row,
    opening_balance: parseNumber(row.opening_balance),
    accrued_leave: parseNumber(row.accrued_leave),
    used_leave: parseNumber(row.used_leave),
    pending_leave: parseNumber(row.pending_leave),
    available_balance: parseNumber(row.available_balance),
    lop_days: parseNumber(row.lop_days),
    credit: row.credit === undefined ? undefined : parseNumber(row.credit),
    debit: row.debit === undefined ? undefined : parseNumber(row.debit),
    balance: row.balance === undefined ? undefined : parseNumber(row.balance),
    payload: row.payload || {},
    created_at: serializeDateTime(row.created_at),
    updated_at: serializeDateTime(row.updated_at)
  };
}

function employeeFromMasterRow(row) {
  if (!row) return null;
  const payload = row.payload || {};
  return {
    id: row.id,
    employeeCode: String(payload.employee_code || row.record_code || "").trim().toUpperCase() || null,
    employeeName: String(payload.display_name || payload.employee_name || row.display_name || "").trim() || null,
    department: String(payload.department || payload.department_name || "").trim() || null,
    designation: String(payload.designation || payload.designation_name || "").trim() || null,
    leaveTemplate: String(payload.leave_template_mapping || payload.leave_template || "").trim() || null
  };
}

async function loadActiveEmployees(entityId, employeeId = null) {
  const params = [entityId];
  const where = [
    "entity_id = $1",
    "master_type = 'employee'",
    "deleted_at IS NULL",
    "is_active = TRUE",
    "lower(COALESCE(payload->>'employee_status', 'active')) NOT IN ('inactive', 'terminated', 'resigned', 'relieved', 'deleted')"
  ];
  if (employeeId) {
    params.push(employeeId);
    where.push(`id = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE ${where.join(" AND ")}
      ORDER BY display_name ASC, id ASC
    `,
    params
  );
  return rows.map(employeeFromMasterRow).filter(Boolean);
}

async function resolveLeaveAccess(req, res) {
  const entityId = parsePositiveInteger(req.query.entity_id ?? req.body?.entity_id);
  if (!entityId) {
    res.status(400).json({ detail: "entity_id is required." });
    return null;
  }
  const context = req.payrollAccess || await getPayrollAccessContext(req, entityId);
  if (!context.tracked) {
    res.status(403).json({ detail: "You do not have permission to access this leave resource." });
    return null;
  }
  if (isPayrollAdminContext(context)) {
    const requestedEmployeeId = parsePositiveInteger(req.query.employee_id);
    const employees = await loadActiveEmployees(entityId, requestedEmployeeId);
    return { entityId, context, employees, admin: true };
  }
  if (!context.employee?.id) {
    res.status(403).json({ detail: "No employee record is mapped to this user. Please contact Payroll Admin." });
    return null;
  }
  return { entityId, context, employees: [context.employee], admin: false };
}

async function syncRequestedEmployeeBalances(access, userId) {
  for (const employee of access.employees) {
    await recalculateLeaveBalancesForEmployee(access.entityId, employee, userId);
  }
}

router.get("/leave-balances", async (req, res, next) => {
  try {
    const access = await resolveLeaveAccess(req, res);
    if (!access) return;
    await syncRequestedEmployeeBalances(access, parsePositiveInteger(req.header("x-payroll-user-id")));
    const employee = access.admin && !req.query.employee_id ? null : access.employees[0];
    const rows = await listLeaveBalances(access.entityId, { employee });
    res.json({ success: true, data: rows.map(serializeRow) });
  } catch (error) {
    next(error);
  }
});

router.get("/leave-ledger", async (req, res, next) => {
  try {
    const access = await resolveLeaveAccess(req, res);
    if (!access) return;
    await syncRequestedEmployeeBalances(access, parsePositiveInteger(req.header("x-payroll-user-id")));
    const employee = access.admin && !req.query.employee_id ? null : access.employees[0];
    const rows = await listLeaveLedger(access.entityId, { employee });
    res.json({ success: true, data: rows.map(serializeRow) });
  } catch (error) {
    next(error);
  }
});

router.get("/leave-dashboard", async (req, res, next) => {
  try {
    const access = await resolveLeaveAccess(req, res);
    if (!access) return;
    await syncRequestedEmployeeBalances(access, parsePositiveInteger(req.header("x-payroll-user-id")));
    const employee = access.admin && !req.query.employee_id ? null : access.employees[0];
    const balances = await listLeaveBalances(access.entityId, { employee });
    const params = [access.entityId];
    const where = ["entity_id = $1", "deleted_at IS NULL"];
    if (employee?.id) {
      params.push(employee.id);
      where.push(`employee_id = $${params.length}`);
    }

    const { rows: statusRows } = await pool.query(
      `
        SELECT status, COUNT(*)::int AS count
        FROM payroll_leave_applications
        WHERE ${where.join(" AND ")}
        GROUP BY status
      `,
      params
    );
    const countByStatus = Object.fromEntries(statusRows.map((row) => [String(row.status || "").toLowerCase(), Number(row.count || 0)]));
    const totals = balances.reduce(
      (sum, row) => ({
        available_leave: sum.available_leave + parseNumber(row.available_balance),
        pending_leave: sum.pending_leave + parseNumber(row.pending_leave),
        used_leave: sum.used_leave + parseNumber(row.used_leave),
        lop_days: sum.lop_days + parseNumber(row.lop_days)
      }),
      { available_leave: 0, pending_leave: 0, used_leave: 0, lop_days: 0 }
    );

    res.json({
      success: true,
      data: {
        role: access.admin ? "admin" : "user",
        cards: {
          ...totals,
          total_leave_requests: Object.values(countByStatus).reduce((total, value) => total + Number(value || 0), 0),
          pending_requests: countByStatus.pending || 0,
          approved_requests: countByStatus.approved || 0,
          rejected_requests: countByStatus.rejected || 0,
          cancelled_requests: countByStatus.cancelled || 0
        },
        balances: balances.map(serializeRow)
      }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
