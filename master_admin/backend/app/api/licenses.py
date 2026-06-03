from __future__ import annotations

from datetime import datetime, timezone
import secrets

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.config import get_settings
from app.core.database import get_db
from app.core.features import (
    calculate_effective_access,
    normalize_allowed_access,
    normalize_feature_keys,
    safe_normalize_allowed_access,
    safe_normalize_feature_keys,
)
from app.services.email_service import (
    EmailSendResult,
    build_license_lifecycle_email,
    send_email,
    send_email_background,
)
from app.core.platform_permissions import sync_user_platform_permissions
from app.core.security import hash_password
from app.models.master_admin import (
    License,
    LicenseActivityLog,
    LicenseAllowedAccess,
    UserAllowedAccess,
    UserAllowedFeature,
    WorkspaceUserLink,
)
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser
from app.schemas.domain import LicenseCreate, LicenseOut, LicenseRenew, LicenseUpdate

router = APIRouter(prefix="/master-admin/licenses", tags=["Master Admin Licenses"])

ALLOWED_LICENSE_STATUSES = {"active", "disabled", "revoked", "expired"}
LICENSE_LIMIT_REACHED_MESSAGE = (
    "Your license user limit has been reached. Please extend your license or upgrade your plan to add more users."
)
EMAIL_SKIPPED_BY_REQUEST = "Notification email was skipped."
EMAIL_QUEUED_MESSAGE = "Notification email queued for delivery."


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _normalize_status(value: str | None, default: str = "active") -> str:
    status_value = (value or default).strip().lower()
    if status_value == "inactive":
        status_value = "disabled"
    if status_value not in ALLOWED_LICENSE_STATUSES:
        raise HTTPException(status_code=422, detail=f"Invalid status value: {value}")
    return status_value


def _normalize_owner_role(value: str | None, default: str = "business_owner") -> str:
    role = (value or default).strip().lower()
    if role not in {"business_owner", "admin"}:
        raise HTTPException(status_code=422, detail="owner_role must be either business_owner or admin")
    return role


def _normalize_workspace_role(value: str | None, default: str = "viewer") -> str:
    role = (value or default).strip().lower().replace("-", "_")
    if role in {"owner", "business_owner"}:
        return "owner"
    if role in {"admin"}:
        return "admin"
    if role in {"editor"}:
        return "editor"
    if role in {"reviewer"}:
        return "reviewer"
    if role in {"viewer", "member", "user"}:
        return "viewer"
    raise HTTPException(status_code=422, detail="Invalid workspace role")


def _bump_permission_version(row: License) -> None:
    row.permission_version = int(row.permission_version or 1) + 1


def _sync_runtime_status(row: License) -> None:
    now = datetime.now(timezone.utc)
    expires_at = _as_utc(row.expires_at)
    status_value = str(row.status or "").strip().lower()
    if status_value == "active" and expires_at <= now:
        row.status = "expired"
        row.is_active = False
        return
    if status_value in {"disabled", "revoked", "expired"}:
        row.is_active = False
        return
    if status_value == "active":
        row.is_active = True


def _workspace_should_be_active(row: License) -> bool:
    status_value = str(row.status or "").strip().lower()
    return status_value in {"active", "expired"}


def _workspace_user_access_active(row: License, user_is_active: bool) -> bool:
    status_value = str(row.status or "").strip().lower()
    if status_value in {"disabled", "revoked"}:
        return False
    if status_value in {"active", "expired"}:
        return bool(user_is_active)
    return False


def _resolve_total_allowed_users(
    *,
    max_collaborators: int | None,
    max_additional_users: int | None,
    owner_included: bool = True,
    fallback_total: int | None = None,
) -> int:
    base = 1 if owner_included else 0
    if max_collaborators is not None:
        total = int(max_collaborators)
    elif max_additional_users is not None:
        total = int(max_additional_users) + base
    elif fallback_total is not None:
        total = int(fallback_total)
    else:
        total = base if base > 0 else 1
    if total < base:
        return base
    return max(total, 1)


def _license_limit_summary(total_allowed_users: int, active_user_count: int, owner_included: bool = True) -> dict[str, int | bool]:
    total = max(int(total_allowed_users or 0), 1 if owner_included else 0)
    current = max(int(active_user_count or 0), 0)
    max_additional = max(total - (1 if owner_included else 0), 0)
    return {
        "owner_included": owner_included,
        "max_additional_users": max_additional,
        "total_allowed_users": total,
        "current_active_users": current,
        "available_slots": max(total - current, 0),
    }


def _set_user_features(db: Session, user_id: int, feature_keys: list[str]) -> None:
    db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user_id).delete(synchronize_session=False)
    for key in feature_keys:
        db.add(UserAllowedFeature(user_id=user_id, feature_key=key))
    sync_user_platform_permissions(db, user_id, feature_keys)


def _get_user_feature_keys(db: Session, user_id: int) -> list[str]:
    rows = db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user_id).all()
    selected = {row.feature_key for row in rows}
    return [key for key in safe_normalize_feature_keys(list(selected))]


def _resolve_allowed_access(allowed_access_raw: object | None, allowed_features_raw: object | None) -> tuple[dict[str, object], list[str]]:
    if allowed_access_raw is None:
        modules = normalize_feature_keys(allowed_features_raw)
        return {"modules": modules, "entities": {}}, modules
    access = normalize_allowed_access(allowed_access_raw, fallback_features=allowed_features_raw)
    return access, list(access.get("modules") or [])


def _get_license_allowed_access(db: Session, row: License) -> dict[str, object]:
    fallback_features = safe_normalize_feature_keys(row.allowed_features)
    mapped = db.query(LicenseAllowedAccess).filter(LicenseAllowedAccess.license_id == row.id).first()
    if not mapped:
        return {"modules": fallback_features, "entities": {}}
    return safe_normalize_allowed_access(mapped.allowed_access, fallback_features=fallback_features)


