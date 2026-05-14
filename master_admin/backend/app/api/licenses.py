from datetime import datetime, timezone
import secrets

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import hash_password
from app.models.master_admin import License, LicenseActivityLog, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense
from app.models.user import GlobalUser
from app.schemas.domain import LicenseCreate, LicenseOut, LicenseUpdate

router = APIRouter(prefix="/master-admin/licenses", tags=["Master Admin Licenses"])


def _license_out(db: Session, row: License):
    user = db.query(GlobalUser).filter(GlobalUser.id == row.user_id).first()
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    return LicenseOut(
        id=row.id,
        license_key=row.license_key,
        user_id=row.user_id,
        user_email=user.email if user else "",
        user_name=user.full_name if user else "",
        workspace_id=row.workspace_id,
        workspace_name=workspace.license_name if workspace else "",
        status=row.status,
        max_collaborators=row.max_collaborators,
        allowed_features=row.allowed_features,
        issued_at=row.issued_at,
        expires_at=row.expires_at,
        created_by=row.created_by,
        updated_by=row.updated_by,
        initial_password_changed=row.initial_password_changed,
        notes=row.notes,
        is_active=row.is_active,
    )


@router.get("")
def list_licenses(
    q: str | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    query = db.query(License)
    if status:
        query = query.filter(func.lower(License.status) == status.lower())
    rows = query.order_by(License.id.desc()).all()
    if q:
        qq = q.lower()
        rows = [r for r in rows if qq in r.license_key.lower()]
    return [_license_out(db, r).model_dump() for r in rows]


@router.post("")
def create_license(payload: LicenseCreate, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    settings = get_settings()
    user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == payload.user_email.lower()).first()
    if not user:
        base_username = payload.user_email.strip().lower()
        username = base_username
        suffix = 1
        while db.query(GlobalUser).filter(func.lower(GlobalUser.username) == username.lower()).first():
            suffix += 1
            username = f"{base_username}{suffix}"
        user = GlobalUser(
            username=username,
            full_name=payload.user_name,
            email=payload.user_email.lower(),
            role="USER",
            is_active=True,
            password_hash=hash_password(payload.initial_password),
        )
        db.add(user)
        db.flush()
    else:
        user.full_name = payload.user_name
        user.password_hash = hash_password(payload.initial_password)
        user.is_active = True
        if not (user.role or "").strip():
            user.role = "USER"
        db.add(user)

    workspace = db.query(WorkspaceLicense).filter(func.lower(WorkspaceLicense.license_name) == payload.workspace_name.lower()).first()
    if not workspace:
        workspace = WorkspaceLicense(license_name=payload.workspace_name, owner_username=user.username, is_active=True)
        db.add(workspace)
        db.flush()
    else:
        workspace.owner_username = user.username
        workspace.is_active = True
        db.add(workspace)

    existing = (
        db.query(License)
        .filter(License.user_id == user.id)
        .filter(License.workspace_id == workspace.id)
        .filter(License.is_active.is_(True))
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="An active license already exists for this user/workspace")

    row = License(
        license_key=f"EDOX-{secrets.token_hex(6).upper()}",
        user_id=user.id,
        workspace_id=workspace.id,
        status="active",
        max_collaborators=payload.max_collaborators,
        allowed_features=payload.allowed_features,
        issued_at=datetime.now(timezone.utc),
        expires_at=payload.expires_at,
        created_by=admin.email,
        initial_password_changed=False,
        notes=payload.notes,
        is_active=True,
    )
    db.add(row)
    db.flush()
    existing_link = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == workspace.id)
        .filter(WorkspaceUserLink.user_id == user.id)
        .first()
    )
    if not existing_link:
        db.add(WorkspaceUserLink(workspace_id=workspace.id, user_id=user.id, role="owner"))
    db.add(LicenseActivityLog(license_id=row.id, action="created", message="License created", actor=admin.email))
    db.commit()
    db.refresh(row)
    out = _license_out(db, row).model_dump()
    return {
        "success": True,
        "message": "License created successfully and user can log in to Edox with the configured credentials",
        "data": {
            "license": out,
            "loginIdentifier": user.username,
            "userEmail": user.email,
            "workspaceOwner": user.username,
            "edoxLoginUrl": settings.EDOX_FRONTEND_URL or None,
            "initialPasswordChanged": row.initial_password_changed,
        },
    }


@router.get("/{license_id}")
def get_license(license_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    return _license_out(db, row).model_dump()


@router.patch("/{license_id}")
def update_license(license_id: int, payload: LicenseUpdate, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")

    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(row, key, value)
    row.updated_by = admin.email
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="updated", message="License updated", actor=admin.email))
    db.commit()
    db.refresh(row)
    return _license_out(db, row).model_dump()


@router.delete("/{license_id}")
def delete_license(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    row.is_active = False
    row.status = "revoked"
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="deleted", message="License soft deleted", actor=admin.email))
    db.commit()
    return {"message": "License deleted"}


@router.patch("/{license_id}/revoke")
def revoke_license(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    row.status = "revoked"
    row.is_active = False
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if workspace:
        workspace.is_active = False
        db.add(workspace)
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="revoked", message="License revoked", actor=admin.email))
    db.commit()
    return {"message": "License revoked"}


@router.patch("/{license_id}/activate")
def activate_license(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    row.status = "active"
    row.is_active = True
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
    if workspace:
        workspace.is_active = True
        db.add(workspace)
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="activated", message="License activated", actor=admin.email))
    db.commit()
    return {"message": "License activated"}
