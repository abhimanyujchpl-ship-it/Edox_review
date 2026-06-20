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

MODULE_GRANT_ACTION_KEYS = ["view", "open"]


def sync_user_platform_permissions(db: Session, user_id: int, feature_keys: list[str] | dict | None) -> list[str]:
    selected = set(safe_normalize_feature_keys(feature_keys or []))
    # Load controlled permission rows once to avoid per-action queries.
    controlled_rows = (
        db.query(Permission)
        .filter(Permission.module.in_(PLATFORM_PERMISSION_FEATURES))
        .all()
    )
    by_code: dict[str, Permission] = {row.code: row for row in controlled_rows}

    # Module assignment is only a navigation/read grant. Workflow actions are
    # controlled by workspace roles, explicit direct grants, and assignments.
    created_rows: list[Permission] = []
    for module in sorted(selected):
        if module not in PLATFORM_PERMISSION_FEATURES:
            continue
        for action in MODULE_GRANT_ACTION_KEYS:
            code = f"{module}.{action}"
            row = by_code.get(code)
            if row is None:
                row = Permission(code=code, module=module, action=action, is_active=True)
                db.add(row)
                created_rows.append(row)
                by_code[code] = row
            elif not row.is_active:
                row.is_active = True
                db.add(row)

    if created_rows:
        db.flush()

    controlled_ids = [row.id for row in by_code.values() if row.id is not None]
    if controlled_ids:
        db.query(UserPermission).filter(UserPermission.user_id == user_id).filter(
            UserPermission.permission_id.in_(controlled_ids)
        ).delete(synchronize_session=False)

    assigned_codes: list[str] = []
    insert_rows: list[dict[str, int]] = []
    for module in PLATFORM_PERMISSION_FEATURES:
        if module not in selected:
            continue
        for action in MODULE_GRANT_ACTION_KEYS:
            code = f"{module}.{action}"
            row = by_code.get(code)
            if row is None or row.id is None:
                continue
            assigned_codes.append(code)
            insert_rows.append({"user_id": user_id, "permission_id": int(row.id)})

    if insert_rows:
        db.bulk_insert_mappings(UserPermission, insert_rows)

    db.flush()
    return sorted(assigned_codes)
