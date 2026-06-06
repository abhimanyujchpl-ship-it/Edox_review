import { Router } from "express";

import { pool } from "../config/db.js";

const router = Router();

const STATUTORY_REPORTS = new Set([
  "esic-flag-report",
  "epf-summary",
  "uan-flag-report",
  "epf-ecr-report",
  "esi-summary",
  "esic-return-report",
  "investment-declaration-report",
  "proof-of-investment-report",
  "tds-report"
]);

const ATTENDANCE_REPORTS = new Set([
  "live-tracking-report",
  "live-tracking-attendance-report",
  "gps-internet-compliance-report",
  "check-in-check-out-report",
  "biometric-punch-logs",
  "attendance-muster-roll",
  "attendance-muster",
  "employee-present-absent-status",
  "daily-in-out-report",
  "deviation-report",
  "monthly-check-in-check-out"
]);

const LEAVE_REPORTS = new Set([
  "applied-leaves-report",
  "employee-leave-balance",
  "leave-taken-and-balance",
  "leave-balance",
  "leave-register",
  "lop-report",
  "pending-leave-report",
  "monthly-leave-summary",
  "department-wise-leave-report"
]);

const REPORT_TITLES = {
  "payment-advice": "Payment Advice",
  "employee-pay-summary": "Employee Pay Summary",
  "payroll-liability-summary": "Payroll Liability Summary",
  "disbursement-report": "Disbursement Report",
  "disbursement": "Disbursement Report",
  "ctc-report": "CTC Report",
  "voucher-report": "Voucher Report",
  "missed-punch-report": "Missed Punch Report",
  "billing-report": "Billing Report",
  "applied-leaves-report": "Applied Leaves Report",
  "employee-leave-balance": "Employee Leave Balance",
  "leave-taken-and-balance": "Leave Taken and Balance",
  "leave-balance": "Leave Balance",
  "leave-register": "Leave Register",
  "lop-report": "LOP Report",
  "pending-leave-report": "Pending Leave Report",
  "monthly-leave-summary": "Monthly Leave Summary",
  "department-wise-leave-report": "Department-wise Leave Report"
};

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function normalizeRows(rows) {
  return rows.map((row) => {
    const next = {};
    for (const [key, value] of Object.entries(row)) {
      if (value instanceof Date) next[key] = value.toISOString().slice(0, 10);
      else if (typeof value === "bigint") next[key] = Number(value);
      else if (value && typeof value === "object" && !Array.isArray(value)) next[key] = value;
      else next[key] = value;
    }
    return next;
  });
}

function matchesText(row, fields, token) {
  if (!token) return true;
  const lowered = token.toLowerCase();
  return fields.some((field) => String(row[field] || "").toLowerCase().includes(lowered));
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(`SELECT 1 FROM companies WHERE id = $1 LIMIT 1`, [entityId]);
  return rowCount > 0;
}

function buildMonthWhere(alias, month, params) {
  if (!month) return "";
  params.push(month);
  return ` AND ${alias}.payroll_month = $${params.length}`;
}

