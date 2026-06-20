from dataclasses import dataclass

from datetime import datetime, timezone
from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import hash_token
from app.models.master_admin import MasterAdminSession
from app.models.user import GlobalUser


@dataclass
class AdminIdentity:
    id: int
    username: str
    email: str


def _extract_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


def require_admin(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> AdminIdentity:
    raw = _extract_token(authorization)
    if not raw:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")

    session = (
        db.query(MasterAdminSession)
        .filter(MasterAdminSession.token_hash == hash_token(raw))
        .filter(MasterAdminSession.revoked_at.is_(None))
        .filter(MasterAdminSession.expires_at > datetime.now(timezone.utc))
        .first()
    )
    if not session:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")

    user = db.query(GlobalUser).filter(GlobalUser.id == session.user_id).first()
    if not user or not user.is_active or (user.role or "").upper() != "MASTER_ADMIN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    return AdminIdentity(id=user.id, username=user.username, email=user.email)
