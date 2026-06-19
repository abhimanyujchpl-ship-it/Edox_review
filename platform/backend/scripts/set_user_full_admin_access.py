from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import func, text

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.core.auth_utils import hash_password
from app.core.database import SessionLocal
from app.core.team_permissions import TEAM_FEATURE_ACTIONS
from app.core.user_access import load_user_access_profile
from app.models.permissions import Permission, Role, UserPermission, UserRole
from app.models.user import GlobalUser, ROLE_ADMIN, ROLE_MASTER_ADMIN, ROLE_USER


DEFAULT_ENTITY_ACCESS: dict[str, list[str]] = {
    "admin": ["users", "roles", "permissions", "masters", "settings"],
    "external_connectors": ["traces", "gst", "income_tax", "bank_portal", "custom_connector"],
    "connectors": ["tally", "zoho", "quickbooks", "excel_import", "api_connector"],
    "compliance": ["tds", "26as", "gst", "notices", "reconciliations"],
    "gst_portal": ["gstr1", "gstr2a", "gstr2b", "gstr3b", "gstr9", "ledgers", "notices"],
    "finance_reporting": ["balance_sheet", "profit_and_loss", "cash_flow", "mis_reports", "trial_balance"],
    "books_closure": ["period_close", "journal_review", "reconciliation_checklist", "provisions", "approvals"],
    "tracker": ["task_tracker", "compliance_tracker", "return_tracker", "notice_tracker", "document_tracker"],
    "books": ["ledgers", "vouchers", "invoices", "payments", "receipts", "journals"],
    "kyc": ["registrations", "vendors", "customers", "contacts", "team"],
    "team": sorted(TEAM_FEATURE_ACTIONS),
}

VALID_TARGET_ROLES = {ROLE_USER, ROLE_ADMIN, ROLE_MASTER_ADMIN}


def _normalize_username(value: str) -> str:
    return (value or "").strip()


def _normalize_email(value: str) -> str:
    return (value or "").strip().lower()


def _normalize_role(value: str | None) -> str:
    role = (value or ROLE_ADMIN).strip().upper()
    if role not in VALID_TARGET_ROLES:
        raise RuntimeError(f"TARGET_ROLE must be one of {', '.join(sorted(VALID_TARGET_ROLES))}.")
    return role


def _ensure_user(session, username: str, password: str | None, email: str | None = None, role: str = ROLE_ADMIN) -> GlobalUser:
    username_value = _normalize_username(username)
    email_value = _normalize_email(email or "")
    user = (
        session.query(GlobalUser)
        .filter(
            (func.lower(GlobalUser.username) == username_value.lower())
            | (func.lower(GlobalUser.email) == (email_value or username_value.lower()))
        )
        .first()
    )

    if user is None:
        if not password:
            raise RuntimeError("TARGET_PASSWORD is required when creating a new user.")
        resolved_email = email_value
        if not resolved_email:
            if "@" in username_value:
                resolved_email = username_value.lower()
            else:
                resolved_email = f"{username_value.lower()}@edox.local"
        user = GlobalUser(
            username=username_value,
            email=resolved_email,
            full_name=username_value,
            role=role,
            is_active=True,
            password_hash=hash_password(password),
        )
        session.add(user)
        session.flush()
        return user

    user.username = username_value
    if email_value:
        user.email = email_value
    user.role = role
    user.is_active = True
    if password:
        user.password_hash = hash_password(password)
    session.add(user)
    session.flush()
    return user


def _ensure_role_link(session, user_id: int, role_code: str) -> None:
    role = session.query(Role).filter(func.upper(Role.code) == role_code).first()
    if not role:
        raise RuntimeError(f"{role_code} role not found in roles table.")

    session.query(UserRole).filter(UserRole.user_id == user_id).delete(synchronize_session=False)
    session.add(UserRole(user_id=user_id, role_id=role.id))


def _grant_all_permissions(session, user_id: int) -> int:
    permission_ids = [row.id for row in session.query(Permission).filter(Permission.is_active.is_(True)).all()]
    session.query(UserPermission).filter(UserPermission.user_id == user_id).delete(synchronize_session=False)
    for permission_id in permission_ids:
        session.add(UserPermission(user_id=user_id, permission_id=permission_id))
    return len(permission_ids)


def _load_license_access_for_user(session, user_id: int, email: str) -> dict[str, Any]:
    row = session.execute(
        text(
            """
            SELECT la.allowed_access
            FROM business_user_assignments bua
            JOIN license_allowed_access la ON la.license_id = bua.license_id
            WHERE (bua.assigned_user_id = :user_id OR lower(bua.assigned_email) = lower(:email))
              AND bua.status IN ('pending', 'invited', 'active')
            ORDER BY
              CASE WHEN bua.status = 'active' THEN 0 ELSE 1 END,
              bua.updated_at DESC,
              bua.id DESC
            LIMIT 1
            """
        ),
        {"user_id": int(user_id), "email": email},
    ).first()
    if not row:
        return {"modules": [], "entities": {}}
    payload = row[0]
    if not isinstance(payload, dict):
        return {"modules": [], "entities": {}}
    modules = payload.get("modules") if isinstance(payload.get("modules"), list) else []
    entities = payload.get("entities") if isinstance(payload.get("entities"), dict) else {}
    return {"modules": modules, "entities": entities}


