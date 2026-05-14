from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import hash_password
from app.models.master_admin import License, WorkspaceUserLink
from app.models.user import GlobalUser
from app.schemas.domain import UserCreate, UserUpdate

router = APIRouter(prefix="/master-admin/users", tags=["Master Admin Users"])


@router.get("")
def list_users(q: str | None = None, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    rows = db.query(GlobalUser).order_by(GlobalUser.id.desc()).all()
    if q:
        qq = q.lower()
        rows = [r for r in rows if qq in r.email.lower() or qq in r.username.lower() or qq in r.full_name.lower()]
    return [
        {
            "id": u.id,
            "username": u.username,
            "email": u.email,
            "full_name": u.full_name,
            "role": u.role,
            "is_active": u.is_active,
        }
        for u in rows
    ]


@router.post("")
def create_user(payload: UserCreate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    settings = get_settings()
    normalized_email = payload.email.strip().lower()
    status_value = (payload.status or "").strip().lower()
    is_active = payload.is_active if payload.status is None else status_value == "active"
    resolved_full_name = (payload.full_name or "").strip()
    if not resolved_full_name:
        raise HTTPException(status_code=400, detail="Name is required")

    base_username = (payload.username or "").strip()
    if not base_username:
        # Prefer email as username for cross-Edox compatibility where login expects username-only.
        base_username = normalized_email

    normalized_username = base_username
    counter = 1
    while db.query(GlobalUser).filter(func.lower(GlobalUser.username) == normalized_username.lower()).first():
        existing_by_email = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == normalized_email).first()
        if existing_by_email:
            break
        counter += 1
        normalized_username = f"{base_username}{counter}"

    exists = db.query(GlobalUser).filter((func.lower(GlobalUser.email) == normalized_email) | (func.lower(GlobalUser.username) == normalized_username.lower())).first()
    if exists:
        return JSONResponse(
            status_code=400,
            content={
                "success": False,
                "message": "A user with this email already exists" if exists.email.lower() == normalized_email else "A user with this username already exists",
            },
        )

    password = payload.password or "ChangeMe@123"
    user = GlobalUser(
        username=normalized_username,
        full_name=resolved_full_name,
        email=normalized_email,
        role=payload.role.upper(),
        is_active=is_active,
        password_hash=hash_password(password),
    )
    db.add(user)
    db.flush()

    if payload.workspace_id:
        link_exists = (
            db.query(WorkspaceUserLink)
            .filter(WorkspaceUserLink.workspace_id == payload.workspace_id)
            .filter(WorkspaceUserLink.user_id == user.id)
            .first()
        )
        if not link_exists:
            db.add(WorkspaceUserLink(workspace_id=payload.workspace_id, user_id=user.id, role="member"))

    if payload.license_id:
        license_row = db.query(License).filter(License.id == payload.license_id).first()
        if license_row:
            license_row.user_id = user.id
            db.add(license_row)

    db.commit()
    db.refresh(user)
    return {
        "success": True,
        "message": "User created successfully and is compatible with Edox login",
        "data": {
            "user": {
                "id": user.id,
                "username": user.username,
                "email": user.email,
                "full_name": user.full_name,
                "role": user.role,
                "is_active": user.is_active,
                "status": "active" if user.is_active else "inactive",
                "loginIdentifier": user.username,
                "workspaceId": payload.workspace_id,
                "licenseId": payload.license_id,
                "edoxLoginUrl": settings.EDOX_FRONTEND_URL or None,
            }
        },
    }


@router.get("/{user_id}")
def get_user(user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user_id).all()
    licenses = db.query(License).filter(License.user_id == user_id).all()
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": user.is_active,
        "workspace_links": [{"workspace_id": l.workspace_id, "role": l.role} for l in links],
        "licenses": [{"id": l.id, "license_key": l.license_key, "status": l.status} for l in licenses],
    }


@router.patch("/{user_id}")
def update_user(user_id: int, payload: UserUpdate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(user, key, value)
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"message": "User updated"}


@router.delete("/{user_id}")
def delete_user(user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.is_active = False
    db.add(user)
    db.commit()
    return {"message": "User deactivated"}
