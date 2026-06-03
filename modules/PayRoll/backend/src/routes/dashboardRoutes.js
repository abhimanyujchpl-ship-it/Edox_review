import { Router } from "express";

import { pool } from "../config/db.js";
import { getPayrollAccessContext, isPayrollAdminContext } from "../services/accessControl.js";

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(`SELECT 1 FROM companies WHERE id = $1 LIMIT 1`, [entityId]);
  return rowCount > 0;
}

async function scalar(query, params, fallback = 0) {
  const { rows } = await pool.query(query, params);
  return Number(rows[0]?.value || fallback);
}

function employeeScopeCondition(employee, alias = "") {
  if (!employee) return { clause: "FALSE", params: [] };
  const prefix = alias ? `${alias}.` : "";
  return {
    clause: `(
      ${prefix}employee_id = $EMPLOYEE_ID
      OR upper(COALESCE(${prefix}employee_code, payload->>'employee_code', '')) = upper($EMPLOYEE_CODE)
      OR lower(COALESCE(${prefix}employee_name, payload->>'employee_name', payload->>'display_name', '')) = lower($EMPLOYEE_NAME)
    )`,
    params: [
      Number.parseInt(String(employee.id || 0), 10) || 0,
      employee.employeeCode || "",
      employee.employeeName || ""
    ]
  };
}

function scopedQuery(baseQuery, baseParams, employee, alias = "") {
  const scope = employeeScopeCondition(employee, alias);
  let query = baseQuery;
  const params = [...baseParams, ...scope.params];
  const start = baseParams.length + 1;
  query = query.replace("$EMPLOYEE_ID", `$${start}`);
  query = query.replace("$EMPLOYEE_CODE", `$${start + 1}`);
  query = query.replace("$EMPLOYEE_NAME", `$${start + 2}`);
  return { query, params };
}

async function userDashboardData(entityId, month, employee) {
  if (!employee) {
    return {
      payroll_month: month,
      cards: {
        total_employees: 0,
        active_employees: 0,
        attendance_pending: 0,
        leave_approvals_pending: 0,
        reimbursement_approvals_pending: 0,
        salary_advice_status: "employee_mapping_required",
        payout_approved: 0,
        payout_paid: 0,
        payout_held: 0,
        net_payable_amount: 0,
        pending_tickets: 0
      },
      charts: {
        department_employee_count: [],
        attendance_summary: [],
        approval_pending_summary: [],
        payout_status_summary: []
      }
    };
  }

  const attendancePendingQuery = scopedQuery(
    `SELECT COUNT(*) AS value FROM payroll_attendance_records WHERE entity_id = $1 AND payroll_month = $2 AND status IN ('missed_punch', 'absent') AND deleted_at IS NULL AND ${employeeScopeCondition(employee).clause}`,
    [entityId, month],
    employee
  );
  const leavePendingQuery = scopedQuery(
    `SELECT COUNT(*) AS value FROM payroll_leave_applications WHERE entity_id = $1 AND status = 'pending' AND deleted_at IS NULL AND ${employeeScopeCondition(employee).clause}`,
    [entityId],
    employee
  );
  const attendanceSummaryQuery = scopedQuery(
    `SELECT status AS label, COUNT(*)::integer AS value FROM payroll_attendance_records WHERE entity_id = $1 AND payroll_month = $2 AND deleted_at IS NULL AND ${employeeScopeCondition(employee).clause} GROUP BY status ORDER BY 2 DESC`,
    [entityId, month],
    employee
  );
  const leaveSummaryQuery = scopedQuery(
    `SELECT status AS label, COUNT(*)::integer AS value FROM payroll_leave_applications WHERE entity_id = $1 AND deleted_at IS NULL AND ${employeeScopeCondition(employee).clause} GROUP BY status ORDER BY 2 DESC`,
    [entityId],
    employee
  );

  const [attendancePending, leavePending, attendanceSummary, leaveSummary] = await Promise.all([
    scalar(attendancePendingQuery.query, attendancePendingQuery.params),
    scalar(leavePendingQuery.query, leavePendingQuery.params),
    pool.query(attendanceSummaryQuery.query, attendanceSummaryQuery.params),
    pool.query(leaveSummaryQuery.query, leaveSummaryQuery.params)
  ]);

  return {
    payroll_month: month,
    cards: {
      total_employees: 1,
      active_employees: 1,
      attendance_pending: attendancePending,
      leave_approvals_pending: leavePending,
      reimbursement_approvals_pending: 0,
      salary_advice_status: "self_service",
      payout_approved: 0,
      payout_paid: 0,
      payout_held: 0,
      net_payable_amount: 0,
      pending_tickets: 0
    },
    charts: {
      department_employee_count: [{ label: employee.department || "My Department", value: 1 }],
      attendance_summary: attendanceSummary.rows,
      approval_pending_summary: leaveSummary.rows,
      payout_status_summary: []
    }
  };
}