def _fallback_access_from_permissions(session, user_id: int) -> dict[str, Any]:
    modules = [row[0] for row in session.execute(text("select distinct module from permissions where is_active=true order by module")).fetchall()]
    existing = session.execute(
        text("select allowed_access from user_allowed_access where user_id = :user_id limit 1"),
        {"user_id": int(user_id)},
    ).first()
    entities: dict[str, Any] = {}
    if existing and isinstance(existing[0], dict):
        raw_entities = existing[0].get("entities")
        if isinstance(raw_entities, dict):
            entities = raw_entities
    return {"modules": modules, "entities": entities}


def _active_permission_modules(session) -> list[str]:
    rows = session.execute(text("select distinct module from permissions where is_active=true order by module")).fetchall()
    return [str(row[0]).strip().lower() for row in rows if str(row[0] or "").strip()]


def _merge_full_access_payload(session, access_payload: dict[str, Any]) -> dict[str, Any]:
    modules = list(dict.fromkeys([*list(access_payload.get("modules") or []), *_active_permission_modules(session)]))
    entities: dict[str, Any] = {}
    raw_entities = access_payload.get("entities")
    if isinstance(raw_entities, dict):
        entities.update(raw_entities)

    for module_key in modules:
        defaults = DEFAULT_ENTITY_ACCESS.get(module_key)
        if defaults:
            existing = entities.get(module_key)
            existing_list = existing if isinstance(existing, list) else []
            entities[module_key] = list(dict.fromkeys([*existing_list, *defaults]))

    return {"modules": modules, "entities": entities}


def _upsert_user_allowed_access(session, user_id: int, access_payload: dict[str, Any]) -> None:
    payload_json = json.dumps(access_payload)
    current = session.execute(
        text("select id from user_allowed_access where user_id = :user_id limit 1"),
        {"user_id": int(user_id)},
    ).first()
    if current:
        session.execute(
            text(
                """
                update user_allowed_access
                set allowed_access = CAST(:payload AS jsonb),
                    effective_access = CAST(:payload AS jsonb),
                    updated_at = now()
                where user_id = :user_id
                """
            ),
            {"user_id": int(user_id), "payload": payload_json},
        )
    else:
        session.execute(
            text(
                """
                insert into user_allowed_access (user_id, allowed_access, effective_access, created_at, updated_at)
                values (:user_id, CAST(:payload AS jsonb), CAST(:payload AS jsonb), now(), now())
                """
            ),
            {"user_id": int(user_id), "payload": payload_json},
        )


def _upsert_license_allowed_access(session, license_ids: list[int], access_payload: dict[str, Any]) -> None:
    if not license_ids:
        return
    payload_json = json.dumps(access_payload)
    modules_json = json.dumps(access_payload.get("modules") or [])
    for license_id in sorted(set(int(item) for item in license_ids if int(item) > 0)):
        session.execute(
            text(
                """
                update licenses
                set allowed_features = CAST(:modules AS jsonb),
                    updated_at = now()
                where id = :license_id
                """
            ),
            {"license_id": int(license_id), "modules": modules_json},
        )
        current = session.execute(
            text("select id from license_allowed_access where license_id = :license_id limit 1"),
            {"license_id": int(license_id)},
        ).first()
        if current:
            session.execute(
                text(
                    """
                    update license_allowed_access
                    set allowed_access = CAST(:payload AS jsonb),
                        updated_at = now()
                    where license_id = :license_id
                    """
                ),
                {"license_id": int(license_id), "payload": payload_json},
            )
        else:
            session.execute(
                text(
                    """
                    insert into license_allowed_access (license_id, allowed_access, created_at, updated_at)
                    values (:license_id, CAST(:payload AS jsonb), now(), now())
                    """
                ),
                {"license_id": int(license_id), "payload": payload_json},
            )