async function paymentAdvice(entityId, month) {
  const params = [entityId];
  const monthWhere = buildMonthWhere("b", month, params);
  const { rows } = await pool.query(
    `
      SELECT l.employee_code, l.employee_name, l.department, l.designation, b.payroll_month,
             l.pay_days, l.lop_days, l.earnings_placeholder, l.deductions_placeholder,
             l.reimbursements, l.loan_advance_recovery_placeholder, l.draft_net_payable_placeholder,
             l.status
      FROM payroll_salary_advice_lines l
      JOIN payroll_salary_advice_batches b ON b.id = l.batch_id
      WHERE l.entity_id = $1 AND b.deleted_at IS NULL ${monthWhere}
      ORDER BY b.payroll_month DESC, l.employee_name ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function disbursement(entityId, month) {
  const params = [entityId];
  const monthWhere = buildMonthWhere("b", month, params);
  const { rows } = await pool.query(
    `
      SELECT b.payroll_month, l.employee_code, l.employee_name, l.department, l.designation,
             l.net_payable, l.payment_mode, l.payment_date, l.payment_reference,
             l.payment_remarks, l.status
      FROM payroll_payout_lines l
      JOIN payroll_payout_batches b ON b.id = l.payout_batch_id
      WHERE l.entity_id = $1 AND b.deleted_at IS NULL ${monthWhere}
      ORDER BY b.payroll_month DESC, l.employee_name ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function attendance(entityId, month, dateFrom, dateTo, status) {
  const params = [entityId];
  const where = ["entity_id = $1", "deleted_at IS NULL"];
  if (month) {
    params.push(month);
    where.push(`payroll_month = $${params.length}`);
  }
  if (dateFrom) {
    params.push(dateFrom);
    where.push(`operation_date >= $${params.length}`);
  }
  if (dateTo) {
    params.push(dateTo);
    where.push(`operation_date <= $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT employee_code, employee_name, payroll_month, operation_date AS attendance_date,
             payload->>'in_time' AS in_time,
             payload->>'out_time' AS out_time,
             payload->>'total_hours' AS total_hours,
             status,
             payload->>'remarks' AS remarks
      FROM payroll_attendance_records
      WHERE ${where.join(" AND ")}
      ORDER BY operation_date DESC NULLS LAST, employee_name ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function leaveRows(entityId, status) {
  const params = [entityId];
  const where = ["entity_id = $1", "deleted_at IS NULL"];
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT employee_code, employee_name, payload->>'leave_type' AS leave_type,
             payload->>'from_date' AS from_date, payload->>'to_date' AS to_date,
             payload->>'half_day' AS half_day, payload->>'leave_balance' AS leave_balance,
             payload->>'reason' AS reason, status
      FROM payroll_leave_applications
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC, employee_name ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function leaveBalanceRows(entityId) {
  const { rows } = await pool.query(
    `
      SELECT b.employee_code,
             b.employee_name,
             e.payload->>'department' AS department,
             e.payload->>'designation' AS designation,
             b.leave_type_name,
             b.leave_type_code,
             b.balance_year,
             b.opening_balance,
             b.accrued_leave,
             b.used_leave,
             b.pending_leave,
             b.available_balance,
             b.lop_days,
             b.updated_at
      FROM payroll_leave_balances b
      LEFT JOIN payroll_master_records e
        ON e.entity_id = b.entity_id
       AND e.master_type = 'employee'
       AND e.record_code = b.employee_code
       AND e.deleted_at IS NULL
      WHERE b.entity_id = $1 AND b.deleted_at IS NULL
      ORDER BY b.employee_name ASC, b.leave_type_name ASC
    `,
    [entityId]
  );
  return normalizeRows(rows);
}

async function leaveRegisterRows(entityId, status) {
  const params = [entityId];
  const where = ["a.entity_id = $1", "a.deleted_at IS NULL"];
  if (status) {
    params.push(status);
    where.push(`a.status = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT a.application_code,
             a.employee_code,
             a.employee_name,
             e.payload->>'department' AS department,
             e.payload->>'designation' AS designation,
             a.payload->>'leave_type' AS leave_type,
             a.payload->>'from_date' AS from_date,
             a.payload->>'to_date' AS to_date,
             COALESCE(NULLIF(a.payload->>'leave_days', '')::numeric, 0) AS leave_days,
             a.payload->>'half_day' AS half_day,
             COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0) AS lop_days,
             a.payload->>'reason' AS reason,
             a.payload->>'reporting_to' AS reporting_to,
             a.payload->>'approver_remarks' AS approver_remarks,
             a.status,
             a.created_at AS applied_at,
             a.updated_at
      FROM payroll_leave_applications a
      LEFT JOIN payroll_master_records e
        ON e.entity_id = a.entity_id
       AND e.master_type = 'employee'
       AND e.record_code = a.employee_code
       AND e.deleted_at IS NULL
      WHERE ${where.join(" AND ")}
      ORDER BY a.updated_at DESC, a.employee_name ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function leaveTakenBalanceRows(entityId, status) {
  const [balances, applications] = await Promise.all([
    leaveBalanceRows(entityId),
    leaveRegisterRows(entityId, status)
  ]);
  const applicationMap = new Map();
  for (const row of applications) {
    const key = `${row.employee_code || ""}::${String(row.leave_type || "").toLowerCase()}`;
    const current = applicationMap.get(key) || { applied_leave_days: 0, approved_leave_days: 0, rejected_leave_days: 0, pending_leave_days: 0 };
    const days = Number(row.leave_days || 0);
    current.applied_leave_days += days;
    if (row.status === "approved") current.approved_leave_days += days;
    else if (row.status === "rejected") current.rejected_leave_days += days;
    else if (row.status === "pending") current.pending_leave_days += days;
    applicationMap.set(key, current);
  }
  return balances.map((row) => {
    const key = `${row.employee_code || ""}::${String(row.leave_type_name || "").toLowerCase()}`;
    return { ...row, ...(applicationMap.get(key) || { applied_leave_days: 0, approved_leave_days: 0, rejected_leave_days: 0, pending_leave_days: 0 }) };
  });
}

async function lopRows(entityId, month) {
  const params = [entityId];
  const where = ["a.entity_id = $1", "a.deleted_at IS NULL"];
  if (month) {
    params.push(`${month}%`);
    where.push(`a.payload->>'from_date' LIKE $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT a.employee_code,
             a.employee_name,
             e.payload->>'department' AS department,
             e.payload->>'designation' AS designation,
             a.payload->>'leave_type' AS leave_type,
             a.payload->>'from_date' AS from_date,
             a.payload->>'to_date' AS to_date,
             COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0) AS lop_days,
             a.status,
             a.updated_at
      FROM payroll_leave_applications a
      LEFT JOIN payroll_master_records e
        ON e.entity_id = a.entity_id
       AND e.master_type = 'employee'
       AND e.record_code = a.employee_code
       AND e.deleted_at IS NULL
      WHERE ${where.join(" AND ")}
        AND (COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0) > 0 OR LOWER(COALESCE(a.payload->>'leave_type', '')) LIKE '%lop%')
      ORDER BY a.updated_at DESC, a.employee_name ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function monthlyLeaveSummary(entityId, month) {
  const params = [entityId];
  const where = ["entity_id = $1", "deleted_at IS NULL"];
  if (month) {
    params.push(`${month}%`);
    where.push(`payload->>'from_date' LIKE $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT COALESCE(payload->>'leave_type', 'Not specified') AS leave_type,
             status,
             COUNT(*) AS request_count,
             SUM(COALESCE(NULLIF(payload->>'leave_days', '')::numeric, 0)) AS leave_days,
             SUM(COALESCE(NULLIF(payload->>'lop_days', '')::numeric, 0)) AS lop_days
      FROM payroll_leave_applications
      WHERE ${where.join(" AND ")}
      GROUP BY COALESCE(payload->>'leave_type', 'Not specified'), status
      ORDER BY leave_type ASC, status ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function departmentWiseLeaveRows(entityId, month) {
  const params = [entityId];
  const where = ["a.entity_id = $1", "a.deleted_at IS NULL"];
  if (month) {
    params.push(`${month}%`);
    where.push(`a.payload->>'from_date' LIKE $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT COALESCE(e.payload->>'department', a.payload->>'department', 'Unassigned') AS department,
             COUNT(*) AS request_count,
             SUM(CASE WHEN a.status = 'pending' THEN 1 ELSE 0 END) AS pending_requests,
             SUM(CASE WHEN a.status = 'approved' THEN 1 ELSE 0 END) AS approved_requests,
             SUM(CASE WHEN a.status = 'rejected' THEN 1 ELSE 0 END) AS rejected_requests,
             SUM(COALESCE(NULLIF(a.payload->>'leave_days', '')::numeric, 0)) AS leave_days,
             SUM(COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0)) AS lop_days
      FROM payroll_leave_applications a
      LEFT JOIN payroll_master_records e
        ON e.entity_id = a.entity_id
       AND e.master_type = 'employee'
       AND e.record_code = a.employee_code
       AND e.deleted_at IS NULL
      WHERE ${where.join(" AND ")}
      GROUP BY COALESCE(e.payload->>'department', a.payload->>'department', 'Unassigned')
      ORDER BY department ASC
    `,
    params
  );
  return normalizeRows(rows);
}

async function operationRows(tableName, entityId, month, status) {
  const params = [entityId];
  const where = ["entity_id = $1", "deleted_at IS NULL"];
  if (month) {
    params.push(month);
    where.push(`payroll_month = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const { rows } = await pool.query(
    `
      SELECT employee_code, employee_name, payroll_month, operation_date, amount, status, payload, updated_at
      FROM ${tableName}
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC, employee_name ASC
    `,
    params
  );
  return normalizeRows(rows.map((row) => ({ ...row, updated_at: toIsoDateTime(row.updated_at) })));
}

async function statutoryRows(entityId) {
  const [company, compliance, salaryStructures] = await Promise.all([
    pool.query(`SELECT * FROM payroll_company_details WHERE entity_id = $1 LIMIT 1`, [entityId]),
    pool.query(`SELECT * FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'compliance_details' AND deleted_at IS NULL LIMIT 1`, [entityId]),
    pool.query(`SELECT structure_name, structure_code, employee_category, setup_status, is_active FROM payroll_salary_structures WHERE entity_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC`, [entityId])
  ]);
  const rows = [];
  if (company.rows[0]) {
    rows.push({
      source: "Company Details",
      pan: company.rows[0].pan,
      tan: company.rows[0].tan,
      gstin: company.rows[0].gstin,
      pf_establishment_code: company.rows[0].pf_establishment_code,
      esic_employer_code: company.rows[0].esic_employer_code,
      status: company.rows[0].setup_status
    });
  }
  if (compliance.rows[0]) {
    rows.push({ source: "Compliance Details", ...(compliance.rows[0].payload || {}), status: compliance.rows[0].setup_status });
  }
  for (const structure of salaryStructures.rows) {
    rows.push({ source: "Salary Structure", ...structure });
  }
  return normalizeRows(rows);
}

async function payrollLiability(entityId, month) {
  const [adviceRows, reimbursementRows, loanRows] = await Promise.all([
    paymentAdvice(entityId, month),
    operationRows("payroll_reimbursements", entityId, month, "approved"),
    operationRows("payroll_employee_loans_advances", entityId, month, "approved")
  ]);
  const netSalaryPayable = adviceRows.reduce((sum, row) => sum + Number(row.draft_net_payable_placeholder || 0), 0);
  const reimbursementPayable = reimbursementRows.reduce((sum, row) => sum + Number(row.amount || row.payload?.approved_amount || 0), 0);
  const loanAdvancePayable = loanRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  return [
    { liability: "Net Salary Payable", amount: netSalaryPayable, note: "From draft salary advice." },
    { liability: "Reimbursement Payable", amount: reimbursementPayable, note: "Approved reimbursement claims." },
    { liability: "Loan/Advance Payable", amount: loanAdvancePayable, note: "Approved advance/loan requests." },
    { liability: "PF/ESI/TDS/PT", amount: 0, note: "Placeholder until statutory calculations are finalized." }
  ];
}

async function ctcRows(entityId) {
  const { rows } = await pool.query(
    `
      SELECT e.record_code AS employee_code,
             e.display_name AS employee_name,
             e.payload->>'department' AS department,
             e.payload->>'designation' AS designation,
             e.payload->>'salary_structure_mapping' AS salary_structure_mapping,
             s.structure_name,
             s.structure_code,
             s.employee_category,
             s.setup_status
      FROM payroll_master_records e
      LEFT JOIN payroll_salary_structures s
        ON s.entity_id = e.entity_id
       AND (s.structure_code = e.payload->>'salary_structure_mapping' OR s.structure_name = e.payload->>'salary_structure_mapping')
       AND s.deleted_at IS NULL
      WHERE e.entity_id = $1 AND e.master_type = 'employee' AND e.deleted_at IS NULL
      ORDER BY e.display_name ASC
    `,
    [entityId]
  );
  return normalizeRows(rows);
}

router.get("/:reportKey", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.query.entity_id);
    const reportKey = String(req.params.reportKey || "").trim();
    const month = nullableString(req.query.month);
    const status = nullableString(req.query.status);
    const dateFrom = nullableString(req.query.date_from);
    const dateTo = nullableString(req.query.date_to);
    const department = nullableString(req.query.department);
    const designation = nullableString(req.query.designation);
    const employee = nullableString(req.query.employee);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    let rows = [];
    if (["payment-advice", "employee-pay-summary"].includes(reportKey)) rows = await paymentAdvice(entityId, month);
    else if (["disbursement-report", "disbursement"].includes(reportKey)) rows = await disbursement(entityId, month);
    else if (reportKey === "payroll-liability-summary") rows = await payrollLiability(entityId, month);
    else if (reportKey === "ctc-report") rows = await ctcRows(entityId);
    else if (ATTENDANCE_REPORTS.has(reportKey)) rows = await attendance(entityId, month, dateFrom, dateTo, status);
    else if (["employee-leave-balance", "leave-balance"].includes(reportKey)) rows = await leaveBalanceRows(entityId);
    else if (reportKey === "leave-taken-and-balance") rows = await leaveTakenBalanceRows(entityId, status);
    else if (reportKey === "leave-register") rows = await leaveRegisterRows(entityId, status);
    else if (reportKey === "lop-report") rows = await lopRows(entityId, month);
    else if (reportKey === "pending-leave-report") rows = await leaveRegisterRows(entityId, "pending");
    else if (reportKey === "monthly-leave-summary") rows = await monthlyLeaveSummary(entityId, month);
    else if (reportKey === "department-wise-leave-report") rows = await departmentWiseLeaveRows(entityId, month);
    else if (LEAVE_REPORTS.has(reportKey)) rows = await leaveRows(entityId, status);
    else if (reportKey === "voucher-report") rows = await operationRows("payroll_vouchers", entityId, month, status);
    else if (reportKey === "missed-punch-report") rows = await operationRows("payroll_missed_punch_requests", entityId, month, status);
    else if (reportKey === "billing-report") rows = await operationRows("payroll_reimbursements", entityId, month, status);
    else if (STATUTORY_REPORTS.has(reportKey)) rows = await statutoryRows(entityId);
    else rows = await paymentAdvice(entityId, month);

    rows = rows.filter((row) => (
      matchesText(row, ["department"], department) &&
      matchesText(row, ["designation"], designation) &&
      matchesText(row, ["employee_name", "employee_code"], employee)
    ));

    const columns = rows[0] ? Object.keys(rows[0]) : [];
    const numericKeys = columns.filter((column) => rows.some((row) => typeof row[column] === "number" || !Number.isNaN(Number(row[column]))));
    const totals = {};
    for (const key of numericKeys) {
      totals[key] = rows.reduce((sum, row) => sum + (Number.isFinite(Number(row[key])) ? Number(row[key]) : 0), 0);
    }

    res.json({
      success: true,
      data: {
        report_key: reportKey,
        title: REPORT_TITLES[reportKey] || reportKey.replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase()),
        filters: { entity_id: entityId, month, status, date_from: dateFrom, date_to: dateTo, department, designation, employee },
        columns,
        rows,
        totals,
        generated_at: new Date().toISOString(),
        disclaimer: STATUTORY_REPORTS.has(reportKey)
          ? "Statutory reports show available configuration and payroll data. Final filing accuracy depends on finalized statutory calculations."
          : null
      }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
