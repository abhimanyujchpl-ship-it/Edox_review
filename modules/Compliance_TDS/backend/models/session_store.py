from __future__ import annotations

import asyncio
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class TracesBrowserSession:
    session_id: str
    actor: str
    tan: str
    scope_key: str
    user_data_dir: Path
    created_at: datetime
    updated_at: datetime
    state: str = "initialized"
    message: str = ""
    current_url: str = ""
    captcha_image: str = ""
    authenticated: bool = False
    headless: bool | None = None
    service_build: str = ""
    suppress_captcha_capture: bool = False
    debug_events: list[dict[str, str]] = field(default_factory=list)
    playwright: Any = None
    context: Any = None
    page: Any = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def touch(self) -> None:
        self.updated_at = utcnow()


class TracesSessionStore:
    """In-memory TRACES browser session registry."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._sessions: dict[str, TracesBrowserSession] = {}
        self._scope_index: dict[str, str] = {}

    @staticmethod
    def build_scope_key(actor: str, tan: str) -> str:
        actor_key = str(actor or "").strip().lower()
        tan_key = str(tan or "").strip().upper()
        return f"{actor_key}::{tan_key}"

    async def get_or_create(self, actor: str, tan: str, user_data_root: Path) -> TracesBrowserSession:
        scope_key = self.build_scope_key(actor, tan)
        async with self._lock:
            existing_id = self._scope_index.get(scope_key)
            if existing_id:
                existing = self._sessions.get(existing_id)
                if existing:
                    existing.touch()
                    return existing

            session_id = secrets.token_urlsafe(24)
            user_data_dir = user_data_root / session_id
            user_data_dir.mkdir(parents=True, exist_ok=True)
            now = utcnow()
            session = TracesBrowserSession(
                session_id=session_id,
                actor=str(actor or "").strip(),
                tan=str(tan or "").strip().upper(),
                scope_key=scope_key,
                user_data_dir=user_data_dir,
                created_at=now,
                updated_at=now,
            )
            self._sessions[session_id] = session
            self._scope_index[scope_key] = session_id
            return session

    async def get(self, session_id: str) -> TracesBrowserSession | None:
        async with self._lock:
            return self._sessions.get(session_id)

    async def get_for_actor(self, session_id: str, actor: str) -> TracesBrowserSession | None:
        async with self._lock:
            session = self._sessions.get(session_id)
            if not session:
                return None
            if str(session.actor or "").strip() != str(actor or "").strip():
                return None
            return session

    async def update(self, session: TracesBrowserSession) -> None:
        async with self._lock:
            session.touch()
            self._sessions[session.session_id] = session
            self._scope_index[session.scope_key] = session.session_id

    async def remove(self, session_id: str) -> TracesBrowserSession | None:
        async with self._lock:
            session = self._sessions.pop(session_id, None)
            if not session:
                return None
            indexed_id = self._scope_index.get(session.scope_key)
            if indexed_id == session_id:
                self._scope_index.pop(session.scope_key, None)
            return session

    async def list_sessions(self) -> list[TracesBrowserSession]:
        async with self._lock:
            return list(self._sessions.values())