def _upsert_workspace_access_and_links(session, user_id: int, workspace_ids: list[int]) -> None:
    for workspace_id in workspace_ids:
        existing_wua = session.execute(
            text("select id from workspace_user_access where user_id=:user_id and workspace_id=:workspace_id limit 1"),
            {"user_id": int(user_id), "workspace_id": int(workspace_id)},
        ).first()
        if existing_wua:
            session.execute(
                text("update workspace_user_access set is_active=true, updated_at=now() where id=:id"),
                {"id": int(existing_wua[0])},
            )
        else:
            session.execute(
                text(
                    """
                    insert into workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
                    values (:user_id, :workspace_id, true, now(), now())
                    """
                ),
                {"user_id": int(user_id), "workspace_id": int(workspace_id)},
            )

        existing_wul = session.execute(
            text("select id from workspace_user_links where user_id=:user_id and workspace_id=:workspace_id limit 1"),
            {"user_id": int(user_id), "workspace_id": int(workspace_id)},
        ).first()
        if existing_wul:
            session.execute(
                text("update workspace_user_links set role='admin' where id=:id"),
                {"id": int(existing_wul[0])},
            )
        else:
            session.execute(
                text(
                    """
                    insert into workspace_user_links (workspace_id, user_id, role, created_at)
                    values (:workspace_id, :user_id, 'admin', now())
                    """
                ),
                {"user_id": int(user_id), "workspace_id": int(workspace_id)},
            )


def _upgrade_assignments(session, user_id: int, email: str, access_payload: dict[str, Any]) -> tuple[list[int], list[int]]:
    modules = access_payload.get("modules") if isinstance(access_payload.get("modules"), list) else []
    modules_json = json.dumps(modules)
    # Empty module_entities means assigned users inherit all entities/features
    # allowed by the license for the selected modules.
    entities_json = json.dumps({})

    rows = session.execute(
        text(
            """
            select id, workspace_id, license_id
            from business_user_assignments
            where (assigned_user_id = :user_id or lower(assigned_email) = lower(:email))
              and status in ('pending', 'invited', 'active')
            order by id
            """
        ),
        {"user_id": int(user_id), "email": email},
    ).fetchall()

    workspace_ids: list[int] = []
    license_ids: list[int] = []
    for row in rows:
        assignment_id = int(row[0])
        workspace_id = int(row[1])
        license_id = int(row[2])
        workspace_ids.append(workspace_id)
        license_ids.append(license_id)
        session.execute(
            text(
                """
                update business_user_assignments
                set assigned_user_id = :user_id,
                    status = 'active',
                    workspace_role = 'admin',
                    module_keys = CAST(:module_keys AS jsonb),
                    module_entities = CAST(:module_entities AS jsonb),
                    activated_at = COALESCE(activated_at, now()),
                    updated_at = now()
                where id = :assignment_id
                """
            ),
                {
                    "assignment_id": assignment_id,
                    "user_id": int(user_id),
                    "module_keys": modules_json,
                    "module_entities": entities_json,
                },
            )

    return workspace_ids, license_ids


def main() -> None:
    username = _normalize_username(os.environ.get("TARGET_USERNAME", ""))
    password = os.environ.get("TARGET_PASSWORD") or None
    email = _normalize_email(os.environ.get("TARGET_EMAIL", ""))
    role = _normalize_role(os.environ.get("TARGET_ROLE", ROLE_ADMIN))

    if not username:
        raise RuntimeError("TARGET_USERNAME is required.")

    session = SessionLocal()
    try:
        user = _ensure_user(session, username=username, password=password, email=email or None, role=role)
        resolved_email = _normalize_email(user.email)

        _ensure_role_link(session, user.id, role)
        permission_count = _grant_all_permissions(session, user.id)

        access_payload = _load_license_access_for_user(session, user.id, resolved_email)
        if not access_payload.get("modules"):
            access_payload = _fallback_access_from_permissions(session, user.id)
        access_payload = _merge_full_access_payload(session, access_payload)

        _upsert_user_allowed_access(session, user.id, access_payload)
        workspace_ids, license_ids = _upgrade_assignments(session, user.id, resolved_email, access_payload)
        if not workspace_ids:
            workspace_ids = [
                int(row[0])
                for row in session.execute(
                    text("select workspace_id from workspace_user_access where user_id=:user_id"),
                    {"user_id": int(user.id)},
                ).fetchall()
            ]
        if not license_ids:
            license_ids = [
                int(row[0])
                for row in session.execute(
                    text(
                        """
                        select l.id
                        from licenses l
                        join workspace_user_access wua on wua.workspace_id = l.workspace_id
                        where wua.user_id = :user_id
                        """
                    ),
                    {"user_id": int(user.id)},
                ).fetchall()
            ]
        _upsert_license_allowed_access(session, license_ids, access_payload)
        _upsert_workspace_access_and_links(session, user.id, workspace_ids)

        session.commit()

        profile = load_user_access_profile(session, user.id, user_email=resolved_email)
        direct_perm_count = session.execute(
            text("select count(*) from user_permissions where user_id=:user_id"),
            {"user_id": int(user.id)},
        ).scalar()

        print("user_id", user.id)
        print("username", user.username)
        print("email", user.email)
        print("role", user.role)
        print("permissions_assigned", int(direct_perm_count or 0), "of", permission_count)
        print("workspace_role", profile.get("workspace_role"))
        print("license_id", profile.get("license_id"))
        print("workspace_id", profile.get("workspace_id"))
        print("effective_modules", profile.get("effective_features"))
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


if __name__ == "__main__":
    main()
