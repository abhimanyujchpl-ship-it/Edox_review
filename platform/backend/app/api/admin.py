from datetime import date, datetime, timezone
import json
import re

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import list_owned_workspaces, resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.core.user_access import (
    activate_assignments_for_user,
    load_user_access_profile,
    normalize_license_allowed_access,
    normalize_allowed_access,
    normalize_strict_allowed_access,
    recalculate_assigned_user_access,
)
from app.models.admin import AdminFinancialYear
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser
from app.schemas.admin import (
    AdminAssignmentCreateRequest,
    AdminAssignmentOut,
    AdminAssignmentStatusRequest,
    AdminAssignmentsListOut,
    AdminAssignmentUpdateRequest,
    AdminLicenseCurrentOut,
    AdminLicenseAccessAssignRequest,
    AdminLicenseAccessSnapshotOut,
    AdminLicenseOut,
    AdminUserLicenseAccessOut,
    FinancialYearCreate,
    FinancialYearOut,
)

router = APIRouter(prefix="/api/admin", tags=["Admin"])
LICENSE_LIMIT_REACHED_MESSAGE = (
    "Your license user limit has been reached. Please extend your license or upgrade your plan to add more users."
)
MODULE_KEY_ALIASES = {
    "gstn": "gst",
}
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
ASSIGNABLE_WORKSPACE_ROLES = {"admin", "editor", "reviewer", "viewer"}


def require_workspace_admin(current_user: LocalAuthUser = Depends(get_current_user)) -> LocalAuthUser:
    role = (current_user.role or "").strip().upper()
    workspace_role = (current_user.workspace_role or "").strip().lower()
    if role in {"MASTER_ADMIN", "ADMIN"}:
        return current_user
    if workspace_role in {"owner", "admin"}:
        return current_user
    raise HTTPException(status_code=403, detail="Only workspace owner/admin can manage admin actions.")


def _build_fy_year(start_date: date, end_date: date) -> str:
    return f"FY {start_date.year}-{end_date.year}"


def _owned_license_ids(db: Session, current_user: LocalAuthUser) -> list[int]:
    # Support both business owner and delegated business admins for workspace-scoped admin actions.
    owned = list_owned_workspaces(db, username=current_user.username, email=current_user.email)
    managed_ids = {int(row.id) for row in owned}
    role_rows = db.execute(
        text(
            """
            SELECT DISTINCT wua.workspace_id
            FROM workspace_user_access wua
            LEFT JOIN workspace_user_links wul
              ON wul.workspace_id = wua.workspace_id
             AND wul.user_id = wua.user_id
            WHERE wua.user_id = :user_id
              AND wua.is_active = TRUE
              AND COALESCE(lower(wul.role), 'viewer') IN ('owner', 'admin', 'business_owner')
            """
        ),
        {"user_id": int(current_user.id)},
    ).fetchall()
    for row in role_rows:
        try:
            workspace_id = int(row[0])
        except (TypeError, ValueError, IndexError):
            continue
        if workspace_id > 0:
            managed_ids.add(workspace_id)
    return sorted(managed_ids)


def _parse_feature_keys(raw: object) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        value = raw.strip()
        if not value:
            return []
        try:
            decoded = json.loads(value)
        except json.JSONDecodeError:
            decoded = [part.strip().lower() for part in value.split(",")]
    else:
        decoded = raw
    if isinstance(decoded, dict):
        return [str(key).strip().lower() for key, enabled in decoded.items() if enabled and str(key).strip()]
    if isinstance(decoded, list):
        return [str(item).strip().lower() for item in decoded if str(item).strip()]
    return []


def _normalize_workspace_role(value: str | None) -> str:
    role = (value or "viewer").strip().lower().replace("-", "_")
    if role in {"owner", "business_owner"}:
        return "owner"
    if role in {"admin"}:
        return "admin"
    if role in {"editor"}:
        return "editor"
    if role in {"reviewer"}:
        return "reviewer"
    return "viewer"


def _validate_assignable_workspace_role(value: str | None) -> str:
    raw = (value or "").strip().lower().replace("-", "_")
    if raw in {"owner", "business_owner"}:
        raise HTTPException(status_code=422, detail="Role owner is not allowed for assignment.")
    if raw not in ASSIGNABLE_WORKSPACE_ROLES:
        raise HTTPException(status_code=422, detail=f"Role {raw or 'unknown'} is not allowed.")
    return raw


def _get_active_license_details(db: Session, workspace_id: int):
    return db.execute(
        text(
            """
            SELECT
                l.id,
                l.user_id AS owner_user_id,
                l.plan_name,
                l.max_collaborators,
                l.status,
                l.is_active,
                l.expires_at,
                l.allowed_features,
                la.allowed_access
            FROM licenses l
            LEFT JOIN license_allowed_access la ON la.license_id = l.id
            WHERE l.workspace_id = :workspace_id
            ORDER BY CASE WHEN l.is_active THEN 1 ELSE 0 END DESC, l.id DESC
            LIMIT 1
            """
        ),
        {"workspace_id": workspace_id},
    ).first()


def _active_user_count_for_workspace(db: Session, workspace_id: int) -> int:
    return int(
        db.execute(
            text(
                """
                SELECT COUNT(*)
                FROM workspace_user_access wua
                JOIN global_users gu ON gu.id = wua.user_id
                WHERE wua.workspace_id = :workspace_id
                  AND wua.is_active = TRUE
                  AND gu.is_active = TRUE
                """
            ),
            {"workspace_id": workspace_id},
        ).scalar()
        or 0
    )


