from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.core.features import ENTITY_KEYS_BY_FEATURE, safe_normalize_allowed_access
from app.models.master_admin import License, LicenseActivityLog, LicenseAllowedAccess, UserAllowedAccess
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser

router = APIRouter(prefix="/master-admin/dashboard", tags=["Master Admin Dashboard"])


def _has_restricted_entities(access: dict[str, object]) -> bool:
    entities = access.get("entities") or {}
    for module_key in access.get("modules") or []:
        allowed_entities = list(entities.get(module_key, []))
        total_entities = len(ENTITY_KEYS_BY_FEATURE.get(module_key, ()))
        if total_entities > 0 and len(allowed_entities) < total_entities:
            return True
    return False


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

    license_rows = (
        db.query(License.id, License.workspace_id, License.max_collaborators, License.allowed_features)
        .all()
    )
    workspace_ids = sorted({int(row.workspace_id) for row in license_rows})
    license_ids = sorted({int(row.id) for row in license_rows})

    active_count_by_workspace: dict[int, int] = {}
    if workspace_ids:
        active_count_rows = (
            db.query(WorkspaceUserAccess.workspace_id, func.count(GlobalUser.id))
            .join(GlobalUser, GlobalUser.id == WorkspaceUserAccess.user_id)
            .filter(WorkspaceUserAccess.workspace_id.in_(workspace_ids))
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .filter(GlobalUser.is_active.is_(True))
            .group_by(WorkspaceUserAccess.workspace_id)
            .all()
        )
        active_count_by_workspace = {int(workspace_id): int(count) for workspace_id, count in active_count_rows}

    license_access_by_id: dict[int, object] = {}
    if license_ids:
        license_access_rows = (
            db.query(LicenseAllowedAccess.license_id, LicenseAllowedAccess.allowed_access)
            .filter(LicenseAllowedAccess.license_id.in_(license_ids))
            .all()
        )
        license_access_by_id = {int(license_id): allowed_access for license_id, allowed_access in license_access_rows}

    licenses_with_restricted_entities = 0
    for license_row in license_rows:
        active_count = int(active_count_by_workspace.get(int(license_row.workspace_id), 0))
        collaborator_limit = int(license_row.max_collaborators or 0)
        if active_count >= collaborator_limit:
            licenses_at_user_limit += 1
        elif collaborator_limit > 0 and active_count >= max(1, int(collaborator_limit * 0.8)):
            users_nearing_license_limit += 1

        access = safe_normalize_allowed_access(
            license_access_by_id.get(int(license_row.id)),
            fallback_features=license_row.allowed_features,
        )
        if _has_restricted_entities(access):
            licenses_with_restricted_entities += 1

    user_access_rows = db.query(UserAllowedAccess.allowed_access).all()
    users_with_restricted_entities = sum(
        1 for (allowed_access,) in user_access_rows if _has_restricted_entities(safe_normalize_allowed_access(allowed_access))
    )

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