def _set_license_allowed_access(db: Session, license_id: int, allowed_access: dict[str, object]) -> None:
    mapped = db.query(LicenseAllowedAccess).filter(LicenseAllowedAccess.license_id == license_id).first()
    normalized = normalize_allowed_access(allowed_access)
    if mapped:
        mapped.allowed_access = normalized
    else:
        mapped = LicenseAllowedAccess(license_id=license_id, allowed_access=normalized)
    db.add(mapped)


def _get_user_allowed_access(db: Session, user_id: int, fallback_features: list[str] | None = None) -> dict[str, object]:
    mapped = db.query(UserAllowedAccess).filter(UserAllowedAccess.user_id == user_id).first()
    if mapped:
        return safe_normalize_allowed_access(mapped.allowed_access, fallback_features=fallback_features or [])
    return {"modules": list(fallback_features or []), "entities": {}}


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


def _recalculate_workspace_effective_access(db: Session, row: License) -> None:
    license_allowed_access = _get_license_allowed_access(db, row)
    link_user_ids = {
        user_id
        for (user_id,) in db.query(WorkspaceUserLink.user_id).filter(WorkspaceUserLink.workspace_id == row.workspace_id).all()
    }
    access_user_ids = {
        user_id
        for (user_id,) in db.query(WorkspaceUserAccess.user_id).filter(WorkspaceUserAccess.workspace_id == row.workspace_id).all()
    }
    for user_id in sorted(link_user_ids.union(access_user_ids)):
        user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
        if not user:
            continue
        is_license_owner = int(user.id) == int(row.user_id)
        user_features = _get_user_feature_keys(db, user.id)
        user_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=user_features)
        if is_license_owner:
            # Owner access must track the current license definition so profile/session
            # reflects latest grant and revocation without stale user-level residue.
            user_allowed_access = license_allowed_access
            user_features = list(license_allowed_access.get("modules") or [])
            _set_user_features(db, user.id, user_features)
        elif not (user_allowed_access.get("modules") or []) and not (user_allowed_access.get("entities") or {}):
            user_allowed_access = license_allowed_access
            user_features = list(license_allowed_access.get("modules") or [])
            _set_user_features(db, user.id, user_features)
        effective_access = calculate_effective_access(user_allowed_access, license_allowed_access)
        _set_user_access_state(db, user.id, user_allowed_access, effective_access)
        sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))


def _primary_license_for_user(db: Session, user_id: int) -> License | None:
    workspace_ids = [
        workspace_id
        for (workspace_id,) in db.query(WorkspaceUserLink.workspace_id).filter(WorkspaceUserLink.user_id == user_id).all()
    ]
    if not workspace_ids:
        return None
    return (
        db.query(License)
        .filter(License.workspace_id.in_(workspace_ids))
        .order_by(License.is_active.desc(), License.id.desc())
        .first()
    )


def _normalized_license_features(row: License) -> list[str]:
    try:
        return safe_normalize_feature_keys(row.allowed_features)
    except ValueError:
        return []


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


def _deactivate_workspace_access(db: Session, user_id: int, workspace_id: int) -> None:
    access = (
        db.query(WorkspaceUserAccess)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.workspace_id == workspace_id)
        .first()
    )
    if access:
        access.is_active = False
        db.add(access)


def _active_user_count_for_license(db: Session, row: License) -> int:
    return (
        db.query(func.count(GlobalUser.id))
        .join(WorkspaceUserAccess, WorkspaceUserAccess.user_id == GlobalUser.id)
        .filter(WorkspaceUserAccess.workspace_id == row.workspace_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .filter(GlobalUser.is_active.is_(True))
        .scalar()
        or 0
    )


def _license_user_rows(db: Session, row: License) -> list[dict]:
    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == row.workspace_id).all()
    link_by_user_id = {link.user_id: link for link in links}
    access_rows = {
        access.user_id: access
        for access in db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.workspace_id == row.workspace_id).all()
    }
    license_allowed_access = _get_license_allowed_access(db, row)
    users = []
    all_user_ids = sorted(set(link_by_user_id.keys()).union(set(access_rows.keys())))
    for user_id in all_user_ids:
        user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
        if not user:
            continue
        feature_rows = db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user.id).all()
        direct = {feature.feature_key for feature in feature_rows}
        license_features = set(_normalized_license_features(row))
        direct_features = safe_normalize_feature_keys(list(direct))
        effective = [key for key in license_allowed_access.get("modules") or [] if key in license_features]
        user_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=direct_features)
        if not (user_allowed_access.get("modules") or []) and not (user_allowed_access.get("entities") or {}):
            user_allowed_access = license_allowed_access
        effective_access = calculate_effective_access(user_allowed_access, license_allowed_access)
        users.append(
            {
                "id": user.id,
                "user_id": user.id,
                "username": user.username,
                "email": user.email,
                "full_name": user.full_name,
                "role": user.role,
                "is_active": user.is_active,
                "edox_access_active": bool(access_rows.get(user.id) and access_rows[user.id].is_active),
                "workspace_role": (link_by_user_id.get(user.id).role if link_by_user_id.get(user.id) else "viewer"),
                "allowed_features": direct_features,
                "effective_features": effective,
                "allowed_access": user_allowed_access,
                "effective_access": effective_access,
            }
        )
    return users


def _assert_user_features_allowed(db: Session, user_id: int, row: License) -> None:
    user_feature_keys = _get_user_feature_keys(db, user_id)
    license_features = set(_normalized_license_features(row))
    for feature_key in user_feature_keys:
        if feature_key not in license_features:
            raise HTTPException(status_code=422, detail=f"Feature {feature_key} is not allowed by the assigned license.")

    user_allowed_access = _get_user_allowed_access(db, user_id, fallback_features=user_feature_keys)
    license_allowed_access = _get_license_allowed_access(db, row)
    try:
        effective_access = calculate_effective_access(user_allowed_access, license_allowed_access)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if user_allowed_access != effective_access:
        user_entities = user_allowed_access.get("entities") or {}
        effective_entities = effective_access.get("entities") or {}
        for module_key, entity_keys in user_entities.items():
            effective_keys = set(effective_entities.get(module_key, []))
            for entity_key in entity_keys:
                if entity_key not in effective_keys:
                    raise HTTPException(
                        status_code=422,
                        detail=f"Entity {entity_key} under {module_key} is not allowed by the assigned license.",
                    )


