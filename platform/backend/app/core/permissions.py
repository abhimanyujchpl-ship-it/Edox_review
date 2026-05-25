from __future__ import annotations

from dataclasses import dataclass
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
    "tracker",
    "books",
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


def build_default_permissions() -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []
    for module in MODULE_KEYS:
        for action in ACTION_KEYS:
            rows.append((f"{module}.{action}", module, action))
    return rows


def normalize_permission(value: str) -> str:
    return (value or "").strip().lower()


def _is_master_admin(user: "LocalAuthUser") -> bool:
    return (user.role or "").strip().upper() == ROLE_MASTER_ADMIN


def get_user_permissions(db: Session, user_id: int) -> set[str]:
    direct_rows = (
        db.query(Permission.code)
        .join(UserPermission, UserPermission.permission_id == Permission.id)
        .filter(UserPermission.user_id == user_id)
        .all()
    )
    role_rows = (
        db.query(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .join(UserRole, UserRole.role_id == RolePermission.role_id)
        .filter(UserRole.user_id == user_id)
        .all()
    )
    return {
        normalize_permission(code)
        for (code,) in [*direct_rows, *role_rows]
        if isinstance(code, str) and code.strip()
    }


def has_permission(user: "LocalAuthUser", permission: str) -> bool:
    if _is_master_admin(user):
        return True
    wanted = normalize_permission(permission)
    return wanted in {normalize_permission(code) for code in (user.permissions or [])}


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


@dataclass(frozen=True)
class PermissionRouteRule:
    prefix: str
    module: str


ROUTE_MODULE_RULES = [
    PermissionRouteRule(prefix="/api/admin", module="admin"),
    PermissionRouteRule(prefix="/api/master-admin", module="admin"),
    PermissionRouteRule(prefix="/api/external-connectors", module="external_connectors"),
    PermissionRouteRule(prefix="/api/companies", module="connectors"),
    PermissionRouteRule(prefix="/api/sync", module="connectors"),
    PermissionRouteRule(prefix="/api/reports", module="connectors"),
    PermissionRouteRule(prefix="/api/traces/session", module="compliance"),
    PermissionRouteRule(prefix="/api/compliance/gst", module="gst_portal"),
    PermissionRouteRule(prefix="/api/compliance/tds", module="compliance"),
    PermissionRouteRule(prefix="/api/compliance", module="compliance"),
    PermissionRouteRule(prefix="/api/gst-portal", module="gst_portal"),
    PermissionRouteRule(prefix="/api/tracker", module="tracker"),
    PermissionRouteRule(prefix="/api/books-closure", module="books_closure"),
    PermissionRouteRule(prefix="/api/books", module="books"),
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
    if "reject" in p:
        return "reject"
    if "config" in p or "setting" in p or "mapping" in p:
        return "configure"
    if module in {"external_connectors", "gst_portal", "compliance"} and m == "POST":
        return "run_workflow"
    if m in {"GET", "HEAD", "OPTIONS"}:
        return "view"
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


def require_route_permission(
    request: Request,
    user=Depends(_get_current_user_dependency),
    _: Session = Depends(get_db),
):
    path = request.url.path
    method = (request.method or "GET").upper()

    if path.startswith("/api/companies") and method in {"GET", "HEAD", "OPTIONS"}:
        shared_company_read_modules = [
            "admin",
            "external_connectors",
            "connectors",
            "compliance",
            "gst_portal",
            "finance_reporting",
            "tracker",
            "books",
        ]
        for module in shared_company_read_modules:
            if has_permission(user, f"{module}.view") or has_permission(user, f"{module}.open"):
                return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: missing module access for company context",
        )

    needed = _required_permission_for_request(path, method)
    if not needed:
        return user
    if has_permission(user, needed):
        return user
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"Forbidden: missing permission '{needed}'",
    )
