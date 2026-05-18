from __future__ import annotations

from datetime import datetime, timezone
import secrets

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.core.features import normalize_feature_keys, with_master_admin_defaults
from app.core.security import hash_password
from app.models.master_admin import License, LicenseActivityLog, UserAllowedFeature, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense
from app.models.user import GlobalUser
from app.schemas.domain import LicenseCreate, LicenseOut, LicenseUpdate

router = APIRouter(prefix="/master-admin/licenses", tags=["Master Admin Licenses"])

ALLOWED_LICENSE_STATUSES = {"active", "inactive", "revoked", "expired"}


def _normalize_status(value: str | None, default: str = "active") -> str:
    status_value = (value or default).strip().lower()
    if status_value not in ALLOWED_LICENSE_STATUSES:
        raise HTTPException(status_code=422, detail=f"Invalid status value: {value}")
    return status_value


def _set_user_features(db: Session, user_id: int, feature_keys: list[str]) -> None:
    db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user_id).delete(synchronize_session=False)
    for key in feature_keys:
        db.add(UserAllowedFeature(user_id=user_id, feature_key=key))


def _normalized_license_features(row: License) -> list[str]:
    try:
        return normalize_feature_keys(row.allowed_features)
    except ValueError:
        return []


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
        allowed_features=_normalized_license_features(row),
        issued_at=row.issued_at,
        expires_at=row.expires_at,
        created_by=row.created_by,
        updated_by=row.updated_by,
        initial_password_changed=row.initial_password_changed,
        notes=row.notes,
        is_active=row.is_active,
    )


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
        if not user:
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


@router.get("")
def list_licenses(
    q: str | None = Query(default=None),
    status_value: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    query = db.query(License)
    if status_value:
        query = query.filter(func.lower(License.status) == status_value.strip().lower())
    rows = query.order_by(License.id.desc()).all()

    if q:
        qq = q.strip().lower()
        filtered: list[License] = []
        for row in rows:
            user = db.query(GlobalUser).filter(GlobalUser.id == row.user_id).first()
            workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == row.workspace_id).first()
            if (
                qq in row.license_key.lower()
                or (user and (qq in user.email.lower() or qq in user.full_name.lower() or qq in user.username.lower()))
                or (workspace and qq in workspace.license_name.lower())
            ):
                filtered.append(row)
        rows = filtered

    return [_license_out(db, row).model_dump() for row in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_license(payload: LicenseCreate, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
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
        feature_keys = normalize_feature_keys(payload.allowed_features)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    feature_keys = with_master_admin_defaults(user.role, feature_keys)
    normalized_status = _normalize_status(payload.status, default="active")

    issued_at = datetime.now(timezone.utc)
    is_active = normalized_status == "active" and payload.expires_at > issued_at
    if normalized_status != "active":
        is_active = False

    row = License(
        license_key=f"EDOX-{secrets.token_hex(6).upper()}",
        user_id=user.id,
        workspace_id=workspace.id,
        status=normalized_status,
        max_collaborators=payload.max_collaborators,
        allowed_features=list(feature_keys),
        issued_at=issued_at,
        expires_at=payload.expires_at,
        created_by=admin.email,
        initial_password_changed=False,
        notes=payload.notes,
        is_active=is_active,
    )
    db.add(row)
    db.flush()

    existing_link = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == workspace.id)
        .filter(WorkspaceUserLink.user_id == user.id)
        .first()
    )
    if existing_link:
        existing_link.role = "owner"
        db.add(existing_link)
    else:
        db.add(WorkspaceUserLink(workspace_id=workspace.id, user_id=user.id, role="owner"))

    _set_user_features(db, user.id, feature_keys)
    db.add(LicenseActivityLog(license_id=row.id, action="created", message="License created", actor=admin.email))
    db.commit()
    db.refresh(row)
    return _license_out(db, row).model_dump()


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

    if "user_id" in data and data["user_id"] is not None:
        user = db.query(GlobalUser).filter(GlobalUser.id == data["user_id"]).first()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        row.user_id = user.id

    if "workspace_id" in data and data["workspace_id"] is not None:
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == data["workspace_id"]).first()
        if not workspace:
            raise HTTPException(status_code=404, detail="Workspace not found")
        row.workspace_id = workspace.id

    if "status" in data and data["status"] is not None:
        row.status = _normalize_status(data["status"], default=row.status)
        row.is_active = row.status == "active" and row.expires_at > datetime.now(timezone.utc)

    if "max_collaborators" in data and data["max_collaborators"] is not None:
        row.max_collaborators = data["max_collaborators"]

    if "allowed_features" in data:
        try:
            feature_keys = normalize_feature_keys(data["allowed_features"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        user = db.query(GlobalUser).filter(GlobalUser.id == row.user_id).first()
        feature_keys = with_master_admin_defaults(user.role if user else "USER", feature_keys)
        row.allowed_features = list(feature_keys)
        if user:
            _set_user_features(db, user.id, feature_keys)

    if "expires_at" in data and data["expires_at"] is not None:
        row.expires_at = data["expires_at"]
        if row.status == "active":
            row.is_active = row.expires_at > datetime.now(timezone.utc)

    if "notes" in data:
        row.notes = data["notes"]

    if "initial_password_changed" in data and data["initial_password_changed"] is not None:
        row.initial_password_changed = data["initial_password_changed"]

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
    row.updated_by = admin.email
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="deleted", message="License soft deleted", actor=admin.email))
    db.commit()
    return {"message": "License deleted successfully"}


@router.patch("/{license_id}/revoke")
def revoke_license(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    row.status = "revoked"
    row.is_active = False
    row.updated_by = admin.email
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="revoked", message="License revoked", actor=admin.email))
    db.commit()
    return {"message": "License revoked successfully"}


@router.patch("/{license_id}/activate")
def activate_license(license_id: int, db: Session = Depends(get_db), admin: AdminIdentity = Depends(require_admin)):
    row = db.query(License).filter(License.id == license_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="License not found")
    if row.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Cannot activate an expired license")
    row.status = "active"
    row.is_active = True
    row.updated_by = admin.email
    db.add(row)
    db.add(LicenseActivityLog(license_id=row.id, action="activated", message="License activated", actor=admin.email))
    db.commit()
    return {"message": "License activated successfully"}
