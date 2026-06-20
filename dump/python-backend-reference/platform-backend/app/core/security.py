from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
import logging
import threading
from typing import Callable

from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.exc import OperationalError, TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.orm import Session

from app.core.auth_utils import hash_session_token
from app.core.database import get_db
from app.core.license_access import resolve_requested_workspace_id
from app.core.permissions import get_user_permissions
from app.core.user_access import load_user_access_profile
from app.models.user import ROLE_MASTER_ADMIN, UserSession

_AUTH_CACHE_TTL_SECONDS = 15
_AUTH_CACHE_MAX_ITEMS = 2048
_AUTH_CACHE_LOCK = threading.Lock()
_AUTH_CACHE: dict[str, tuple[datetime, "LocalAuthUser"]] = {}
logger = logging.getLogger(__name__)


def _empty_access() -> dict:
    return {"modules": [], "entities": {}}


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
    allowed_features: list[str] | None = None
    allowed_access: dict | None = None
    effective_features: list[str] | None = None
    effective_access: dict | None = None
    license_id: int | None = None
    workspace_id: int | None = None
    is_business_owner: bool = False
    license_status: str | None = None
    license_expiry: datetime | None = None
    license_allowed_features: list[str] | None = None
    license_allowed_access: dict | None = None
    assignable_features: list[str] | None = None
    assignable_access: dict | None = None
    license_updated_at: datetime | None = None
    license_permission_version: int | None = None
    license_is_active: bool = False
    license_is_expired: bool = False
    license_is_read_only: bool = False
    workspace_role: str = "viewer"
    has_user_access_override: bool = False
    is_assigned_user: bool = False
    license_owner_id: int | None = None
    assignment_id: int | None = None
    assignment_status: str | None = None
    assigned_group_ids: list[int] | None = None
    assigned_entity_ids: list[int] | None = None
    assignment_permissions: dict | None = None
    assignment_updated_at: datetime | None = None
    permission_version: int | None = None
    updated_at: datetime | None = None
    license_resolution_error: str | None = None
    owner_included: bool = True
    max_additional_users: int = 0
    total_allowed_users: int = 0
    assigned_users_used: int = 0
    current_active_users: int = 0
    available_slots: int = 0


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


def _get_cached_user(cache_key: str, now_utc: datetime) -> LocalAuthUser | None:
    if _AUTH_CACHE_TTL_SECONDS <= 0:
        return None
    with _AUTH_CACHE_LOCK:
        cached = _AUTH_CACHE.get(cache_key)
        if not cached:
            return None
        expires_at, user = cached
        if expires_at <= now_utc:
            _AUTH_CACHE.pop(cache_key, None)
            return None
        return user


def _set_cached_user(cache_key: str, user: LocalAuthUser, session_expires_at: datetime, now_utc: datetime) -> None:
    if _AUTH_CACHE_TTL_SECONDS <= 0:
        return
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
        _AUTH_CACHE[cache_key] = (cache_expiry, user)


def _raise_db_unavailable(exc: Exception) -> None:
    message = str(exc).lower()
    if (
        isinstance(exc, SQLAlchemyTimeoutError)
        or "queuepool" in message
        or "connection timed out" in message
    ):
        detail = "Database connection pool is busy. Please retry in a few seconds."
    elif "max clients reached" in message or "emaxconnsession" in message:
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
    requested_workspace_id = resolve_requested_workspace_id(request)
    cache_key = f"{token_hash}:{requested_workspace_id or 0}"

    cached_user = _get_cached_user(cache_key, now_utc)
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

        access_profile = load_user_access_profile(
            db,
            user.id,
            workspace_id_hint=requested_workspace_id,
            user_email=user.email,
        )
        # If client sends a stale/invalid selected license id, fall back to the
        # default accessible workspace instead of forcing downstream 403s.
        if requested_workspace_id and not access_profile.get("license_id"):
            access_profile = load_user_access_profile(
                db,
                user.id,
                workspace_id_hint=None,
                user_email=user.email,
            )
        permissions = sorted(get_user_permissions(db, user.id))
        session_expires_at = session.expires_at
        auth_user = LocalAuthUser(
            id=user.id,
            username=user.username,
            email=user.email,
            full_name=user.full_name,
            role=_normalize_role(user.role),
            is_active=user.is_active,
            phone=user.phone,
            permissions=permissions,
            allowed_features=access_profile.get("allowed_features") or [],
            allowed_access=access_profile.get("allowed_access") or _empty_access(),
            effective_features=access_profile.get("effective_features") or [],
            effective_access=access_profile.get("effective_access") or _empty_access(),
            license_id=access_profile.get("license_id"),
            workspace_id=access_profile.get("workspace_id"),
            is_business_owner=bool(access_profile.get("is_business_owner")),
            license_status=access_profile.get("license_status"),
            license_expiry=access_profile.get("license_expiry"),
            license_allowed_features=access_profile.get("license_allowed_features") or [],
            license_allowed_access=access_profile.get("license_allowed_access") or {"modules": [], "entities": {}},
            assignable_features=access_profile.get("assignable_features") or [],
            assignable_access=access_profile.get("assignable_access") or {"modules": [], "entities": {}},
            license_updated_at=access_profile.get("license_updated_at"),
            license_permission_version=access_profile.get("license_permission_version"),
            license_is_active=bool(access_profile.get("license_is_active")),
            license_is_expired=bool(access_profile.get("license_is_expired")),
            license_is_read_only=bool(access_profile.get("license_is_read_only")),
            workspace_role=str(access_profile.get("workspace_role") or "viewer"),
            has_user_access_override=bool(access_profile.get("has_user_access_override")),
            is_assigned_user=bool(access_profile.get("is_assigned_user")),
            license_owner_id=access_profile.get("license_owner_id"),
            assignment_id=access_profile.get("assignment_id"),
            assignment_status=access_profile.get("assignment_status"),
            assigned_group_ids=list(access_profile.get("assigned_group_ids") or []),
            assigned_entity_ids=list(access_profile.get("assigned_entity_ids") or []),
            assignment_permissions=dict(access_profile.get("assignment_permissions") or {}),
            assignment_updated_at=access_profile.get("assignment_updated_at"),
            permission_version=access_profile.get("permission_version"),
            updated_at=access_profile.get("updated_at"),
            license_resolution_error=access_profile.get("license_resolution_error"),
            owner_included=bool(access_profile.get("owner_included", True)),
            max_additional_users=int(access_profile.get("max_additional_users") or 0),
            total_allowed_users=int(access_profile.get("total_allowed_users") or 0),
            assigned_users_used=int(access_profile.get("assigned_users_used") or 0),
            current_active_users=int(access_profile.get("current_active_users") or 0),
            available_slots=int(access_profile.get("available_slots") or 0),
        )
    except HTTPException:
        raise
    except (OperationalError, SQLAlchemyTimeoutError) as exc:
        _raise_db_unavailable(exc)
    except Exception as exc:
        logger.exception("Unexpected authentication context failure for request %s %s", request.method, request.url.path)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session",
        ) from exc

    _set_cached_user(cache_key, auth_user, session_expires_at, now_utc)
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
