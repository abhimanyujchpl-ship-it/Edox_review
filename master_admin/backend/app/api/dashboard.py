from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.models.master_admin import License, LicenseActivityLog, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense
from app.models.user import GlobalUser

router = APIRouter(prefix="/master-admin/dashboard", tags=["Master Admin Dashboard"])


@router.get("/stats")
def dashboard_stats(db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    now = datetime.now(timezone.utc)
    total_licenses = db.query(func.count(License.id)).scalar() or 0
    active_licenses = db.query(func.count(License.id)).filter(License.is_active.is_(True)).filter(func.lower(License.status) == "active").filter(License.expires_at > now).scalar() or 0
    revoked_licenses = db.query(func.count(License.id)).filter(func.lower(License.status).in_(["revoked", "expired", "inactive"])).scalar() or 0
    total_workspaces = db.query(func.count(WorkspaceLicense.id)).scalar() or 0
    total_users = db.query(func.count(GlobalUser.id)).scalar() or 0
    recent_activity = (
        db.query(LicenseActivityLog)
        .order_by(LicenseActivityLog.id.desc())
        .limit(10)
        .all()
    )

    expired_licenses = db.query(func.count(License.id)).filter(License.expires_at <= now).scalar() or 0
    expiring_soon = (
        db.query(func.count(License.id))
        .filter(License.expires_at > now)
        .filter(License.expires_at <= now + timedelta(days=14))
        .scalar()
        or 0
    )

    activity = [
        {
            "licenseId": a.license_id,
            "action": a.action,
            "message": a.message,
            "actor": a.actor,
            "createdAt": a.created_at,
        }
        for a in recent_activity
    ]

    return {
        "success": True,
        "data": {
            "totalLicenses": total_licenses,
            "activeLicenses": active_licenses,
            "revokedLicenses": revoked_licenses,
            "expiredLicenses": expired_licenses,
            "expiringSoon": expiring_soon,
            "totalUsers": total_users,
            "totalWorkspaces": total_workspaces,
            "workspaceMemberships": db.query(func.count(WorkspaceUserLink.id)).scalar() or 0,
            "recentActivity": activity,
        },
    }