router.get("/dashboard", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.query.entity_id);
    const month = nullableString(req.query.month) || new Date().toISOString().slice(0, 7);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const accessContext = req.payrollAccess || await getPayrollAccessContext(req, entityId);
    if (accessContext.tracked && !isPayrollAdminContext(accessContext)) {
      res.json({ success: true, data: await userDashboardData(entityId, month, accessContext.employee) });
      return;
    }

    const [
      totalEmployees,
      activeEmployees,
      attendancePending,
      leavePending,
      reimbursementPending,
      payoutApproved,
      payoutPaid,
      payoutHeld,
      netPayable,
      pendingTickets,
      salaryAdviceStatus,
      departmentCounts,
      attendanceSummary,
      approvalSummary,
      payoutSummary
    ] = await Promise.all([
      scalar(`SELECT COUNT(*) AS value FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'employee' AND deleted_at IS NULL`, [entityId]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'employee' AND is_active = TRUE AND deleted_at IS NULL`, [entityId]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_attendance_records WHERE entity_id = $1 AND payroll_month = $2 AND status IN ('missed_punch', 'absent') AND deleted_at IS NULL`, [entityId, month]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_leave_applications WHERE entity_id = $1 AND status = 'pending' AND deleted_at IS NULL`, [entityId]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_reimbursements WHERE entity_id = $1 AND status = 'pending' AND deleted_at IS NULL`, [entityId]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_payout_lines l JOIN payroll_payout_batches b ON b.id = l.payout_batch_id WHERE l.entity_id = $1 AND b.payroll_month = $2 AND l.status = 'approved' AND b.deleted_at IS NULL`, [entityId, month]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_payout_lines l JOIN payroll_payout_batches b ON b.id = l.payout_batch_id WHERE l.entity_id = $1 AND b.payroll_month = $2 AND l.status = 'paid' AND b.deleted_at IS NULL`, [entityId, month]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_payout_lines l JOIN payroll_payout_batches b ON b.id = l.payout_batch_id WHERE l.entity_id = $1 AND b.payroll_month = $2 AND l.status = 'held' AND b.deleted_at IS NULL`, [entityId, month]),
      scalar(`SELECT COALESCE(SUM(total_net_payable), 0) AS value FROM payroll_payout_batches WHERE entity_id = $1 AND payroll_month = $2 AND deleted_at IS NULL`, [entityId, month]),
      scalar(`SELECT COUNT(*) AS value FROM payroll_tickets WHERE entity_id = $1 AND status IN ('open', 'in_progress') AND deleted_at IS NULL`, [entityId]),
      pool.query(`SELECT status FROM payroll_salary_advice_batches WHERE entity_id = $1 AND payroll_month = $2 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`, [entityId, month]),
      pool.query(`SELECT COALESCE(payload->>'department', 'Unmapped') AS label, COUNT(*)::integer AS value FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'employee' AND deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC`, [entityId]),
      pool.query(`SELECT status AS label, COUNT(*)::integer AS value FROM payroll_attendance_records WHERE entity_id = $1 AND payroll_month = $2 AND deleted_at IS NULL GROUP BY status ORDER BY 2 DESC`, [entityId, month]),
      pool.query(`
        SELECT status AS label, COUNT(*)::integer AS value FROM (
          SELECT status FROM payroll_leave_applications WHERE entity_id = $1 AND deleted_at IS NULL
          UNION ALL SELECT status FROM payroll_reimbursements WHERE entity_id = $1 AND deleted_at IS NULL
          UNION ALL SELECT status FROM payroll_vouchers WHERE entity_id = $1 AND deleted_at IS NULL
          UNION ALL SELECT status FROM payroll_missed_punch_requests WHERE entity_id = $1 AND deleted_at IS NULL
        ) x GROUP BY status ORDER BY 2 DESC
      `, [entityId]),
      pool.query(`SELECT l.status AS label, COUNT(*)::integer AS value FROM payroll_payout_lines l JOIN payroll_payout_batches b ON b.id = l.payout_batch_id WHERE l.entity_id = $1 AND b.payroll_month = $2 AND b.deleted_at IS NULL GROUP BY l.status ORDER BY 2 DESC`, [entityId, month])
    ]);

    res.json({
      success: true,
      data: {
        payroll_month: month,
        cards: {
          total_employees: totalEmployees,
          active_employees: activeEmployees,
          attendance_pending: attendancePending,
          leave_approvals_pending: leavePending,
          reimbursement_approvals_pending: reimbursementPending,
          salary_advice_status: salaryAdviceStatus.rows[0]?.status || "not_generated",
          payout_approved: payoutApproved,
          payout_paid: payoutPaid,
          payout_held: payoutHeld,
          net_payable_amount: netPayable,
          pending_tickets: pendingTickets
        },
        charts: {
          department_employee_count: departmentCounts.rows,
          attendance_summary: attendanceSummary.rows,
          approval_pending_summary: approvalSummary.rows,
          payout_status_summary: payoutSummary.rows
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

router.get("/onboarding-status", async (req, res, next) => {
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

    const checks = [
      {
        key: "company_details",
        label: "Company Details completed",
        path: "/module/payroll/business-settings/company-details",
        query: `SELECT 1 FROM payroll_company_details WHERE entity_id = $1 AND setup_status = 'completed' LIMIT 1`
      },
      {
        key: "payout_date",
        label: "Payout Date completed",
        path: "/module/payroll/business-settings/payout-date",
        query: `SELECT 1 FROM payroll_payout_settings WHERE entity_id = $1 AND setup_status = 'completed' LIMIT 1`
      },
      {
        key: "salary_structure",
        label: "Salary Structure completed",
        path: "/module/payroll/business-settings/salary-structure",
        query: `SELECT 1 FROM payroll_salary_structures WHERE entity_id = $1 AND setup_status = 'completed' AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "compliance_details",
        label: "Compliance Details completed",
        path: "/module/payroll/business-settings/compliance-details",
        query: `SELECT 1 FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'compliance_details' AND setup_status = 'completed' AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "organization_unit",
        label: "Organization Unit completed",
        path: "/module/payroll/business-settings/organization-unit",
        query: `SELECT 1 FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'organization_unit' AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "employee_master",
        label: "Employee master added",
        path: "/module/payroll/employee-management/employees",
        query: `SELECT 1 FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'employee' AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "leave_settings",
        label: "Leave settings configured",
        path: "/module/payroll/leave-management/general-settings",
        query: `SELECT 1 FROM payroll_master_records WHERE entity_id = $1 AND master_type IN ('leave_general_settings', 'leave_type', 'leave_template') AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "attendance_settings",
        label: "Attendance settings configured",
        path: "/module/payroll/attendance-management/settings/general-settings",
        query: `SELECT 1 FROM payroll_master_records WHERE entity_id = $1 AND master_type IN ('attendance_general_settings', 'attendance_shift') AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "approval_flow",
        label: "Approval flow configured",
        path: "/module/payroll/business-settings/user-management/roles",
        query: `SELECT 1 FROM payroll_master_records WHERE entity_id = $1 AND master_type = 'payroll_role' AND deleted_at IS NULL LIMIT 1`
      },
      {
        key: "operations_ready",
        label: "Payroll ready for operations",
        path: "/module/payroll/attendance-management/generate-salary-advice",
        query: `SELECT 1 FROM payroll_salary_advice_batches WHERE entity_id = $1 AND deleted_at IS NULL LIMIT 1`
      }
    ];

    const items = [];
    for (const check of checks) {
      const { rowCount } = await pool.query(check.query, [entityId]);
      items.push({ key: check.key, label: check.label, path: check.path, completed: rowCount > 0 });
    }
    const completed = items.filter((item) => item.completed).length;
    res.json({ success: true, data: { items, completed, total: items.length, percentage: Math.round((completed / items.length) * 100) } });
  } catch (error) {
    next(error);
  }
});

export default router;
