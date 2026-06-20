from __future__ import annotations

from fastapi import HTTPException, Request, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess


def list_user_workspaces(db: Session, user_id: int) -> list[WorkspaceLicense]:
    return (
        db.query(WorkspaceLicense)
        .join(WorkspaceUserAccess, WorkspaceUserAccess.workspace_id == WorkspaceLicense.id)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .order_by(WorkspaceLicense.id.desc())
        .all()
    )


def has_user_workspace_access(db: Session, user_id: int) -> bool:
    return (
        db.query(WorkspaceUserAccess.id)
        .join(WorkspaceLicense, WorkspaceLicense.id == WorkspaceUserAccess.workspace_id)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .first()
        is not None
    )


def list_user_workspace_ids(db: Session, user_id: int) -> list[int]:
    rows = (
        db.query(WorkspaceLicense.id)
        .join(WorkspaceUserAccess, WorkspaceUserAccess.workspace_id == WorkspaceLicense.id)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .order_by(WorkspaceLicense.id.desc())
        .all()
    )
    return [row[0] for row in rows]


def _parse_positive_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def resolve_requested_workspace_id(
    request: Request,
    explicit_workspace_id: int | None = None,
) -> int | None:
    if explicit_workspace_id and explicit_workspace_id > 0:
        return explicit_workspace_id
    return (
        _parse_positive_int(request.headers.get("x-license-id"))
        or _parse_positive_int(request.headers.get("x-workspace-id"))
        or _parse_positive_int(request.query_params.get("workspace_id"))
    )


def resolve_user_workspace(
    db: Session,
    user_id: int,
    request: Request,
    explicit_workspace_id: int | None = None,
) -> WorkspaceLicense:
    workspaces = list_user_workspaces(db, user_id)
    if not workspaces:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No license access found. Please ask license owner to add your user.",
        )

    requested_workspace_id = resolve_requested_workspace_id(request, explicit_workspace_id)
    if requested_workspace_id is None:
        return workspaces[0]

    for workspace in workspaces:
        if workspace.id == requested_workspace_id:
            return workspace

    # Handle stale client-side selected license ids gracefully when the user
    # effectively has a single accessible workspace.
    if len(workspaces) == 1:
        return workspaces[0]

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="You do not have access to the selected license.",
    )


def list_owned_workspaces(db: Session, username: str, email: str | None) -> list[WorkspaceLicense]:
    username_norm = (username or "").strip().lower()
    email_norm = (email or "").strip().lower()
    owner_values = [value for value in {username_norm, email_norm} if value]
    if not owner_values:
        return []
    return (
        db.query(WorkspaceLicense)
        .filter(WorkspaceLicense.is_active.is_(True))
        .filter(
            or_(
                *[func.lower(WorkspaceLicense.owner_username) == owner for owner in owner_values]
            )
        )
        .order_by(WorkspaceLicense.id.desc())
        .all()
    )
