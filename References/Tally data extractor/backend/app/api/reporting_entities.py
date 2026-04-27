from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_roles
from app.models.company import Company
from app.models.workspace import Workspace

router = APIRouter(prefix="/api/reporting-entities", tags=["Reporting Entities"])


def _parse_workspace_header(x_workspace_id: Optional[str]) -> Optional[int]:
    if x_workspace_id is None or str(x_workspace_id).strip() == "":
        return None
    try:
        wid = int(x_workspace_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid X-Workspace-Id header")
    if wid <= 0:
        raise HTTPException(status_code=400, detail="Invalid workspace id")
    return wid


def _resolve_workspace_id(
    db: Session,
    workspace_id: Optional[int],
    x_workspace_id: Optional[str],
    required: bool = False,
) -> Optional[int]:
    wid = workspace_id or _parse_workspace_header(x_workspace_id)

    if wid is None and required:
        ws = db.query(Workspace).order_by(Workspace.id).first()
        if not ws:
            ws = Workspace(name="Default Workspace", is_active=True)
            db.add(ws)
            db.commit()
            db.refresh(ws)
        wid = ws.id

    if wid is not None:
        ws = db.query(Workspace.id).filter(Workspace.id == wid).first()
        if not ws:
            raise HTTPException(status_code=404, detail="Workspace not found")

    return wid


def _entity_name(company: Company) -> str:
    raw = str(getattr(company, "reporting_entity_name", "") or "").strip()
    if raw:
        return raw
    display = str(getattr(company, "display_name", "") or "").strip()
    if display:
        return display
    tally = str(getattr(company, "tally_company_name", "") or "").strip()
    if tally:
        return tally
    return f"Entity-{company.id}"


@router.get("")
def list_reporting_entities(
    workspace_id: Optional[int] = None,
    include_inactive_sources: bool = False,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    wid = _resolve_workspace_id(db, workspace_id, x_workspace_id, required=False)
    q = db.query(Company)
    if wid is not None:
        q = q.filter(Company.workspace_id == wid)
    if not include_inactive_sources:
        q = q.filter(Company.is_active == True)

    companies = q.order_by(Company.id.asc()).all()
    groups: dict[str, dict] = {}

    for c in companies:
        name = _entity_name(c)
        key = f"{int(c.workspace_id or 0)}::{name.strip().lower()}"
        g = groups.get(key)
        member = {
            "id": int(c.id),
            "display_name": c.display_name,
            "tally_company_name": c.tally_company_name,
            "branch_name": c.branch_name,
            "branch_code": getattr(c, "branch_code", None),
            "is_active": bool(c.is_active),
            "is_primary_reporting_source": bool(getattr(c, "is_primary_reporting_source", False)),
        }
        if g is None:
            groups[key] = {
                "workspace_id": int(c.workspace_id) if c.workspace_id is not None else None,
                "name": name,
                "members": [member],
            }
        else:
            g["members"].append(member)

    entities = []
    for g in groups.values():
        members = sorted(g["members"], key=lambda m: int(m["id"]))
        primary = next((m for m in members if m["is_primary_reporting_source"]), None) or members[0]
        entities.append({
            "id": int(primary["id"]),
            "name": g["name"],
            "workspace_id": g["workspace_id"],
            "primary_company_id": int(primary["id"]),
            "company_ids": [int(m["id"]) for m in members],
            "company_count": len(members),
            "members": members,
        })

    entities.sort(key=lambda e: str(e["name"]).lower())
    return entities