def _inherit_license_access_to_user(
    db: Session,
    user_id: int,
    *,
    license_features_raw: object,
    license_allowed_access_raw: object,
) -> None:
    feature_keys = list(dict.fromkeys([key for key in _parse_feature_keys(license_features_raw) if key]))
    allowed_access = normalize_license_allowed_access(license_allowed_access_raw, feature_keys)
    dialect_name = (db.bind.dialect.name if db.bind else "").lower()
    payload_value = json.dumps(allowed_access) if dialect_name == "postgresql" else allowed_access

    db.execute(text("DELETE FROM user_allowed_features WHERE user_id = :user_id"), {"user_id": user_id})
    for feature_key in feature_keys:
        db.execute(
            text("INSERT INTO user_allowed_features (user_id, feature_key) VALUES (:user_id, :feature_key)"),
            {"user_id": user_id, "feature_key": feature_key},
        )

    if dialect_name == "postgresql":
        update_sql = """
            UPDATE user_allowed_access
            SET allowed_access = CAST(:payload AS jsonb), effective_access = CAST(:payload AS jsonb), updated_at = now()
            WHERE user_id = :user_id
        """
        insert_sql = """
            INSERT INTO user_allowed_access (user_id, allowed_access, effective_access, created_at, updated_at)
            VALUES (:user_id, CAST(:payload AS jsonb), CAST(:payload AS jsonb), now(), now())
        """
    else:
        update_sql = """
            UPDATE user_allowed_access
            SET allowed_access = :payload, effective_access = :payload, updated_at = CURRENT_TIMESTAMP
            WHERE user_id = :user_id
        """
        insert_sql = """
            INSERT INTO user_allowed_access (user_id, allowed_access, effective_access, created_at, updated_at)
            VALUES (:user_id, :payload, :payload, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        """

    updated = db.execute(
        text(update_sql),
        {"user_id": user_id, "payload": payload_value},
    )
    if (updated.rowcount or 0) <= 0:
        db.execute(
            text(insert_sql),
            {"user_id": user_id, "payload": payload_value},
        )


def _normalize_email(value: str | None) -> str:
    return (value or "").strip().lower()


def _normalize_assignment_status(value: str | None) -> str:
    status_value = (value or "").strip().lower()
    if status_value == "invited":
        return "pending"
    if status_value in {"pending", "active", "disabled", "removed"}:
        return status_value
    return "pending"


def _parse_int_list(raw: object) -> list[int]:
    data = raw
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            data = []
    if not isinstance(data, list):
        return []
    values: list[int] = []
    for item in data:
        try:
            value = int(item)
        except (TypeError, ValueError):
            continue
        if value > 0:
            values.append(value)
    return list(dict.fromkeys(values))


def _normalize_module_keys(raw: list[str]) -> list[str]:
    result: list[str] = []
    for item in raw:
        module_key = (item or "").strip().lower().replace("-", "_")
        module_key = MODULE_KEY_ALIASES.get(module_key, module_key)
        if module_key and module_key not in result:
            result.append(module_key)
    return result


def _normalize_module_entities(raw: dict[str, list[str]] | None) -> dict[str, list[str]]:
    result: dict[str, list[str]] = {}
    for module_key_raw, entity_keys_raw in (raw or {}).items():
        module_key = (module_key_raw or "").strip().lower().replace("-", "_")
        if not module_key:
            continue
        entity_keys = _normalize_module_keys(_parse_feature_keys(entity_keys_raw))
        if entity_keys:
            result[module_key] = entity_keys
    return result


def _normalized_license_entities(raw: dict[str, object]) -> dict[str, set[str]]:
    result: dict[str, set[str]] = {}
    for module_key_raw, entity_keys_raw in (raw or {}).items():
        module_key = (module_key_raw or "").strip().lower().replace("-", "_")
        if not module_key:
            continue
        entity_keys = set(_normalize_module_keys(_parse_feature_keys(entity_keys_raw)))
        result[module_key] = entity_keys
    return result


def _derive_assignable_access_for_admin(
    *,
    is_master_admin: bool,
    effective_access: object,
    effective_features: object,
    license_modules: list[str],
    license_entities: dict[str, object],
) -> tuple[list[str], dict[str, list[str]]]:
    normalized_license_modules = _normalize_module_keys(license_modules)
    normalized_license_module_set = set(normalized_license_modules)
    normalized_license_entities = _normalized_license_entities(license_entities)
    ordered_license_entities = _normalize_module_entities(license_entities if isinstance(license_entities, dict) else {})

    if is_master_admin:
        scoped_entities: dict[str, list[str]] = {}
        for module_key in normalized_license_modules:
            values = list(ordered_license_entities.get(module_key, []))
            if values:
                scoped_entities[module_key] = values
        return normalized_license_modules, scoped_entities

    user_effective_access = normalize_allowed_access(
        effective_access,
        fallback_features=effective_features or [],
    )
    user_modules = _normalize_module_keys(list(user_effective_access.get("modules") or []))
    if not user_modules:
        return [], {}

    scoped_modules = [module_key for module_key in user_modules if module_key in normalized_license_module_set]
    scoped_entities: dict[str, list[str]] = {}
    user_entities = _normalize_module_entities(
        user_effective_access.get("entities") if isinstance(user_effective_access.get("entities"), dict) else {}
    )

    for module_key in scoped_modules:
        selected_entities = user_entities.get(module_key, [])
        if selected_entities:
            license_entity_set = normalized_license_entities.get(module_key, set())
            allowed_entities = [entity_key for entity_key in ordered_license_entities.get(module_key, []) if entity_key in selected_entities and entity_key in license_entity_set]
        else:
            allowed_entities = list(ordered_license_entities.get(module_key, []))
        if allowed_entities:
            scoped_entities[module_key] = allowed_entities

    return scoped_modules, scoped_entities


