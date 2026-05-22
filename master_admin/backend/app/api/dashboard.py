from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.core.features import ENTITY_KEYS_BY_FEATURE, safe_normalize_allowed_access
from app.models.master_admin import License, LicenseActivityLog, LicenseAllowedAccess, UserAllowedAccess, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser

router = APIRouter(prefix="/master-admin/dashboard", tags=["Master Admin Dashboard"])


@router.get("/stats")
def dashboard_stats(db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    now = datetime.now(timezone.utc)

    total_users = db.query(func.count(GlobalUser.id)).scalar() or 0
    active_users = db.query(func.count(GlobalUser.id)).filter(GlobalUser.is_active.is_(True)).scalar() or 0
    inactive_users = db.query(func.count(GlobalUser.id)).filter(GlobalUser.is_active.is_(False)).scalar() or 0
    disabled_users = inactive_users
    total_license_owners = db.query(func.count(func.distinct(License.user_id))).scalar() or 0

    total_licenses = db.query(func.count(License.id)).scalar() or 0
    active_licenses = (
        db.query(func.count(License.id))
        .filter(License.is_active.is_(True))
        .filter(func.lower(License.status) == "active")
        .filter(License.expires_at > now)
        .scalar()
        or 0
    )
    revoked_licenses = (
        db.query(func.count(License.id))
        .filter(func.lower(License.status).in_(["revoked", "disabled"]))
        .scalar()
        or 0
    )
    expired_licenses = db.query(func.count(License.id)).filter(License.expires_at <= now).scalar() or 0
    expiring_soon = (
        db.query(func.count(License.id))
        .filter(License.expires_at > now)
        .filter(License.expires_at <= now + timedelta(days=14))
        .scalar()
        or 0
    )

    total_workspaces = db.query(func.count(WorkspaceLicense.id)).scalar() or 0
    licenses_at_user_limit = 0
    users_nearing_license_limit = 0
    for license_row in db.query(License).all():
        active_count = (
            db.query(func.count(GlobalUser.id))
            .join(WorkspaceUserAccess, WorkspaceUserAccess.user_id == GlobalUser.id)
            .filter(WorkspaceUserAccess.workspace_id == license_row.workspace_id)
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .filter(GlobalUser.is_active.is_(True))
            .scalar()
            or 0
        )
        if active_count >= license_row.max_collaborators:
            licenses_at_user_limit += 1
        elif license_row.max_collaborators > 0 and active_count >= max(1, int(license_row.max_collaborators * 0.8)):
            users_nearing_license_limit += 1

    licenses_with_restricted_entities = 0
    for license_row in db.query(License).all():
        mapped = db.query(LicenseAllowedAccess).filter(LicenseAllowedAccess.license_id == license_row.id).first()
        access = safe_normalize_allowed_access(mapped.allowed_access if mapped else None, fallback_features=license_row.allowed_features)
        entities = access.get("entities") or {}
        restricted = False
        for module_key in access.get("modules") or []:
            allowed_entities = list(entities.get(module_key, []))
            total_entities = len(ENTITY_KEYS_BY_FEATURE.get(module_key, ()))
            if total_entities > 0 and len(allowed_entities) < total_entities:
                restricted = True
                break
        if restricted:
            licenses_with_restricted_entities += 1

    users_with_restricted_entities = 0
    for row in db.query(UserAllowedAccess).all():
        access = safe_normalize_allowed_access(row.allowed_access)
        entities = access.get("entities") or {}
        restricted = False
        for module_key in access.get("modules") or []:
            allowed_entities = list(entities.get(module_key, []))
            total_entities = len(ENTITY_KEYS_BY_FEATURE.get(module_key, ()))
            if total_entities > 0 and len(allowed_entities) < total_entities:
                restricted = True
                break
        if restricted:
            users_with_restricted_entities += 1

    recent_activity_rows = (
        db.query(LicenseActivityLog)
        .order_by(LicenseActivityLog.id.desc())
        .limit(10)
        .all()
    )
    recent_activity = [
        {
            "licenseId": row.license_id,
            "action": row.action,
            "message": row.message,
            "actor": row.actor,
            "createdAt": row.created_at,
        }
        for row in recent_activity_rows
    ]

    return {
        "success": True,
        "data": {
            "totalUsers": total_users,
            "activeUsers": active_users,
            "inactiveUsers": inactive_users,
            "disabledUsers": disabled_users,
            "totalLicenseOwners": total_license_owners,
            "totalLicenses": total_licenses,
            "activeLicenses": active_licenses,
            "revokedLicenses": revoked_licenses,
            "expiredLicenses": expired_licenses,
            "expiringSoonLicenses": expiring_soon,
            "expiringSoon": expiring_soon,
            "totalWorkspaces": total_workspaces,
            "licensesAtUserLimit": licenses_at_user_limit,
            "usersNearingLicenseLimit": users_nearing_license_limit,
            "licensesWithRestrictedEntities": licenses_with_restricted_entities,
            "usersWithRestrictedEntities": users_with_restricted_entities,
            "recentActivity": recent_activity,
        },
    }