def _license_out(db: Session, row: License):
    _sync_runtime_status(row)
    user = db.query(GlobalUser).filter(GlobalUser.id == row.user_id).first()
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    access = (
        db.query(WorkspaceUserAccess)
        .filter(WorkspaceUserAccess.user_id == row.user_id)
        .filter(WorkspaceUserAccess.workspace_id == row.workspace_id)
        .first()
    )
    active_user_count = _active_user_count_for_license(db, row)
    limit_summary = _license_limit_summary(row.max_collaborators, active_user_count, owner_included=True)
    return LicenseOut(
        id=row.id,
        license_key=row.license_key,
        license_name=row.license_name or None,
        plan_name=row.plan_name or None,
        plan_type=row.plan_type or None,
        user_id=row.user_id,
        user_email=user.email if user else "",
        user_name=user.full_name if user else "",
        owner_role=(row.owner_role or "business_owner").strip().lower(),
        workspace_id=row.workspace_id,
        workspace_name=workspace.license_name if workspace else "",
        status=row.status,
        max_collaborators=row.max_collaborators,
        max_users=row.max_collaborators,
        owner_included=bool(limit_summary["owner_included"]),
        max_additional_users=int(limit_summary["max_additional_users"]),
        total_allowed_users=int(limit_summary["total_allowed_users"]),
        active_user_count=active_user_count,
        current_active_users=active_user_count,
        available_slots=int(limit_summary["available_slots"]),
        allowed_features=_normalized_license_features(row),
        allowed_access=_get_license_allowed_access(db, row),
        issued_at=row.issued_at,
        start_date=row.start_date or row.issued_at,
        expires_at=row.expires_at,
        renewal_date=row.renewal_date,
        permission_version=int(row.permission_version or 1),
        created_by=row.created_by,
        updated_by=row.updated_by,
        initial_password_changed=row.initial_password_changed,
        notes=row.notes,
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
        access_mapping_status={
            "user_linked": user is not None,
            "workspace_linked": workspace is not None,
            "workspace_active": bool(workspace and workspace.is_active),
            "license_active": bool(row.is_active and row.status == "active"),
            "expiry_valid": _as_utc(row.expires_at) > datetime.now(timezone.utc),
            "normal_edox_access_row": bool(access),
            "normal_edox_access_active": bool(access and access.is_active),
        },
    )


def _license_out_preloaded(
    row: License,
    *,
    user: GlobalUser | None,
    workspace: WorkspaceLicense | None,
    owner_access_active: bool,
    active_user_count: int,
    allowed_access: dict[str, object],
) -> dict:
    _sync_runtime_status(row)
    limit_summary = _license_limit_summary(row.max_collaborators, active_user_count, owner_included=True)
    allowed_features = _normalized_license_features(row)
    normalized_allowed_access = safe_normalize_allowed_access(allowed_access, fallback_features=allowed_features)
    return LicenseOut(
        id=row.id,
        license_key=row.license_key,
        license_name=row.license_name or None,
        plan_name=row.plan_name or None,
        plan_type=row.plan_type or None,
        user_id=row.user_id,
        user_email=user.email if user else "",
        user_name=user.full_name if user else "",
        owner_role=(row.owner_role or "business_owner").strip().lower(),
        workspace_id=row.workspace_id,
        workspace_name=workspace.license_name if workspace else "",
        status=row.status,
        max_collaborators=row.max_collaborators,
        max_users=row.max_collaborators,
        owner_included=bool(limit_summary["owner_included"]),
        max_additional_users=int(limit_summary["max_additional_users"]),
        total_allowed_users=int(limit_summary["total_allowed_users"]),
        active_user_count=active_user_count,
        current_active_users=active_user_count,
        available_slots=int(limit_summary["available_slots"]),
        allowed_features=allowed_features,
        allowed_access=normalized_allowed_access,
        issued_at=row.issued_at,
        start_date=row.start_date or row.issued_at,
        expires_at=row.expires_at,
        renewal_date=row.renewal_date,
        permission_version=int(row.permission_version or 1),
        created_by=row.created_by,
        updated_by=row.updated_by,
        initial_password_changed=row.initial_password_changed,
        notes=row.notes,
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
        access_mapping_status={
            "user_linked": user is not None,
            "workspace_linked": workspace is not None,
            "workspace_active": bool(workspace and workspace.is_active),
            "license_active": bool(row.is_active and row.status == "active"),
            "expiry_valid": _as_utc(row.expires_at) > datetime.now(timezone.utc),
            "normal_edox_access_row": bool(owner_access_active),
            "normal_edox_access_active": bool(owner_access_active),
        },
    ).model_dump()


def _format_date_for_email(value: datetime | None) -> str | None:
    if value is None:
        return None
    return _as_utc(value).strftime("%d %b %Y")


def _resolve_license_notification_event(
    row: License,
    *,
    event_type: str | None = None,
    change_keys: set[str] | None = None,
) -> str:
    explicit_event = str(event_type or "").strip().lower()
    if explicit_event:
        return explicit_event
    keys = set(change_keys or set())
    if "status" in keys:
        status_value = str(row.status or "").strip().lower()
        if status_value == "revoked":
            return "revoked"
        return "status_changed"
    if "allowed_access" in keys or "allowed_features" in keys:
        return "access_updated"
    if "renewal_date" in keys or "expires_at" in keys:
        return "renewed"
    return "updated"


