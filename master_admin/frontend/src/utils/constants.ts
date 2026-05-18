export const MASTER_ADMIN_ROUTES = {
  login: '/master-admin/login',
  forgotPassword: '/master-admin/forgot-password',
  verifyOtp: '/master-admin/verify-otp',
  resetPassword: '/master-admin/reset-password',
  dashboard: '/master-admin/dashboard',
  licenses: '/master-admin/licenses',
  users: '/master-admin/users',
  workspaces: '/master-admin/workspaces',
  settings: '/master-admin/settings',
};

export const EDOX_FEATURES = [
  { key: "admin", label: "Admin", description: "Admin module access" },
  { key: "external_connectors", label: "External Connectors", description: "External connector access" },
  { key: "connectors", label: "Connectors", description: "Connector management access" },
  { key: "compliance", label: "Compliance", description: "Compliance and GST workflow access" },
  { key: "gst_portal", label: "GST Portal", description: "GST portal workflow access" },
  { key: "finance_reporting", label: "Finance Reporting", description: "Financial statements and MIS access" },
  { key: "books_closure", label: "Books Closure", description: "Period close controls access" },
  { key: "tracker", label: "Tracker", description: "Masters and tracking workflow access" },
  { key: "books", label: "Books", description: "General books module access" },
] as const;
