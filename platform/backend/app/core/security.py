from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.auth_utils import hash_session_token
from app.core.database import get_db
from app.models.user import UserSession


@dataclass
class LocalAuthUser:
    id: int
    username: str
    email: str
    full_name: str
    role: str
    is_active: bool
    phone: str | None = None


def _normalize_role(value: str | None) -> str:
    return (value or "").strip().upper()


def _extract_bearer_token(request: Request) -> str | None:
    auth_header = request.headers.get("Authorization")
    if not auth_header:
        return None
    parts = auth_header.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def get_current_user(request: Request, db: Session = Depends(get_db)) -> LocalAuthUser:
    token = _extract_bearer_token(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )

    now_utc = datetime.now(timezone.utc)
    session = (
        db.query(UserSession)
        .filter(UserSession.token_hash == hash_session_token(token))
        .filter(UserSession.revoked_at.is_(None))
        .filter(UserSession.expires_at > now_utc)
        .first()
    )

    if not session or not session.user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session",
        )

    user = session.user
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive",
        )

    return LocalAuthUser(
        id=user.id,
        username=user.username,
        email=user.email,
        full_name=user.full_name,
        role=_normalize_role(user.role),
        is_active=user.is_active,
        phone=user.phone,
    )


def require_roles(*roles: str) -> Callable:
    normalized_roles = {_normalize_role(role) for role in roles if role.strip()}

    def _dependency(user: LocalAuthUser = Depends(get_current_user)) -> LocalAuthUser:
        if normalized_roles and _normalize_role(user.role) not in normalized_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions",
            )
        return user

    return _dependency
