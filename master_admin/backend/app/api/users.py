from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.core.features import (
    FEATURE_KEYS,
    calculate_effective_access,
    full_entity_access_for_features,
    normalize_allowed_access,
    normalize_feature_keys,
    safe_normalize_allowed_access,
    safe_normalize_feature_keys,
)
from app.core.platform_permissions import sync_user_platform_permissions
from app.core.security import hash_password
from app.models.master_admin import License, LicenseAllowedAccess, UserAllowedAccess, UserAllowedFeature, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser
from app.schemas.domain import UserCreate, UserUpdate

router = APIRouter(prefix="/master-admin/users", tags=["Master Admin Users"])
LICENSE_LIMIT_REACHED_MESSAGE = (
    "Your license user limit has been reached. Please extend your license or upgrade your plan to add more users."
)


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _parse_status_value(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    status_text = value.strip().lower()
    if status_text in {"active", "enabled", "true", "1"}:
        return True
    if status_text in {"inactive", "disabled", "false", "0"}:
        return False
    raise HTTPException(status_code=400, detail="Invalid status filter. Use active or inactive")


def _normalize_role(value: str | None, fallback: str = "USER") -> str:
    role = (value or fallback).strip().upper()
    return role or fallback


def _get_user_direct_features(db: Session, user_id: int) -> list[str]:
    rows = db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user_id).all()
    selected = {row.feature_key for row in rows}
    return [key for key in FEATURE_KEYS if key in selected]


def _ordered_valid_features(raw_keys: list[str] | set[str] | tuple[str, ...] | None) -> list[str]:
    selected = {str(key).strip().lower() for key in (raw_keys or [])}
    return [key for key in FEATURE_KEYS if key in selected]


def _set_user_features(db: Session, user_id: int, feature_keys: list[str]) -> None:
    db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user_id).delete(synchronize_session=False)
    for key in feature_keys:
        db.add(UserAllowedFeature(user_id=user_id, feature_key=key))
    sync_user_platform_permissions(db, user_id, feature_keys)


def _resolve_allowed_access(allowed_access_raw: object | None, allowed_features_raw: object | None) -> tuple[dict[str, object], list[str]]:
    if allowed_access_raw is None:
        modules = normalize_feature_keys(allowed_features_raw)
        return {"modules": modules, "entities": {}}, modules
    allowed_access = normalize_allowed_access(allowed_access_raw, fallback_features=allowed_features_raw)
    return allowed_access, list(allowed_access.get("modules") or [])


def _get_user_allowed_access(db: Session, user_id: int, fallback_features: list[str] | None = None) -> dict[str, object]:
    mapped = db.query(UserAllowedAccess).filter(UserAllowedAccess.user_id == user_id).first()
    if not mapped:
        return {"modules": list(fallback_features or []), "entities": {}}
    return safe_normalize_allowed_access(mapped.allowed_access, fallback_features=fallback_features or [])


def _is_empty_access(access: dict[str, object] | None) -> bool:
    if not isinstance(access, dict):
        return True
    modules = access.get("modules") or []
    entities = access.get("entities") or {}
    return not modules and not entities


def _set_user_access_state(db: Session, user_id: int, allowed_access: dict[str, object], effective_access: dict[str, object]) -> None:
    mapped = db.query(UserAllowedAccess).filter(UserAllowedAccess.user_id == user_id).first()
    normalized_allowed = normalize_allowed_access(allowed_access)
    normalized_effective = normalize_allowed_access(effective_access)
    if mapped:
        mapped.allowed_access = normalized_allowed
        mapped.effective_access = normalized_effective
    else:
        mapped = UserAllowedAccess(
            user_id=user_id,
            allowed_access=normalized_allowed,
            effective_access=normalized_effective,
        )
    db.add(mapped)


