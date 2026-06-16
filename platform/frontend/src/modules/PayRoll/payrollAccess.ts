import type { PayrollAccessContextData } from "./api/payrollAccessApi";
import type { PayrollNavItem, PayrollPrimaryNavItem } from "./types";

const SELF_SERVICE_PATHS = new Set([
  "/module/payroll/dashboard",
  "/module/payroll/attendance-management/attendance",
  "/module/payroll/attendance-management/daily-attendance",
  "/module/payroll/attendance-management/checkin",
  "/module/payroll/approvals/reimbursements",
  "/module/payroll/approvals/leave-applications",
  "/module/payroll/approvals/missed-punch",
  "/module/payroll/approvals/comp-off-request",
  "/module/payroll/approvals/wfh-approval",
]);
const USER_ONLY_PATHS = new Set([
  "/module/payroll/approvals/leave-summary",
]);

const SELF_SERVICE_LABELS: Record<string, string> = {
  "/module/payroll/approvals/reimbursements": "My Reimbursements",
  "/module/payroll/approvals/leave-applications": "My Leave Applications",
  "/module/payroll/approvals/missed-punch": "Missed Punch Request",
  "/module/payroll/approvals/comp-off-request": "My Comp-off Requests",
  "/module/payroll/approvals/wfh-approval": "WFH Request",
};

export function normalizePayrollPath(path: string): string {
  return path.split("?")[0].replace(/\/+$/, "") || "/module/payroll";
}

export function isPayrollAdminAccess(access: PayrollAccessContextData | null): boolean {
  return access?.role_category === "admin";
}

export function canAccessPayrollPath(path: string, access: PayrollAccessContextData | null): boolean {
  const cleanPath = normalizePayrollPath(path);
  if (!access) return false;
  if (USER_ONLY_PATHS.has(cleanPath)) return access.role_category === "user";
  if (isPayrollAdminAccess(access)) return true;
  return SELF_SERVICE_PATHS.has(cleanPath);
}

function filterNavItems(items: PayrollNavItem[], access: PayrollAccessContextData | null): PayrollNavItem[] {
  const filtered: PayrollNavItem[] = [];
  for (const item of items) {
    const children = item.children?.length ? filterNavItems(item.children, access) : undefined;
    const allowedByPath = item.path ? canAccessPayrollPath(item.path, access) : false;
    if (!allowedByPath && !children?.length) continue;
    const cleanPath = item.path ? normalizePayrollPath(item.path) : "";
    const selfServiceLabel = access?.role_category === "user" ? SELF_SERVICE_LABELS[cleanPath] : undefined;
    filtered.push({ ...item, label: selfServiceLabel || item.label, children });
  }
  return filtered;
}

export function filterPayrollPrimaryNav(nav: PayrollPrimaryNavItem[], access: PayrollAccessContextData | null): PayrollPrimaryNavItem[] {
  return nav
    .map((primary) => {
      const items = filterNavItems(primary.items, access);
      const firstPath = items.find((item) => item.path)?.path || items.flatMap((item) => item.children || []).find((item) => item.path)?.path;
      return {
        ...primary,
        items,
        defaultPath: firstPath || primary.defaultPath,
      };
    })
    .filter((primary) => primary.items.length > 0);
}
