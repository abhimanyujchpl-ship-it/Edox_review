from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.core.user_access import load_user_access_profile

router = APIRouter(prefix="/api/me", tags=["Me"])


@router.get("/effective-access")
def effective_access(
    request: Request,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    access_profile = load_user_access_profile(
        db,
        current_user.id,
        workspace_id_hint=current_user.workspace_id,
        user_email=current_user.email,
    )
    user_allowed_features = list(access_profile.get("allowed_features") or [])
    user_allowed_access = access_profile.get("allowed_access") or {"modules": [], "entities": {}}
    effective_features = list(access_profile.get("effective_features") or [])
    effective_access_payload = access_profile.get("effective_access") or {"modules": [], "entities": {}}
    license_allowed_features = list(access_profile.get("license_allowed_features") or [])
    license_allowed_access = access_profile.get("license_allowed_access") or {"modules": [], "entities": {}}
    assignable_features = list(access_profile.get("assignable_features") or [])
    assignable_access = access_profile.get("assignable_access") or {"modules": [], "entities": {}}
    workspace_role = str(access_profile.get("workspace_role") or "viewer")
    return {
        "user": {
            "id": current_user.id,
            "username": current_user.username,
            "email": current_user.email,
            "full_name": current_user.full_name,
            "role": current_user.role,
        },
        "role": workspace_role,
        "license_id": access_profile.get("license_id"),
        "workspace_id": access_profile.get("workspace_id"),
        "license_allowed_features": license_allowed_features,
        "license_allowed_access": license_allowed_access,
        "assignable_features": assignable_features,
        "assignable_access": assignable_access,
        "user_allowed_features": user_allowed_features,
        "user_allowed_access": user_allowed_access,
        "effective_features": effective_features,
        "effective_access": effective_access_payload,
        "effectiveLicense": {
            "license_id": access_profile.get("license_id"),
            "workspace_id": access_profile.get("workspace_id"),
            "license_status": access_profile.get("license_status"),
            "license_expiry": access_profile.get("license_expiry"),
            "license_owner_id": access_profile.get("license_owner_id"),
            "license_permission_version": access_profile.get("license_permission_version"),
            "license_updated_at": access_profile.get("license_updated_at"),
            "permission_version": access_profile.get("permission_version"),
            "updated_at": access_profile.get("updated_at"),
        },
        "permission_version": access_profile.get("permission_version"),
        "updated_at": access_profile.get("updated_at"),
        "licenseOwnerId": access_profile.get("license_owner_id"),
        "modules": effective_features,
        "groups": list(access_profile.get("assigned_group_ids") or []),
        "entities": list(access_profile.get("assigned_entity_ids") or []),
        "permissions": dict(access_profile.get("assignment_permissions") or {}),
        "isAssignedUser": bool(access_profile.get("is_assigned_user")),
        "assignmentStatus": access_profile.get("assignment_status"),
    }