def _validate_assignment_scope_against_license(
    *,
    module_keys: list[str],
    module_entities: dict[str, list[str]],
    license_modules: list[str],
    license_entities: dict[str, object],
) -> tuple[list[str], dict[str, list[str]]]:
    normalized_module_entities = _normalize_module_entities(module_entities)
    normalized_module_keys = _normalize_module_keys(module_keys + list(normalized_module_entities.keys()))

    if not normalized_module_keys:
        raise HTTPException(status_code=422, detail="Select at least one licensed module or entity for this user.")

    licensed_modules = set(_normalize_module_keys(license_modules))
    for module_key in normalized_module_keys:
        if module_key not in licensed_modules:
            raise HTTPException(status_code=422, detail=f"Module {module_key} is not allowed by your license.")

    licensed_entities = _normalized_license_entities(license_entities)
    for module_key, selected_entities in normalized_module_entities.items():
        allowed_entities = licensed_entities.get(module_key, set())
        for entity_key in selected_entities:
            if entity_key not in allowed_entities:
                raise HTTPException(
                    status_code=422,
                    detail=f"Entity {entity_key} under {module_key} is not allowed by your license.",
                )

    return normalized_module_keys, normalized_module_entities


def _restrict_assignment_scope_to_license(
    *,
    module_keys: list[str],
    module_entities: dict[str, list[str]],
    license_modules: list[str],
    license_entities: dict[str, object],
) -> tuple[list[str], dict[str, list[str]]]:
    normalized_module_entities = _normalize_module_entities(module_entities)
    normalized_module_keys = _normalize_module_keys(module_keys + list(normalized_module_entities.keys()))
    licensed_module_set = set(_normalize_module_keys(license_modules))
    scoped_module_keys = [module_key for module_key in normalized_module_keys if module_key in licensed_module_set]

    scoped_entities: dict[str, list[str]] = {}
    licensed_entities = _normalized_license_entities(license_entities)
    for module_key in scoped_module_keys:
        selected_entities = normalized_module_entities.get(module_key, [])
        if not selected_entities:
            continue
        allowed_entities = licensed_entities.get(module_key, set())
        scoped_values = [entity_key for entity_key in selected_entities if entity_key in allowed_entities]
        if scoped_values:
            scoped_entities[module_key] = scoped_values

    return _normalize_module_keys(scoped_module_keys + list(scoped_entities.keys())), scoped_entities


def _resolve_current_user_assignable_scope(
    db: Session,
    *,
    current_user: LocalAuthUser,
    workspace_id: int,
) -> tuple[list[str], dict[str, list[str]]]:
    access_profile = load_user_access_profile(
        db,
        int(current_user.id),
        workspace_id_hint=int(workspace_id),
        user_email=current_user.email,
    )
    assignable_access = normalize_strict_allowed_access(access_profile.get("assignable_access"))
    return (
        _normalize_module_keys(list(assignable_access.get("modules") or [])),
        _normalize_module_entities(dict(assignable_access.get("entities") or {})),
    )


def _normalize_permissions_map(raw: dict[str, bool]) -> dict[str, bool]:
    result: dict[str, bool] = {}
    for key, value in (raw or {}).items():
        action_key = (key or "").strip().lower()
        if not action_key:
            continue
        result[action_key] = bool(value)
    return result


def _license_status_from_row(license_details) -> tuple[str, bool, bool]:
    status_value = str(license_details.status or "").strip().lower()
    is_active_flag = bool(license_details.is_active)
    expires_at = license_details.expires_at
    if expires_at and getattr(expires_at, "tzinfo", None) is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    now_utc = datetime.now(timezone.utc)
    is_expired = bool(expires_at and expires_at <= now_utc)
    if is_expired:
        return "expired", False, True
    if not is_active_flag or status_value in {"disabled", "inactive", "revoked"}:
        return "disabled", False, False
    if status_value != "active":
        return status_value or "active", False, False
    return "active", True, False


def _count_active_assignments_for_license(db: Session, business_license_id: int) -> int:
    return int(
        db.execute(
            text(
                """
                SELECT COUNT(*)
                FROM business_user_assignments bua
                WHERE bua.license_id = :license_id
                  AND bua.status IN ('pending', 'invited', 'active')
                """
            ),
            {"license_id": int(business_license_id)},
        ).scalar()
        or 0
    )


def _validate_group_entity_scope(db: Session, workspace_id: int, group_ids: list[int], entity_ids: list[int]) -> None:
    if group_ids:
        valid_group_count = int(
            db.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM tenant_groups tg
                    WHERE tg.workspace_id = :workspace_id
                      AND tg.id = ANY(:group_ids)
                    """
                ),
                {"workspace_id": int(workspace_id), "group_ids": group_ids},
            ).scalar()
            or 0
        )
        if valid_group_count != len(group_ids):
            raise HTTPException(status_code=422, detail="One or more selected groups are invalid for this workspace.")
    if entity_ids:
        valid_entity_count = int(
            db.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM companies c
                    WHERE c.workspace_id = :workspace_id
                      AND c.id = ANY(:entity_ids)
                    """
                ),
                {"workspace_id": int(workspace_id), "entity_ids": entity_ids},
            ).scalar()
            or 0
        )
        if valid_entity_count != len(entity_ids):
            raise HTTPException(status_code=422, detail="One or more selected entities are invalid for this workspace.")