def _compose_license_notification(
    db: Session,
    row: License,
    *,
    event_type: str | None = None,
    change_summary: list[str] | None = None,
) -> tuple[str, str, str, str] | EmailSendResult:
    owner = db.query(GlobalUser).filter(GlobalUser.id == row.user_id).first()
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if not owner or not (owner.email or "").strip():
        return EmailSendResult(status="skipped", sent=False, detail="Owner email is missing.", error_type="missing_owner_email")

    summary = _license_limit_summary(
        row.max_collaborators,
        _active_user_count_for_license(db, row),
        owner_included=True,
    )
    settings = get_settings()
    edox_app_url = (
        str(getattr(settings, "EDOX_APP_URL", "") or "").strip()
        or str(getattr(settings, "EDOX_FRONTEND_URL", "") or "").strip()
        or "http://127.0.0.1:5013"
    )
    license_name = (row.license_name or "").strip() or ((row.notes or "").split("\n", 1)[0].strip() if row.notes else "") or row.license_key
    workspace_name = workspace.license_name if workspace else f"Workspace {row.workspace_id}"
    resolved_event_type = _resolve_license_notification_event(
        row,
        event_type=event_type,
    )
    summary_items = [str(item or "").strip() for item in (change_summary or []) if str(item or "").strip()]
    subject, html_body, text_body = build_license_lifecycle_email(
        owner_name=owner.full_name,
        owner_email=owner.email,
        license_name=license_name,
        workspace_name=workspace_name,
        status=str(row.status or "").strip().title() or "Active",
        start_date=_format_date_for_email(row.start_date or row.issued_at),
        expiry_date=_format_date_for_email(row.expires_at),
        total_allowed_users=int(summary["total_allowed_users"]),
        max_additional_users=int(summary["max_additional_users"]),
        allowed_access=_get_license_allowed_access(db, row),
        edox_app_url=edox_app_url,
        event_type=resolved_event_type,
        change_summary=summary_items,
    )
    return owner.email, subject, html_body, text_body


def _send_license_notification(
    db: Session,
    row: License,
    *,
    event_type: str | None = None,
    change_summary: list[str] | None = None,
) -> EmailSendResult:
    composed = _compose_license_notification(
        db,
        row,
        event_type=event_type,
        change_summary=change_summary,
    )
    if isinstance(composed, EmailSendResult):
        return composed
    to_email, subject, html_body, text_body = composed
    return send_email(to_email, subject, html_body, text_body)


def _queue_license_notification(
    background_tasks: BackgroundTasks,
    *,
    db: Session,
    row: License,
    event_type: str | None = None,
    change_summary: list[str] | None = None,
) -> EmailSendResult:
    composed = _compose_license_notification(
        db,
        row,
        event_type=event_type,
        change_summary=change_summary,
    )
    if isinstance(composed, EmailSendResult):
        return composed
    to_email, subject, html_body, text_body = composed
    queued = send_email_background(
        background_tasks,
        to_email=to_email,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )
    if queued.status == "queued":
        return EmailSendResult(status="queued", sent=False, detail=EMAIL_QUEUED_MESSAGE, error_type="queued")
    return queued


def _find_or_create_user(db: Session, payload: LicenseCreate) -> GlobalUser:
    now = datetime.now(timezone.utc)
    user: GlobalUser | None = None

    if payload.user_id is not None:
        user = db.query(GlobalUser).filter(GlobalUser.id == payload.user_id).first()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
    else:
        normalized_email = str(payload.user_email).strip().lower()
        user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == normalized_email).first()
        if user:
            raise HTTPException(status_code=409, detail="A user with this email already exists")
        username = (payload.username or normalized_email).strip()
        existing_username = db.query(GlobalUser).filter(func.lower(GlobalUser.username) == username.lower()).first()
        if existing_username:
            raise HTTPException(status_code=409, detail="Username already exists")
        user = GlobalUser(
            username=username,
            full_name=(payload.user_name or "").strip(),
            email=normalized_email,
            role="USER",
            is_active=True,
            password_hash=hash_password(payload.initial_password or ""),
            last_login_at=None,
        )
        db.add(user)
        db.flush()

    if payload.user_name:
        user.full_name = payload.user_name.strip()

    if payload.user_email:
        normalized_email = str(payload.user_email).strip().lower()
        duplicate = (
            db.query(GlobalUser)
            .filter(func.lower(GlobalUser.email) == normalized_email)
            .filter(GlobalUser.id != user.id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=409, detail="A user with this email already exists")
        user.email = normalized_email

    if payload.username:
        normalized_username = payload.username.strip()
        duplicate = (
            db.query(GlobalUser)
            .filter(func.lower(GlobalUser.username) == normalized_username.lower())
            .filter(GlobalUser.id != user.id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=409, detail="A user with this username already exists")
        user.username = normalized_username

    if payload.initial_password:
        user.password_hash = hash_password(payload.initial_password)

    user.is_active = True
    if not (user.role or "").strip():
        user.role = "USER"
    if user.last_login_at and user.last_login_at > now:
        user.last_login_at = now
    db.add(user)
    return user


def _find_or_create_workspace(db: Session, payload: LicenseCreate, owner_username: str) -> WorkspaceLicense:
    workspace: WorkspaceLicense | None = None
    if payload.workspace_id is not None:
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == payload.workspace_id).first()
        if not workspace:
            raise HTTPException(status_code=404, detail="Workspace not found")
    else:
        normalized_name = (payload.workspace_name or "").strip()
        workspace = db.query(WorkspaceLicense).filter(func.lower(WorkspaceLicense.license_name) == normalized_name.lower()).first()
        if not workspace:
            workspace = WorkspaceLicense(license_name=normalized_name, owner_username=owner_username, is_active=True)
            db.add(workspace)
            db.flush()

    workspace.owner_username = owner_username
    workspace.is_active = True
    db.add(workspace)
    return workspace


def _sync_license_access(db: Session, row: License) -> dict:
    _sync_runtime_status(row)
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Linked workspace not found")

    changed: list[str] = []
    should_workspace_be_active = _workspace_should_be_active(row)
    if workspace.is_active != should_workspace_be_active:
        workspace.is_active = should_workspace_be_active
        changed.append("workspace_status_synced")

    users_synced: list[dict] = []
    owner = db.query(GlobalUser).filter(GlobalUser.id == row.user_id).first()
    if owner:
        owner_role = _normalize_owner_role(row.owner_role, default="business_owner")
        workspace_owner_role = "owner" if owner_role == "business_owner" else "admin"
        existing_link = (
            db.query(WorkspaceUserLink)
            .filter(WorkspaceUserLink.workspace_id == row.workspace_id)
            .filter(WorkspaceUserLink.user_id == owner.id)
            .first()
        )
        if existing_link:
            if existing_link.role != workspace_owner_role:
                existing_link.role = workspace_owner_role
                changed.append("owner_workspace_role_synced")
            db.add(existing_link)
        else:
            db.add(WorkspaceUserLink(workspace_id=row.workspace_id, user_id=owner.id, role=workspace_owner_role))
            changed.append("owner_workspace_link_created")

        owner_access_active = _workspace_user_access_active(row, owner.is_active)
        _sync_workspace_access(db, owner.id, row.workspace_id, owner_access_active)
        users_synced.append(
            {
                "user_id": owner.id,
                "email": owner.email,
                "role": workspace_owner_role,
                "access_active": owner_access_active,
            }
        )

    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == row.workspace_id).all()
    for link in links:
        user = db.query(GlobalUser).filter(GlobalUser.id == link.user_id).first()
        if not user:
            continue
        access_active = _workspace_user_access_active(row, user.is_active)
        _sync_workspace_access(db, user.id, row.workspace_id, access_active)
        if user.id != row.user_id:
            users_synced.append(
                {
                    "user_id": user.id,
                    "email": user.email,
                    "role": link.role,
                    "access_active": access_active,
                }
            )

    db.add(row)
    db.add(workspace)
    return {
        "license_id": row.id,
        "workspace_id": row.workspace_id,
        "status": row.status,
        "is_active": row.is_active,
        "expires_at": row.expires_at,
        "workspace_active": workspace.is_active,
        "users_synced": users_synced,
        "changes": changed,
    }


