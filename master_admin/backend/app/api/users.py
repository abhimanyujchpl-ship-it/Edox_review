from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.core.features import FEATURE_KEYS, normalize_feature_keys, with_master_admin_defaults
from app.core.security import hash_password
from app.models.master_admin import License, UserAllowedFeature, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense
from app.models.user import GlobalUser
from app.schemas.domain import UserCreate, UserUpdate

router = APIRouter(prefix="/master-admin/users", tags=["Master Admin Users"])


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


def _set_user_features(db: Session, user_id: int, feature_keys: list[str]) -> None:
    db.query(UserAllowedFeature).filter(UserAllowedFeature.user_id == user_id).delete(synchronize_session=False)
    for key in feature_keys:
        db.add(UserAllowedFeature(user_id=user_id, feature_key=key))


def _effective_user_features(db: Session, user_id: int) -> list[str]:
    direct = _get_user_direct_features(db, user_id)
    if direct:
        return direct

    now = datetime.now(timezone.utc)
    fallback_rows = (
        db.query(License)
        .filter(License.user_id == user_id)
        .filter(License.is_active.is_(True))
        .filter(License.expires_at > now)
        .order_by(License.id.desc())
        .all()
    )
    merged: set[str] = set()
    for row in fallback_rows:
        try:
            for key in normalize_feature_keys(row.allowed_features):
                merged.add(key)
        except ValueError:
            continue
    return [key for key in FEATURE_KEYS if key in merged]


def _sync_user_features_to_licenses(db: Session, user_id: int, feature_keys: list[str]) -> None:
    rows = db.query(License).filter(License.user_id == user_id).all()
    for row in rows:
        row.allowed_features = list(feature_keys)
        db.add(row)


def _user_out(db: Session, user: GlobalUser) -> dict:
    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).all()
    licenses = db.query(License).filter(License.user_id == user.id).order_by(License.id.desc()).all()
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": user.is_active,
        "status": "active" if user.is_active else "inactive",
        "allowed_features": _effective_user_features(db, user.id),
        "workspace_links": [{"workspace_id": link.workspace_id, "role": link.role} for link in links],
        "licenses": [
            {
                "id": row.id,
                "license_key": row.license_key,
                "status": row.status,
                "is_active": row.is_active,
                "allowed_features": normalize_feature_keys(row.allowed_features),
                "expires_at": row.expires_at,
            }
            for row in licenses
        ],
    }


@router.get("")
def list_users(
    q: str | None = Query(default=None),
    status_value: str | None = Query(default=None, alias="status"),
    role: str | None = Query(default=None),
    license_id: int | None = Query(default=None),
    workspace_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    query = db.query(GlobalUser)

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
        query = query.join(License, License.user_id == GlobalUser.id).filter(License.id == license_id)

    if workspace_id is not None:
        query = query.join(WorkspaceUserLink, WorkspaceUserLink.user_id == GlobalUser.id).filter(WorkspaceUserLink.workspace_id == workspace_id)

    rows = query.order_by(GlobalUser.id.desc()).all()
    unique_rows: list[GlobalUser] = []
    seen: set[int] = set()
    for row in rows:
        if row.id in seen:
            continue
        seen.add(row.id)
        unique_rows.append(row)

    return [_user_out(db, row) for row in unique_rows]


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

    try:
        feature_keys = normalize_feature_keys(payload.allowed_features)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    feature_keys = with_master_admin_defaults(role, feature_keys)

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

    if payload.workspace_id is not None:
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == payload.workspace_id).first()
        if not workspace:
            raise HTTPException(status_code=404, detail="Workspace not found")
        db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).delete(synchronize_session=False)
        db.add(WorkspaceUserLink(workspace_id=workspace.id, user_id=user.id, role="member"))

    if payload.license_id is not None:
        row = db.query(License).filter(License.id == payload.license_id).first()
        if not row:
            raise HTTPException(status_code=404, detail="License not found")
        row.user_id = user.id
        row.allowed_features = list(feature_keys)
        db.add(row)

    _sync_user_features_to_licenses(db, user.id, feature_keys)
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
    status_provided = "status" in data
    status_value = data.pop("status", None)
    password = data.pop("password", None)
    data.pop("confirm_password", None)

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
        user.is_active = _parse_status_value(status_value, user.is_active)

    if password:
        user.password_hash = hash_password(password)

    if workspace_provided:
        db.query(WorkspaceUserLink).filter(WorkspaceUserLink.user_id == user.id).delete(synchronize_session=False)
        if workspace_id:
            workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
            if not workspace:
                raise HTTPException(status_code=404, detail="Workspace not found")
            db.add(WorkspaceUserLink(workspace_id=workspace.id, user_id=user.id, role="member"))

    if license_provided and license_id:
        row = db.query(License).filter(License.id == license_id).first()
        if not row:
            raise HTTPException(status_code=404, detail="License not found")
        row.user_id = user.id
        db.add(row)

    if allowed_features_provided:
        try:
            feature_keys = normalize_feature_keys(allowed_raw)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        feature_keys = with_master_admin_defaults(user.role, feature_keys)
        _set_user_features(db, user.id, feature_keys)
        _sync_user_features_to_licenses(db, user.id, feature_keys)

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
    db.add(user)
    db.commit()
    return {"message": "User deactivated successfully"}
