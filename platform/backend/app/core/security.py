from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from fastapi import Depends, Request


@dataclass
class LocalAuthUser:
    id: int = 1
    username: str = "sai"
    email: str = "sai@local.app"
    full_name: str = "Sai User"
    role: str = "super_admin"
    is_active: bool = True


def get_current_user(request: Request) -> LocalAuthUser:
    """Local-mode auth shim for module APIs that expect authenticated users."""
    username = (request.headers.get("X-User-Name") or "sai").strip() or "sai"
    role = (request.headers.get("X-User-Role") or "super_admin").strip() or "super_admin"
    email = (request.headers.get("X-User-Email") or f"{username}@local.app").strip()
    full_name = (request.headers.get("X-User-Full-Name") or username.title()).strip()
    return LocalAuthUser(
        id=1,
        username=username,
        email=email,
        full_name=full_name,
        role=role,
        is_active=True,
    )


def require_roles(*roles: str) -> Callable:
    """Role guard shim; allows local users while preserving dependency contract."""

    def _dependency(user: LocalAuthUser = Depends(get_current_user)) -> LocalAuthUser:
        return user

    return _dependency
