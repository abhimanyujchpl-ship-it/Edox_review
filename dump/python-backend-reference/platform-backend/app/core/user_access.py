from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

ASSIGNMENT_STATUS_PENDING = "pending"
ASSIGNMENT_STATUS_INVITED = "invited"
ASSIGNMENT_STATUS_ACTIVE = "active"
ASSIGNMENT_STATUS_DISABLED = "disabled"
ASSIGNMENT_STATUS_REMOVED = "removed"
ASSIGNMENT_ACTIVE_STATUSES = {ASSIGNMENT_STATUS_PENDING, ASSIGNMENT_STATUS_INVITED, ASSIGNMENT_STATUS_ACTIVE}
LICENSE_READ_ONLY_ALLOWED_STATUS = {"expired"}
MODULE_KEY_ALIASES = {
    "gst_returns": "gst",
    "gstn": "gst",
}


def empty_access() -> dict[str, Any]:
    return {"modules": [], "entities": {}}


def _as_key(value: Any) -> str:
    return str(value or "").strip().lower()


def _normalize_module_or_entity_key(value: Any) -> str:
    key = _as_key(value).replace("-", "_")
    return MODULE_KEY_ALIASES.get(key, key)


def normalize_email(value: Any) -> str:
    return _as_key(value)


def _parse_json(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    raw = value.strip()
    if not raw:
        return None
    if not (raw.startswith("{") or raw.startswith("[")):
        return value
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def _parse_feature_keys(raw: Any) -> list[str]:
    parsed = _parse_json(raw)
    if parsed is None:
        return []
    if isinstance(parsed, list):
        return list(dict.fromkeys([_normalize_module_or_entity_key(item) for item in parsed if _normalize_module_or_entity_key(item)]))
    if isinstance(parsed, dict):
        keys = [_normalize_module_or_entity_key(key) for key, enabled in parsed.items() if enabled]
        return list(dict.fromkeys([key for key in keys if key]))
    if isinstance(parsed, str):
        keys = [_normalize_module_or_entity_key(item) for item in parsed.split(",")]
        return list(dict.fromkeys([key for key in keys if key]))
    return []


def _parse_int_list(raw: Any) -> list[int]:
    parsed = _parse_json(raw)
    if parsed is None:
        return []
    values: list[int] = []
    items = parsed if isinstance(parsed, list) else [parsed]
    for item in items:
        try:
            value = int(item)
        except (TypeError, ValueError):
            continue
        if value > 0:
            values.append(value)
    return list(dict.fromkeys(values))


def _parse_bool_map(raw: Any) -> dict[str, bool]:
    parsed = _parse_json(raw)
    if not isinstance(parsed, dict):
        return {}
    result: dict[str, bool] = {}
    for key, value in parsed.items():
        norm = _as_key(key)
        if norm:
            result[norm] = bool(value)
    return result


def _parse_module_entity_map(raw: Any) -> dict[str, list[str]]:
    parsed = _parse_json(raw)
    if not isinstance(parsed, dict):
        return {}
    result: dict[str, list[str]] = {}
    for module_key_raw, entity_values_raw in parsed.items():
        module_key = _normalize_module_or_entity_key(module_key_raw)
        if not module_key:
            continue
        entity_keys = [_normalize_module_or_entity_key(item) for item in _parse_feature_keys(entity_values_raw)]
        entity_keys = list(dict.fromkeys([item for item in entity_keys if item]))
        if entity_keys:
            result[module_key] = entity_keys
    return result


def _normalize_assignment_status(raw: Any) -> str:
    status = _as_key(raw)
    if status == ASSIGNMENT_STATUS_INVITED:
        return ASSIGNMENT_STATUS_PENDING
    if status in {ASSIGNMENT_STATUS_PENDING, ASSIGNMENT_STATUS_ACTIVE, ASSIGNMENT_STATUS_DISABLED, ASSIGNMENT_STATUS_REMOVED}:
        return status
    return ASSIGNMENT_STATUS_PENDING


def normalize_allowed_access(raw_access: Any, fallback_features: Any = None) -> dict[str, Any]:
    parsed = _parse_json(raw_access)
    fallback_modules = _parse_feature_keys(fallback_features)

    if parsed is None:
        return {"modules": fallback_modules, "entities": {}}

    if isinstance(parsed, list):
        modules = _parse_feature_keys(parsed)
        return {"modules": modules, "entities": {}}

    if not isinstance(parsed, dict):
        return {"modules": fallback_modules, "entities": {}}

    modules_raw = parsed.get("modules")
    entities_raw = parsed.get("entities")
    modules = _parse_feature_keys(modules_raw if modules_raw is not None else fallback_modules)
    module_set = set(modules)

    entities_payload = _parse_json(entities_raw)
    entities_payload = entities_payload if isinstance(entities_payload, dict) else {}
    entities: dict[str, list[str]] = {}
    for module_key_raw, entity_value in entities_payload.items():
        module_key = _normalize_module_or_entity_key(module_key_raw)
        if module_key not in module_set:
            continue
        entity_keys = _parse_feature_keys(entity_value)
        if entity_keys:
            entities[module_key] = entity_keys

    return {"modules": modules, "entities": entities}


def normalize_strict_allowed_access(raw_access: Any) -> dict[str, Any]:
    parsed = _parse_json(raw_access)
    if parsed is None:
        return empty_access()

    if isinstance(parsed, list):
        return {"modules": _parse_feature_keys(parsed), "entities": {}}

    if not isinstance(parsed, dict):
        return empty_access()

    modules = _parse_feature_keys(parsed.get("modules"))
    module_set = set(modules)
    entities_payload = _parse_json(parsed.get("entities"))
    entities_payload = entities_payload if isinstance(entities_payload, dict) else {}
    entities: dict[str, list[str]] = {}
    for module_key_raw, entity_value in entities_payload.items():
        module_key = _normalize_module_or_entity_key(module_key_raw)
        if not module_key:
            continue
        entity_keys = _parse_feature_keys(entity_value)
        if not entity_keys:
            continue
        entities[module_key] = entity_keys
        if module_key not in module_set:
            modules.append(module_key)
            module_set.add(module_key)

    return {"modules": modules, "entities": entities}


def normalize_license_allowed_access(raw_access: Any, allowed_features: Any) -> dict[str, Any]:
    licensed_modules = _parse_feature_keys(allowed_features)
    if not licensed_modules:
        return empty_access()

    normalized_access = normalize_strict_allowed_access(raw_access)
    if _is_empty_access(normalized_access):
        return empty_access()

    requested_modules = set(normalized_access.get("modules") or [])
    normalized_entities = normalized_access.get("entities") if isinstance(normalized_access.get("entities"), dict) else {}

    entities: dict[str, list[str]] = {}
    for module_key in licensed_modules:
        entity_keys = _parse_feature_keys(normalized_entities.get(module_key))
        if entity_keys:
            entities[module_key] = entity_keys

    modules = [
        module_key
        for module_key in licensed_modules
        if module_key in requested_modules or module_key in entities
    ]

    return {"modules": modules, "entities": entities}


def _intersect_access(user_access: dict[str, Any], license_access: dict[str, Any]) -> dict[str, Any]:
    user_modules = set(user_access.get("modules") or [])
    license_modules = set(license_access.get("modules") or [])
    modules = [module_key for module_key in user_access.get("modules") or [] if module_key in license_modules and module_key in user_modules]
    entities: dict[str, list[str]] = {}
    for module_key in modules:
        user_entities = set((user_access.get("entities") or {}).get(module_key, []))
        license_entities = set((license_access.get("entities") or {}).get(module_key, []))
        entity_list = [entity_key for entity_key in (user_access.get("entities") or {}).get(module_key, []) if entity_key in user_entities and entity_key in license_entities]
        if entity_list:
            entities[module_key] = entity_list
    return {"modules": modules, "entities": entities}


def derive_assignable_access(
    effective_access: Any,
    effective_features: Any,
    license_access: dict[str, Any],
) -> dict[str, Any]:
    normalized_effective_access = normalize_allowed_access(effective_access, fallback_features=effective_features or [])
    normalized_license_access = normalize_strict_allowed_access(license_access)

    license_modules = set(normalized_license_access.get("modules") or [])
    scoped_modules = [
        module_key
        for module_key in normalized_effective_access.get("modules") or []
        if module_key in license_modules
    ]

    license_entities = _parse_module_entity_map(normalized_license_access.get("entities") or {})
    user_entities = _parse_module_entity_map(normalized_effective_access.get("entities") or {})
    scoped_entities: dict[str, list[str]] = {}
    for module_key in scoped_modules:
        allowed_entity_keys = license_entities.get(module_key, [])
        if not allowed_entity_keys:
            continue
        selected_entity_keys = user_entities.get(module_key, [])
        if selected_entity_keys:
            selected_entity_set = set(selected_entity_keys)
            filtered_entities = [entity_key for entity_key in allowed_entity_keys if entity_key in selected_entity_set]
        else:
            filtered_entities = list(allowed_entity_keys)
        if filtered_entities:
            scoped_entities[module_key] = filtered_entities

    return {
        "modules": list(dict.fromkeys(scoped_modules)),
        "entities": scoped_entities,
    }


def _is_empty_access(access: dict[str, Any] | None) -> bool:
    if not isinstance(access, dict):
        return True
    return not (access.get("modules") or []) and not (access.get("entities") or {})


def _to_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _normalize_workspace_role(value: Any) -> str:
    role = _as_key(value).replace("-", "_")
    if role in {"owner", "business_owner"}:
        return "owner"
    if role in {"admin", "super_admin"}:
        return "admin"
    if role in {"editor", "accountant", "finance", "manager", "operator"}:
        return "editor"
    if role in {"reviewer"}:
        return "reviewer"
    if role in {"viewer"}:
        return "viewer"
    return "viewer"


def _derive_license_state(
    *,
    license_id: int | None,
    status_value: str | None,
    is_active: bool | None,
    expires_at: datetime | None,
) -> tuple[bool, bool, bool, str | None]:
    if not license_id:
        return False, False, False, None

    now = datetime.now(timezone.utc)
    normalized_status = _as_key(status_value)
    expiry_utc = _to_utc(expires_at)
    expired_by_date = bool(expiry_utc and expiry_utc <= now)
    inactive_status = normalized_status in {"disabled", "inactive", "revoked"}
    explicit_expired = normalized_status == "expired"
    is_active_flag = bool(is_active) if is_active is not None else True

    is_expired = expired_by_date or explicit_expired
    is_active_license = is_active_flag and normalized_status == "active" and not is_expired and not inactive_status
    is_read_only = bool(license_id) and is_expired

    derived_status = normalized_status or None
    if is_expired:
        derived_status = "expired"
    elif inactive_status:
        derived_status = "disabled" if normalized_status in {"disabled", "inactive"} else normalized_status
    elif is_active_license:
        derived_status = "active"

    return is_active_license, is_expired, is_read_only, derived_status


def _derive_assignment_access(module_keys_raw: Any, module_entities_raw: Any, license_access: dict[str, Any]) -> dict[str, Any]:
    requested_modules = _parse_feature_keys(module_keys_raw)
    requested_module_entities = _parse_module_entity_map(module_entities_raw)
    if not requested_modules and requested_module_entities:
        requested_modules = list(requested_module_entities.keys())

    license_modules = list(license_access.get("modules") or [])
    if requested_modules:
        modules = [module_key for module_key in requested_modules if module_key in license_modules]
    else:
        modules = []

    entities: dict[str, list[str]] = {}
    license_entities = license_access.get("entities") or {}
    for module_key in modules:
        allowed_entities = [_normalize_module_or_entity_key(item) for item in (license_entities.get(module_key) or []) if _normalize_module_or_entity_key(item)]
        selected_entities = requested_module_entities.get(module_key, [])
        if selected_entities:
            scoped_entities = [item for item in selected_entities if item in allowed_entities]
        else:
            scoped_entities = list(allowed_entities)

        if scoped_entities:
            entities[module_key] = scoped_entities
    return {"modules": modules, "entities": entities}


def _upsert_workspace_link(
    db: Session,
    *,
    user_id: int,
    workspace_id: int,
    workspace_role: str,
    is_active: bool,
) -> None:
    access_row = db.execute(
        text(
            """
            SELECT id
            FROM workspace_user_access
            WHERE user_id = :user_id
              AND workspace_id = :workspace_id
            LIMIT 1
            """
        ),
        {"user_id": user_id, "workspace_id": workspace_id},
    ).first()
    if access_row:
        db.execute(
            text(
                """
                UPDATE workspace_user_access
                SET is_active = :is_active, updated_at = now()
                WHERE id = :id
                """
            ),
            {"id": int(access_row[0]), "is_active": bool(is_active)},
        )
    else:
        db.execute(
            text(
                """
                INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
                VALUES (:user_id, :workspace_id, :is_active, now(), now())
                """
            ),
            {"user_id": user_id, "workspace_id": workspace_id, "is_active": bool(is_active)},
        )

    link_row = db.execute(
        text(
            """
            SELECT id
            FROM workspace_user_links
            WHERE workspace_id = :workspace_id
              AND user_id = :user_id
            LIMIT 1
            """
        ),
        {"workspace_id": workspace_id, "user_id": user_id},
    ).first()
    if link_row:
        db.execute(
            text(
                """
                UPDATE workspace_user_links
                SET role = :role
                WHERE id = :id
                """
            ),
            {"id": int(link_row[0]), "role": workspace_role},
        )
    else:
        db.execute(
            text(
                """
                INSERT INTO workspace_user_links (workspace_id, user_id, role, created_at)
                VALUES (:workspace_id, :user_id, :role, now())
                """
            ),
            {"workspace_id": workspace_id, "user_id": user_id, "role": workspace_role},
        )


def activate_assignments_for_user(
    db: Session,
    *,
    user_id: int,
    user_email: str | None,
    workspace_id_hint: int | None = None,
) -> None:
    normalized_email = normalize_email(user_email)
    if not normalized_email:
        return

    params: dict[str, Any] = {"user_id": int(user_id), "email": normalized_email, "workspace_id_hint": workspace_id_hint}
    rows = db.execute(
        text(
            """
            SELECT
                bua.id AS assignment_id,
                bua.assigned_user_id,
                bua.status AS assignment_status,
                bua.workspace_role,
                bua.workspace_id,
                l.id AS license_id,
                l.status AS license_status,
                l.expires_at AS license_expires_at,
                l.is_active AS license_is_active
            FROM business_user_assignments bua
            JOIN licenses l ON l.id = bua.license_id
            WHERE lower(trim(bua.assigned_email)) = :email
              AND bua.status IN ('pending', 'invited', 'active', 'disabled')
              AND (bua.assigned_user_id IS NULL OR bua.assigned_user_id = :user_id)
              AND (:workspace_id_hint IS NULL OR bua.workspace_id = :workspace_id_hint)
            ORDER BY
                CASE WHEN bua.status = 'active' THEN 0 WHEN bua.status = 'pending' THEN 1 ELSE 2 END ASC,
                bua.updated_at DESC,
                bua.id DESC
            """
        ),
        params,
    ).fetchall()

    if not rows:
        return

    for row in rows:
        assignment_id = int(row.assignment_id)
        workspace_id = int(row.workspace_id)
        assignment_status = _normalize_assignment_status(row.assignment_status)
        workspace_role = _normalize_workspace_role(row.workspace_role)

        if row.assigned_user_id is None:
            db.execute(
                text(
                    """
                    UPDATE business_user_assignments
                    SET assigned_user_id = :user_id, updated_at = now()
                    WHERE id = :assignment_id
                    """
                ),
                {"user_id": user_id, "assignment_id": assignment_id},
            )

        license_is_active, _license_is_expired, license_is_read_only, _license_status = _derive_license_state(
            license_id=int(row.license_id),
            status_value=row.license_status,
            is_active=row.license_is_active,
            expires_at=row.license_expires_at,
        )

        if assignment_status == ASSIGNMENT_STATUS_PENDING and (license_is_active or license_is_read_only):
            assignment_status = ASSIGNMENT_STATUS_ACTIVE
            db.execute(
                text(
                    """
                    UPDATE business_user_assignments
                    SET status = 'active',
                        activated_at = COALESCE(activated_at, now()),
                        updated_at = now()
                    WHERE id = :assignment_id
                    """
                ),
                {"assignment_id": assignment_id},
            )

        if assignment_status in {ASSIGNMENT_STATUS_DISABLED, ASSIGNMENT_STATUS_REMOVED}:
            _upsert_workspace_link(
                db,
                user_id=user_id,
                workspace_id=workspace_id,
                workspace_role=workspace_role,
                is_active=False,
            )
            continue

        _upsert_workspace_link(
            db,
            user_id=user_id,
            workspace_id=workspace_id,
            workspace_role=workspace_role,
            is_active=True,
        )


def _load_assignment_context(
    db: Session,
    *,
    user_id: int,
    user_email: str | None,
    license_id: int | None = None,
    workspace_id_hint: int | None = None,
) -> Any:
    normalized_email = normalize_email(user_email)
    query = """
        SELECT
            bua.id AS assignment_id,
            bua.admin_user_id,
            bua.assigned_user_id,
            bua.status AS assignment_status,
            bua.workspace_role,
            bua.module_keys,
            bua.module_entities,
            bua.group_ids,
            bua.entity_ids,
            bua.permissions,
            bua.updated_at AS assignment_updated_at,
            bua.license_id,
            bua.workspace_id,
            l.user_id AS license_owner_id,
            l.status AS license_status,
            l.expires_at AS license_expires_at,
            l.is_active AS license_is_active,
            l.allowed_features,
            la.allowed_access
        FROM business_user_assignments bua
        JOIN licenses l ON l.id = bua.license_id
        LEFT JOIN license_allowed_access la ON la.license_id = l.id
        WHERE (bua.assigned_user_id = :user_id OR lower(trim(bua.assigned_email)) = :email)
          AND bua.status IN ('pending', 'invited', 'active', 'disabled', 'removed')
    """
    params: dict[str, Any] = {"user_id": int(user_id), "email": normalized_email}

    if license_id is not None:
        query += " AND bua.license_id = :license_id"
        params["license_id"] = int(license_id)
    if workspace_id_hint is not None:
        query += " AND bua.workspace_id = :workspace_id_hint"
        params["workspace_id_hint"] = int(workspace_id_hint)

    query += """
        ORDER BY
            CASE
                WHEN bua.assigned_user_id = :user_id AND bua.status = 'active' THEN 0
                WHEN bua.status = 'active' THEN 1
                WHEN bua.status = 'pending' THEN 2
                WHEN bua.status = 'disabled' THEN 3
                ELSE 4
            END ASC,
            bua.updated_at DESC,
            bua.id DESC
        LIMIT 1
    """

    return db.execute(text(query), params).first()


def _count_active_workspace_users(db: Session, workspace_id: int) -> int:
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


def load_user_access_profile(
    db: Session,
    user_id: int,
    workspace_id_hint: int | None = None,
    user_email: str | None = None,
) -> dict[str, Any]:
    activate_assignments_for_user(
        db,
        user_id=user_id,
        user_email=user_email,
        workspace_id_hint=workspace_id_hint,
    )

    feature_rows = db.execute(
        text("SELECT feature_key FROM user_allowed_features WHERE user_id = :user_id ORDER BY id ASC"),
        {"user_id": user_id},
    ).fetchall()
    allowed_features = list(dict.fromkeys([_as_key(row[0]) for row in feature_rows if _as_key(row[0])]))

    access_row = db.execute(
        text("SELECT allowed_access, effective_access FROM user_allowed_access WHERE user_id = :user_id LIMIT 1"),
        {"user_id": user_id},
    ).first()
    allowed_access = normalize_allowed_access(access_row[0] if access_row else None, fallback_features=allowed_features)

    params: dict[str, Any] = {"user_id": user_id}
    workspace_filter_sql = ""
    if workspace_id_hint and int(workspace_id_hint) > 0:
        workspace_filter_sql = "AND wua.workspace_id = :workspace_id_hint"
        params["workspace_id_hint"] = int(workspace_id_hint)

    def _load_license_row() -> Any:
        return db.execute(
            text(
                f"""
                SELECT
                    l.id AS license_id,
                    l.workspace_id,
                    l.user_id AS business_owner_user_id,
                    l.status,
                    l.expires_at,
                    l.max_collaborators,
                    l.permission_version,
                    l.updated_at AS license_updated_at,
                    l.allowed_features,
                    la.allowed_access,
                    l.is_active,
                    wul.role AS workspace_role
                FROM workspace_user_access wua
                JOIN licenses l ON l.workspace_id = wua.workspace_id
                LEFT JOIN license_allowed_access la ON la.license_id = l.id
                LEFT JOIN workspace_user_links wul ON wul.workspace_id = wua.workspace_id AND wul.user_id = wua.user_id
                WHERE wua.user_id = :user_id
                  AND wua.is_active = TRUE
                  {workspace_filter_sql}
                ORDER BY CASE WHEN l.is_active THEN 1 ELSE 0 END DESC, l.id DESC
                LIMIT 1
                """
            ),
            params,
        ).first()

    license_row = _load_license_row()
    if not license_row:
        activate_assignments_for_user(
            db,
            user_id=user_id,
            user_email=user_email,
            workspace_id_hint=workspace_id_hint,
        )
        license_row = _load_license_row()

    assignment_row = _load_assignment_context(
        db,
        user_id=user_id,
        user_email=user_email,
        license_id=int(license_row.license_id) if license_row else None,
        workspace_id_hint=int(license_row.workspace_id) if license_row else workspace_id_hint,
    )

    license_id = None
    workspace_id = None
    is_business_owner = False
    license_status = None
    license_expiry = None
    license_allowed_features: list[str] = []
    license_allowed_access = empty_access()
    license_updated_at = None
    license_permission_version = None
    max_collaborators = 0
    current_active_users = 0
    workspace_role = "viewer"
    has_user_access_override = False
    license_is_active = False
    license_is_expired = False
    license_is_read_only = False
    is_assigned_user = False
    assignment_id: int | None = None
    assignment_status: str | None = None
    assignment_group_ids: list[int] = []
    assignment_entity_ids: list[int] = []
    assignment_permissions: dict[str, bool] = {}
    assignment_updated_at = None
    license_owner_id: int | None = None
    license_resolution_error: str | None = None

    if license_row:
        license_id = int(license_row.license_id)
        workspace_id = int(license_row.workspace_id)
        is_business_owner = int(license_row.business_owner_user_id) == int(user_id)
        license_owner_id = int(license_row.business_owner_user_id) if license_row.business_owner_user_id is not None else None
        license_status = str(license_row.status or "").strip().lower() or None
        license_expiry = license_row.expires_at
        workspace_role = _normalize_workspace_role(getattr(license_row, "workspace_role", None))
        if is_business_owner and workspace_role == "viewer":
            workspace_role = "owner"
        license_updated_at = license_row.license_updated_at
        permission_version_value = getattr(license_row, "permission_version", None)
        if permission_version_value is not None:
            try:
                license_permission_version = int(permission_version_value)
            except (TypeError, ValueError):
                license_permission_version = None
        max_collaborators = int(license_row.max_collaborators or 0)
        license_allowed_features = _parse_feature_keys(license_row.allowed_features)
        license_allowed_access = normalize_license_allowed_access(
            license_row.allowed_access,
            license_allowed_features,
        )
        license_is_active, license_is_expired, license_is_read_only, derived_status = _derive_license_state(
            license_id=license_id,
            status_value=license_status,
            is_active=license_row.is_active,
            expires_at=license_expiry,
        )
        license_status = derived_status
        current_active_users = _count_active_workspace_users(db, workspace_id)

        user_allowed_access = normalize_allowed_access(access_row[0] if access_row else None, fallback_features=allowed_features)
        has_user_access_override = not _is_empty_access(user_allowed_access)

        if assignment_row:
            assignment_id = int(assignment_row.assignment_id)
            assignment_status = _normalize_assignment_status(assignment_row.assignment_status)
            is_assigned_user = int(assignment_row.license_owner_id or 0) != int(user_id)
            assignment_group_ids = _parse_int_list(assignment_row.group_ids)
            assignment_entity_ids = _parse_int_list(assignment_row.entity_ids)
            assignment_permissions = _parse_bool_map(assignment_row.permissions)
            assignment_updated_at = getattr(assignment_row, "assignment_updated_at", None)
            workspace_role = _normalize_workspace_role(assignment_row.workspace_role) or workspace_role
            derived_assignment_access = _derive_assignment_access(
                assignment_row.module_keys,
                assignment_row.module_entities,
                license_allowed_access,
            )
            if assignment_status in ASSIGNMENT_ACTIVE_STATUSES:
                has_user_access_override = True
                allowed_access = derived_assignment_access
                allowed_features = list(derived_assignment_access.get("modules") or [])
                effective_access = derived_assignment_access
            elif assignment_status in {ASSIGNMENT_STATUS_DISABLED, ASSIGNMENT_STATUS_REMOVED}:
                allowed_access = empty_access()
                allowed_features = []
                effective_access = empty_access()
                license_resolution_error = "assignment_disabled"
            else:
                effective_access = license_allowed_access
        elif has_user_access_override:
            allowed_access = user_allowed_access
            allowed_features = list(user_allowed_access.get("modules") or [])
            effective_access = _intersect_access(user_allowed_access, license_allowed_access)
        else:
            allowed_access = license_allowed_access
            allowed_features = list(license_allowed_features)
            effective_access = license_allowed_access

        if not license_is_active and not license_is_read_only:
            effective_access = empty_access()
            if is_assigned_user:
                license_resolution_error = "organization_inactive"
    else:
        effective_access = normalize_allowed_access(access_row[1], fallback_features=[]) if access_row and access_row[1] is not None else allowed_access

        if assignment_row:
            assignment_id = int(assignment_row.assignment_id)
            assignment_status = _normalize_assignment_status(assignment_row.assignment_status)
            license_id = int(assignment_row.license_id)
            workspace_id = int(assignment_row.workspace_id)
            license_owner_id = int(assignment_row.license_owner_id) if assignment_row.license_owner_id is not None else None
            is_assigned_user = True
            assignment_group_ids = _parse_int_list(assignment_row.group_ids)
            assignment_entity_ids = _parse_int_list(assignment_row.entity_ids)
            assignment_permissions = _parse_bool_map(assignment_row.permissions)
            assignment_updated_at = getattr(assignment_row, "assignment_updated_at", None)
            workspace_role = _normalize_workspace_role(assignment_row.workspace_role)
            license_allowed_features = _parse_feature_keys(assignment_row.allowed_features)
            license_allowed_access = normalize_license_allowed_access(
                assignment_row.allowed_access,
                license_allowed_features,
            )
            license_is_active, license_is_expired, license_is_read_only, license_status = _derive_license_state(
                license_id=license_id,
                status_value=assignment_row.license_status,
                is_active=assignment_row.license_is_active,
                expires_at=assignment_row.license_expires_at,
            )
            license_expiry = assignment_row.license_expires_at
            max_collaborators = 0
            current_active_users = _count_active_workspace_users(db, workspace_id)
            if assignment_status in ASSIGNMENT_ACTIVE_STATUSES:
                effective_access = _derive_assignment_access(
                    assignment_row.module_keys,
                    assignment_row.module_entities,
                    license_allowed_access,
                )
                allowed_access = effective_access
                allowed_features = list(effective_access.get("modules") or [])
            else:
                effective_access = empty_access()
                allowed_access = empty_access()
                allowed_features = []
                license_resolution_error = "assignment_disabled"
            if not license_is_active and not license_is_read_only:
                license_resolution_error = "organization_inactive"
        else:
            license_resolution_error = "no_assignment"

    if assignment_status in {ASSIGNMENT_STATUS_DISABLED, ASSIGNMENT_STATUS_REMOVED}:
        license_resolution_error = "assignment_disabled"

    effective_modules = list(dict.fromkeys([_as_key(module_key) for module_key in (effective_access.get("modules") or []) if _as_key(module_key)]))
    if not allowed_features:
        allowed_features = list(dict.fromkeys([_as_key(module_key) for module_key in (allowed_access.get("modules") or []) if _as_key(module_key)]))
    updated_candidates = [_to_utc(license_updated_at), _to_utc(assignment_updated_at)]
    updated_candidates = [item for item in updated_candidates if item is not None]
    resolved_updated_at = max(updated_candidates) if updated_candidates else None
    resolved_permission_version = int(license_permission_version or 0) if license_permission_version is not None else None

    owner_included = True
    total_allowed_users = max(max_collaborators, 1 if owner_included else 0)
    max_additional_users = max(total_allowed_users - (1 if owner_included else 0), 0)
    assigned_users_used = int(
        db.execute(
            text(
                """
                SELECT COUNT(*)
                FROM business_user_assignments bua
                WHERE bua.license_id = :license_id
                  AND bua.status IN ('pending', 'invited', 'active')
                """
            ),
            {"license_id": int(license_id or 0)},
        ).scalar()
        or 0
    ) if license_id else 0
    available_slots = max(max_additional_users - assigned_users_used, 0)
    assignable_access = empty_access()
    if workspace_role in {"owner", "admin"} and license_id:
        assignable_access = derive_assignable_access(
            effective_access,
            effective_modules,
            license_allowed_access,
        )
    assignable_features = list(dict.fromkeys([_as_key(module_key) for module_key in (assignable_access.get("modules") or []) if _as_key(module_key)]))

    return {
        "license_id": license_id,
        "workspace_id": workspace_id,
        "is_business_owner": is_business_owner,
        "license_owner_id": license_owner_id,
        "license_status": license_status,
        "license_expiry": license_expiry,
        "license_allowed_features": license_allowed_features,
        "license_allowed_access": license_allowed_access,
        "license_updated_at": license_updated_at,
        "license_permission_version": license_permission_version,
        "license_is_active": license_is_active,
        "license_is_expired": license_is_expired,
        "license_is_read_only": license_is_read_only,
        "workspace_role": workspace_role,
        "has_user_access_override": has_user_access_override,
        "is_assigned_user": is_assigned_user,
        "assignment_id": assignment_id,
        "assignment_status": assignment_status,
        "assigned_group_ids": assignment_group_ids,
        "assigned_entity_ids": assignment_entity_ids,
        "assignment_permissions": assignment_permissions,
        "assignment_updated_at": assignment_updated_at,
        "license_resolution_error": license_resolution_error,
        "owner_included": owner_included,
        "max_additional_users": max_additional_users,
        "total_allowed_users": total_allowed_users,
        "assigned_users_used": assigned_users_used,
        "current_active_users": int(current_active_users or 0),
        "available_slots": available_slots,
        "allowed_features": allowed_features,
        "allowed_access": allowed_access,
        "effective_features": effective_modules,
        "effective_access": effective_access,
        "assignable_features": assignable_features,
        "assignable_access": assignable_access,
        "permission_version": resolved_permission_version,
        "updated_at": resolved_updated_at,
    }


def recalculate_assigned_user_access(db: Session, license_id: int) -> None:
    rows = db.execute(
        text(
            """
            SELECT
                bua.id,
                bua.assigned_user_id,
                bua.status,
                bua.workspace_id,
                bua.workspace_role
            FROM business_user_assignments bua
            WHERE bua.license_id = :license_id
            """
        ),
        {"license_id": int(license_id)},
    ).fetchall()

    for row in rows:
        assigned_user_id = row.assigned_user_id
        if not assigned_user_id:
            continue
        status_value = _normalize_assignment_status(row.status)
        _upsert_workspace_link(
            db,
            user_id=int(assigned_user_id),
            workspace_id=int(row.workspace_id),
            workspace_role=_normalize_workspace_role(row.workspace_role),
            is_active=status_value in ASSIGNMENT_ACTIVE_STATUSES,
        )