def _get_license_allowed_access(db: Session, license_row: License | None) -> dict[str, object]:
    if not license_row:
        return {"modules": [], "entities": {}}
    mapped = db.query(LicenseAllowedAccess).filter(LicenseAllowedAccess.license_id == license_row.id).first()
    fallback_features = safe_normalize_feature_keys(license_row.allowed_features)
    if not mapped:
        return full_entity_access_for_features(fallback_features)
    return safe_normalize_allowed_access(mapped.allowed_access, fallback_features=fallback_features)


def _effective_access_for_user(db: Session, user_id: int, license_row: License | None = None) -> dict[str, object]:
    user_features = _get_user_direct_features(db, user_id)
    user_allowed_access = _get_user_allowed_access(db, user_id, fallback_features=user_features)
    if license_row is None:
        license_row = _primary_license_for_user(db, user_id)
    if not license_row:
        return user_allowed_access
    license_allowed_access = _get_license_allowed_access(db, license_row)
    if _is_empty_access(user_allowed_access):
        return license_allowed_access
    return calculate_effective_access(user_allowed_access, license_allowed_access)


def _sync_workspace_access(db: Session, user_id: int, workspace_id: int, is_active: bool = True) -> WorkspaceUserAccess:
    access = (
        db.query(WorkspaceUserAccess)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.workspace_id == workspace_id)
        .first()
    )
    if access:
        access.is_active = is_active
    else:
        access = WorkspaceUserAccess(user_id=user_id, workspace_id=workspace_id, is_active=is_active)
    db.add(access)
    return access


def _deactivate_user_access(db: Session, user_id: int, workspace_id: int | None = None) -> None:
    query = db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.user_id == user_id)
    if workspace_id is not None:
        query = query.filter(WorkspaceUserAccess.workspace_id == workspace_id)
    for access in query.all():
        access.is_active = False
        db.add(access)


def _effective_user_features(db: Session, user_id: int) -> list[str]:
    effective_access = _effective_access_for_user(db, user_id)
    selected = set(effective_access.get("modules") or [])
    return [key for key in FEATURE_KEYS if key in selected]


