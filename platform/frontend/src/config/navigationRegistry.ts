import {
  BookOpen,
  ClipboardList,
  FileCheck2,
  Grid3X3,
  HandCoins,
  IdCard,
  Landmark,
  Link2,
  PlugZap,
  ReceiptText,
  ShieldCheck,
  UserCog,
  Users,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type EdoxModuleKey =
  | "admin"
  | "external-connectors"
  | "connectors"
  | "compliance"
  | "gst-portal"
  | "finance-reporting"
  | "debtors-followup"
  | "books-closure"
  | "payroll"
  | "kyc"
  | "tracker"
  | "team"
  | "books";

export type EdoxNavigationModule = {
  key: EdoxModuleKey;
  label: string;
  entryPath: string;
  dashboardPath: string;
  icon: LucideIcon;
  description: string;
  permissionKey: string;
  routePrefixes: string[];
  aliases?: string[];
};

export type EdoxRouteMetadata = {
  path: string;
  label: string;
  moduleKey: EdoxModuleKey;
  matchChildren?: boolean;
};

export const EDOX_NAVIGATION_MODULES: EdoxNavigationModule[] = [
  {
    key: "admin",
    label: "Admin",
    entryPath: "/module/admin",
    dashboardPath: "/module/admin",
    icon: UserCog,
    description: "User, masters, and license administration",
    permissionKey: "admin",
    routePrefixes: ["/module/admin"],
  },
  {
    key: "external-connectors",
    label: "External Connectors",
    entryPath: "/module/external-connectors",
    dashboardPath: "/module/external-connectors",
    icon: PlugZap,
    description: "Income tax, TRACES, and external portal automation connectors",
    permissionKey: "external-connectors",
    routePrefixes: ["/module/external-connectors", "/external-connectors"],
  },
  {
    key: "connectors",
    label: "Connectors",
    entryPath: "/module/connectors",
    dashboardPath: "/module/connectors",
    icon: Link2,
    description: "Integration connectors and extractors",
    permissionKey: "connectors",
    routePrefixes: ["/module/connectors", "/companies", "/sync", "/registers", "/day-book", "/reports", "/books/data"],
  },
  {
    key: "compliance",
    label: "Compliance",
    entryPath: "/module/compliance",
    dashboardPath: "/module/compliance",
    icon: ShieldCheck,
    description: "Compliance and GST workflows",
    permissionKey: "compliance",
    routePrefixes: ["/module/compliance"],
  },
  {
    key: "gst-portal",
    label: "GST Portal",
    entryPath: "/module/gst-portal/workspace/companies-branches",
    dashboardPath: "/module/gst-portal/dashboard",
    icon: ReceiptText,
    description: "Direct access to GST portal workflows",
    permissionKey: "gst-portal",
    routePrefixes: ["/module/gst-portal"],
  },
  {
    key: "finance-reporting",
    label: "Finance Reporting",
    entryPath: "/module/finance-reporting",
    dashboardPath: "/module/finance-reporting/financials/landing",
    icon: Landmark,
    description: "Financial statements and MIS",
    permissionKey: "finance-reporting",
    routePrefixes: ["/module/finance-reporting", "/financials", "/books-review", "/documents", "/analytics", "/search"],
  },
  {
    key: "debtors-followup",
    label: "Debtors Follow-up",
    entryPath: "/debtors-followup/dashboard",
    dashboardPath: "/debtors-followup/dashboard",
    icon: HandCoins,
    description: "Receivables follow-up, aging, collections tracking, and sales rep-wise management",
    permissionKey: "debtors-followup",
    routePrefixes: ["/debtors-followup", "/modules/debtors-followup"],
  },
  {
    key: "books-closure",
    label: "Books Closure",
    entryPath: "/module/books-closure",
    dashboardPath: "/module/books-closure/dashboard",
    icon: FileCheck2,
    description: "Period close controls",
    permissionKey: "books-closure",
    routePrefixes: ["/module/books-closure"],
  },
  {
    key: "payroll",
    label: "Payroll",
    entryPath: "/module/payroll/dashboard",
    dashboardPath: "/module/payroll/dashboard",
    icon: Wallet,
    description: "Employee salary, attendance, and payout controls",
    permissionKey: "payroll",
    routePrefixes: ["/module/payroll"],
  },
  {
    key: "kyc",
    label: "KYC",
    entryPath: "/module/kyc",
    dashboardPath: "/module/kyc/overview",
    icon: IdCard,
    description: "Entity registrations, parties, contacts, and team access",
    permissionKey: "kyc",
    routePrefixes: ["/module/kyc"],
  },
  {
    key: "tracker",
    label: "Tracker",
    entryPath: "/module/tracker",
    dashboardPath: "/module/tracker/masters/dashboard",
    icon: ClipboardList,
    description: "Masters and tracking workflows",
    permissionKey: "tracker",
    routePrefixes: ["/module/tracker"],
  },
  {
    key: "team",
    label: "TEAM",
    entryPath: "/team",
    dashboardPath: "/team/dashboard",
    icon: Users,
    description: "Projects, tasks, collaboration, and client delivery workflows",
    permissionKey: "team",
    routePrefixes: ["/team", "/module/team"],
  },
  {
    key: "books",
    label: "Books",
    entryPath: "/module/books",
    dashboardPath: "/module/books/overview",
    icon: BookOpen,
    description: "General books module",
    permissionKey: "books",
    routePrefixes: ["/module/books"],
  },
];

export const EDOX_ROUTE_METADATA: EdoxRouteMetadata[] = [
  { moduleKey: "admin", path: "/module/admin/masters/financial-years", label: "Financial Years" },
  { moduleKey: "admin", path: "/module/admin/masters/license-access", label: "License Access" },
  { moduleKey: "external-connectors", path: "/module/external-connectors/traces", label: "TRACES", matchChildren: true },
  { moduleKey: "external-connectors", path: "/module/external-connectors/income-tax/session-manager", label: "Income Tax Sessions", matchChildren: true },
  { moduleKey: "external-connectors", path: "/module/external-connectors/income-tax/deductor", label: "Income Tax Deductor", matchChildren: true },
  { moduleKey: "external-connectors", path: "/module/external-connectors/income-tax/tax-payers", label: "Income Tax Payers", matchChildren: true },
  { moduleKey: "external-connectors", path: "/module/external-connectors/gst", label: "GST Connector", matchChildren: true },
  { moduleKey: "connectors", path: "/module/connectors/companies", label: "Companies" },
  { moduleKey: "connectors", path: "/module/connectors/sync", label: "Sync" },
  { moduleKey: "connectors", path: "/module/connectors/masters", label: "Masters", matchChildren: true },
  { moduleKey: "connectors", path: "/module/connectors/reports", label: "Reports", matchChildren: true },
  { moduleKey: "compliance", path: "/module/compliance/tds", label: "TDS", matchChildren: true },
  { moduleKey: "compliance", path: "/module/compliance/gst", label: "GST Compliance", matchChildren: true },
  { moduleKey: "compliance", path: "/module/compliance/26as", label: "26AS", matchChildren: true },
  { moduleKey: "gst-portal", path: "/module/gst-portal/dashboard", label: "GST Dashboard" },
  { moduleKey: "gst-portal", path: "/module/gst-portal/workspace", label: "Workspace", matchChildren: true },
  { moduleKey: "gst-portal", path: "/module/gst-portal/clients", label: "Clients" },
  { moduleKey: "gst-portal", path: "/module/gst-portal/reports", label: "Reports" },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/financials/landing", label: "Financials" },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/general-mis-fin", label: "General MIS", matchChildren: true },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/ind-as-fin", label: "Ind AS Financials", matchChildren: true },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/as-fin", label: "AS Financials", matchChildren: true },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/books-review", label: "Books Review", matchChildren: true },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/retail-mis", label: "Retail MIS", matchChildren: true },
  { moduleKey: "finance-reporting", path: "/module/finance-reporting/metalco-mis", label: "Metalco MIS", matchChildren: true },
  { moduleKey: "debtors-followup", path: "/debtors-followup/dashboard", label: "Dashboard" },
  { moduleKey: "debtors-followup", path: "/debtors-followup/debtors", label: "Debtors" },
  { moduleKey: "debtors-followup", path: "/debtors-followup/followup-queue", label: "Follow-up Queue" },
  { moduleKey: "debtors-followup", path: "/debtors-followup/execution", label: "Execution", matchChildren: true },
  { moduleKey: "payroll", path: "/module/payroll", label: "Payroll", matchChildren: true },
  { moduleKey: "kyc", path: "/module/kyc", label: "KYC", matchChildren: true },
  { moduleKey: "tracker", path: "/module/tracker/masters", label: "Masters", matchChildren: true },
  { moduleKey: "tracker", path: "/module/tracker/fixed-assets", label: "Fixed Assets", matchChildren: true },
  { moduleKey: "team", path: "/team/dashboard", label: "Dashboard", matchChildren: true },
  { moduleKey: "team", path: "/team/dashboard/saved-views", label: "Saved Views", matchChildren: true },
  { moduleKey: "team", path: "/team/dashboard/search", label: "Global Search", matchChildren: true },
  { moduleKey: "team", path: "/team/projects", label: "Projects", matchChildren: true },
  { moduleKey: "team", path: "/team/tasks", label: "Tasks", matchChildren: true },
  { moduleKey: "team", path: "/team/attachments", label: "Attachments", matchChildren: true },
  { moduleKey: "team", path: "/team/calendar", label: "Calendar" },
  { moduleKey: "team", path: "/team/approvals", label: "Approvals" },
  { moduleKey: "team", path: "/team/clients", label: "Clients" },
  { moduleKey: "team", path: "/team/checklist", label: "Checklist" },
  { moduleKey: "team", path: "/team/recurring", label: "Recurring Tasks" },
  { moduleKey: "team", path: "/team/chat", label: "Chat" },
  { moduleKey: "team", path: "/team/activity", label: "Activity" },
  { moduleKey: "team", path: "/team/notifications", label: "Notifications" },
  { moduleKey: "team", path: "/team/admin", label: "Admin Analytics" },
  { moduleKey: "team", path: "/team/share-links", label: "Share Links" },
  { moduleKey: "team", path: "/team/settings", label: "Settings" },
  { moduleKey: "books", path: "/module/books/overview", label: "Overview" },
  { moduleKey: "books", path: "/module/books/masters", label: "Masters", matchChildren: true },
  { moduleKey: "books", path: "/module/books/sales-order", label: "Sales Order" },
  { moduleKey: "books", path: "/module/books/sales", label: "Sales" },
  { moduleKey: "books", path: "/module/books/purchase-order", label: "Purchase Order" },
  { moduleKey: "books", path: "/module/books/purchase", label: "Purchase" },
  { moduleKey: "books", path: "/module/books/expenses", label: "Expenses" },
  { moduleKey: "books", path: "/module/books/payments", label: "Payments" },
  { moduleKey: "books", path: "/module/books/receipts", label: "Receipts" },
  { moduleKey: "books", path: "/module/books/journals", label: "Journals" },
  { moduleKey: "books", path: "/module/books/balance-sheet", label: "Balance Sheet" },
];