def _build_current_license_payload(
    db: Session,
    workspace_id: int,
    *,
    current_user: LocalAuthUser | None = None,
) -> AdminLicenseCurrentOut:
    workspace_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not workspace_row:
        raise HTTPException(status_code=404, detail="Workspace license not found.")
    license_details = _get_active_license_details(db, workspace_id)
    if not license_details:
        raise HTTPException(status_code=404, detail="No active business license found for this workspace.")

    license_status, is_active_status, _is_expired = _license_status_from_row(license_details)
    license_access = normalize_license_allowed_access(
        license_details.allowed_access,
        license_details.allowed_features,
    )
    assignable_modules = list(license_access.get("modules") or [])
    assignable_entities = dict(license_access.get("entities") or {})
    if current_user is not None:
        scoped_modules, scoped_entities = _resolve_current_user_assignable_scope(
            db,
            current_user=current_user,
            workspace_id=workspace_id,
        )
        assignable_modules = scoped_modules
        assignable_entities = scoped_entities
    total_allowed_users = max(int(license_details.max_collaborators or 0), 1)
    max_additional_users = max(total_allowed_users - 1, 0)
    current_active_users = _active_user_count_for_workspace(db, workspace_id)
    assigned_users_used = _count_active_assignments_for_license(db, int(license_details.id))
    available_by_assignments = max(max_additional_users - assigned_users_used, 0)
    available_by_active_users = max(total_allowed_users - current_active_users, 0)
    available_slots = min(available_by_assignments, available_by_active_users)

    return AdminLicenseCurrentOut(
        license_id=int(license_details.id),
        workspace_id=int(workspace_id),
        license_name=workspace_row.license_name,
        plan_name=(str(license_details.plan_name).strip() if getattr(license_details, "plan_name", None) else None),
        status=license_status if is_active_status or license_status in {"disabled", "expired"} else "active",
        expires_at=license_details.expires_at,
        owner_included=True,
        max_additional_users=max_additional_users,
        total_allowed_users=total_allowed_users,
        assigned_users_used=assigned_users_used,
        current_active_users=current_active_users,
        available_slots=available_slots,
        modules=assignable_modules,
        entities=assignable_entities,
    )


def _create_or_update_assignment(
    db: Session,
    *,
    current_user: LocalAuthUser,
    workspace_id: int,
    business_license_id: int,
    email: str,
    name: str | None,
    role: str,
    module_keys: list[str],
    module_entities: dict[str, list[str]],
    group_ids: list[int],
    entity_ids: list[int],
    permissions: dict[str, bool],
    desired_status: str,
) -> int:
    normalized_email = _normalize_email(email)
    if not normalized_email:
        raise HTTPException(status_code=400, detail="Email is required.")
    if not EMAIL_PATTERN.match(normalized_email):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    normalized_role = _validate_assignable_workspace_role(role)

    current_license = _build_current_license_payload(db, workspace_id, current_user=current_user)
    license_details = _get_active_license_details(db, workspace_id)
    if not license_details:
        raise HTTPException(status_code=404, detail="No active business license found for this workspace.")
    if current_license.status != "active":
        raise HTTPException(status_code=400, detail="Cannot assign access to an inactive license.")
    assignable_modules, assignable_entities = _resolve_current_user_assignable_scope(
        db,
        current_user=current_user,
        workspace_id=workspace_id,
    )

    if not assignable_modules and not assignable_entities:
        raise HTTPException(status_code=422, detail="No module/entity is available in your license for assignment.")

    module_keys, module_entities = _validate_assignment_scope_against_license(
        module_keys=module_keys,
        module_entities=module_entities,
        license_modules=assignable_modules,
        license_entities=assignable_entities,
    )

    _validate_group_entity_scope(db, workspace_id, group_ids, entity_ids)

    existing = db.execute(
        text(
            """
            SELECT id, status
            FROM business_user_assignments
            WHERE lower(trim(assigned_email)) = :assigned_email
              AND workspace_id = :workspace_id
              AND status IN ('pending', 'invited', 'active', 'disabled')
            ORDER BY
              CASE
                WHEN status = 'active' THEN 0
                WHEN status = 'pending' THEN 1
                WHEN status = 'invited' THEN 2
                ELSE 3
              END ASC,
              updated_at DESC,
              id DESC
            LIMIT 1
            """
        ),
        {"assigned_email": normalized_email, "workspace_id": int(workspace_id)},
    ).first()

    should_count_new = True
    if existing and _normalize_assignment_status(existing.status) in {"pending", "active"}:
        should_count_new = False

    if should_count_new and current_license.available_slots <= 0:
        raise HTTPException(status_code=409, detail=LICENSE_LIMIT_REACHED_MESSAGE)

    linked_user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == normalized_email).first()
    assigned_user_id = int(linked_user.id) if linked_user else None
    next_status = _normalize_assignment_status(desired_status)
    if next_status == "pending" and assigned_user_id:
        next_status = "active"
    if next_status == "removed":
        next_status = "disabled"

    payload = {
        "admin_user_id": int(current_user.id),
        "license_id": int(business_license_id),
        "workspace_id": int(workspace_id),
        "assigned_email": normalized_email,
        "assigned_name": (name or "").strip() or None,
        "assigned_user_id": assigned_user_id,
        "status": next_status,
        "workspace_role": normalized_role,
        "module_keys": json.dumps(module_keys),
        "module_entities": json.dumps(module_entities),
        "group_ids": json.dumps(group_ids),
        "entity_ids": json.dumps(entity_ids),
        "permissions": json.dumps(_normalize_permissions_map(permissions)),
        "created_by": int(current_user.id),
    }

    if existing:
        db.execute(
            text(
                """
                UPDATE business_user_assignments
                SET license_id = :license_id,
                    workspace_id = :workspace_id,
                    assigned_name = :assigned_name,
                    assigned_user_id = COALESCE(:assigned_user_id, assigned_user_id),
                    status = :status,
                    workspace_role = :workspace_role,
                    module_keys = CAST(:module_keys AS jsonb),
                    module_entities = CAST(:module_entities AS jsonb),
                    group_ids = CAST(:group_ids AS jsonb),
                    entity_ids = CAST(:entity_ids AS jsonb),
                    permissions = CAST(:permissions AS jsonb),
                    activated_at = CASE
                        WHEN :status = 'active' THEN COALESCE(activated_at, now())
                        ELSE activated_at
                    END,
                    disabled_at = CASE
                        WHEN :status = 'disabled' THEN now()
                        ELSE disabled_at
                    END,
                    updated_at = now()
                WHERE id = :id
                """
            ),
            {**payload, "id": int(existing.id)},
        )
        assignment_id = int(existing.id)
    else:
        assignment_id = int(
            db.execute(
                text(
                    """
                    INSERT INTO business_user_assignments (
                        admin_user_id,
                        license_id,
                        workspace_id,
                        assigned_email,
                        assigned_name,
                        assigned_user_id,
                        status,
                        workspace_role,
                        module_keys,
                        module_entities,
                        group_ids,
                        entity_ids,
                        permissions,
                        created_by,
                        activated_at,
                        created_at,
                        updated_at
                    )
                    VALUES (
                        :admin_user_id,
                        :license_id,
                        :workspace_id,
                        :assigned_email,
                        :assigned_name,
                        :assigned_user_id,
                        :status,
                        :workspace_role,
                        CAST(:module_keys AS jsonb),
                        CAST(:module_entities AS jsonb),
                        CAST(:group_ids AS jsonb),
                        CAST(:entity_ids AS jsonb),
                        CAST(:permissions AS jsonb),
                        :created_by,
                        CASE WHEN :status = 'active' THEN now() ELSE NULL END,
                        now(),
                        now()
                    )
                    RETURNING id
                    """
                ),
                payload,
            ).scalar()
            or 0
        )

    if linked_user:
        activate_assignments_for_user(db, user_id=linked_user.id, user_email=linked_user.email, workspace_id_hint=workspace_id)

    recalculate_assigned_user_access(db, int(business_license_id))
    return assignment_id


