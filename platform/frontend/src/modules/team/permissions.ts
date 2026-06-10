import type { AuthUser } from "../../contexts/AuthContext";
import { hasEntityAccess } from "../../lib/permissions";

export type TeamActionKey =
  | "dashboard.view"
  | "clients.view"
  | "clients.create"
  | "clients.edit"
  | "clients.delete"
  | "clients.activate"
  | "clients.attachments.view"
  | "projects.view"
  | "projects.create"
  | "projects.edit"
  | "projects.delete"
  | "projects.archive"
  | "projects.members.manage"
  | "projects.clients.manage"
  | "projects.settings.view"
  | "projects.settings.update"
  | "tasks.view"
  | "tasks.create"
  | "tasks.edit"
  | "tasks.delete"
  | "tasks.archive"
  | "tasks.bulk_update"
  | "tasks.assign"
  | "tasks.status.change"
  | "tasks.collaborators.manage"
  | "tasks.projects.manage"
  | "tasks.attachments.upload"
  | "tasks.attachments.download"
  | "approvals.view"
  | "approvals.create"
  | "approvals.approve"
  | "approvals.reject"
  | "approvals.audit.view"
  | "approvals.comments.add"
  | "approvals.approvers.manage"
  | "checklist.view"
  | "checklist.create"
  | "checklist.edit"
  | "checklist.delete"
  | "checklist.assign"
  | "checklist.confirm"
  | "checklist.late_confirm"
  | "checklist.holidays.manage"
  | "checklist.categories.manage"
  | "checklist.settings.manage"
  | "checklist.reports.view"
  | "checklist.reports.export"
  | "recurring.view"
  | "recurring.create"
  | "recurring.edit"
  | "recurring.delete"
  | "recurring.pause_resume"
  | "recurring.generate"
  | "recurring.exceptions.manage"
  | "chat.view"
  | "chat.dm.create"
  | "chat.group.create"
  | "chat.message.send"
  | "chat.members.manage"
  | "chat.group.rename"
  | "chat.attachments.upload"
  | "share_links.create"
  | "share_links.view_own"
  | "share_links.view_all"
  | "share_links.revoke_own"
  | "share_links.revoke_all"
  | "share_links.expiry.update"
  | "share_links.restricted_columns.use"
  | "admin_analytics.view"
  | "admin_analytics.drilldown.view"
  | "admin_analytics.export"
  | "saved_views.create"
  | "saved_views.edit_own"
  | "saved_views.delete_own"
  | "saved_views.default.set";

export type TeamPermissionContext = {
  projectRole?: string | null;
  isProjectOwner?: boolean;
  checklistAssigned?: boolean;
  checklistAdmin?: boolean;
  chatThreadRole?: string | null;
  isChatThreadAdmin?: boolean;
  isOwnRecord?: boolean;
  isPublicShareViewer?: boolean;
};

export const TEAM_ACTION_FEATURE: Record<TeamActionKey, string> = {
  "dashboard.view": "dashboard",
  "clients.view": "clients",
  "clients.create": "clients",
  "clients.edit": "clients",
  "clients.delete": "clients",
  "clients.activate": "clients",
  "clients.attachments.view": "attachments",
  "projects.view": "projects",
  "projects.create": "projects",
  "projects.edit": "projects",
  "projects.delete": "projects",
  "projects.archive": "projects",
  "projects.members.manage": "projects",
  "projects.clients.manage": "projects",
  "projects.settings.view": "team_settings",
  "projects.settings.update": "team_settings",
  "tasks.view": "tasks",
  "tasks.create": "tasks",
  "tasks.edit": "tasks",
  "tasks.delete": "tasks",
  "tasks.archive": "tasks",
  "tasks.bulk_update": "tasks",
  "tasks.assign": "tasks",
  "tasks.status.change": "tasks",
  "tasks.collaborators.manage": "tasks",
  "tasks.projects.manage": "tasks",
  "tasks.attachments.upload": "attachments",
  "tasks.attachments.download": "attachments",
  "approvals.view": "approvals",
  "approvals.create": "approvals",
  "approvals.approve": "approvals",
  "approvals.reject": "approvals",
  "approvals.audit.view": "approvals",
  "approvals.comments.add": "approvals",
  "approvals.approvers.manage": "approvals",
  "checklist.view": "client_checklist",
  "checklist.create": "client_checklist",
  "checklist.edit": "client_checklist",
  "checklist.delete": "client_checklist",
  "checklist.assign": "client_checklist",
  "checklist.confirm": "client_checklist",
  "checklist.late_confirm": "client_checklist",
  "checklist.holidays.manage": "client_checklist",
  "checklist.categories.manage": "client_checklist",
  "checklist.settings.manage": "client_checklist",
  "checklist.reports.view": "client_checklist",
  "checklist.reports.export": "client_checklist",
  "recurring.view": "recurring_tasks",
  "recurring.create": "recurring_tasks",
  "recurring.edit": "recurring_tasks",
  "recurring.delete": "recurring_tasks",
  "recurring.pause_resume": "recurring_tasks",
  "recurring.generate": "recurring_tasks",
  "recurring.exceptions.manage": "recurring_tasks",
  "chat.view": "chat",
  "chat.dm.create": "chat",
  "chat.group.create": "chat",
  "chat.message.send": "chat",
  "chat.members.manage": "chat",
  "chat.group.rename": "chat",
  "chat.attachments.upload": "attachments",
  "share_links.create": "share_links",
  "share_links.view_own": "share_links",
  "share_links.view_all": "share_links",
  "share_links.revoke_own": "share_links",
  "share_links.revoke_all": "share_links",
  "share_links.expiry.update": "share_links",
  "share_links.restricted_columns.use": "share_links",
  "admin_analytics.view": "admin_analytics",
  "admin_analytics.drilldown.view": "admin_analytics",
  "admin_analytics.export": "admin_analytics",
  "saved_views.create": "saved_views",
  "saved_views.edit_own": "saved_views",
  "saved_views.delete_own": "saved_views",
  "saved_views.default.set": "saved_views",
};