function normalizePath(path: string): string {
  if (!path) return "/";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export function pathMatches(pathname: string, targetPath: string, matchChildren = true): boolean {
  const current = normalizePath(pathname);
  const target = normalizePath(targetPath);
  return current === target || (matchChildren && current.startsWith(`${target}/`));
}

export function getNavigationModule(moduleKey: string | null | undefined): EdoxNavigationModule | null {
  if (!moduleKey) return null;
  return EDOX_NAVIGATION_MODULES.find((moduleItem) => moduleItem.key === moduleKey) || null;
}

export function getNavigationMatch(pathname: string): {
  module: EdoxNavigationModule | null;
  route: EdoxRouteMetadata | null;
} {
  const module =
    [...EDOX_NAVIGATION_MODULES]
      .sort((a, b) => Math.max(...b.routePrefixes.map((path) => path.length)) - Math.max(...a.routePrefixes.map((path) => path.length)))
      .find((moduleItem) => moduleItem.routePrefixes.some((prefix) => pathMatches(pathname, prefix))) || null;

  const route =
    [...EDOX_ROUTE_METADATA]
      .sort((a, b) => b.path.length - a.path.length)
      .find((routeItem) => pathMatches(pathname, routeItem.path, routeItem.matchChildren !== false)) || null;

  return { module, route };
}

export const MAIN_DASHBOARD_NAV = {
  label: "Main Dashboard",
  path: "/",
  icon: Grid3X3,
};