def _active_user_count_for_license(db: Session, row: License, exclude_user_id: int | None = None) -> int:
    query = (
        db.query(func.count(GlobalUser.id))
        .join(WorkspaceUserAccess, WorkspaceUserAccess.user_id == GlobalUser.id)
        .filter(WorkspaceUserAccess.workspace_id == row.workspace_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .filter(GlobalUser.is_active.is_(True))
    )
    if exclude_user_id is not None:
        query = query.filter(GlobalUser.id != exclude_user_id)
    return query.scalar() or 0


def _get_license_or_404(db: Session, license_id: int) -> License:
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    return row


def _validate_features_against_license(feature_keys: list[str], license_row: License | None) -> None:
    if not license_row:
        return
    license_features = set(safe_normalize_feature_keys(license_row.allowed_features))
    for key in feature_keys:
        if key not in license_features:
            raise HTTPException(status_code=422, detail=f"Feature {key} is not allowed by the assigned license.")


def _validate_access_against_license(db: Session, user_allowed_access: dict[str, object], license_row: License | None) -> None:
    if not license_row:
        return
    normalized_user_access = normalize_allowed_access(user_allowed_access)
    license_allowed_access = _get_license_allowed_access(db, license_row)
    license_modules = set(license_allowed_access.get("modules") or [])
    user_modules = set(normalized_user_access.get("modules") or [])
    invalid_modules = sorted(user_modules - license_modules)
    if invalid_modules:
        raise HTTPException(
            status_code=422,
            detail=f"Module {invalid_modules[0]} is not allowed by the assigned license.",
        )

    license_entities = license_allowed_access.get("entities") or {}
    user_entities = normalized_user_access.get("entities") or {}
    for module_key, entity_keys in user_entities.items():
        allowed_entities = set(license_entities.get(module_key, []))
        for entity_key in entity_keys:
            if entity_key not in allowed_entities:
                raise HTTPException(
                    status_code=422,
                    detail=f"Entity {entity_key} under {module_key} is not allowed by the assigned license.",
                )


def _enforce_license_limit_for_user(db: Session, license_row: License, user_id: int | None, will_be_active: bool) -> None:
    if not will_be_active:
        return
    existing_link = None
    existing_active_access = None
    existing_any_access = None
    if user_id is not None:
        existing_link = (
            db.query(WorkspaceUserLink)
            .filter(WorkspaceUserLink.workspace_id == license_row.workspace_id)
            .filter(WorkspaceUserLink.user_id == user_id)
            .first()
        )
        existing_active_access = (
            db.query(WorkspaceUserAccess)
            .filter(WorkspaceUserAccess.workspace_id == license_row.workspace_id)
            .filter(WorkspaceUserAccess.user_id == user_id)
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .first()
        )
        existing_any_access = (
            db.query(WorkspaceUserAccess)
            .filter(WorkspaceUserAccess.workspace_id == license_row.workspace_id)
            .filter(WorkspaceUserAccess.user_id == user_id)
            .first()
        )
    # Existing assignees (including license owner and legacy inactive rows) must
    # be editable without repeatedly tripping the collaborator limit.
    if (
        (user_id is not None and license_row.user_id == user_id)
        or existing_link
        or existing_active_access
        or existing_any_access
    ):
        return
    if _active_user_count_for_license(db, license_row, exclude_user_id=user_id) >= license_row.max_collaborators:
        raise HTTPException(status_code=409, detail=LICENSE_LIMIT_REACHED_MESSAGE)


def _link_user_to_workspace(db: Session, user_id: int, workspace_id: int, role: str = "member") -> None:
    existing = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == workspace_id)
        .filter(WorkspaceUserLink.user_id == user_id)
        .first()
    )
    if existing:
        existing.role = role
        db.add(existing)
    else:
        db.add(WorkspaceUserLink(workspace_id=workspace_id, user_id=user_id, role=role))
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    _sync_workspace_access(db, user_id, workspace_id, bool(user and user.is_active and workspace and workspace.is_active))


def _primary_license_for_user(db: Session, user_id: int) -> License | None:
    workspace_ids = [
        row.workspace_id
        for row in db.query(WorkspaceUserAccess.workspace_id)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .all()
    ]
    if not workspace_ids:
        workspace_ids = [
            row.workspace_id
            for row in db.query(WorkspaceUserLink.workspace_id)
            .filter(WorkspaceUserLink.user_id == user_id)
            .all()
        ]
    if not workspace_ids:
        return None
    return (
        db.query(License)
        .filter(License.workspace_id.in_(workspace_ids))
        .order_by(License.is_active.desc(), License.id.desc())
        .first()
    )