const WRITE_TOKENS = new Set(["create", "edit", "delete", "activate", "archive", "bulk_update", "assign", "change", "manage", "update", "upload", "approve", "reject", "confirm", "late_confirm", "export", "send", "rename", "revoke_own", "revoke_all", "set"]);

function normalize(value: string | null | undefined) {
  return (value || "").trim().toLowerCase().replace(/-/g, "_").replace(/\s+/g, "_");
}

function workspaceRole(user: AuthUser | null) {
  const role = normalize(user?.workspace_role);
  if (role === "business_owner") return "owner";
  return role || "viewer";
}

export function isTeamWorkspaceAdmin(user: AuthUser | null) {
  if ((user?.role || "").toUpperCase() === "MASTER_ADMIN") return true;
  return ["owner", "admin"].includes(workspaceRole(user));
}

function baseAction(action: TeamActionKey) {
  const parts = action.split(".");
  const last = parts[parts.length - 1] || "view";
  if (last === "view_own" || last === "view_all" || last === "download" || last === "use") return "view";
  if (last === "revoke_own" || last === "revoke_all" || last === "edit_own" || last === "set" || last === "update" || last === "manage" || last === "change" || last === "archive" || last === "activate") return "edit";
  if (last === "delete_own") return "delete";
  if (last === "upload" || last === "send") return "create";
  return last;
}

function roleAllows(user: AuthUser | null, action: TeamActionKey) {
  if (!user) return false;
  if ((user.role || "").toUpperCase() === "MASTER_ADMIN") return true;
  const explicit = new Set((user.permissions || []).map(normalize));
  const needed = `team.${baseAction(action)}`;
  if (explicit.has(needed)) return true;
  const role = workspaceRole(user);
  if (role === "owner" || role === "admin") return true;
  if (role === "editor") return ["view", "create", "edit", "export"].includes(baseAction(action));
  if (role === "reviewer") return ["view", "approve", "reject", "export"].includes(baseAction(action));
  return !WRITE_TOKENS.has(baseAction(action));
}

export function canPerformTeamAction(
  user: AuthUser | null,
  action: TeamActionKey,
  context: TeamPermissionContext = {},
) {
  if (context.isPublicShareViewer) {
    return action === "share_links.view_own";
  }
  const feature = TEAM_ACTION_FEATURE[action];
  if (!feature || !hasEntityAccess(user, "team", feature)) return false;
  if (!roleAllows(user, action)) return false;

  const projectRole = normalize(context.projectRole);
  const chatRole = normalize(context.chatThreadRole);

  if (action.startsWith("admin_analytics.")) return isTeamWorkspaceAdmin(user);
  if (["share_links.view_all", "share_links.revoke_all", "share_links.restricted_columns.use"].includes(action)) return isTeamWorkspaceAdmin(user);
  if (["share_links.view_own", "share_links.revoke_own"].includes(action)) return Boolean(context.isOwnRecord) || isTeamWorkspaceAdmin(user);
  if (["saved_views.edit_own", "saved_views.delete_own", "saved_views.default.set"].includes(action)) return Boolean(context.isOwnRecord) || isTeamWorkspaceAdmin(user);
  if (["projects.settings.update", "projects.members.manage", "projects.clients.manage"].includes(action)) {
    return isTeamWorkspaceAdmin(user) || Boolean(context.isProjectOwner) || ["owner", "admin"].includes(projectRole);
  }
  if (["approvals.approve", "approvals.reject"].includes(action)) {
    return isTeamWorkspaceAdmin(user) || Boolean(context.isProjectOwner) || ["owner", "admin", "approver"].includes(projectRole);
  }
  if (action === "checklist.confirm") return isTeamWorkspaceAdmin(user) || Boolean(context.checklistAdmin) || Boolean(context.checklistAssigned);
  if (action === "checklist.late_confirm") return isTeamWorkspaceAdmin(user) || Boolean(context.checklistAdmin);
  if (action.startsWith("checklist.") && !["checklist.view", "checklist.reports.view", "checklist.reports.export"].includes(action)) {
    return isTeamWorkspaceAdmin(user) || Boolean(context.checklistAdmin);
  }
  if (["chat.members.manage", "chat.group.rename"].includes(action)) {
    return isTeamWorkspaceAdmin(user) || Boolean(context.isChatThreadAdmin) || chatRole === "admin";
  }
  return true;
}
