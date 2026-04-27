from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_roles
from app.models.system_setting import SystemSetting
from app.models.workspace import Workspace

router = APIRouter(prefix="/api/settings", tags=["Settings"])

INTER_BRANCH_PATTERNS_KEY = "inter_branch_patterns"
DEFAULT_INTER_BRANCH_PATTERNS = [
    "%inter branch%",
    "%inter-branch%",
    "%due from branch%",
    "%due to branch%",
    "%head office%",
    "%ho a/c%",
    "%branch a/c%",
]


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


def _normalize_patterns(raw_patterns) -> list[str]:
    if not isinstance(raw_patterns, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in raw_patterns:
        value = str(raw or "").strip()
        if not value:
            continue
        if "%" not in value:
            value = f"%{value}%"
        key = value.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(value)
    return out


def _load_patterns_from_setting(setting: Optional[SystemSetting]) -> list[str]:
    if setting is None:
        return []
    payload = setting.value_json
    if isinstance(payload, dict):
        return _normalize_patterns(payload.get("patterns") or [])
    if isinstance(payload, list):
        return _normalize_patterns(payload)
    return []


@router.get("/inter-branch-patterns")
def get_inter_branch_patterns(
    workspace_id: Optional[int] = None,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    wid = _resolve_workspace_id(db, workspace_id, x_workspace_id, required=False)
    q = db.query(SystemSetting).filter(SystemSetting.key == INTER_BRANCH_PATTERNS_KEY)
    if wid is None:
        q = q.filter(SystemSetting.workspace_id.is_(None))
    else:
        q = q.filter(SystemSetting.workspace_id == wid)
    row = q.first()
    patterns = _load_patterns_from_setting(row)
    if not patterns:
        patterns = list(DEFAULT_INTER_BRANCH_PATTERNS)
    return {
        "workspace_id": wid,
        "patterns": patterns,
        "source": "custom" if row and _load_patterns_from_setting(row) else "default",
    }


@router.post("/inter-branch-patterns")
def save_inter_branch_patterns(
    payload: dict,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin")),
):
    wid = _resolve_workspace_id(db, payload.get("workspace_id"), x_workspace_id, required=True)
    patterns = _normalize_patterns(payload.get("patterns") or [])
    if not patterns:
        raise HTTPException(status_code=400, detail="At least one pattern is required")

    q = db.query(SystemSetting).filter(SystemSetting.key == INTER_BRANCH_PATTERNS_KEY, SystemSetting.workspace_id == wid)
    row = q.first()
    if not row:
        row = SystemSetting(workspace_id=wid, key=INTER_BRANCH_PATTERNS_KEY, value_json={"patterns": patterns})
        db.add(row)
    else:
        row.value_json = {"patterns": patterns}
    db.commit()
    db.refresh(row)

    return {
        "workspace_id": wid,
        "patterns": patterns,
        "source": "custom",
    }


@router.delete("/inter-branch-patterns")
def reset_inter_branch_patterns(
    workspace_id: Optional[int] = None,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin")),
):
    wid = _resolve_workspace_id(db, workspace_id, x_workspace_id, required=True)
    q = db.query(SystemSetting).filter(SystemSetting.key == INTER_BRANCH_PATTERNS_KEY, SystemSetting.workspace_id == wid)
    row = q.first()
    if row:
        db.delete(row)
        db.commit()
    return {
        "workspace_id": wid,
        "patterns": list(DEFAULT_INTER_BRANCH_PATTERNS),
        "source": "default",
    }