def _user_out(db: Session, user: GlobalUser) -> dict:
    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).all()
    access_rows = {
        access.workspace_id: access
        for access in db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.user_id == user.id).all()
    }
    workspace_ids = [link.workspace_id for link in links]
    licenses = []
    if workspace_ids:
        licenses = db.query(License).filter(License.workspace_id.in_(workspace_ids)).order_by(License.id.desc()).all()
    primary_license = _primary_license_for_user(db, user.id)
    direct_features = _get_user_direct_features(db, user.id)
    allowed_access = _get_user_allowed_access(db, user.id, fallback_features=direct_features)
    if primary_license and _is_empty_access(allowed_access):
        allowed_access = _get_license_allowed_access(db, primary_license)
        direct_features = list(allowed_access.get("modules") or [])
    effective_access = _effective_access_for_user(db, user.id, license_row=primary_license)
    primary_workspace_id = primary_license.workspace_id if primary_license else (workspace_ids[0] if workspace_ids else None)
    primary_workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == primary_workspace_id).first() if primary_workspace_id else None
    license_name = None
    if primary_license:
        license_name = (primary_license.notes or "").split("\n", 1)[0].strip() or primary_license.license_key
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "name": user.full_name,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": user.is_active,
        "status": "active" if user.is_active else "inactive",
        "license_id": primary_license.id if primary_license else None,
        "license_name": license_name,
        "workspace_id": primary_workspace_id,
        "workspace_name": primary_workspace.license_name if primary_workspace else None,
        "allowed_features": direct_features,
        "effective_features": [key for key in FEATURE_KEYS if key in set(effective_access.get("modules") or [])],
        "allowed_access": allowed_access,
        "effective_access": effective_access,
        "workspace_links": [
            {
                "workspace_id": link.workspace_id,
                "role": link.role,
                "normal_edox_access_active": bool(access_rows.get(link.workspace_id) and access_rows[link.workspace_id].is_active),
            }
            for link in links
        ],
        "licenses": [
            {
                "id": row.id,
                "license_key": row.license_key,
                "notes": row.notes,
                "status": row.status,
                "is_active": row.is_active,
                "allowed_features": safe_normalize_feature_keys(row.allowed_features),
                "expires_at": row.expires_at,
            }
            for row in licenses
        ],
        "created_at": user.created_at,
        "updated_at": user.updated_at,
    }


