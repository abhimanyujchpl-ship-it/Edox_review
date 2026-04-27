from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import require_roles
from app.models.workspace import Workspace
from app.schemas.workspace import WorkspaceCreate, WorkspaceUpdate, WorkspaceOut
from typing import List

router = APIRouter(prefix="/api/workspaces", tags=["Workspaces"])


@router.get("", response_model=List[WorkspaceOut])
def list_workspaces(
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer"))
):
    items = db.query(Workspace).order_by(Workspace.id).all()
    return [WorkspaceOut.model_validate(w) for w in items]


@router.post("", response_model=WorkspaceOut)
def create_workspace(
    req: WorkspaceCreate,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    exists = db.query(Workspace).filter(Workspace.name == req.name).first()
    if exists:
        raise HTTPException(status_code=400, detail="Workspace name already exists")
    ws = Workspace(**req.model_dump())
    db.add(ws)
    db.commit()
    db.refresh(ws)
    return WorkspaceOut.model_validate(ws)


@router.get("/{workspace_id}", response_model=WorkspaceOut)
def get_workspace(
    workspace_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer"))
):
    ws = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not ws:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return WorkspaceOut.model_validate(ws)


@router.put("/{workspace_id}", response_model=WorkspaceOut)
def update_workspace(
    workspace_id: int,
    req: WorkspaceUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    ws = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not ws:
        raise HTTPException(status_code=404, detail="Workspace not found")
    if req.name and req.name != ws.name:
        exists = db.query(Workspace).filter(Workspace.name == req.name).first()
        if exists:
            raise HTTPException(status_code=400, detail="Workspace name already exists")
    for field, value in req.model_dump(exclude_unset=True).items():
        setattr(ws, field, value)
    db.commit()
    db.refresh(ws)
    return WorkspaceOut.model_validate(ws)


@router.delete("/{workspace_id}")
def delete_workspace(
    workspace_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin"))
):
    ws = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not ws:
        raise HTTPException(status_code=404, detail="Workspace not found")

    from app.models.company import Company
    linked = db.query(Company).filter(Company.workspace_id == workspace_id).count()
    if linked > 0:
        raise HTTPException(status_code=400, detail="Cannot delete workspace with entities")

    db.delete(ws)
    db.commit()
    return {"detail": "Workspace deleted"}