@router.get("")
def list_licenses(
    q: str | None = Query(default=None),
    status_value: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    query = db.query(License)
    if status_value:
        normalized_status = _normalize_status(status_value, default="active")
        query = query.filter(func.lower(License.status) == normalized_status)

    if q:
        pattern = f"%{q.strip().lower()}%"
        query = (
            query.join(GlobalUser, GlobalUser.id == License.user_id)
            .join(WorkspaceLicense, WorkspaceLicense.id == License.workspace_id)
            .filter(
                or_(
                    func.lower(License.license_key).like(pattern),
                    func.lower(func.coalesce(License.license_name, "")).like(pattern),
                    func.lower(func.coalesce(GlobalUser.email, "")).like(pattern),
                    func.lower(func.coalesce(GlobalUser.full_name, "")).like(pattern),
                    func.lower(func.coalesce(GlobalUser.username, "")).like(pattern),
                    func.lower(func.coalesce(WorkspaceLicense.license_name, "")).like(pattern),
                )
            )
        )

    total = query.count()
    rows = (
        query.order_by(License.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    if not rows:
        return {"items": [], "total": total, "page": page, "page_size": page_size}

    user_ids = sorted({int(row.user_id) for row in rows})
    workspace_ids = sorted({int(row.workspace_id) for row in rows})
    license_ids = sorted({int(row.id) for row in rows})

    users_by_id = {
        user.id: user
        for user in db.query(GlobalUser).filter(GlobalUser.id.in_(user_ids)).all()
    }
    workspaces_by_id = {
        workspace.id: workspace
        for workspace in db.query(WorkspaceLicense).filter(WorkspaceLicense.id.in_(workspace_ids)).all()
    }
    allowed_access_by_license_id = {
        mapped.license_id: mapped.allowed_access
        for mapped in db.query(LicenseAllowedAccess).filter(LicenseAllowedAccess.license_id.in_(license_ids)).all()
    }
    active_count_rows = (
        db.query(WorkspaceUserAccess.workspace_id, func.count(GlobalUser.id))
        .join(GlobalUser, GlobalUser.id == WorkspaceUserAccess.user_id)
        .filter(WorkspaceUserAccess.workspace_id.in_(workspace_ids))
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .filter(GlobalUser.is_active.is_(True))
        .group_by(WorkspaceUserAccess.workspace_id)
        .all()
    )
    active_user_count_by_workspace = {
        int(workspace_id): int(count)
        for workspace_id, count in active_count_rows
    }
    owner_access_pairs = {
        (int(user_id), int(workspace_id))
        for user_id, workspace_id in (
            db.query(WorkspaceUserAccess.user_id, WorkspaceUserAccess.workspace_id)
            .filter(WorkspaceUserAccess.user_id.in_(user_ids))
            .filter(WorkspaceUserAccess.workspace_id.in_(workspace_ids))
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .all()
        )
    }

    items = [
        _license_out_preloaded(
            row,
            user=users_by_id.get(int(row.user_id)),
            workspace=workspaces_by_id.get(int(row.workspace_id)),
            owner_access_active=(int(row.user_id), int(row.workspace_id)) in owner_access_pairs,
            active_user_count=int(active_user_count_by_workspace.get(int(row.workspace_id), 0)),
            allowed_access=allowed_access_by_license_id.get(int(row.id), {}),
        )
        for row in rows
    ]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_license(
    payload: LicenseCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: AdminIdentity = Depends(require_admin),
):
    user = _find_or_create_user(db, payload)
    workspace = _find_or_create_workspace(db, payload, user.username)

    existing = (
        db.query(License)
        .filter(License.user_id == user.id)
        .filter(License.workspace_id == workspace.id)
        .filter(License.is_active.is_(True))
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail="An active license already exists for this user and workspace")

    try:
        allowed_access, feature_keys = _resolve_allowed_access(payload.allowed_access, payload.allowed_features)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    normalized_status = _normalize_status(payload.status, default="active")
    owner_role = _normalize_owner_role(payload.owner_role, default="business_owner")
    workspace_owner_role = "owner" if owner_role == "business_owner" else "admin"
    total_allowed_users = _resolve_total_allowed_users(
        max_collaborators=payload.max_collaborators,
        max_additional_users=payload.max_additional_users,
        owner_included=bool(payload.owner_included),
        fallback_total=1,
    )

    issued_at = datetime.now(timezone.utc)
    start_date = payload.start_date or issued_at
    is_active = normalized_status == "active" and _as_utc(payload.expires_at) > issued_at
    if normalized_status != "active":
        is_active = False
    if normalized_status == "active" and not is_active:
        normalized_status = "expired"

    row = License(
        license_key=f"EDOX-{secrets.token_hex(6).upper()}",
        license_name=(payload.license_name or "").strip() or None,
        plan_name=(payload.plan_name or "").strip() or None,
        plan_type=(payload.plan_type or "").strip() or None,
        user_id=user.id,
        workspace_id=workspace.id,
        owner_role=owner_role,
        status=normalized_status,
        max_collaborators=total_allowed_users,
        allowed_features=list(feature_keys),
        issued_at=issued_at,
        start_date=start_date,
        expires_at=payload.expires_at,
        renewal_date=payload.renewal_date,
        created_by=admin.email,
        permission_version=1,
        initial_password_changed=False,
        notes=payload.notes,
        is_active=is_active,
    )
    db.add(row)
    db.flush()
    workspace.is_active = _workspace_should_be_active(row)
    db.add(workspace)

    existing_link = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == workspace.id)
        .filter(WorkspaceUserLink.user_id == user.id)
        .first()
    )
    if existing_link:
        existing_link.role = workspace_owner_role
        db.add(existing_link)
    else:
        db.add(WorkspaceUserLink(workspace_id=workspace.id, user_id=user.id, role=workspace_owner_role))
    _sync_workspace_access(db, user.id, workspace.id, _workspace_user_access_active(row, user.is_active))

    _set_user_features(db, user.id, feature_keys)
    _set_license_allowed_access(db, row.id, allowed_access)
    effective_access = calculate_effective_access(allowed_access, allowed_access)
    _set_user_access_state(db, user.id, allowed_access, effective_access)
    sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))
    db.add(LicenseActivityLog(license_id=row.id, action="created", message="License created", actor=admin.email))
    db.commit()
    db.refresh(row)
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if payload.send_notification_email:
        email_result = _queue_license_notification(
            background_tasks,
            db=db,
            row=row,
            event_type="created",
        )

    license_payload = _license_out(db, row).model_dump()
    response_payload = {
        **license_payload,
        "license": license_payload,
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }
    return response_payload


