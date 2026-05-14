from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.database import get_db
from app.models.master_admin import License, WorkspaceUserLink
from app.models.tenancy import WorkspaceLicense
from app.models.user import GlobalUser
from app.schemas.domain import WorkspaceCreate, WorkspaceUpdate, WorkspaceUserAssign

router = APIRouter(prefix="/master-admin/workspaces", tags=["Master Admin Workspaces"])


@router.get("")
def list_workspaces(q: str | None = None, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    rows = db.query(WorkspaceLicense).order_by(WorkspaceLicense.id.desc()).all()
    if q:
        qq = q.lower()
        rows = [r for r in rows if qq in r.license_name.lower()]
    output = []
    for w in rows:
        members = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == w.id).count()
        output.append(
            {
                "id": w.id,
                "workspace_name": w.license_name,
                "owner_username": w.owner_username,
                "is_active": w.is_active,
                "member_count": members,
            }
        )
    return output


@router.post("")
def create_workspace(payload: WorkspaceCreate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    existing = db.query(WorkspaceLicense).filter(func.lower(WorkspaceLicense.license_name) == payload.workspace_name.lower()).first()
    if existing:
        raise HTTPException(status_code=400, detail="Workspace already exists")
    owner_username = None
    if payload.owner_user_id:
        owner = db.query(GlobalUser).filter(GlobalUser.id == payload.owner_user_id).first()
        if not owner:
            raise HTTPException(status_code=404, detail="Owner user not found")
        owner_username = owner.username
    row = WorkspaceLicense(license_name=payload.workspace_name, owner_username=owner_username, is_active=payload.is_active)
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id}


@router.get("/{workspace_id}")
def get_workspace(workspace_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workspace not found")
    links = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == workspace_id).all()
    licenses = db.query(License).filter(License.workspace_id == workspace_id).all()
    return {
        "id": row.id,
        "workspace_name": row.license_name,
        "owner_username": row.owner_username,
        "is_active": row.is_active,
        "users": [{"user_id": l.user_id, "role": l.role} for l in links],
        "licenses": [{"id": lic.id, "status": lic.status, "max_collaborators": lic.max_collaborators} for lic in licenses],
    }


@router.patch("/{workspace_id}")
def update_workspace(workspace_id: int, payload: WorkspaceUpdate, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workspace not found")
    data = payload.model_dump(exclude_unset=True)
    if "workspace_name" in data:
        row.license_name = data["workspace_name"]
    if "is_active" in data:
        row.is_active = data["is_active"]
    if data.get("owner_user_id"):
        owner = db.query(GlobalUser).filter(GlobalUser.id == data["owner_user_id"]).first()
        if not owner:
            raise HTTPException(status_code=404, detail="Owner user not found")
        row.owner_username = owner.username
    db.add(row)
    db.commit()
    return {"message": "Workspace updated"}


@router.delete("/{workspace_id}")
def delete_workspace(workspace_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workspace not found")
    row.is_active = False
    db.add(row)
    db.commit()
    return {"message": "Workspace disabled"}


@router.post("/{workspace_id}/users")
def add_workspace_user(workspace_id: int, payload: WorkspaceUserAssign, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Workspace not found")
    user = db.query(GlobalUser).filter(GlobalUser.id == payload.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    license_row = db.query(License).filter(License.workspace_id == workspace_id).filter(License.is_active.is_(True)).order_by(License.id.desc()).first()
    if license_row:
        current_members = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == workspace_id).count()
        if current_members >= license_row.max_collaborators:
            raise HTTPException(status_code=400, detail="Workspace collaborator limit reached")

    existing = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == workspace_id).filter(WorkspaceUserLink.user_id == payload.user_id).first()
    if existing:
        existing.role = payload.role
        db.add(existing)
    else:
        db.add(WorkspaceUserLink(workspace_id=workspace_id, user_id=payload.user_id, role=payload.role))
    db.commit()
    return {"message": "User assigned to workspace"}


@router.delete("/{workspace_id}/users/{user_id}")
def remove_workspace_user(workspace_id: int, user_id: int, db: Session = Depends(get_db), _: AdminIdentity = Depends(require_admin)):
    link = db.query(WorkspaceUserLink).filter(WorkspaceUserLink.workspace_id == workspace_id).filter(WorkspaceUserLink.user_id == user_id).first()
    if not link:
        raise HTTPException(status_code=404, detail="Workspace user link not found")
    db.delete(link)
    db.commit()
    return {"message": "User removed from workspace"}