def _users_out_bulk(db: Session, users: list[GlobalUser], *, include_related: bool = False) -> list[dict]:
    if not users:
        return []

    user_ids = [user.id for user in users]

    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id.in_(user_ids)).all()
    links_by_user: dict[int, list[WorkspaceUserLink]] = {}
    workspace_ids: set[int] = set()
    for link in links:
        links_by_user.setdefault(link.user_id, []).append(link)
        workspace_ids.add(link.workspace_id)

    access_rows = db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.user_id.in_(user_ids)).all()
    access_by_user_workspace: dict[int, dict[int, WorkspaceUserAccess]] = {}
    for access in access_rows:
        access_by_user_workspace.setdefault(access.user_id, {})[access.workspace_id] = access
        workspace_ids.add(access.workspace_id)

    workspace_map = {
        row.id: row
        for row in db.query(WorkspaceLicense).filter(WorkspaceLicense.id.in_(workspace_ids)).all()
    } if workspace_ids else {}

    licenses = db.query(License).filter(License.workspace_id.in_(workspace_ids)).order_by(License.id.desc()).all() if workspace_ids else []
    licenses_by_workspace: dict[int, list[License]] = {}
    license_ids: set[int] = set()
    for row in licenses:
        licenses_by_workspace.setdefault(row.workspace_id, []).append(row)
        license_ids.add(row.id)

    license_access_rows = db.query(LicenseAllowedAccess).filter(LicenseAllowedAccess.license_id.in_(license_ids)).all() if license_ids else []
    license_access_by_id = {row.license_id: row for row in license_access_rows}

    feature_rows = db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id.in_(user_ids)).all()
    features_by_user: dict[int, set[str]] = {}
    for row in feature_rows:
        features_by_user.setdefault(row.user_id, set()).add(row.feature_key)

    user_access_rows = db.query(UserAllowedAccess).filter(UserAllowedAccess.user_id.in_(user_ids)).all()
    user_access_by_id = {row.user_id: row for row in user_access_rows}

    def license_access(row: License | None) -> dict[str, object]:
        if not row:
            return {"modules": [], "entities": {}}
        fallback = safe_normalize_feature_keys(row.allowed_features)
        mapped = license_access_by_id.get(row.id)
        if not mapped:
            return full_entity_access_for_features(fallback)
        return safe_normalize_allowed_access(mapped.allowed_access, fallback_features=fallback)

    def primary_license_for_user(user_id: int) -> License | None:
        active_workspace_ids = [
            workspace_id
            for workspace_id, access in access_by_user_workspace.get(user_id, {}).items()
            if access.is_active
        ]
        candidate_workspace_ids = active_workspace_ids or [link.workspace_id for link in links_by_user.get(user_id, [])]
        candidates: list[License] = []
        for workspace_id in candidate_workspace_ids:
            candidates.extend(licenses_by_workspace.get(workspace_id, []))
        if not candidates:
            return None
        return sorted(candidates, key=lambda item: (bool(item.is_active), item.id), reverse=True)[0]

    output: list[dict] = []
    for user in users:
        user_links = links_by_user.get(user.id, [])
        user_workspace_ids = [link.workspace_id for link in user_links]
        user_features = _ordered_valid_features(features_by_user.get(user.id, set()))
        mapped_access = user_access_by_id.get(user.id)
        allowed_access = (
            safe_normalize_allowed_access(mapped_access.allowed_access, fallback_features=user_features)
            if mapped_access
            else {"modules": user_features, "entities": {}}
        )
        primary_license = primary_license_for_user(user.id)
        if primary_license and _is_empty_access(allowed_access):
            allowed_access = license_access(primary_license)
            user_features = list(allowed_access.get("modules") or [])
        if primary_license:
            primary_license_access = license_access(primary_license)
            effective_access = (
                primary_license_access
                if _is_empty_access(allowed_access)
                else calculate_effective_access(allowed_access, primary_license_access)
            )
        else:
            effective_access = allowed_access
        primary_workspace_id = primary_license.workspace_id if primary_license else (user_workspace_ids[0] if user_workspace_ids else None)
        primary_workspace = workspace_map.get(primary_workspace_id) if primary_workspace_id else None
        license_name = None
        if primary_license:
            license_name = (primary_license.notes or "").split("\n", 1)[0].strip() or primary_license.license_key

        workspace_links = [
            {
                "workspace_id": link.workspace_id,
                "workspace_name": workspace_map.get(link.workspace_id).license_name if workspace_map.get(link.workspace_id) else None,
                "role": link.role,
                "normal_edox_access_active": bool(
                    access_by_user_workspace.get(user.id, {}).get(link.workspace_id)
                    and access_by_user_workspace[user.id][link.workspace_id].is_active
                ),
            }
            for link in user_links
        ]
        effective_features = [key for key in FEATURE_KEYS if key in set(effective_access.get("modules") or [])]
        effective_entities = effective_access.get("entities") or {}
        row_payload: dict[str, object] = {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "name": user.full_name,
            "full_name": user.full_name,
            "role": user.role,
            "is_active": user.is_active,
            "status": "active" if user.is_active else "inactive",
            "license_id": primary_license.id if primary_license else None,
            "license_name": license_name,
            "workspace_id": primary_workspace_id,
            "workspace_name": primary_workspace.license_name if primary_workspace else None,
            "allowed_features": user_features,
            "effective_features": effective_features,
            "allowed_access": allowed_access,
            "effective_access": effective_access,
            "effective_access_summary": {
                "modules": len(effective_features),
                "entities": sum(len(values or []) for values in effective_entities.values()),
            },
            "created_at": user.created_at,
            "updated_at": user.updated_at,
        }

        if include_related:
            row_payload["workspace_links"] = workspace_links
            row_payload["licenses"] = [
                {
                    "id": row.id,
                    "license_key": row.license_key,
                    "notes": row.notes,
                    "status": row.status,
                    "is_active": row.is_active,
                    "expires_at": row.expires_at,
                }
                for workspace_id in user_workspace_ids
                for row in licenses_by_workspace.get(workspace_id, [])
            ]
        else:
            row_payload["workspace_links"] = workspace_links

        output.append(row_payload)

    return output


