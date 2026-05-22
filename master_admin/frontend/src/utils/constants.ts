export const MASTER_ADMIN_ROUTES = {
  login: "/master-admin/login",
  forgotPassword: "/master-admin/forgot-password",
  verifyOtp: "/master-admin/verify-otp",
  resetPassword: "/master-admin/reset-password",
  dashboard: "/master-admin/dashboard",
  licenses: "/master-admin/licenses",
  users: "/master-admin/users",
  workspaces: "/master-admin/workspaces",
  settings: "/master-admin/settings",
};

export const EDOX_MODULES = [
  {
    key: "admin",
    label: "Admin",
    description: "User, masters, and license administration",
    entities: [
      { key: "users", label: "Users", description: "User accounts and lifecycle" },
      { key: "roles", label: "Roles", description: "Role assignments and scope" },
      { key: "permissions", label: "Permissions", description: "Permission mappings and grants" },
      { key: "masters", label: "Masters", description: "Master data setup" },
      { key: "settings", label: "Settings", description: "Administrative settings" },
    ],
  },
  {
    key: "external_connectors",
    label: "External Connectors",
    description: "TRACES and future external portal connectors",
    entities: [
      { key: "traces", label: "TRACES", description: "TRACES connector workflows" },
      { key: "gst", label: "GST", description: "GST connector workflows" },
      { key: "income_tax", label: "Income Tax", description: "Income tax connector workflows" },
      { key: "bank_portal", label: "Bank Portal", description: "Bank portal connector workflows" },
      { key: "custom_connector", label: "Custom Connector", description: "Custom external integrations" },
    ],
  },
  {
    key: "connectors",
    label: "Connectors",
    description: "Integration connectors and extractors",
    entities: [
      { key: "tally", label: "Tally", description: "Tally integrations" },
      { key: "zoho", label: "Zoho", description: "Zoho integrations" },
      { key: "quickbooks", label: "QuickBooks", description: "QuickBooks integrations" },
      { key: "excel_import", label: "Excel Import", description: "Excel data import" },
      { key: "api_connector", label: "API Connector", description: "Direct API integrations" },
    ],
  },
  {
    key: "compliance",
    label: "Compliance",
    description: "Compliance and statutory workflows",
    entities: [
      { key: "tds", label: "TDS", description: "TDS compliance, returns, and related workflows" },
      { key: "26as", label: "26AS", description: "Form 26AS view, reconciliation, and related workflows" },
      { key: "gst_returns", label: "GST Returns", description: "GST return workflows" },
      { key: "notices", label: "Notices", description: "Notice handling workflows" },
      { key: "reconciliations", label: "Reconciliations", description: "Compliance reconciliations" },
    ],
  },
  {
    key: "gst_portal",
    label: "GST Portal",
    description: "Direct access to GST portal workflows",
    entities: [
      { key: "gstr1", label: "GSTR1", description: "GSTR1 workflows" },
      { key: "gstr2a", label: "GSTR2A", description: "GSTR2A workflows" },
      { key: "gstr2b", label: "GSTR2B", description: "GSTR2B workflows" },
      { key: "gstr3b", label: "GSTR3B", description: "GSTR3B workflows" },
      { key: "gstr9", label: "GSTR9", description: "GSTR9 workflows" },
      { key: "ledgers", label: "Ledgers", description: "GST ledger workflows" },
      { key: "notices", label: "Notices", description: "GST notice workflows" },
    ],
  },
  {
    key: "finance_reporting",
    label: "Finance Reporting",
    description: "Financial statements and MIS",
    entities: [
      { key: "balance_sheet", label: "Balance Sheet", description: "Balance sheet reporting" },
      { key: "profit_and_loss", label: "Profit and Loss", description: "Profit and loss reporting" },
      { key: "cash_flow", label: "Cash Flow", description: "Cash flow reporting" },
      { key: "mis_reports", label: "MIS Reports", description: "MIS and analytics reporting" },
      { key: "trial_balance", label: "Trial Balance", description: "Trial balance workflows" },
    ],
  },
  {
    key: "books_closure",
    label: "Books Closure",
    description: "Period close controls",
    entities: [
      { key: "period_close", label: "Period Close", description: "Period close workflows" },
      { key: "journal_review", label: "Journal Review", description: "Journal review workflows" },
      { key: "reconciliation_checklist", label: "Reconciliation Checklist", description: "Reconciliation checklists" },
      { key: "provisions", label: "Provisions", description: "Provision workflows" },
      { key: "approvals", label: "Approvals", description: "Close-cycle approvals" },
    ],
  },
  {
    key: "tracker",
    label: "Tracker",
    description: "Masters and tracking workflows",
    entities: [
      { key: "task_tracker", label: "Task Tracker", description: "Task tracking workflows" },
      { key: "compliance_tracker", label: "Compliance Tracker", description: "Compliance tracking" },
      { key: "return_tracker", label: "Return Tracker", description: "Return filing trackers" },
      { key: "notice_tracker", label: "Notice Tracker", description: "Notice tracking" },
      { key: "document_tracker", label: "Document Tracker", description: "Document tracking" },
    ],
  },
  {
    key: "books",
    label: "Books",
    description: "General books module",
    entities: [
      { key: "ledgers", label: "Ledgers", description: "Ledger workflows" },
      { key: "vouchers", label: "Vouchers", description: "Voucher workflows" },
      { key: "invoices", label: "Invoices", description: "Invoice workflows" },
      { key: "payments", label: "Payments", description: "Payment workflows" },
      { key: "receipts", label: "Receipts", description: "Receipt workflows" },
      { key: "journals", label: "Journals", description: "Journal workflows" },
    ],
  },
  {
    key: "builder_to_portal",
    label: "Builder to Portal",
    description: "Low-code Playwright automation builder",
    entities: [
      { key: "playwright_builder", label: "Playwright Builder", description: "Builder canvas and actions" },
      { key: "automation_flows", label: "Automation Flows", description: "Flow definitions and orchestration" },
      { key: "selectors", label: "Selectors", description: "Selector library management" },
      { key: "run_history", label: "Run History", description: "Execution history and logs" },
      { key: "portal_scripts", label: "Portal Scripts", description: "Portal script management" },
    ],
  },
];

export const EDOX_FEATURES = EDOX_MODULES.map(({ key, label, description }) => ({ key, label, description }));
