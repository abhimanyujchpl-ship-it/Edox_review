from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Iterable

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.permissions import Permission, RolePermission, UserPermission, UserRole
from app.models.user import ROLE_MASTER_ADMIN

if TYPE_CHECKING:
    from app.core.security import LocalAuthUser

MODULE_KEYS = [
    "admin",
    "external_connectors",
    "connectors",
    "compliance",
    "gst_portal",
    "finance_reporting",
    "books_closure",
    "payroll",
    "kyc",
    "tracker",
    "team",
    "books",
    "debtors_followup",
]

ACTION_KEYS = [
    "view",
    "open",
    "create",
    "edit",
    "delete",
    "export",
    "import",
    "approve",
    "reject",
    "configure",
    "run_workflow",
    "access_external_connector",
    "access_gst_workflow",
    "access_finance_reports",
    "access_books_closure_controls",
    "close_period",
]
MODULE_KEY_ALIASES = {
    "gst_returns": "gst",
    "gstn": "gst",
}

PUBLIC_SYNC_PATHS = {
    "/api/automation-agent/download",
    "/api/sync/collector/download",
    "/api/sync/collector/bootstrap",
    "/api/sync/collector/pair/start",
    "/api/sync/collector/pair/poll",
}

AUTOMATION_AGENT_CALLBACK_PATHS = {
    "/api/automation-agent/pair/start",
    "/api/automation-agent/pair/poll",
    "/api/automation-agent/register",
    "/api/automation-agent/heartbeat",
    "/api/automation-agent/jobs/next",
}


def build_default_permissions() -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []
    for module in MODULE_KEYS:
        for action in ACTION_KEYS:
            rows.append((f"{module}.{action}", module, action))
    return rows


def normalize_permission(value: str) -> str:
    return (value or "").strip().lower()


def normalize_module_key(value: str) -> str:
    normalized = normalize_permission(value).replace("-", "_")
    return MODULE_KEY_ALIASES.get(normalized, normalized)


def _is_master_admin(user: "LocalAuthUser") -> bool:
    return (user.role or "").strip().upper() == ROLE_MASTER_ADMIN


def _normalize_workspace_role(value: str | None) -> str:
    role = normalize_module_key(value or "viewer")
    if role in {"owner", "business_owner"}:
        return "owner"
    if role in {"admin", "super_admin"}:
        return "admin"
    if role in {"editor", "accountant", "finance", "manager", "operator"}:
        return "editor"
    if role in {"reviewer"}:
        return "reviewer"
    return "viewer"


READ_ONLY_ALLOWED_ACTIONS = {"view", "open", "export", "download"}
ROLE_ALLOWED_ACTIONS: dict[str, set[str]] = {
    "owner": set(ACTION_KEYS),
    "admin": set(ACTION_KEYS),
    "editor": {"view", "open", "export", "create", "edit", "import", "run_workflow"},
    "reviewer": {"view", "open", "export", "approve", "reject", "run_workflow"},
    "viewer": {"view", "open", "export", "download"},
}


def is_license_read_only(user: "LocalAuthUser") -> bool:
    if _is_master_admin(user):
        return False
    if bool(getattr(user, "license_is_read_only", False)):
        return True
    expiry = getattr(user, "license_expiry", None)
    if expiry is None:
        return False
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    return expiry <= datetime.now(timezone.utc)


def is_license_active(user: "LocalAuthUser") -> bool:
    if _is_master_admin(user):
        return True
    if bool(getattr(user, "license_is_active", False)):
        return True
    return False


def role_allows_action(user: "LocalAuthUser", action: str) -> bool:
    if _is_master_admin(user):
        return True
    normalized_action = normalize_permission(action)
    workspace_role = _normalize_workspace_role(getattr(user, "workspace_role", None))
    allowed = ROLE_ALLOWED_ACTIONS.get(workspace_role, ROLE_ALLOWED_ACTIONS["viewer"])
    return normalized_action in allowed


def _has_explicit_permission(user: "LocalAuthUser", module: str, action: str) -> bool:
    if _is_master_admin(user):
        return True
    wanted = normalize_permission(f"{normalize_module_key(module)}.{normalize_permission(action)}")
    owned = {normalize_permission(code) for code in (getattr(user, "permissions", None) or [])}
    return wanted in owned