@router.get("")
def list_users(
    q: str | None = Query(default=None),
    status_value: str | None = Query(default=None, alias="status"),
    role: str | None = Query(default=None),
    license_id: int | None = Query(default=None),
    workspace_id: int | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    query = db.query(GlobalUser.id)

    if q:
        pattern = f"%{q.strip().lower()}%"
        query = query.filter(
            or_(
                func.lower(GlobalUser.full_name).like(pattern),
                func.lower(GlobalUser.email).like(pattern),
                func.lower(GlobalUser.username).like(pattern),
            )
        )

    if role:
        query = query.filter(func.lower(GlobalUser.role) == role.strip().lower())

    if status_value:
        query = query.filter(GlobalUser.is_active.is_(_parse_status_value(status_value, True)))

    if license_id is not None:
        license_row = _get_license_or_404(db, license_id)
        query = (
            query.join(WorkspaceUserLink, WorkspaceUserLink.user_id == GlobalUser.id)
            .filter(WorkspaceUserLink.workspace_id == license_row.workspace_id)
        )

    if workspace_id is not None:
        query = query.join(WorkspaceUserLink, WorkspaceUserLink.user_id == GlobalUser.id).filter(WorkspaceUserLink.workspace_id == workspace_id)

    query = query.distinct()
    total = query.count()
    paged_ids = [
        int(user_id)
        for (user_id,) in (
            query.order_by(GlobalUser.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
    ]
    if not paged_ids:
        return {"items": [], "total": total, "page": page, "page_size": page_size}

    rows = db.query(GlobalUser).filter(GlobalUser.id.in_(paged_ids)).all()
    users_by_id = {int(row.id): row for row in rows}
    ordered_rows = [users_by_id[user_id] for user_id in paged_ids if user_id in users_by_id]
    items = _users_out_bulk(db, ordered_rows, include_related=False)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_user(payload: UserCreate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    normalized_email = str(payload.email).strip().lower()
    base_username = (payload.username or "").strip() or normalized_email
    role = _normalize_role(payload.role)
    is_active = _parse_status_value(payload.status, payload.is_active)

    existing_email = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == normalized_email).first()
    if existing_email:
        raise HTTPException(status_code=409, detail="A user with this email already exists")

    existing_username = db.query(GlobalUser).filter(func.lower(GlobalUser.username) == base_username.lower()).first()
    if existing_username:
        raise HTTPException(status_code=409, detail="A user with this username already exists")

    license_row = _get_license_or_404(db, payload.license_id) if payload.license_id is not None else None
    fields_set = set(getattr(payload, "model_fields_set", set()))
    explicit_user_override = "allowed_access" in fields_set or "allowed_features" in fields_set
    if license_row and not explicit_user_override:
        allowed_access = _get_license_allowed_access(db, license_row)
        feature_keys = list(allowed_access.get("modules") or [])
    else:
        try:
            allowed_access, feature_keys = _resolve_allowed_access(payload.allowed_access, payload.allowed_features)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    if license_row:
        _validate_features_against_license(feature_keys, license_row)
        _validate_access_against_license(db, allowed_access, license_row)
        _enforce_license_limit_for_user(db, license_row, None, is_active)

    user = GlobalUser(
        username=base_username,
        full_name=payload.full_name.strip(),
        email=normalized_email,
        role=role,
        is_active=is_active,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    db.flush()

    _set_user_features(db, user.id, feature_keys)
    effective_access = (
        _get_license_allowed_access(db, license_row)
        if license_row and _is_empty_access(allowed_access)
        else calculate_effective_access(allowed_access, _get_license_allowed_access(db, license_row))
        if license_row
        else allowed_access
    )
    _set_user_access_state(db, user.id, allowed_access, effective_access)
    sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))

    workspace_id = license_row.workspace_id if license_row else payload.workspace_id
    if workspace_id is not None:
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
        if not workspace:
            raise HTTPException(status_code=404, detail="Workspace not found")
        _link_user_to_workspace(db, user.id, workspace.id, role="member")

    db.commit()
    db.refresh(user)
    return _user_out(db, user)


@router.get("/{user_id}")
def get_user(user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return _user_out(db, user)


@router.patch("/{user_id}")
def update_user(user_id: int, payload: UserUpdate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    data = payload.model_dump(exclude_unset=True)
    workspace_provided = "workspace_id" in data
    workspace_id = data.pop("workspace_id", None)
    license_provided = "license_id" in data
    license_id = data.pop("license_id", None)
    allowed_features_provided = "allowed_features" in data
    allowed_raw = data.pop("allowed_features", None)
    allowed_access_provided = "allowed_access" in data
    allowed_access_raw = data.pop("allowed_access", None)
    status_provided = "status" in data
    status_value = data.pop("status", None)
    password = data.pop("password", None)
    data.pop("confirm_password", None)
    target_is_active = _parse_status_value(status_value, user.is_active) if status_provided else user.is_active
    if license_provided:
        target_license = _get_license_or_404(db, license_id) if license_id else None
    else:
        target_license = _primary_license_for_user(db, user.id)

    if "email" in data and data["email"] is not None:
        normalized_email = str(data["email"]).strip().lower()
        existing_email = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == normalized_email).filter(GlobalUser.id != user_id).first()
        if existing_email:
            raise HTTPException(status_code=409, detail="A user with this email already exists")
        data["email"] = normalized_email

    if "username" in data and data["username"] is not None:
        normalized_username = str(data["username"]).strip()
        existing_username = (
            db.query(GlobalUser)
            .filter(func.lower(GlobalUser.username) == normalized_username.lower())
            .filter(GlobalUser.id != user_id)
            .first()
        )
        if existing_username:
            raise HTTPException(status_code=409, detail="A user with this username already exists")
        data["username"] = normalized_username

    if "full_name" in data and data["full_name"] is not None:
        data["full_name"] = data["full_name"].strip()
        if not data["full_name"]:
            raise HTTPException(status_code=422, detail="Name is required")

    if "role" in data and data["role"] is not None:
        data["role"] = _normalize_role(data["role"], user.role)

    for key, value in data.items():
        setattr(user, key, value)

    if status_provided:
        if target_is_active and not user.is_active and target_license:
            _enforce_license_limit_for_user(db, target_license, user.id, True)
        user.is_active = target_is_active

    if password:
        user.password_hash = hash_password(password)

    if workspace_provided and not target_license:
        _deactivate_user_access(db, user.id)
        db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).delete(synchronize_session=False)
        if workspace_id:
            workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
            if not workspace:
                raise HTTPException(status_code=404, detail="Workspace not found")
            _link_user_to_workspace(db, user.id, workspace.id, role="member")

    if target_license and license_provided:
        _enforce_license_limit_for_user(db, target_license, user.id, user.is_active)
        _deactivate_user_access(db, user.id)
        db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).delete(synchronize_session=False)
        _link_user_to_workspace(db, user.id, target_license.workspace_id, role="member")

    if allowed_features_provided or allowed_access_provided:
        fallback_features = allowed_raw if allowed_features_provided else _get_user_direct_features(db, user.id)
        try:
            allowed_access, feature_keys = _resolve_allowed_access(
                allowed_access_raw if allowed_access_provided else None,
                fallback_features,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        _validate_features_against_license(feature_keys, target_license)
        _validate_access_against_license(db, allowed_access, target_license)
        _set_user_features(db, user.id, feature_keys)
        effective_access = (
            _get_license_allowed_access(db, target_license)
            if target_license and _is_empty_access(allowed_access)
            else calculate_effective_access(allowed_access, _get_license_allowed_access(db, target_license))
            if target_license
            else allowed_access
        )
        _set_user_access_state(db, user.id, allowed_access, effective_access)
        sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))
    else:
        current_features = _get_user_direct_features(db, user.id)
        current_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=current_features)
        if target_license and _is_empty_access(current_allowed_access):
            current_allowed_access = _get_license_allowed_access(db, target_license)
            current_features = list(current_allowed_access.get("modules") or [])
            _set_user_features(db, user.id, current_features)
        _validate_access_against_license(db, current_allowed_access, target_license)
        effective_access = (
            _get_license_allowed_access(db, target_license)
            if target_license and _is_empty_access(current_allowed_access)
            else calculate_effective_access(current_allowed_access, _get_license_allowed_access(db, target_license))
            if target_license
            else current_allowed_access
        )
        _set_user_access_state(db, user.id, current_allowed_access, effective_access)
        sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))

    db.add(user)
    db.commit()
    db.refresh(user)
    return _user_out(db, user)