@router.get("/{license_id}")
def get_license(license_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    return _license_out(db, row).model_dump()


@router.post("/{license_id}/send-notification")
def send_license_notification(
    license_id: int,
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    result = _send_license_notification(db, row)
    return {
        "license_id": int(row.id),
        "email_sent": bool(result.sent),
        "email_status": result.status,
        "email_warning": None if result.sent else result.detail,
    }


@router.get("/{license_id}/users")
def list_license_users(license_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    active_user_count = _active_user_count_for_license(db, row)
    summary = _license_limit_summary(row.max_collaborators, active_user_count, owner_included=True)
    return {
        "license_id": row.id,
        "max_users": row.max_collaborators,
        "owner_included": bool(summary["owner_included"]),
        "max_additional_users": int(summary["max_additional_users"]),
        "total_allowed_users": int(summary["total_allowed_users"]),
        "active_user_count": active_user_count,
        "current_active_users": active_user_count,
        "available_slots": int(summary["available_slots"]),
        "users": _license_user_rows(db, row),
    }


@router.post("/{license_id}/users", status_code=status.HTTP_201_CREATED)
def add_license_user(
    license_id: int,
    payload: dict,
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    _sync_runtime_status(row)
    if row.status != "active" or not row.is_active:
        raise HTTPException(status_code=400, detail="Cannot add users to a non-active license")
    user_id = payload.get("user_id") or payload.get("userId")
    if not user_id:
        raise HTTPException(status_code=400, detail="user_id is required")
    user = db.query(GlobalUser).filter(GlobalUser.id == int(user_id)).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    _assert_user_features_allowed(db, user.id, row)
    existing = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == row.workspace_id)
        .filter(WorkspaceUserLink.user_id == user.id)
        .first()
    )
    if not existing and user.is_active and _active_user_count_for_license(db, row) >= row.max_collaborators:
        raise HTTPException(status_code=409, detail=LICENSE_LIMIT_REACHED_MESSAGE)
    role = _normalize_workspace_role(str(payload.get("role") or "viewer"))
    if existing:
        existing.role = role
        db.add(existing)
    else:
        db.add(WorkspaceUserLink(workspace_id=row.workspace_id, user_id=user.id, role=role))
    user_features = _get_user_feature_keys(db, user.id)
    user_allowed_access = _get_user_allowed_access(db, user.id, fallback_features=user_features)
    license_allowed_access = _get_license_allowed_access(db, row)
    if not (user_allowed_access.get("modules") or []) and not (user_allowed_access.get("entities") or {}):
        user_allowed_access = license_allowed_access
        _set_user_features(db, user.id, list(license_allowed_access.get("modules") or []))
    effective_access = calculate_effective_access(user_allowed_access, license_allowed_access)
    _set_user_access_state(db, user.id, user_allowed_access, effective_access)
    sync_user_platform_permissions(db, user.id, list(effective_access.get("modules") or []))
    _sync_workspace_access(db, user.id, row.workspace_id, _workspace_user_access_active(row, user.is_active))
    db.commit()
    return {"message": "User added to license successfully"}


@router.delete("/{license_id}/users/{user_id}")
def remove_license_user(
    license_id: int,
    user_id: int,
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    link = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == row.workspace_id)
        .filter(WorkspaceUserLink.user_id == user_id)
        .first()
    )
    if not link:
        raise HTTPException(status_code=404, detail="License user link not found")
    db.delete(link)
    _deactivate_workspace_access(db, user_id, row.workspace_id)
    user_features = _get_user_feature_keys(db, user_id)
    user_allowed_access = _get_user_allowed_access(db, user_id, fallback_features=user_features)
    target_license = _primary_license_for_user(db, user_id)
    if target_license:
        effective_access = _get_license_allowed_access(db, target_license)
    else:
        effective_access = {"modules": [], "entities": {}}
    _set_user_access_state(db, user_id, user_allowed_access, effective_access)
    sync_user_platform_permissions(db, user_id, list(effective_access.get("modules") or []))
    db.commit()
    return {"message": "User removed from license successfully"}


@router.post("/{license_id}/sync-access")
def sync_license_access(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    report = _sync_license_access(db, row)
    _recalculate_workspace_effective_access(db, row)
    db.add(LicenseActivityLog(license_id=row.id, action="synced", message="Normal Edox access mapping synced", actor=admin.email))
    db.commit()
    return {"message": "License access mapping synced", "report": report}


@router.patch("/{license_id}")
def update_license(
    license_id: int,
    payload: LicenseUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")

    data = payload.model_dump(exclude_unset=True)
    send_notification_email = bool(data.pop("send_notification_email", False))
    permission_shape_changed = False
    notification_change_keys: set[str] = set()
    notification_changes: list[str] = []

    def _mark_notification_change(key: str, label: str) -> None:
        notification_change_keys.add(key)
        if label not in notification_changes:
            notification_changes.append(label)

    if "user_id" in data and data["user_id"] is not None:
        user = db.query(GlobalUser).filter(GlobalUser.id == data["user_id"]).first()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        row.user_id = user.id
        _mark_notification_change("user_id", "Business owner assignment has been updated.")

    if "workspace_id" in data and data["workspace_id"] is not None:
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == data["workspace_id"]).first()
        if not workspace:
            raise HTTPException(status_code=404, detail="Workspace not found")
        _deactivate_workspace_access(db, row.user_id, row.workspace_id)
        row.workspace_id = workspace.id
        _mark_notification_change("workspace_id", "Workspace assignment has been updated.")

    if "status" in data and data["status"] is not None:
        row.status = _normalize_status(data["status"], default=row.status)
        _sync_runtime_status(row)
        permission_shape_changed = True
        _mark_notification_change("status", f"License status changed to {str(row.status or '').strip().title() or 'Updated'}.")

    owner_included = bool(data.get("owner_included", True))
    if (
        ("max_collaborators" in data and data["max_collaborators"] is not None)
        or ("max_additional_users" in data and data["max_additional_users"] is not None)
    ):
        new_total_allowed = _resolve_total_allowed_users(
            max_collaborators=data.get("max_collaborators"),
            max_additional_users=data.get("max_additional_users"),
            owner_included=owner_included,
            fallback_total=row.max_collaborators,
        )
        active_users = _active_user_count_for_license(db, row)
        if new_total_allowed < active_users:
            raise HTTPException(status_code=409, detail="License user limit is below current active users")
        row.max_collaborators = new_total_allowed
        permission_shape_changed = True
        _mark_notification_change("max_collaborators", "User allocation limits have been updated.")

    allowed_access_provided = "allowed_access" in data
    allowed_features_provided = "allowed_features" in data
    access_value = data.pop("allowed_access", None) if allowed_access_provided else None
    features_value = data.pop("allowed_features", None) if allowed_features_provided else None
    if allowed_access_provided or allowed_features_provided:
        try:
            allowed_access, feature_keys = _resolve_allowed_access(
                access_value if allowed_access_provided else None,
                features_value if allowed_features_provided else row.allowed_features,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        row.allowed_features = list(feature_keys)
        _set_license_allowed_access(db, row.id, allowed_access)
        permission_shape_changed = True
        _mark_notification_change("allowed_access", "Allowed modules/entities have been updated.")

    if "expires_at" in data and data["expires_at"] is not None:
        row.expires_at = data["expires_at"]
        _sync_runtime_status(row)
        permission_shape_changed = True
        _mark_notification_change("expires_at", "License expiry date has been updated.")

    if "start_date" in data and data["start_date"] is not None:
        row.start_date = data["start_date"]
        _mark_notification_change("start_date", "License start date has been updated.")

    if "renewal_date" in data:
        row.renewal_date = data["renewal_date"]
        _mark_notification_change("renewal_date", "License renewal date has been updated.")

    if "license_name" in data:
        row.license_name = (data["license_name"] or "").strip() or None
        _mark_notification_change("license_name", "License name has been updated.")

    if "plan_name" in data:
        row.plan_name = (data["plan_name"] or "").strip() or None
        _mark_notification_change("plan_name", "Plan name has been updated.")

    if "plan_type" in data:
        row.plan_type = (data["plan_type"] or "").strip() or None
        _mark_notification_change("plan_type", "Plan type has been updated.")

    if "owner_role" in data and data["owner_role"] is not None:
        row.owner_role = _normalize_owner_role(data["owner_role"], default=row.owner_role or "business_owner")
        permission_shape_changed = True
        _mark_notification_change("owner_role", "Owner role has been updated.")
        owner_link = (
            db.query(WorkspaceUserLink)
            .filter(WorkspaceUserLink.workspace_id == row.workspace_id)
            .filter(WorkspaceUserLink.user_id == row.user_id)
            .first()
        )
        if owner_link:
            owner_link.role = "owner" if row.owner_role == "business_owner" else "admin"
            db.add(owner_link)

    if "notes" in data:
        row.notes = data["notes"]

    if "initial_password_changed" in data and data["initial_password_changed"] is not None:
        row.initial_password_changed = data["initial_password_changed"]

    row.updated_by = admin.email
    if permission_shape_changed:
        _bump_permission_version(row)
    _sync_license_access(db, row)
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="updated", message="License updated", actor=admin.email))
    _recalculate_workspace_effective_access(db, row)
    db.commit()
    db.refresh(row)
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if send_notification_email:
        email_result = _queue_license_notification(
            background_tasks,
            db=db,
            row=row,
            event_type=_resolve_license_notification_event(
                row,
                change_keys=notification_change_keys,
            ),
            change_summary=notification_changes,
        )
    license_payload = _license_out(db, row).model_dump()
    response_payload = {
        **license_payload,
        "license": license_payload,
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }
    return response_payload


@router.delete("/{license_id}")
def delete_license(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    row.is_active = False
    row.status = "revoked"
    row.updated_by = admin.email
    _bump_permission_version(row)
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if workspace:
        workspace.is_active = False
        db.add(workspace)
    db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.workspace_id == row.workspace_id).update(
        {WorkspaceUserAccess.is_active: False}, synchronize_session=False
    )
    for link in db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == row.workspace_id).all():
        user_features = _get_user_feature_keys(db, link.user_id)
        user_allowed_access = _get_user_allowed_access(db, link.user_id, fallback_features=user_features)
        _set_user_access_state(db, link.user_id, user_allowed_access, {"modules": [], "entities": {}})
        sync_user_platform_permissions(db, link.user_id, [])
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="deleted", message="License soft deleted", actor=admin.email))
    db.commit()
    return {"message": "License deleted successfully"}