def _assignment_permission_decision(user: "LocalAuthUser", action: str) -> bool | None:
    if _is_master_admin(user):
        return True
    if not bool(getattr(user, "is_assigned_user", False)):
        return None
    raw_permissions = getattr(user, "assignment_permissions", None) or {}
    if not isinstance(raw_permissions, dict) or not raw_permissions:
        return None

    permissions = {
        normalize_permission(str(key)): bool(value)
        for key, value in raw_permissions.items()
        if normalize_permission(str(key))
    }
    normalized_action = normalize_permission(action)
    action_aliases = [normalized_action]
    if normalized_action == "download":
        action_aliases.append("export")
    if normalized_action == "open":
        action_aliases.append("view")

    for action_key in action_aliases:
        if action_key in permissions:
            return permissions[action_key]
    return None


def evaluate_access(
    user: "LocalAuthUser",
    module: str,
    action: str,
    entity: str | None = None,
    document_status: str | None = None,
) -> None:
    if _is_master_admin(user):
        return

    normalized_module = normalize_module_key(module)
    normalized_action = normalize_permission(action)
    normalized_entity = normalize_module_key(entity or "")
    normalized_status = normalize_module_key(document_status or "")

    assignment_status = normalize_module_key(getattr(user, "assignment_status", "") or "")
    if assignment_status in {"disabled", "removed"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your access has been disabled by your administrator.",
        )

    if not getattr(user, "license_id", None):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No license or access assignment found for this email. Please contact your administrator.",
        )

    if is_license_read_only(user) and normalized_action not in READ_ONLY_ALLOWED_ACTIONS:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="License expired. Workspace is read-only. Please renew your license.",
        )

    if not is_license_active(user) and not is_license_read_only(user):
        if bool(getattr(user, "is_assigned_user", False)):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your organization license is inactive. Please contact your administrator.",
            )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="License is not active for this workspace.")

    effective_access = getattr(user, "effective_access", None) or {"modules": [], "entities": {}}
    modules = {normalize_module_key(item) for item in (effective_access.get("modules") or [])}
    if normalized_module and normalized_module not in modules:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this module.",
        )

    if normalized_entity:
        entities_map = effective_access.get("entities") or {}
        raw_entities = entities_map.get(normalized_module) or entities_map.get(normalized_module.replace("_", "-")) or []
        entities = {normalize_module_key(item) for item in raw_entities}
        if normalized_entity not in entities:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied for {normalized_module} > {normalized_entity}",
            )

    assignment_decision = _assignment_permission_decision(user, normalized_action)
    if assignment_decision is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Assignment permissions do not allow this action.",
        )

    if (
        assignment_decision is not True
        and not _has_explicit_permission(user, normalized_module, normalized_action)
        and not role_allows_action(user, normalized_action)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Role does not allow this action.",
        )

    if normalized_status in {"locked", "reviewed", "verified"} and normalized_action in {"edit", "create", "delete", "approve", "reject"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Data LOCKED - no further edits",
        )


def get_user_direct_permissions(db: Session, user_id: int) -> set[str]:
    direct_rows = (
        db.query(Permission.code)
        .join(UserPermission, UserPermission.permission_id == Permission.id)
        .filter(UserPermission.user_id == user_id)
        .all()
    )
    return {
        normalize_permission(code)
        for (code,) in direct_rows
        if isinstance(code, str) and code.strip()
    }


