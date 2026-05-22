from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.features import FEATURE_KEYS, safe_normalize_feature_keys
from app.models.permissions import Permission, UserPermission

PLATFORM_PERMISSION_FEATURES = [key for key in FEATURE_KEYS]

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


def _ensure_module_permissions(db: Session, module: str) -> list[Permission]:
    rows = db.query(Permission).filter(Permission.module == module).all()
    by_code = {row.code: row for row in rows}
    for action in ACTION_KEYS:
        code = f"{module}.{action}"
        if code not in by_code:
            permission = Permission(code=code, module=module, action=action, is_active=True)
            db.add(permission)
            db.flush()
            by_code[code] = permission
        elif not by_code[code].is_active:
            by_code[code].is_active = True
            db.add(by_code[code])
    return [by_code[f"{module}.{action}"] for action in ACTION_KEYS if f"{module}.{action}" in by_code]


def sync_user_platform_permissions(db: Session, user_id: int, feature_keys: list[str] | dict | None) -> list[str]:
    selected = set(safe_normalize_feature_keys(feature_keys or []))
    controlled_permissions = (
        db.query(Permission.id)
        .filter(Permission.module.in_(PLATFORM_PERMISSION_FEATURES))
        .all()
    )
    controlled_ids = list({permission_id for (permission_id,) in controlled_permissions})
    if controlled_ids:
        db.query(UserPermission).filter(UserPermission.user_id == user_id).filter(
            UserPermission.permission_id.in_(controlled_ids)
        ).delete(synchronize_session=False)

    assigned_codes: list[str] = []
    assigned_permission_ids: set[int] = set()
    for module in PLATFORM_PERMISSION_FEATURES:
        if module not in selected:
            continue
        for permission in _ensure_module_permissions(db, module):
            if permission.id in assigned_permission_ids:
                continue
            assigned_permission_ids.add(permission.id)
            exists = (
                db.query(UserPermission.id)
                .filter(UserPermission.user_id == user_id)
                .filter(UserPermission.permission_id == permission.id)
                .first()
            )
            if not exists:
                db.add(UserPermission(user_id=user_id, permission_id=permission.id))
            assigned_codes.append(permission.code)
    db.flush()
    return sorted(assigned_codes)
