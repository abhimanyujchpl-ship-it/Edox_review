from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.core.features import calculate_effective_access, safe_normalize_feature_keys
from app.core.platform_permissions import sync_user_platform_permissions
from app.models.master_admin import License, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser
from app.schemas.domain import WorkspaceCreate, WorkspaceUpdate, WorkspaceUserAssign

router = APIRouter(prefix="/master-admin/workspaces", tags=["Master Admin Workspaces"])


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


def _recalculate_user_platform_access(db: Session, user_id: int) -> None:
    from app.api.users import (
        _get_license_allowed_access,
        _get_user_allowed_access,
        _get_user_direct_features,
        _is_empty_access,
        _primary_license_for_user,
        _set_user_access_state,
    )

    user_features = _get_user_direct_features(db, user_id)
    user_allowed_access = _get_user_allowed_access(db, user_id, fallback_features=user_features)
    target_license = _primary_license_for_user(db, user_id)
    if target_license:
        license_allowed_access = _get_license_allowed_access(db, target_license)
        if _is_empty_access(user_allowed_access):
            user_allowed_access = license_allowed_access
        effective_access = calculate_effective_access(user_allowed_access, license_allowed_access)
    else:
        effective_access = {"modules": [], "entities": {}}

    _set_user_access_state(db, user_id, user_allowed_access, effective_access)
    sync_user_platform_permissions(db, user_id, list(effective_access.get("modules") or []))


