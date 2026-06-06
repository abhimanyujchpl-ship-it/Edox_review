import {
  BadgeCheck,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  FileCheck2,
  FileText,
  Folder,
  IndianRupee,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  MapPin,
  Megaphone,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";

import type { PayrollNavItem, PayrollPrimaryNavItem, PayrollRouteMeta } from "./types";

export const PAYROLL_MODULE_BASE_PATH = "/module/payroll";

function withPath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export const PAYROLL_PRIMARY_NAV: PayrollPrimaryNavItem[] = [
  {
    id: "onboarding-assistant",
    label: "Onboarding Assistant",
    shortLabel: "Onboard",
    icon: BadgeCheck,
    defaultPath: "/module/payroll/onboarding-assistant",
    items: [
      {
        id: "onboarding-setup-checklist",
        label: "Setup Checklist",
        path: "/module/payroll/onboarding-assistant",
        icon: ClipboardCheck,
        description: "Entity onboarding checklist, setup milestones, and readiness verification will be handled here.",
      },
    ],
  },
  {
    id: "dashboard",
    label: "Dashboard",
    shortLabel: "Dash",
    icon: LayoutDashboard,
    defaultPath: "/module/payroll/dashboard",
    items: [
      {
        id: "payroll-dashboard",
        label: "Payroll Dashboard",
        path: "/module/payroll/dashboard",
        icon: LayoutDashboard,
        description: "Payroll health summary, payroll cycle status, and key workload signals will be shown here.",
      },
    ],
  },
  {
    id: "employee-management",
    label: "Employee Management",
    shortLabel: "Employee",
    icon: Users,
    defaultPath: "/module/payroll/employee-management/employees",
    items: [
      {
        id: "employee-employees",
        label: "Employees",
        path: "/module/payroll/employee-management/employees",
        icon: Users,
        description: "Employee master, salary mapping, statutory details, and bank information will be managed here.",
      },
      {
        id: "employee-tds",
        label: "TDS",
        path: "/module/payroll/employee-management/tds",
        icon: FileText,
        description: "Employee TDS profile setup, declarations, and payroll tax configuration will be managed here.",
      },
      {
        id: "employee-settings",
        label: "Settings",
        icon: Settings,
        children: [
          {
            id: "employee-asset-master",
            label: "Asset Master",
            path: "/module/payroll/employee-management/settings/asset-master",
            icon: Building2,
            description: "Employee-assigned asset definitions, tracking controls, and policy references will be configured here.",
          },
          {
            id: "employee-document-master",
            label: "Document Master",
            path: "/module/payroll/employee-management/settings/document-master",
            icon: Folder,
            description: "Employee payroll document templates, proof requirements, and document categories will be managed here.",
          },
          {
            id: "employee-policies",
            label: "Policies",
            path: "/module/payroll/employee-management/settings/policies",
            icon: FileCheck2,
            description: "Payroll policy definitions, effective dates, and entity-level policy scope will be configured here.",
          },
        ],
      },
    ],
  },
  {
    id: "attendance-management",
    label: "Attendance Management",
    shortLabel: "Attend",
    icon: CalendarCheck,
    defaultPath: "/module/payroll/attendance-management/attendance",
    items: [
      {
        id: "attendance-main",
        label: "Attendance",
        path: "/module/payroll/attendance-management/attendance",
        icon: CalendarCheck,
        description: "Attendance review, payroll attendance control points, and attendance period handling will be managed here.",
      },
      {
        id: "attendance-bulk-summary",
        label: "Bulk Attendance Summary",
        path: "/module/payroll/attendance-management/bulk-attendance-summary",
        icon: FileText,
        description: "Bulk attendance summaries, approval readiness, and period-level attendance validation will be handled here.",
      },
      {
        id: "attendance-salary-advice",
        label: "Generate Salary Advice",
        path: "/module/payroll/attendance-management/generate-salary-advice",
        icon: IndianRupee,
        description: "Salary advice generation workflow, validation checkpoints, and batch lifecycle controls will be enabled here.",
      },
      {
        id: "attendance-daily",
        label: "Daily Attendance",
        path: "/module/payroll/attendance-management/daily-attendance",
        icon: Calendar,
        description: "Day-wise attendance capture, corrections, and operational attendance checks will be managed here.",
      },
      {
        id: "attendance-checkin",
        label: "Check-In / Check-Out",
        path: "/module/payroll/attendance-management/checkin",
        icon: CalendarClock,
        description: "Check-in and check-out event review, manual adjustments, and monitoring controls will be handled here.",
      },
      {
        id: "attendance-settings",
        label: "Settings",
        icon: Settings,
        children: [
          {
            id: "attendance-manage-devices",
            label: "Manage Devices",
            path: "/module/payroll/attendance-management/settings/manage-devices",
            icon: Settings,
            description: "Attendance device onboarding, mapping, and device-level policy controls will be configured here.",
          },
          {
            id: "attendance-general-settings",
            label: "General Settings",
            path: "/module/payroll/attendance-management/settings/general-settings",
            icon: Settings,
            description: "Global attendance behavior, tolerance windows, and attendance policy defaults will be configured here.",
          },
          {
            id: "attendance-shifts",
            label: "Shifts",
            path: "/module/payroll/attendance-management/settings/shifts",
            icon: CalendarDays,
            description: "Shift templates, rules, and assignment-ready shift definitions will be maintained here.",
          },
          {
            id: "attendance-employee-shift-mapping",
            label: "Employee Shift Mapping",
            path: "/module/payroll/attendance-management/settings/employee-shift-mapping",
            icon: Users,
            description: "Employee-to-shift mappings and shift applicability windows will be maintained here.",
          },
          {
            id: "attendance-user-shift-specific-settings",
            label: "User Shift Specific Settings",
            path: "/module/payroll/attendance-management/settings/user-shift-specific-settings",
            icon: Settings,
            description: "User-level shift overrides, flexibility controls, and exceptions will be configured here.",
          },
          {
            id: "attendance-geofence-setting",
            label: "Geofence Setting",
            path: "/module/payroll/attendance-management/settings/geofence-setting",
            icon: MapPin,
            description: "Geofence boundaries, attendance location controls, and compliance checks will be managed here.",
          },
          {
            id: "attendance-ot-rules-listing",
            label: "OT Rules Listing",
            path: "/module/payroll/attendance-management/settings/ot-rules-listing",
            icon: FileText,
            description: "Overtime rule configuration, slab definitions, and applicability matrix will be managed here.",
          },
          {
            id: "attendance-roster-management",
            label: "Roster Management",
            path: "/module/payroll/attendance-management/settings/roster-management",
            icon: Calendar,
            description: "Roster planning, schedule publishing, and roster revision controls will be handled here.",
          },
        ],
      },
      {
        id: "attendance-reprocess",
        label: "Attendance Re-process",
        path: "/module/payroll/attendance-management/attendance-reprocess",
        icon: FileCheck2,
        description: "Attendance recalculation triggers, audit trace, and controlled reprocessing steps will run here.",
      },
      {
        id: "attendance-advanced-shift",
        label: "Advanced Shift Management",
        path: "/module/payroll/attendance-management/advanced-shift-management",
        icon: CalendarDays,
        description: "Advanced shift matrices, shift exceptions, and advanced scheduling workflows will be handled here.",
      },
      {
        id: "attendance-color-settings",
        label: "Attendance Color Settings",
        path: "/module/payroll/attendance-management/attendance-color-settings",
        icon: Bell,
        description: "Attendance status color standards and visual signal configuration will be managed here.",
      },
    ],
  },
  {
    id: "approvals",
    label: "Approvals",
    shortLabel: "Approve",
    icon: FileCheck2,
    defaultPath: "/module/payroll/approvals/vouchers",
    items: [
      {
        id: "approvals-vouchers",
        label: "Vouchers",
        path: "/module/payroll/approvals/vouchers",
        icon: FileText,
        description: "Payroll voucher review, verification, and approval queues will be managed here.",
      },
      {
        id: "approvals-reimbursements",
        label: "Reimbursements",
        path: "/module/payroll/approvals/reimbursements",
        icon: IndianRupee,
        description: "Reimbursement approval workflows, exception checks, and release readiness will be managed here.",
      },
      {
        id: "approvals-leave-applications",
        label: "Leave Applications",
        path: "/module/payroll/approvals/leave-applications",
        icon: CalendarDays,
        description: "Leave approval flows, balance validations, and payroll-impact confirmations will be handled here.",
      },
      {
        id: "approvals-leave-summary",
        label: "Leave Summary",
        path: "/module/payroll/approvals/leave-summary",
        icon: CalendarDays,
        description: "Employee leave balances, request counts, and personal leave history are summarized here.",
      },
      {
        id: "approvals-missed-punch",
        label: "Missed Punch",
        path: "/module/payroll/approvals/missed-punch",
        icon: CalendarClock,
        description: "Missed punch approvals, audit notes, and attendance correction decisions will be managed here.",
      },
      {
        id: "approvals-comp-off-request",
        label: "Comp-off Request",
        path: "/module/payroll/approvals/comp-off-request",
        icon: Calendar,
        description: "Comp-off eligibility checks, approval routing, and leave-credit actions will be managed here.",
      },
      {
        id: "approvals-wfh",
        label: "WFH Approval",
        path: "/module/payroll/approvals/wfh-approval",
        icon: Briefcase,
        description: "Work-from-home approval workflows, attendance impact, and policy alignment checks will be handled here.",
      },
    ],
  },
  {
    id: "payouts",
    label: "Payouts",
    shortLabel: "Payout",
    icon: Wallet,
    defaultPath: "/module/payroll/payouts/payouts",
    items: [
      {
        id: "payouts-main",
        label: "Payouts",
        path: "/module/payroll/payouts/payouts",
        icon: Wallet,
        description: "Payroll payout batches, release controls, and payout lifecycle checkpoints will be managed here.",
      },
      {
        id: "payouts-advances-loans",
        label: "Advances & Loans",
        path: "/module/payroll/payouts/advances-loans",
        icon: IndianRupee,
        description: "Advance and loan recovery setup, outstanding tracking, and payroll adjustment controls will be handled here.",
      },
      {
        id: "payouts-reimbursements",
        label: "Reimbursements",
        path: "/module/payroll/payouts/reimbursements",
        icon: Landmark,
        description: "Payout-stage reimbursement disbursement, release audit trail, and payment readiness checks will be managed here.",
      },
    ],
  },
  {
    id: "leave-management",
    label: "Leave Management",
    shortLabel: "Leave",
    icon: CalendarDays,
    defaultPath: "/module/payroll/leave-management/leave-templates",
    items: [
      {
        id: "leave-templates",
        label: "Leave Templates",
        path: "/module/payroll/leave-management/leave-templates",
        icon: FileText,
        description: "Leave policy templates, accrual logic templates, and leave scheme setup will be managed here.",
      },
      {
        id: "leave-general-settings",
        label: "General Settings",
        path: "/module/payroll/leave-management/general-settings",
        icon: Settings,
        description: "Leave management defaults, carry-forward behavior, and leave process controls will be configured here.",
      },
      {
        id: "leave-holiday-settings",
        label: "Holiday-settings",
        path: "/module/payroll/leave-management/holiday-settings",
        icon: Calendar,
        description: "Holiday calendar templates, regional holiday mapping, and holiday policy controls will be managed here.",
      },
      {
        id: "leave-type",
        label: "Leave Type",
        path: "/module/payroll/leave-management/leave-type",
        icon: CalendarDays,
        description: "Leave type definitions, entitlement rules, and leave applicability controls will be maintained here.",
      },
      {
        id: "leave-weekly-off-rules",
        label: "Weekly Off Rules",
        path: "/module/payroll/leave-management/weekly-off-rules",
        icon: CalendarCheck,
        description: "Weekly off rule masters used by leave templates and attendance policies will be maintained here.",
      },
      {
        id: "leave-employee-categories",
        label: "Employee Categories",
        path: "/module/payroll/leave-management/employee-categories",
        icon: Users,
        description: "Employee category masters used by leave and payroll applicability rules will be maintained here.",
      },
      {
        id: "leave-state-master",
        label: "State Master",
        path: "/module/payroll/leave-management/states",
        icon: MapPin,
        description: "State masters used by holiday and location-based leave configuration will be maintained here.",
      },
    ],
  },
  {
    id: "broadcast",
    label: "Broadcast",
    shortLabel: "Broadcast",
    icon: Megaphone,
    defaultPath: "/module/payroll/broadcast/notification",
    items: [
      {
        id: "broadcast-notification",
        label: "Notification",
        path: "/module/payroll/broadcast/notification",
        icon: Megaphone,
        description: "Payroll notifications, announcement templates, and targeted broadcast controls will be managed here.",
      },
    ],
  },
  {
    id: "business-settings",
    label: "Business Settings",
    shortLabel: "Settings",
    icon: Settings,
    defaultPath: "/module/payroll/business-settings/company-details",
    items: [
      {
        id: "business-company-details",
        label: "Company Details",
        path: "/module/payroll/business-settings/company-details",
        icon: Building2,
        description: "Entity payroll profile, statutory identity data, and payroll operating profile will be managed here.",
      },
      {
        id: "business-payout-date",
        label: "Payout Date",
        path: "/module/payroll/business-settings/payout-date",
        icon: Calendar,
        description: "Payroll payout calendar, payroll cut-off settings, and payout timelines will be configured here.",
      },
      {
        id: "business-salary-structure",
        label: "Salary Structure",
        path: "/module/payroll/business-settings/salary-structure",
        icon: IndianRupee,
        description: "Salary structure definitions, component templates, and pay component governance will be configured here.",
      },
      {
        id: "business-compliance-details",
        label: "Compliance Details",
        path: "/module/payroll/business-settings/compliance-details",
        icon: FileCheck2,
        description: "Payroll compliance master details, statutory registration info, and compliance control data will be managed here.",
      },
      {
        id: "business-organization-unit",
        label: "Organization Unit",
        path: "/module/payroll/business-settings/organization-unit",
        icon: Briefcase,
        description: "Organization unit hierarchy, payroll mapping readiness, and unit-level controls will be managed here.",
      },
      {
        id: "business-user-management",
        label: "User Management",
        icon: Users,
        children: [
          {
            id: "business-users",
            label: "Users",
            path: "/module/payroll/business-settings/user-management/users",
            icon: Users,
            description: "Payroll user accounts, access onboarding, and account governance controls will be managed here.",
          },
          {
            id: "business-roles",
            label: "Roles",
            path: "/module/payroll/business-settings/user-management/roles",
            icon: ShieldCheck,
            description: "Payroll role templates, role policy mapping, and approval responsibilities will be managed here.",
          },
          {
            id: "business-department",
            label: "Department",
            path: "/module/payroll/business-settings/user-management/department",
            icon: Building2,
            description: "Department master records and payroll grouping controls will be managed here.",
          },
          {
            id: "business-designation",
            label: "Designation",
            path: "/module/payroll/business-settings/user-management/designation",
            icon: Briefcase,
            description: "Designation master definitions and role-grade mapping controls will be managed here.",
          },
          {
            id: "business-function-role",
            label: "Function Role",
            path: "/module/payroll/business-settings/user-management/function-role",
            icon: Users,
            description: "Functional role definitions and payroll responsibility mappings will be managed here.",
          },
        ],
      },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    shortLabel: "Reports",
    icon: BarChart3,
    defaultPath: "/module/payroll/reports/esic-flag-report",
    items: [
      { id: "reports-esic-flag", label: "ESIC Flag Report", path: "/module/payroll/reports/esic-flag-report", icon: FileText, description: "ESIC eligibility and flag-status analytics for payroll controls will be reported here." },
      { id: "reports-applied-leaves", label: "Applied Leaves Report", path: "/module/payroll/reports/applied-leaves-report", icon: FileText, description: "Applied leave trends and leave processing visibility will be reported here." },
      { id: "reports-payment-advice", label: "Payment Advice", path: "/module/payroll/reports/payment-advice", icon: IndianRupee, description: "Payroll payment advice outputs and payment confirmation summaries will be generated here." },
      { id: "reports-epf-summary", label: "EPF Summary", path: "/module/payroll/reports/epf-summary", icon: FileText, description: "EPF contribution summary and payroll statutory totals will be reported here." },
      { id: "reports-live-tracking", label: "Live Tracking Report", path: "/module/payroll/reports/live-tracking-report", icon: BarChart3, description: "Live attendance and payroll-tracking snapshots will be monitored here." },
      { id: "reports-uan-flag", label: "UAN Flag Report", path: "/module/payroll/reports/uan-flag-report", icon: FileText, description: "UAN compliance flags, validation statuses, and workforce coverage summaries will be shown here." },
      { id: "reports-employee-leave-balance", label: "Employee Leave Balance", path: "/module/payroll/reports/employee-leave-balance", icon: CalendarDays, description: "Employee leave balance reports and payroll-impact leave views will be available here." },
      { id: "reports-ctc", label: "CTC Report", path: "/module/payroll/reports/ctc-report", icon: IndianRupee, description: "CTC breakdown reporting, comparison views, and payroll package summaries will be generated here." },
      { id: "reports-billing", label: "Billing Report", path: "/module/payroll/reports/billing-report", icon: Landmark, description: "Payroll billing summaries and client/entity billing support reports will be generated here." },
      { id: "reports-live-tracking-attendance", label: "Live Tracking Attendance Report", path: "/module/payroll/reports/live-tracking-attendance-report", icon: BarChart3, description: "Live attendance operations and attendance exceptions will be reported here." },
      { id: "reports-gps-internet", label: "GPS and Internet Compliance Report", path: "/module/payroll/reports/gps-internet-compliance-report", icon: MapPin, description: "GPS and internet policy compliance monitoring reports will be available here." },
      { id: "reports-employee-pay-summary", label: "Employee Pay Summary", path: "/module/payroll/reports/employee-pay-summary", icon: IndianRupee, description: "Employee-level pay summaries and payroll payout comparison views will be generated here." },
      { id: "reports-leave-taken-balance", label: "Leave Taken and Balance", path: "/module/payroll/reports/leave-taken-and-balance", icon: CalendarDays, description: "Leave taken versus balance analytics and payroll leave utilization reports will be shown here." },
      { id: "reports-leave-register", label: "Leave Register", path: "/module/payroll/reports/leave-register", icon: CalendarDays, description: "Employee leave applications, approval status, LOP days, and approval remarks will be reported here." },
      { id: "reports-lop", label: "LOP Report", path: "/module/payroll/reports/lop-report", icon: CalendarDays, description: "Loss-of-pay leave impact and unpaid leave days will be reported here." },
      { id: "reports-pending-leave", label: "Pending Leave Report", path: "/module/payroll/reports/pending-leave-report", icon: CalendarDays, description: "Pending leave approval requests and aging visibility will be reported here." },
      { id: "reports-monthly-leave-summary", label: "Monthly Leave Summary", path: "/module/payroll/reports/monthly-leave-summary", icon: CalendarDays, description: "Monthly leave utilization by leave type and status will be summarized here." },
      { id: "reports-department-wise-leave", label: "Department-wise Leave Report", path: "/module/payroll/reports/department-wise-leave-report", icon: CalendarDays, description: "Department-level leave utilization, approvals, and LOP days will be reported here." },
      { id: "reports-payroll-liability", label: "Payroll Liability Summary", path: "/module/payroll/reports/payroll-liability-summary", icon: IndianRupee, description: "Payroll liability summaries, payable aggregates, and release readiness metrics will be reported here." },
      { id: "reports-disbursement", label: "Disbursement Report", path: "/module/payroll/reports/disbursement-report", icon: Wallet, description: "Payroll disbursement outcomes, release batches, and payout audit summaries will be available here." },
      { id: "reports-epf-ecr", label: "EPF-ECR Report", path: "/module/payroll/reports/epf-ecr-report", icon: FileText, description: "EPF ECR reporting outputs and statutory filing support reports will be managed here." },
      { id: "reports-esi-summary", label: "ESI Summary", path: "/module/payroll/reports/esi-summary", icon: FileText, description: "ESI contribution and payroll statutory summary reporting will be available here." },
      { id: "reports-esic-return", label: "ESIC Return Report", path: "/module/payroll/reports/esic-return-report", icon: FileText, description: "ESIC return-ready summaries, validations, and filing support outputs will be generated here." },
      { id: "reports-investment-declaration", label: "Investment Declaration Report", path: "/module/payroll/reports/investment-declaration-report", icon: FileText, description: "Investment declaration status and payroll tax-proof readiness reports will be provided here." },
      { id: "reports-checkin-checkout", label: "Check-In/Check Out Report", path: "/module/payroll/reports/check-in-check-out-report", icon: CalendarClock, description: "Check-in/check-out behavior and punctuality reporting will be available here." },
      { id: "reports-proof-of-investment", label: "Proof of Investment Report", path: "/module/payroll/reports/proof-of-investment-report", icon: Folder, description: "Proof of investment submission and verification status reporting will be generated here." },
      { id: "reports-biometric-punch-logs", label: "Biometric Punch Logs", path: "/module/payroll/reports/biometric-punch-logs", icon: CalendarClock, description: "Biometric punch log analytics and audit trails will be available here." },
      { id: "reports-attendance-muster", label: "Attendance Muster Roll", path: "/module/payroll/reports/attendance-muster-roll", icon: CalendarCheck, description: "Attendance muster roll generation and period-based attendance summaries will be handled here." },
      { id: "reports-tds", label: "TDS Report", path: "/module/payroll/reports/tds-report", icon: FileText, description: "Payroll TDS summaries, deduction analytics, and tax compliance reporting will be available here." },
      { id: "reports-employee-present-absent", label: "Employee Present/Absent Status", path: "/module/payroll/reports/employee-present-absent-status", icon: Users, description: "Employee presence/absence dashboards and attendance status summaries will be generated here." },
      { id: "reports-daily-in-out", label: "Daily In Out Report", path: "/module/payroll/reports/daily-in-out-report", icon: CalendarClock, description: "Daily in-out movement trends and attendance consistency checks will be reported here." },
      { id: "reports-voucher", label: "Voucher Report", path: "/module/payroll/reports/voucher-report", icon: FileText, description: "Payroll voucher analysis, audit trace, and approval outcomes will be reported here." },
      { id: "reports-missed-punch", label: "Missed Punch Report", path: "/module/payroll/reports/missed-punch-report", icon: CalendarClock, description: "Missed punch trends, correction aging, and resolution metrics will be shown here." },
      { id: "reports-deviation", label: "Deviation Report", path: "/module/payroll/reports/deviation-report", icon: BarChart3, description: "Attendance and payroll deviation analytics, variance signals, and exception tracking will be available here." },
      { id: "reports-monthly-checkinout", label: "Monthly Check In / Check Out", path: "/module/payroll/reports/monthly-check-in-check-out", icon: CalendarDays, description: "Monthly check-in/check-out analysis and attendance pattern insights will be reported here." },
    ],
  },
  {
    id: "help-support",
    label: "Help & Support",
    shortLabel: "Support",
    icon: LifeBuoy,
    defaultPath: "/module/payroll/help-support/tickets",
    items: [
      {
        id: "help-tickets",
        label: "Tickets",
        path: "/module/payroll/help-support/tickets",
        icon: LifeBuoy,
        description: "Payroll support tickets, issue tracking, and resolution workflow monitoring will be managed here.",
      },
    ],
  },
];

function collectRouteMetaFromItems(
  items: PayrollNavItem[],
  primaryItem: PayrollPrimaryNavItem,
  parentLabels: string[],
  output: PayrollRouteMeta[],
) {
  for (const item of items) {
    if (item.path) {
      output.push({
        id: item.id,
        primaryId: primaryItem.id,
        groupLabel: primaryItem.label,
        title: item.label,
        path: withPath(item.path),
        description: item.description || `${item.label} shell page is ready.`,
        breadcrumb: [primaryItem.label, ...parentLabels, item.label],
      });
    }

    if (Array.isArray(item.children) && item.children.length > 0) {
      const nextParentLabels = item.path ? parentLabels : [...parentLabels, item.label];
      collectRouteMetaFromItems(item.children, primaryItem, nextParentLabels, output);
    }
  }
}

function buildRouteMeta(): PayrollRouteMeta[] {
  const output: PayrollRouteMeta[] = [];
  for (const primaryItem of PAYROLL_PRIMARY_NAV) {
    collectRouteMetaFromItems(primaryItem.items, primaryItem, [], output);
  }
  return output;
}

export const PAYROLL_ROUTE_META: PayrollRouteMeta[] = buildRouteMeta();

export const PAYROLL_ROUTE_META_BY_PATH = new Map<string, PayrollRouteMeta>(
  PAYROLL_ROUTE_META.map((item) => [withPath(item.path), item]),
);

export function findPayrollRouteMeta(pathname: string): PayrollRouteMeta | null {
  const normalizedPath = withPath(pathname);
  const exact = PAYROLL_ROUTE_META_BY_PATH.get(normalizedPath);
  if (exact) return exact;

  let bestMatch: PayrollRouteMeta | null = null;
  for (const meta of PAYROLL_ROUTE_META) {
    if (normalizedPath === meta.path || normalizedPath.startsWith(`${meta.path}/`)) {
      if (!bestMatch || meta.path.length > bestMatch.path.length) {
        bestMatch = meta;
      }
    }
  }
  return bestMatch;
}

export function getPayrollPrimaryById(primaryId: string): PayrollPrimaryNavItem | undefined {
  return PAYROLL_PRIMARY_NAV.find((item) => item.id === primaryId);
}