@router.patch("/{license_id}/revoke")
def revoke_license(
    license_id: int,
    background_tasks: BackgroundTasks,
    send_notification_email: bool = Query(default=False),
    db: Session = Depends(get_db),
    admin: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    row.status = "revoked"
    row.is_active = False
    row.updated_by = admin.email
    _bump_permission_version(row)
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if workspace:
        workspace.is_active = False
        db.add(workspace)
    db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.workspace_id == row.workspace_id).update(
        {WorkspaceUserAccess.is_active: False}, synchronize_session=False
    )
    for link in db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == row.workspace_id).all():
        user_features = _get_user_feature_keys(db, link.user_id)
        user_allowed_access = _get_user_allowed_access(db, link.user_id, fallback_features=user_features)
        _set_user_access_state(db, link.user_id, user_allowed_access, {"modules": [], "entities": {}})
        sync_user_platform_permissions(db, link.user_id, [])
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="revoked", message="License revoked", actor=admin.email))
    db.commit()
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if send_notification_email:
        email_result = _queue_license_notification(
            background_tasks,
            db=db,
            row=row,
            event_type="revoked",
            change_summary=["License status has been changed to Revoked."],
        )
    return {
        "message": "License revoked successfully",
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.patch("/{license_id}/activate")
def activate_license(
    license_id: int,
    background_tasks: BackgroundTasks,
    send_notification_email: bool = Query(default=False),
    db: Session = Depends(get_db),
    admin: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    if _as_utc(row.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Cannot activate an expired license")
    row.status = "active"
    row.is_active = True
    row.updated_by = admin.email
    _bump_permission_version(row)
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if workspace:
        workspace.is_active = True
        db.add(workspace)
    _sync_license_access(db, row)
    _recalculate_workspace_effective_access(db, row)
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="activated", message="License activated", actor=admin.email))
    db.commit()
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if send_notification_email:
        email_result = _queue_license_notification(
            background_tasks,
            db=db,
            row=row,
            event_type="status_changed",
            change_summary=["License status has been changed to Active."],
        )
    return {
        "message": "License activated successfully",
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.patch("/{license_id}/renew")
def renew_license(
    license_id: int,
    payload: LicenseRenew,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")

    row.expires_at = payload.expires_at
    row.renewal_date = payload.renewal_date or datetime.now(timezone.utc)
    if payload.notes is not None:
        row.notes = payload.notes
    if payload.activate:
        row.status = "active"
        row.is_active = True
    _sync_runtime_status(row)
    _bump_permission_version(row)
    row.updated_by = admin.email

    _sync_license_access(db, row)
    _recalculate_workspace_effective_access(db, row)
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="renewed", message="License renewed", actor=admin.email))
    db.commit()
    db.refresh(row)
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if payload.send_notification_email:
        email_result = _queue_license_notification(
            background_tasks,
            db=db,
            row=row,
            event_type="renewed",
            change_summary=["License has been renewed with updated validity dates."],
        )
    license_payload = _license_out(db, row).model_dump()
    return {
        **license_payload,
        "license": license_payload,
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.post("/{license_id}/recalculate-usage")
def recalculate_license_usage(
    license_id: int,
    db: Session = Depends(get_db),
    admin: AdminIdentity = Depends(require_admin),
):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    active_user_count = _active_user_count_for_license(db, row)
    summary = _license_limit_summary(row.max_collaborators, active_user_count, owner_included=True)
    db.add(LicenseActivityLog(license_id=row.id, action="usage_recalculated", message="License usage recalculated", actor=admin.email))
    db.commit()
    return {
        "license_id": row.id,
        "owner_included": bool(summary["owner_included"]),
        "max_additional_users": int(summary["max_additional_users"]),
        "total_allowed_users": int(summary["total_allowed_users"]),
        "current_active_users": int(summary["current_active_users"]),
        "available_slots": int(summary["available_slots"]),
    }
