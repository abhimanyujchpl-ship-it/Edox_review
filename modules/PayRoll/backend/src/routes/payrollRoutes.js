import { Router } from "express";

import { pool } from "../config/db.js";
import {
  authorizePayrollRequest,
  getPayrollAccessContext,
  isPayrollApproverRole,
  serializePayrollAccessContext
} from "../services/accessControl.js";
import attendanceManagementRoutes from "./attendanceManagementRoutes.js";
import attendanceOperationsRoutes from "./attendanceOperationsRoutes.js";
import approvalOperationsRoutes from "./approvalOperationsRoutes.js";
import businessSettingsRoutes from "./businessSettingsRoutes.js";
import dashboardRoutes from "./dashboardRoutes.js";
import employeeManagementRoutes from "./employeeManagementRoutes.js";
import leaveApplicationRoutes from "./leaveApplicationRoutes.js";
import leaveBalanceRoutes from "./leaveBalanceRoutes.js";
import leaveManagementRoutes from "./leaveManagementRoutes.js";
import notificationRoutes from "./notificationRoutes.js";
import payoutControlRoutes from "./payoutControlRoutes.js";
import payoutOperationsRoutes from "./payoutOperationsRoutes.js";
import reportsRoutes from "./reportsRoutes.js";
import salaryAdviceRoutes from "./salaryAdviceRoutes.js";
import selfCheckRoutes from "./selfCheckRoutes.js";
import ticketRoutes from "./ticketRoutes.js";

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

async function requirePayrollAccessContext(req, res) {
  const entityId = parsePositiveInteger(req.query.entity_id ?? req.body?.entity_id);
  if (!entityId) {
    res.status(400).json({ detail: "entity_id is required." });
    return null;
  }

  const context = await getPayrollAccessContext(req, entityId);
  if (!context.tracked) {
    res.status(403).json({ detail: "You do not have permission to access this payroll resource." });
    return null;
  }
  return { entityId, context };
}

router.get("/health", (_req, res) => {
  res.json({ module: "Payroll", status: "ready", backend: "node" });
});

router.get("/menu", (_req, res) => {
  res.json({
    module: "Payroll",
    primary: [
      "Onboarding Assistant",
      "Dashboard",
      "Employee Management",
      "Attendance Management",
      "Approvals",
      "Payouts",
      "Leave Management",
      "Broadcast",
      "Business Settings",
      "Reports",
      "Help & Support"
    ]
  });
});

router.get("/overview", (req, res) => {
  const entityId = Number.parseInt(String(req.query.entity_id || "").trim(), 10);
  res.json({
    entity_id: Number.isInteger(entityId) && entityId > 0 ? entityId : null,
    module: "Payroll",
    status: "shell_ready",
    message: "Payroll module shell is ready. Business logic will be added phase by phase."
  });
});

router.get("/access-context", async (req, res, next) => {
  try {
    const result = await requirePayrollAccessContext(req, res);
    if (!result) return;
    res.json({ success: true, data: serializePayrollAccessContext(result.context) });
  } catch (error) {
    next(error);
  }
});

router.get("/leave-approvers", async (req, res, next) => {
  try {
    const result = await requirePayrollAccessContext(req, res);
    if (!result) return;

    const { rows } = await pool.query(
      `
        SELECT id, record_code, display_name, payload, is_active
        FROM payroll_master_records
        WHERE master_type = 'payroll_user'
          AND entity_id = $1
          AND deleted_at IS NULL
          AND is_active = TRUE
        ORDER BY display_name ASC, id ASC
      `,
      [result.entityId]
    );

    const data = rows
      .filter((row) => {
        const payload = row.payload || {};
        const entityIds = Array.isArray(payload.entity_access)
          ? payload.entity_access
          : String(payload.entity_access || "").split(",");
        const allowedEntityIds = entityIds
          .map((item) => Number.parseInt(String(item).trim(), 10))
          .filter((item) => Number.isInteger(item) && item > 0);
        const appliesToEntity = !allowedEntityIds.length || allowedEntityIds.includes(result.entityId);
        const status = String(payload.status || "").trim().toLowerCase();
        return appliesToEntity && !["inactive", "disabled", "deleted"].includes(status) && isPayrollApproverRole(payload.payroll_role || payload.role);
      })
      .map((row) => {
        const payload = row.payload || {};
        return {
          id: row.id,
          record_code: row.record_code,
          display_name: payload.user_name || row.display_name,
          is_active: row.is_active,
          payload: {
            user_name: payload.user_name || row.display_name,
            email: payload.email || "",
            payroll_role: payload.payroll_role || payload.role || ""
          }
        };
      });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

router.use(authorizePayrollRequest);

router.use("/business-settings", businessSettingsRoutes);
router.use("/employee-management", employeeManagementRoutes);
router.use("/leave-management", leaveManagementRoutes);
router.use("/", leaveBalanceRoutes);
router.use("/attendance-management", attendanceManagementRoutes);
router.use("/", selfCheckRoutes);
router.use("/attendance", attendanceOperationsRoutes);
router.use("/approvals", approvalOperationsRoutes);
router.use("/leave-applications", leaveApplicationRoutes);
router.use("/", dashboardRoutes);
router.use("/payouts", payoutControlRoutes);
router.use("/", payoutOperationsRoutes);
router.use("/salary-advice", salaryAdviceRoutes);
router.use("/reports", reportsRoutes);
router.use("/notifications", notificationRoutes);
router.use("/tickets", ticketRoutes);

export default router;
