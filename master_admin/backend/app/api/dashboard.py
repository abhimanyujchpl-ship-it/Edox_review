from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.models.master_admin import License, LicenseActivityLog
from app.models.tenancy import WorkspaceLicense
from app.models.user import GlobalUser

router = APIRouter(prefix="/master-admin/dashboard", tags=["Master Admin Dashboard"])


@router.get("/stats")
def dashboard_stats(db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    now = datetime.now(timezone.utc)

    total_users = db.query(func.count(GlobalUser.id)).scalar() or 0
    active_users = db.query(func.count(GlobalUser.id)).filter(GlobalUser.is_active.is_(True)).scalar() or 0
    inactive_users = db.query(func.count(GlobalUser.id)).filter(GlobalUser.is_active.is_(False)).scalar() or 0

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
        .filter(func.lower(License.status).in_(["revoked", "inactive"]))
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
            "totalLicenses": total_licenses,
            "activeLicenses": active_licenses,
            "revokedLicenses": revoked_licenses,
            "expiredLicenses": expired_licenses,
            "expiringSoonLicenses": expiring_soon,
            "expiringSoon": expiring_soon,
            "totalWorkspaces": total_workspaces,
            "recentActivity": recent_activity,
        },
    }