def get_user_permissions(db: Session, user_id: int) -> set[str]:
    role_rows = (
        db.query(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .join(UserRole, UserRole.role_id == RolePermission.role_id)
        .filter(UserRole.user_id == user_id)
        .all()
    )
    role_permissions = {
        normalize_permission(code)
        for (code,) in role_rows
        if isinstance(code, str) and code.strip()
    }
    return get_user_direct_permissions(db, user_id).union(role_permissions)


def has_permission(user: "LocalAuthUser", permission: str) -> bool:
    if _is_master_admin(user):
        return True
    wanted = normalize_permission(permission)
    assignment_decision: bool | None = None
    if "." in wanted:
        module_key, action_key = wanted.split(".", 1)
        assignment_decision = _assignment_permission_decision(user, action_key)
        if assignment_decision is False:
            return False
    owned = {normalize_permission(code) for code in (user.permissions or [])}
    if wanted in owned:
        return True
    if "." in wanted:
        module_key, action_key = wanted.split(".", 1)
        effective_access = getattr(user, "effective_access", None) or {"modules": [], "entities": {}}
        modules = {normalize_module_key(item) for item in (effective_access.get("modules") or [])}
        if assignment_decision is True and normalize_module_key(module_key) in modules:
            return True
        if normalize_module_key(module_key) in modules and role_allows_action(user, action_key):
            return True
    return False


def has_entity_access(user: "LocalAuthUser", module: str, entity: str) -> bool:
    if _is_master_admin(user):
        return True
    module_key = normalize_module_key(module)
    entity_key = normalize_module_key(entity)
    access = (user.effective_access or {}) if hasattr(user, "effective_access") else {}
    modules = {normalize_module_key(item) for item in (access.get("modules") or [])}
    if module_key not in modules:
        return False
    entities = access.get("entities") or {}
    entity_values = entities.get(module_key) or entities.get(module_key.replace("_", "-")) or []
    entity_set = {normalize_module_key(item) for item in entity_values}
    return entity_key in entity_set


def can_access_group(user: "LocalAuthUser", group_id: int | None) -> bool:
    if group_id is None:
        return True
    if _is_master_admin(user):
        return True
    if not bool(getattr(user, "is_assigned_user", False)):
        return True
    raw_ids = getattr(user, "assigned_group_ids", None) or []
    allowed_ids = {int(item) for item in raw_ids if str(item).isdigit()}
    if not allowed_ids:
        return True
    return int(group_id) in allowed_ids


def can_access_entity_id(user: "LocalAuthUser", entity_id: int | None) -> bool:
    if entity_id is None:
        return True
    if _is_master_admin(user):
        return True
    if not bool(getattr(user, "is_assigned_user", False)):
        return True
    raw_ids = getattr(user, "assigned_entity_ids", None) or []
    allowed_ids = {int(item) for item in raw_ids if str(item).isdigit()}
    if not allowed_ids:
        return True
    return int(entity_id) in allowed_ids


def _get_current_user_dependency(request: Request, db: Session = Depends(get_db)):
    from app.core.security import get_current_user

    return get_current_user(request=request, db=db)


def require_permission(permission: str):
    normalized = normalize_permission(permission)

    def _dependency(user=Depends(_get_current_user_dependency)):
        if has_permission(user, normalized):
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Missing permission: {normalized}",
        )

    return _dependency


def require_any_permission(permissions: Iterable[str]):
    normalized = [normalize_permission(item) for item in permissions if normalize_permission(item)]

    def _dependency(user=Depends(_get_current_user_dependency)):
        if _is_master_admin(user):
            return user
        owned = {normalize_permission(code) for code in (user.permissions or [])}
        if any(item in owned for item in normalized):
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions",
        )

    return _dependency


def require_module_access(module: str, action: str = "open"):
    return require_permission(f"{module}.{action}")


def require_entity_access(module: str, entity: str):
    def _dependency(user=Depends(_get_current_user_dependency)):
        evaluate_access(user, module, "open", entity=entity)
        if not has_entity_access(user, module, entity):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Forbidden: missing access for {module}.{entity}",
            )
        return user

    return _dependency


@dataclass(frozen=True)
class PermissionRouteRule:
    prefix: str
    module: str


@dataclass(frozen=True)
class PermissionEntityRule:
    prefix: str
    module: str
    entity: str