@router.get("/financial-years", response_model=list[FinancialYearOut])
def list_financial_years(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> list[FinancialYearOut]:
    workspace = resolve_user_workspace(db, current_user.id, request)
    rows = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .order_by(AdminFinancialYear.start_date.desc(), AdminFinancialYear.id.desc())
        .all()
    )
    return [FinancialYearOut.model_validate(row) for row in rows]


@router.post("/financial-years", response_model=FinancialYearOut, status_code=status.HTTP_201_CREATED)
def create_financial_year(
    payload: FinancialYearCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> FinancialYearOut:
    workspace = resolve_user_workspace(db, current_user.id, request)
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required.")
    if payload.end_date < payload.start_date:
        raise HTTPException(status_code=400, detail="To date must be on or after From date.")

    fy_year = _build_fy_year(payload.start_date, payload.end_date)
    duplicate = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .filter(func.lower(AdminFinancialYear.fy_year) == fy_year.lower())
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail=f"{fy_year} already exists.")

    row = AdminFinancialYear(
        workspace_id=workspace.id,
        name=name,
        fy_year=fy_year,
        start_date=payload.start_date,
        end_date=payload.end_date,
        is_active=True,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        error_text = str(getattr(exc, "orig", exc)).lower()
        if "admin_financial_years" in error_text and "fy_year" in error_text:
            raise HTTPException(status_code=400, detail=f"{fy_year} already exists.") from exc
        raise
    db.refresh(row)
    return FinancialYearOut.model_validate(row)


@router.delete("/financial-years/{financial_year_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_financial_year(
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> None:
    workspace = resolve_user_workspace(db, current_user.id, request)
    row = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.id == financial_year_id)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Financial year not found.")
    db.delete(row)
    db.commit()


@router.get("/license/current", response_model=AdminLicenseCurrentOut)
def get_current_license(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> AdminLicenseCurrentOut:
    workspace = resolve_user_workspace(db, current_user.id, request)
    owned_license_ids = _owned_license_ids(db, current_user)
    if workspace.id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can access license details only for your own workspace.")
    return _build_current_license_payload(db, workspace.id, current_user=current_user)


@router.get("/assignable-access")
def get_assignable_access(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    workspace = resolve_user_workspace(db, current_user.id, request)
    owned_license_ids = _owned_license_ids(db, current_user)
    if workspace.id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can access assignable access only for your own workspace.")

    access_profile = load_user_access_profile(
        db,
        current_user.id,
        workspace_id_hint=workspace.id,
        user_email=current_user.email,
    )
    assignable_access = normalize_strict_allowed_access(access_profile.get("assignable_access"))
    return {
        "license_id": access_profile.get("license_id"),
        "workspace_id": access_profile.get("workspace_id"),
        "modules": list(assignable_access.get("modules") or []),
        "entities": dict(assignable_access.get("entities") or {}),
    }


@router.get("/assignments", response_model=AdminAssignmentsListOut)
def list_assignments(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> AdminAssignmentsListOut:
    workspace = resolve_user_workspace(db, current_user.id, request)
    owned_license_ids = _owned_license_ids(db, current_user)
    if workspace.id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can view assignments only for your own workspace.")

    current_license = _build_current_license_payload(db, workspace.id, current_user=current_user)
    rows = db.execute(
        text(
            """
            SELECT
                bua.id,
                bua.admin_user_id,
                bua.license_id,
                bua.workspace_id,
                bua.assigned_email,
                bua.assigned_name,
                bua.assigned_user_id,
                bua.status,
                bua.workspace_role,
                bua.module_keys,
                bua.module_entities,
                bua.group_ids,
                bua.entity_ids,
                bua.permissions,
                bua.activated_at,
                bua.created_at,
                bua.updated_at,
                wl.license_name,
                gu.last_login_at
            FROM business_user_assignments bua
            JOIN workspace_licenses wl ON wl.id = bua.workspace_id
            LEFT JOIN global_users gu ON gu.id = bua.assigned_user_id
            WHERE bua.workspace_id = :workspace_id
            ORDER BY bua.updated_at DESC, bua.id DESC
            """
        ),
        {"workspace_id": workspace.id},
    ).fetchall()

    assignments: list[AdminAssignmentOut] = []
    for row in rows:
        module_keys = _normalize_module_keys(_parse_feature_keys(row.module_keys))
        module_entities = _normalize_module_entities(row.module_entities if isinstance(row.module_entities, dict) else {})
        scoped_module_keys, scoped_module_entities = _restrict_assignment_scope_to_license(
            module_keys=module_keys,
            module_entities=module_entities,
            license_modules=list(current_license.modules or []),
            license_entities=dict(current_license.entities or {}),
        )

        assignments.append(
            AdminAssignmentOut(
                id=int(row.id),
                admin_user_id=int(row.admin_user_id),
                license_id=int(row.license_id),
                workspace_id=int(row.workspace_id),
                email=row.assigned_email,
                name=row.assigned_name,
                assigned_user_id=int(row.assigned_user_id) if row.assigned_user_id is not None else None,
                status=_normalize_assignment_status(row.status),
                role=_normalize_workspace_role(row.workspace_role),
                module_keys=scoped_module_keys,
                module_entities=scoped_module_entities,
                group_ids=_parse_int_list(row.group_ids),
                entity_ids=_parse_int_list(row.entity_ids),
                permissions=_normalize_permissions_map(row.permissions if isinstance(row.permissions, dict) else {}),
                license_name=row.license_name,
                last_login_at=row.last_login_at,
                activated_at=row.activated_at,
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
        )

    return AdminAssignmentsListOut(current_license=current_license, assignments=assignments)


@router.post("/assignments", status_code=status.HTTP_201_CREATED)
def create_assignment(
    payload: AdminAssignmentCreateRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    owned_license_ids = _owned_license_ids(db, current_user)
    if payload.license_id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can assign users only for your own license.")

    license_details = _get_active_license_details(db, payload.license_id)
    if not license_details:
        raise HTTPException(status_code=404, detail="No active business license found for this workspace.")

    assignment_id = _create_or_update_assignment(
        db,
        current_user=current_user,
        workspace_id=payload.license_id,
        business_license_id=int(license_details.id),
        email=payload.email,
        name=payload.name,
        role=payload.role,
        module_keys=_normalize_module_keys(payload.module_keys),
        module_entities=_normalize_module_entities(payload.module_entities),
        group_ids=_parse_int_list(payload.group_ids),
        entity_ids=_parse_int_list(payload.entity_ids),
        permissions=_normalize_permissions_map(payload.permissions),
        desired_status="active",
    )
    db.commit()
    return {
        "id": assignment_id,
        "detail": "User access assigned successfully. The user can now register or login with this email.",
    }


@router.patch("/assignments/{assignment_id}")
def update_assignment(
    assignment_id: int,
    payload: AdminAssignmentUpdateRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email, assigned_name, workspace_role, module_keys, module_entities, group_ids, entity_ids, permissions, status
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    owned_license_ids = _owned_license_ids(db, current_user)
    if int(row.workspace_id) not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can edit assignments only in your own workspace.")

    assignable_modules, assignable_entities = _resolve_current_user_assignable_scope(
        db,
        current_user=current_user,
        workspace_id=int(row.workspace_id),
    )
    existing_module_keys = _normalize_module_keys(_parse_feature_keys(row.module_keys))
    existing_module_entities = _normalize_module_entities(row.module_entities if isinstance(row.module_entities, dict) else {})
    scoped_existing_module_keys, scoped_existing_module_entities = _restrict_assignment_scope_to_license(
        module_keys=existing_module_keys,
        module_entities=existing_module_entities,
        license_modules=assignable_modules,
        license_entities=assignable_entities,
    )

    module_keys = _normalize_module_keys(payload.module_keys) if payload.module_keys is not None else scoped_existing_module_keys
    module_entities = _normalize_module_entities(payload.module_entities) if payload.module_entities is not None else scoped_existing_module_entities
    group_ids = _parse_int_list(payload.group_ids) if payload.group_ids is not None else _parse_int_list(row.group_ids)
    entity_ids = _parse_int_list(payload.entity_ids) if payload.entity_ids is not None else _parse_int_list(row.entity_ids)
    permissions = _normalize_permissions_map(payload.permissions) if payload.permissions is not None else _normalize_permissions_map(row.permissions if isinstance(row.permissions, dict) else {})
    status_value = _normalize_assignment_status(payload.status) if payload.status is not None else _normalize_assignment_status(row.status)
    role_value = _normalize_workspace_role(payload.role) if payload.role is not None else _normalize_workspace_role(row.workspace_role)
    if role_value == "owner":
        role_value = "admin"
    name_value = payload.name if payload.name is not None else row.assigned_name

    assignment_out_id = _create_or_update_assignment(
        db,
        current_user=current_user,
        workspace_id=int(row.workspace_id),
        business_license_id=int(row.license_id),
        email=row.assigned_email,
        name=name_value,
        role=role_value,
        module_keys=module_keys,
        module_entities=module_entities,
        group_ids=group_ids,
        entity_ids=entity_ids,
        permissions=permissions,
        desired_status=status_value,
    )
    db.commit()
    return {"id": assignment_out_id, "detail": "Assignment updated."}


@router.patch("/assignments/{assignment_id}/status")
def update_assignment_status(
    assignment_id: int,
    payload: AdminAssignmentStatusRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    status_value = _normalize_assignment_status(payload.status)
    if status_value not in {"active", "disabled"}:
        raise HTTPException(status_code=400, detail="Status must be active or disabled.")

    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    owned_license_ids = _owned_license_ids(db, current_user)
    if int(row.workspace_id) not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can edit assignments only in your own workspace.")

    db.execute(
        text(
            """
            UPDATE business_user_assignments
            SET status = :status,
                disabled_at = CASE WHEN :status = 'disabled' THEN now() ELSE NULL END,
                activated_at = CASE WHEN :status = 'active' THEN COALESCE(activated_at, now()) ELSE activated_at END,
                updated_at = now()
            WHERE id = :id
            """
        ),
        {"id": assignment_id, "status": status_value},
    )

    user_row = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == str(row.assigned_email).strip().lower()).first()
    if user_row:
        activate_assignments_for_user(db, user_id=user_row.id, user_email=user_row.email, workspace_id_hint=int(row.workspace_id))

    recalculate_assigned_user_access(db, int(row.license_id))
    db.commit()
    return {"detail": "Assignment status updated."}


@router.post("/assignments/{assignment_id}/sync-license-access")
def sync_assignment_license_access(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email, assigned_user_id
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    owned_license_ids = _owned_license_ids(db, current_user)
    if int(row.workspace_id) not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can sync assignments only in your own workspace.")

    linked_user = None
    if row.assigned_user_id:
        linked_user = db.query(GlobalUser).filter(GlobalUser.id == int(row.assigned_user_id)).first()
    if not linked_user:
        linked_user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == str(row.assigned_email).strip().lower()).first()

    if not linked_user:
        return {
            "detail": "Assignment exists, but no registered user is linked yet.",
            "assignment_id": int(row.id),
            "assigned_email": str(row.assigned_email),
        }

    activate_assignments_for_user(
        db,
        user_id=int(linked_user.id),
        user_email=linked_user.email,
        workspace_id_hint=int(row.workspace_id),
    )
    recalculate_assigned_user_access(db, int(row.license_id))
    access_profile = load_user_access_profile(
        db,
        int(linked_user.id),
        workspace_id_hint=int(row.workspace_id),
        user_email=linked_user.email,
    )
    db.commit()
    return {
        "detail": "License access synced for assigned user.",
        "assignment_id": int(row.id),
        "user_id": int(linked_user.id),
        "license_id": access_profile.get("license_id"),
        "workspace_id": access_profile.get("workspace_id"),
        "assignment_status": access_profile.get("assignment_status"),
        "effective_features": access_profile.get("effective_features") or [],
        "effective_access": access_profile.get("effective_access") or {"modules": [], "entities": {}},
    }


@router.delete("/assignments/{assignment_id}")
def remove_assignment(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email, assigned_user_id
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    owned_license_ids = _owned_license_ids(db, current_user)
    if int(row.workspace_id) not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can remove assignments only in your own workspace.")

    db.execute(
        text(
            """
            UPDATE business_user_assignments
            SET status = 'removed',
                removed_at = now(),
                updated_at = now()
            WHERE id = :id
            """
        ),
        {"id": assignment_id},
    )
    if row.assigned_user_id:
        db.execute(
            text(
                """
                UPDATE workspace_user_access
                SET is_active = FALSE, updated_at = now()
                WHERE user_id = :user_id
                  AND workspace_id = :workspace_id
                """
            ),
            {"user_id": int(row.assigned_user_id), "workspace_id": int(row.workspace_id)},
        )
    recalculate_assigned_user_access(db, int(row.license_id))
    db.commit()
    return {"detail": "Assignment removed."}


@router.get("/license-access", response_model=AdminLicenseAccessSnapshotOut)
def list_license_access(
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> AdminLicenseAccessSnapshotOut:
    owned_license_ids = _owned_license_ids(db, current_user)
    if not owned_license_ids:
        raise HTTPException(status_code=403, detail="Only license owner can manage license access.")
    licenses = (
        db.query(WorkspaceLicense)
        .filter(WorkspaceLicense.id.in_(owned_license_ids))
        .order_by(func.lower(WorkspaceLicense.license_name).asc(), WorkspaceLicense.id.asc())
        .all()
    )

    access_rows = (
        db.query(WorkspaceUserAccess.user_id, WorkspaceUserAccess.workspace_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .filter(WorkspaceUserAccess.workspace_id.in_(owned_license_ids))
        .all()
    )

    license_to_users: dict[int, set[int]] = {}
    user_to_licenses: dict[int, set[int]] = {}
    for user_id, workspace_id in access_rows:
        license_to_users.setdefault(workspace_id, set()).add(user_id)
        user_to_licenses.setdefault(user_id, set()).add(workspace_id)

    assigned_user_ids = sorted(user_to_licenses.keys())
    users = []
    if assigned_user_ids:
        users = (
            db.query(GlobalUser)
            .filter(GlobalUser.id.in_(assigned_user_ids))
            .order_by(func.lower(GlobalUser.full_name).asc(), func.lower(GlobalUser.username).asc())
            .all()
        )

    license_out: list[AdminLicenseOut] = []
    for row in licenses:
        details = _get_active_license_details(db, row.id)
        total_allowed_users = max(int(details.max_collaborators or 0), 1) if details else 1
        current_active_users = _active_user_count_for_workspace(db, row.id)
        max_additional_users = max(total_allowed_users - 1, 0)
        license_out.append(
            AdminLicenseOut(
                id=row.id,
                license_name=row.license_name,
                owner_username=row.owner_username,
                is_active=bool(row.is_active),
                user_count=len(license_to_users.get(row.id, set())),
                owner_included=True,
                max_additional_users=max_additional_users,
                total_allowed_users=total_allowed_users,
                current_active_users=current_active_users,
                available_slots=max(total_allowed_users - current_active_users, 0),
            )
        )

    user_out = [
        AdminUserLicenseAccessOut(
            id=row.id,
            username=row.username,
            email=row.email,
            full_name=row.full_name,
            phone=row.phone,
            role=row.role,
            is_active=bool(row.is_active),
            assigned_license_ids=sorted(user_to_licenses.get(row.id, set())),
        )
        for row in users
    ]

    return AdminLicenseAccessSnapshotOut(licenses=license_out, users=user_out)


@router.post("/license-access/assign")
def assign_license_access(
    payload: AdminLicenseAccessAssignRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    owned_license_ids = _owned_license_ids(db, current_user)
    if payload.license_id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can assign users only for your own license.")
    role_value = _validate_assignable_workspace_role(payload.role)

    email = _normalize_email(payload.user_email)
    if not email:
        raise HTTPException(status_code=400, detail="User email is required.")

    license_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == payload.license_id).first()
    if not license_row:
        raise HTTPException(status_code=404, detail="License not found.")
    if not license_row.is_active:
        raise HTTPException(status_code=400, detail="Cannot assign access to an inactive license.")

    license_details = _get_active_license_details(db, payload.license_id)
    if not license_details:
        raise HTTPException(status_code=404, detail="No active business license found for this workspace.")
    if not bool(license_details.is_active) or str(license_details.status or "").strip().lower() != "active":
        raise HTTPException(status_code=400, detail="Cannot assign access to an inactive license.")
    expires_at = license_details.expires_at
    if expires_at and getattr(expires_at, "tzinfo", None) is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at and expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Cannot assign access to an expired license.")
    current_license = _build_current_license_payload(db, payload.license_id, current_user=current_user)
    module_keys = _normalize_module_keys(list(current_license.modules or []))
    module_entities = _normalize_module_entities(dict(current_license.entities or {}))
    if not module_keys and not module_entities:
        raise HTTPException(status_code=422, detail="No module/entity is available in your license for assignment.")

    assignment_id = _create_or_update_assignment(
        db,
        current_user=current_user,
        workspace_id=payload.license_id,
        business_license_id=int(license_details.id),
        email=email,
        name=None,
        role=role_value,
        module_keys=module_keys,
        module_entities=module_entities,
        group_ids=[],
        entity_ids=[],
        permissions={},
        desired_status="active",
    )
    db.commit()
    return {"detail": "License access assigned.", "workspace_role": role_value, "assignment_id": assignment_id}


@router.delete("/license-access/{license_id}/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_license_access(
    license_id: int,
    user_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> None:
    owned_license_ids = _owned_license_ids(db, current_user)
    if license_id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can remove users only from your own license.")

    access = (
        db.query(WorkspaceUserAccess)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.workspace_id == license_id)
        .first()
    )
    if not access:
        raise HTTPException(status_code=404, detail="License access mapping not found.")

    if current_user.id == user_id:
        active_access_count = (
            db.query(WorkspaceUserAccess.id)
            .filter(WorkspaceUserAccess.user_id == user_id)
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .count()
        )
        if active_access_count <= 1:
            raise HTTPException(
                status_code=400,
                detail="You cannot remove your own last license access.",
            )

    db.delete(access)
    db.execute(
        text(
            """
            DELETE FROM workspace_user_links
            WHERE workspace_id = :workspace_id AND user_id = :user_id
            """
        ),
        {"workspace_id": license_id, "user_id": user_id},
    )
    license_details = _get_active_license_details(db, license_id)
    if license_details:
        db.execute(
            text(
                """
                UPDATE business_user_assignments
                SET status = 'removed',
                    removed_at = now(),
                    updated_at = now()
                WHERE workspace_id = :workspace_id
                  AND assigned_user_id = :user_id
                  AND status IN ('pending', 'invited', 'active', 'disabled')
                """
            ),
            {"workspace_id": license_id, "user_id": user_id},
        )
        recalculate_assigned_user_access(db, int(license_details.id))
    db.commit()