@router.delete("/{user_id}")
def delete_user(user_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot delete your own master admin account")
    user.is_active = False
    _deactivate_user_access(db, user.id)
    current_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=_get_user_direct_features(db, user.id))
    _set_user_access_state(db, user.id, current_allowed_access, {"modules": [], "entities": {}})
    sync_user_platform_permissions(db, user.id, [])
    db.add(user)
    db.commit()
    return {"message": "User deactivated successfully"}


@router.patch("/{user_id}/disable")
def disable_user(user_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot disable your own master admin account")
    user.is_active = False
    _deactivate_user_access(db, user.id)
    current_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=_get_user_direct_features(db, user.id))
    _set_user_access_state(db, user.id, current_allowed_access, {"modules": [], "entities": {}})
    sync_user_platform_permissions(db, user.id, [])
    db.add(user)
    db.commit()
    return _user_out(db, user)


@router.patch("/{user_id}/activate")
def activate_user(user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    license_row = _primary_license_for_user(db, user.id)
    if license_row:
        _enforce_license_limit_for_user(db, license_row, user.id, True)
    user.is_active = True
    for link in db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).all():
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == link.workspace_id).first()
        if workspace and workspace.is_active:
            _sync_workspace_access(db, user.id, link.workspace_id, True)
    current_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=_get_user_direct_features(db, user.id))
    effective_access = (
        _get_license_allowed_access(db, license_row)
        if license_row and _is_empty_access(current_allowed_access)
        else calculate_effective_access(current_allowed_access, _get_license_allowed_access(db, license_row))
        if license_row
        else current_allowed_access
    )
    _set_user_access_state(db, user.id, current_allowed_access, effective_access)
    sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))
    db.add(user)
    db.commit()
    db.refresh(user)
    return _user_out(db, user)


