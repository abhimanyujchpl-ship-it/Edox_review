from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
import threading
from typing import Callable

from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.auth_utils import hash_session_token
from app.core.database import get_db
from app.core.permissions import get_user_permissions
from app.models.user import ROLE_MASTER_ADMIN, UserSession

_AUTH_CACHE_TTL_SECONDS = 15
_AUTH_CACHE_MAX_ITEMS = 2048
_AUTH_CACHE_LOCK = threading.Lock()
_AUTH_CACHE: dict[str, tuple[datetime, "LocalAuthUser"]] = {}


@dataclass
class LocalAuthUser:
    id: int
    username: str
    email: str
    full_name: str
    role: str
    is_active: bool
    phone: str | None = None
    permissions: list[str] | None = None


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


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _get_cached_user(token_hash: str, now_utc: datetime) -> LocalAuthUser | None:
    with _AUTH_CACHE_LOCK:
        cached = _AUTH_CACHE.get(token_hash)
        if not cached:
            return None
        expires_at, user = cached
        if expires_at <= now_utc:
            _AUTH_CACHE.pop(token_hash, None)
            return None
        return user


def _set_cached_user(token_hash: str, user: LocalAuthUser, session_expires_at: datetime, now_utc: datetime) -> None:
    ttl_expiry = now_utc + timedelta(seconds=_AUTH_CACHE_TTL_SECONDS)
    cache_expiry = min(_to_utc(session_expires_at), ttl_expiry)
    if cache_expiry <= now_utc:
        return

    with _AUTH_CACHE_LOCK:
        if len(_AUTH_CACHE) >= _AUTH_CACHE_MAX_ITEMS:
            expired_keys = [key for key, (expires_at, _) in _AUTH_CACHE.items() if expires_at <= now_utc]
            for key in expired_keys:
                _AUTH_CACHE.pop(key, None)
            if len(_AUTH_CACHE) >= _AUTH_CACHE_MAX_ITEMS:
                _AUTH_CACHE.clear()
        _AUTH_CACHE[token_hash] = (cache_expiry, user)


def _raise_db_unavailable(exc: Exception) -> None:
    message = str(exc).lower()
    if "max clients reached" in message or "emaxconnsession" in message:
        detail = "Database session limit reached. Please retry in a few seconds."
    else:
        detail = "Database temporarily unavailable. Please retry."
    raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail) from exc


def get_current_user(request: Request, db: Session = Depends(get_db)) -> LocalAuthUser:
    token = _extract_bearer_token(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )

    now_utc = datetime.now(timezone.utc)
    token_hash = hash_session_token(token)

    cached_user = _get_cached_user(token_hash, now_utc)
    if cached_user:
        return cached_user

    try:
        session = (
            db.query(UserSession)
            .filter(UserSession.token_hash == token_hash)
            .filter(UserSession.revoked_at.is_(None))
            .filter(UserSession.expires_at > now_utc)
            .first()
        )
    except OperationalError as exc:
        _raise_db_unavailable(exc)

    try:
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
    except OperationalError as exc:
        _raise_db_unavailable(exc)

    auth_user = LocalAuthUser(
        id=user.id,
        username=user.username,
        email=user.email,
        full_name=user.full_name,
        role=_normalize_role(user.role),
        is_active=user.is_active,
        phone=user.phone,
        permissions=sorted(get_user_permissions(db, user.id)),
    )
    _set_cached_user(token_hash, auth_user, session.expires_at, now_utc)
    return auth_user


def require_roles(*roles: str) -> Callable:
    normalized_roles = {_normalize_role(role) for role in roles if role.strip()}

    def _dependency(user: LocalAuthUser = Depends(get_current_user)) -> LocalAuthUser:
        if _normalize_role(user.role) == ROLE_MASTER_ADMIN:
            return user
        if normalized_roles and _normalize_role(user.role) not in normalized_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions",
            )
        return user

    return _dependency
