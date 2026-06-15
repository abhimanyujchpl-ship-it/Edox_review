from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, status

from app.core.permissions import has_entity_access, normalize_module_key, role_allows_action
from app.models.user import ROLE_MASTER_ADMIN

if TYPE_CHECKING:
    from app.core.security import LocalAuthUser


TEAM_MODULE_KEY = "team"

TEAM_FEATURE_ACTIONS: dict[str, set[str]] = {
    "dashboard": {"view"},
    "clients": {"view", "create", "edit", "delete"},
    "projects": {"view", "create", "edit", "delete"},
    "tasks": {"view", "create", "edit", "delete"},
    "task_calendar": {"view", "edit"},
    "approvals": {"view", "create", "edit", "approve", "reject"},
    "client_checklist": {"view", "create", "edit", "delete", "configure", "export"},
    "recurring_tasks": {"view", "create", "edit", "delete"},
    "chat": {"view", "create", "edit"},
    "attachments": {"view", "create", "delete"},
    "notifications": {"view", "edit", "delete", "configure"},
    "activity_log": {"view"},
    "admin_analytics": {"view", "export"},
    "share_links": {"view", "create", "edit"},
    "team_settings": {"view", "configure"},
    "saved_views": {"view", "create", "edit", "delete"},
    "global_search": {"view"},
}

TEAM_ACTION_FEATURE: dict[str, str] = {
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
}

TEAM_ACTION_BASE_ACTION: dict[str, str] = {
    "view": "view",
    "create": "create",
    "edit": "edit",
    "delete": "delete",
    "activate": "edit",
    "archive": "edit",
    "bulk_update": "edit",
    "assign": "edit",
    "change": "edit",
    "manage": "edit",
    "update": "edit",
    "upload": "create",
    "download": "view",
    "approve": "approve",
    "reject": "reject",
    "confirm": "edit",
    "late_confirm": "edit",
    "export": "export",
    "configure": "configure",
    "send": "create",
    "rename": "edit",
    "revoke_own": "edit",
    "revoke_all": "edit",
    "edit_own": "edit",
    "delete_own": "delete",
    "view_own": "view",
    "view_all": "view",
    "use": "view",
    "set": "edit",
}


@dataclass(frozen=True)
class TeamPermissionContext:
    project_role: str | None = None
    is_project_owner: bool = False
    checklist_assigned: bool = False
    checklist_admin: bool = False
    chat_thread_role: str | None = None
    is_chat_thread_admin: bool = False
    is_own_record: bool = False
    is_public_share_viewer: bool = False


def _key(value: Any) -> str:
    return normalize_module_key(str(value or ""))


def _action_key(value: Any) -> str:
    return str(value or "").strip().lower().replace("-", "_").replace(" ", "_")


def team_workspace_role(user: "LocalAuthUser") -> str:
    role = _key(getattr(user, "workspace_role", "") or "")
    if role in {"owner", "business_owner"}:
        return "owner"
    if role == "admin":
        return "admin"
    return role or "viewer"


def is_team_workspace_owner(user: "LocalAuthUser") -> bool:
    return (getattr(user, "role", "") or "").strip().upper() == ROLE_MASTER_ADMIN or team_workspace_role(user) == "owner"


def is_team_workspace_admin(user: "LocalAuthUser") -> bool:
    return (getattr(user, "role", "") or "").strip().upper() == ROLE_MASTER_ADMIN or team_workspace_role(user) in {"owner", "admin"}


def has_team_feature(user: "LocalAuthUser", feature_key: str) -> bool:
    return has_entity_access(user, TEAM_MODULE_KEY, _key(feature_key))


def team_action_feature(action_key: str) -> str | None:
    normalized = _action_key(action_key)
    mapped = TEAM_ACTION_FEATURE.get(normalized)
    if mapped:
        return mapped
    parts = normalized.split(".")
    if len(parts) >= 2:
        feature = _key(parts[0])
        action = _key(parts[-1])
        if feature in TEAM_FEATURE_ACTIONS and action in TEAM_FEATURE_ACTIONS[feature]:
            return feature
    return None


def team_action_base_action(action_key: str) -> str:
    normalized = _action_key(action_key)
    for token in reversed(normalized.split(".")):
        mapped = TEAM_ACTION_BASE_ACTION.get(token)
        if mapped:
            return mapped
    return "view"


def can_perform_team_action(
    user: "LocalAuthUser",
    action_key: str,
    context: TeamPermissionContext | None = None,
) -> bool:
    context = context or TeamPermissionContext()
    normalized = _action_key(action_key)

    if context.is_public_share_viewer:
        return normalized in {"share_links.public.view", "share_links.public.unlock"}

    feature = team_action_feature(normalized)
    if not feature or not has_team_feature(user, feature):
        return False

    if (getattr(user, "role", "") or "").strip().upper() == ROLE_MASTER_ADMIN:
        return True

    base_action = team_action_base_action(normalized)
    if not role_allows_action(user, base_action):
        return False

    if normalized.startswith("admin_analytics."):
        return is_team_workspace_admin(user)

    if normalized in {"share_links.view_all", "share_links.revoke_all", "share_links.restricted_columns.use"}:
        return is_team_workspace_admin(user)

    if normalized in {"share_links.view_own", "share_links.revoke_own"}:
        return context.is_own_record or is_team_workspace_admin(user)

    if normalized in {"saved_views.edit_own", "saved_views.delete_own", "saved_views.default.set"}:
        return context.is_own_record or is_team_workspace_admin(user)

    if normalized in {"projects.settings.update", "projects.members.manage", "projects.clients.manage"}:
        return is_team_workspace_admin(user) or context.is_project_owner or _key(context.project_role) in {"owner", "admin"}

    if normalized in {"approvals.approve", "approvals.reject"}:
        return is_team_workspace_admin(user) or context.is_project_owner or _key(context.project_role) in {"owner", "admin", "approver"}

    if normalized.startswith("checklist.") and normalized not in {"checklist.view", "checklist.confirm", "checklist.reports.view", "checklist.reports.export"}:
        return is_team_workspace_admin(user) or context.checklist_admin

    if normalized == "checklist.confirm":
        return is_team_workspace_admin(user) or context.checklist_admin or context.checklist_assigned

    if normalized == "checklist.late_confirm":
        return is_team_workspace_admin(user) or context.checklist_admin

    if normalized in {"chat.members.manage", "chat.group.rename"}:
        return is_team_workspace_admin(user) or context.is_chat_thread_admin or _key(context.chat_thread_role) == "admin"

    return True


def assert_team_action(
    user: "LocalAuthUser",
    action_key: str,
    context: TeamPermissionContext | None = None,
    detail: str | None = None,
) -> None:
    if can_perform_team_action(user, action_key, context):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=detail or f"Access denied: TEAM permission '{action_key}' is required.",
    )