ROUTE_MODULE_RULES = [
    PermissionRouteRule(prefix="/api/admin", module="admin"),
    PermissionRouteRule(prefix="/api/master-admin", module="admin"),
    PermissionRouteRule(prefix="/api/external-connectors", module="external_connectors"),
    PermissionRouteRule(prefix="/api/companies", module="connectors"),
    PermissionRouteRule(prefix="/api/sync", module="connectors"),
    PermissionRouteRule(prefix="/api/reports", module="connectors"),
    PermissionRouteRule(prefix="/api/traces/session", module="compliance"),
    PermissionRouteRule(prefix="/api/compliance/gst", module="compliance"),
    PermissionRouteRule(prefix="/api/compliance/tds", module="compliance"),
    PermissionRouteRule(prefix="/api/compliance", module="compliance"),
    PermissionRouteRule(prefix="/api/gst-portal", module="gst_portal"),
    PermissionRouteRule(prefix="/api/kyc", module="kyc"),
    PermissionRouteRule(prefix="/api/tracker", module="tracker"),
    PermissionRouteRule(prefix="/api/team", module="team"),
    PermissionRouteRule(prefix="/api/books-closure", module="books_closure"),
    PermissionRouteRule(prefix="/api/payroll", module="payroll"),
    PermissionRouteRule(prefix="/api/books", module="books"),
    PermissionRouteRule(prefix="/api/debtors-followup", module="debtors_followup"),
    PermissionRouteRule(prefix="/api/financials", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/books-review", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/trial-balance", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/adjustments", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/mapping", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/disclosures", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/documents", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/validation", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/schedules", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/analytics", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/search", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/export", module="finance_reporting"),
    PermissionRouteRule(prefix="/api/cost-centres", module="finance_reporting"),
]

ROUTE_ENTITY_RULES = [
    PermissionEntityRule(prefix="/api/external-connectors/gst", module="external_connectors", entity="gst"),
    PermissionEntityRule(prefix="/api/external-connectors/traces", module="external_connectors", entity="traces"),
    PermissionEntityRule(prefix="/api/compliance/gst", module="compliance", entity="gst"),
    PermissionEntityRule(prefix="/api/compliance/tds", module="compliance", entity="tds"),
]


def _is_tds_upload_config_master_path(path: str) -> bool:
    normalized = (path or "").lower()
    return normalized.startswith("/api/compliance/tds/masters/upload_config") or normalized.startswith(
        "/api/compliance/tds/masters/upload-config"
    )


def _is_tds_section_mapping_path(path: str) -> bool:
    return (path or "").lower().startswith("/api/compliance/tds/mapping/")


def _is_tds_ingestion_path(path: str) -> bool:
    return (path or "").lower().startswith("/api/compliance/tds/ingestion/")


def _path_segments(path: str) -> list[str]:
    return [segment for segment in (path or "").lower().split("/") if segment]


def _path_action_tokens(path: str) -> set[str]:
    tokens: set[str] = set()
    for segment in _path_segments(path):
        split_tokens = [segment]
        for separator in ("-", "_"):
            next_tokens: list[str] = []
            for token in split_tokens:
                next_tokens.extend(token.split(separator))
            split_tokens = next_tokens
        tokens.update(token for token in split_tokens if token)
    return tokens


def _is_actual_upload_operation(path: str) -> bool:
    segments = _path_segments(path)
    upload_actions = {
        "upload",
        "upload-file",
        "upload_file",
        "upload-preview",
        "upload_preview",
        "upload-commit",
        "upload_commit",
        "manual-upload",
        "manual_upload",
    }
    return any(segment in upload_actions for segment in segments)


def _is_actual_import_operation(path: str) -> bool:
    return "import" in _path_action_tokens(path) or _is_actual_upload_operation(path)


def _is_actual_export_operation(path: str) -> bool:
    return "export" in _path_action_tokens(path)


def _action_from_request(module: str, method: str, path: str) -> str:
    m = (method or "GET").upper()
    p = path.lower()
    payroll_self_service_paths = (
        "/api/payroll/leave-applications",
        "/api/payroll/approvals/reimbursements",
        "/api/payroll/approvals/missed-punch",
        "/api/payroll/approvals/comp-off-request",
        "/api/payroll/approvals/wfh-approval",
    )
    if module == "payroll" and m == "POST" and p.rstrip("/") in {"/api/payroll/checkin/self", "/api/payroll/checkout/self"}:
        return "view"
    if module == "payroll" and any(p.rstrip("/") == self_path or p.startswith(f"{self_path}/") for self_path in payroll_self_service_paths):
        return "view"
    if module == "payroll" and m in {"GET", "HEAD", "OPTIONS"} and p.rstrip("/") == "/api/payroll/leave-approvers":
        return "view"
    if module == "compliance" and _is_tds_upload_config_master_path(p) and not _is_actual_upload_operation(p):
        if m in {"GET", "HEAD", "OPTIONS"}:
            return "view"
        if m == "POST":
            return "run_workflow"
    if module == "compliance" and _is_tds_section_mapping_path(p):
        if m in {"GET", "HEAD", "OPTIONS"}:
            return "view"
        if m == "POST":
            return "run_workflow"
    if module == "compliance" and _is_tds_ingestion_path(p):
        if m in {"GET", "HEAD", "OPTIONS"}:
            return "view"
        if m == "DELETE":
            return "delete"
        if _is_actual_export_operation(p):
            return "export"
        if _is_actual_import_operation(p):
            return "import"
        if m == "POST":
            return "run_workflow"
    if _is_actual_export_operation(p):
        return "export"
    if _is_actual_import_operation(p):
        return "import"
    if "approve" in p:
        return "approve"
    if "verify" in p:
        return "approve"
    if "reject" in p:
        return "reject"
    if m in {"GET", "HEAD", "OPTIONS"}:
        return "view"
    if "config" in p or "setting" in p or "mapping" in p:
        return "configure"
    if module in {"external_connectors", "gst_portal", "compliance"} and m == "POST":
        return "run_workflow"
    if m == "POST":
        return "create"
    if m in {"PUT", "PATCH"}:
        return "edit"
    if m == "DELETE":
        return "delete"
    return "open"


def _required_permission_for_request(path: str, method: str) -> str | None:
    if path.startswith("/api/auth"):
        return None
    if path.startswith("/api/sync/test-connection"):
        return "connectors.view"
    for rule in ROUTE_MODULE_RULES:
        if path.startswith(rule.prefix):
            action = _action_from_request(rule.module, method, path)
            return f"{rule.module}.{action}"
    return None


def _is_route_permission_exempt(path: str) -> bool:
    if path in PUBLIC_SYNC_PATHS:
        return True
    if path in AUTOMATION_AGENT_CALLBACK_PATHS:
        return True
    if path.startswith("/api/automation-agent/workflows/"):
        return True
    if path.startswith("/api/automation-agent/jobs/"):
        action = path.rsplit("/", 1)[-1]
        if action in {"status", "complete", "fail"}:
            return True
    return path.startswith("/api/sync/agent/") or path.startswith("/sync/agent/")


def _required_entity_for_request(path: str, module: str) -> str | None:
    for rule in ROUTE_ENTITY_RULES:
        if path.startswith(rule.prefix) and normalize_module_key(rule.module) == normalize_module_key(module):
            return normalize_module_key(rule.entity)
    return None


def require_route_permission(
    request: Request,
    db: Session = Depends(get_db),
):
    path = request.url.path
    method = (request.method or "GET").upper()

    if _is_route_permission_exempt(path):
        return None

    user = _get_current_user_dependency(request=request, db=db)

    if path.startswith("/api/companies") and method in {"GET", "HEAD", "OPTIONS"}:
        if _is_master_admin(user):
            return user
        shared_company_read_modules = [
            "admin",
            "external_connectors",
            "connectors",
            "compliance",
            "gst_portal",
            "finance_reporting",
            "payroll",
            "tracker",
            "kyc",
            "team",
            "books",
            "debtors_followup",
        ]
        for module in shared_company_read_modules:
            if has_permission(user, f"{module}.view") or has_permission(user, f"{module}.open"):
                evaluate_access(user, module, "view")
                return user
        if getattr(user, "license_id", None) or getattr(user, "workspace_id", None):
            assignment_status = normalize_module_key(getattr(user, "assignment_status", "") or "")
            if assignment_status in {"disabled", "removed"}:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your access has been disabled by your administrator.",
                )
            if not is_license_active(user) and not is_license_read_only(user):
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="License is not active for this workspace.")
            if not role_allows_action(user, "view"):
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Role does not allow this action.")
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: missing module access for company context",
        )

    needed = _required_permission_for_request(path, method)
    if not needed:
        return user
    module_name, action_name = needed.split(".", 1)
    entity_name = _required_entity_for_request(path, module_name)
    evaluate_access(user, module_name, action_name, entity=entity_name)
    if entity_name and not has_entity_access(user, module_name, entity_name):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied for {normalize_module_key(module_name)} > {normalize_module_key(entity_name)}",
        )
    if has_permission(user, needed):
        return user
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"Forbidden: missing permission '{needed}'",
    )