@router.get("")
def list_workspaces(
    q: str | None = Query(default=None),
    status_value: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _: AdminIdentity = Depends(require_admin),
):
    query = db.query(WorkspaceLicense)
    if status_value:
        normalized = status_value.strip().lower()
        if normalized in {"active", "enabled"}:
            query = query.filter(WorkspaceLicense.is_active.is_(True))
        elif normalized in {"inactive", "disabled"}:
            query = query.filter(WorkspaceLicense.is_active.is_(False))
        else:
            raise HTTPException(status_code=400, detail="Invalid workspace status filter")

    if q:
        pattern = f"%{q.strip().lower()}%"
        query = query.filter(
            or_(
                func.lower(WorkspaceLicense.license_name).like(pattern),
                func.lower(func.coalesce(WorkspaceLicense.owner_username, "")).like(pattern),
            )
        )

    total = query.count()
    rows = (
        query.order_by(WorkspaceLicense.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    if not rows:
        return {"items": [], "total": total, "page": page, "page_size": page_size}

    workspace_ids = [int(row.id) for row in rows]

    member_count_rows = (
        db.query(WorkspaceUserAccess.workspace_id, func.count(GlobalUser.id))
        .join(GlobalUser, GlobalUser.id == WorkspaceUserAccess.user_id)
        .filter(WorkspaceUserAccess.workspace_id.in_(workspace_ids))
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .filter(GlobalUser.is_active.is_(True))
        .group_by(WorkspaceUserAccess.workspace_id)
        .all()
    )
    member_count_by_workspace = {
        int(workspace_id): int(count)
        for workspace_id, count in member_count_rows
    }

    latest_license_subquery = (
        db.query(
            License.workspace_id.label("workspace_id"),
            func.max(License.id).label("max_license_id"),
        )
        .filter(License.workspace_id.in_(workspace_ids))
        .group_by(License.workspace_id)
        .subquery()
    )
    latest_license_rows = (
        db.query(License)
        .join(latest_license_subquery, License.id == latest_license_subquery.c.max_license_id)
        .all()
    )
    latest_license_by_workspace = {
        int(row.workspace_id): row for row in latest_license_rows
    }

    output: list[dict] = []
    for row in rows:
        linked = latest_license_by_workspace.get(int(row.id))
        output.append(
            {
                "id": row.id,
                "workspace_name": row.license_name,
                "owner_username": row.owner_username,
                "is_active": row.is_active,
                "member_count": int(member_count_by_workspace.get(int(row.id), 0)),
                "linked_license_id": linked.id if linked else None,
                "linked_license_key": linked.license_key if linked else None,
                "linked_license_status": linked.status if linked else None,
                "collaborator_limit": linked.max_collaborators if linked else None,
                "created_at": row.created_at,
                "updated_at": row.updated_at,
            }
        )
    return {"items": output, "total": total, "page": page, "page_size": page_size}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_workspace(payload: WorkspaceCreate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    normalized_name = payload.workspace_name.strip()
    existing = db.query(WorkspaceLicense).filter(func.lower(WorkspaceLicense.license_name) == normalized_name.lower()).first()
    if existing:
        raise HTTPException(status_code=409, detail="Workspace already exists")

    owner_username = None
    if payload.owner_user_id:
        owner = db.query(GlobalUser).filter(GlobalUser.id == payload.owner_user_id).first()
        if not owner:
            raise HTTPException(status_code=404, detail="Owner user not found")
        owner_username = owner.username

    row = WorkspaceLicense(license_name=normalized_name, owner_username=owner_username, is_active=payload.is_active)
    db.add(row)
    db.flush()
    if payload.linked_license_id:
        license_row = db.query(License).filter(License.id == payload.linked_license_id).first()
        if not license_row:
            raise HTTPException(status_code=404, detail="License not found")
        license_row.workspace_id = row.id
        db.add(license_row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "workspace_name": row.license_name}


@router.get("/{workspace_id}")
def get_workspace(workspace_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workspace not found")

    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == workspace_id).all()
    users = []
    for link in links:
        user = db.query(GlobalUser).filter(GlobalUser.id == link.user_id).first()
        if user:
            users.append(
                {
                    "user_id": user.id,
                    "username": user.username,
                    "full_name": user.full_name,
                    "email": user.email,
                    "is_active": user.is_active,
                    "role": link.role,
                }
            )

    licenses = db.query(License).filter(License.workspace_id == workspace_id).order_by(License.id.desc()).all()
    license_rows = [
        {
            "id": lic.id,
            "license_key": lic.license_key,
            "status": lic.status,
            "is_active": lic.is_active,
            "max_collaborators": lic.max_collaborators,
            "expires_at": lic.expires_at,
            "allowed_features": safe_normalize_feature_keys(lic.allowed_features),
        }
        for lic in licenses
    ]

    linked_license = license_rows[0] if license_rows else None
    return {
        "id": row.id,
        "workspace_name": row.license_name,
        "owner_username": row.owner_username,
        "is_active": row.is_active,
        "users": users,
        "licenses": license_rows,
        "linked_license": linked_license,
        "collaborator_limit": linked_license["max_collaborators"] if linked_license else None,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


@router.patch("/{workspace_id}")
def update_workspace(workspace_id: int, payload: WorkspaceUpdate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workspace not found")

    data = payload.model_dump(exclude_unset=True)
    if "workspace_name" in data and data["workspace_name"] is not None:
        normalized_name = data["workspace_name"].strip()
        duplicate = (
            db.query(WorkspaceLicense)
            .filter(func.lower(WorkspaceLicense.license_name) == normalized_name.lower())
            .filter(WorkspaceLicense.id != workspace_id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=409, detail="Workspace name already exists")
        row.license_name = normalized_name

    if "is_active" in data and data["is_active"] is not None:
        row.is_active = data["is_active"]
        if not row.is_active:
            db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.workspace_id == row.id).update(
                {WorkspaceUserAccess.is_active: False}, synchronize_session=False
            )

    if "owner_user_id" in data and data["owner_user_id"] is not None:
        owner = db.query(GlobalUser).filter(GlobalUser.id == data["owner_user_id"]).first()
        if not owner:
            raise HTTPException(status_code=404, detail="Owner user not found")
        row.owner_username = owner.username

    if "linked_license_id" in data and data["linked_license_id"] is not None:
        license_row = db.query(License).filter(License.id == data["linked_license_id"]).first()
        if not license_row:
            raise HTTPException(status_code=404, detail="License not found")
        license_row.workspace_id = row.id
        db.add(license_row)

    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "workspace_name": row.license_name, "is_active": row.is_active}


@router.delete("/{workspace_id}")
def delete_workspace(workspace_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workspace not found")
    row.is_active = False
    db.query(WorkspaceUserAccess).filter(WorkspaceUserAccess.workspace_id == workspace_id).update(
        {WorkspaceUserAccess.is_active: False}, synchronize_session=False
    )
    db.add(row)
    db.commit()
    return {"message": "Workspace disabled successfully"}


@router.post("/{workspace_id}/users")
def add_workspace_user(workspace_id: int, payload: WorkspaceUserAssign, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Workspace not found")

    user = db.query(GlobalUser).filter(GlobalUser.id == payload.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    latest_active_license = (
        db.query(License)
        .filter(License.workspace_id == workspace_id)
        .filter(License.is_active.is_(True))
        .filter(License.status == "active")
        .filter(License.expires_at > datetime.now(timezone.utc))
        .order_by(License.id.desc())
        .first()
    )

    existing_link = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == workspace_id)
        .filter(WorkspaceUserLink.user_id == payload.user_id)
        .first()
    )

    if latest_active_license and not existing_link:
        current_members = (
            db.query(func.count(GlobalUser.id))
            .join(WorkspaceUserAccess, WorkspaceUserAccess.user_id == GlobalUser.id)
            .filter(WorkspaceUserAccess.workspace_id == workspace_id)
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .filter(GlobalUser.is_active.is_(True))
            .scalar()
            or 0
        )
        if current_members >= latest_active_license.max_collaborators:
            raise HTTPException(status_code=409, detail="License user limit reached")

    if existing_link:
        existing_link.role = payload.role
        db.add(existing_link)
    else:
        db.add(WorkspaceUserLink(workspace_id=workspace_id, user_id=payload.user_id, role=payload.role))
    _sync_workspace_access(db, payload.user_id, workspace_id, user.is_active and workspace.is_active)
    db.commit()
    return {"message": "User assigned to workspace successfully"}


@router.delete("/{workspace_id}/users/{user_id}")
def remove_workspace_user(workspace_id: int, user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    link = (
        db.query(WorkspaceUserLink)
        .filter(WorkspaceUserLink.workspace_id == workspace_id)
        .filter(WorkspaceUserLink.user_id == user_id)
        .first()
    )
    if not link:
        raise HTTPException(status_code=404, detail="Workspace user link not found")
    db.delete(link)
    _deactivate_workspace_access(db, user_id, workspace_id)
    _recalculate_user_platform_access(db, user_id)
    db.commit()
    return {"message": "User removed from workspace successfully"}