@router.post("/{user_id}/sync-license-access")
def sync_user_license_access(user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    license_row = _primary_license_for_user(db, user.id)
    if not license_row:
        license_row = (
            db.query(License)
            .filter(License.user_id == user.id)
            .order_by(License.is_active.desc(), License.id.desc())
            .first()
        )
    if not license_row:
        raise HTTPException(status_code=404, detail="No license found for this user")

    if _as_utc(license_row.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(status_code=409, detail="License is expired")

    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == license_row.workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Linked workspace not found")

    license_row.status = "active"
    license_row.is_active = True
    workspace.is_active = True
    db.add(license_row)
    db.add(workspace)
    _link_user_to_workspace(db, user.id, workspace.id, role="owner" if license_row.user_id == user.id else "member")
    _sync_workspace_access(db, user.id, workspace.id, user.is_active)
    current_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=_get_user_direct_features(db, user.id))
    license_allowed_access = _get_license_allowed_access(db, license_row)
    if _is_empty_access(current_allowed_access):
        current_allowed_access = license_allowed_access
        _set_user_features(db, user.id, list(license_allowed_access.get("modules") or []))
    effective_access = calculate_effective_access(current_allowed_access, license_allowed_access)
    _set_user_access_state(db, user.id, current_allowed_access, effective_access)
    sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))
    db.commit()
    return {
        "message": "User license access mapping synced",
        "license_id": license_row.id,
        "workspace_id": workspace.id,
        "normal_edox_access_active": user.is_active,
        "user": _user_out(db, user),
    }
