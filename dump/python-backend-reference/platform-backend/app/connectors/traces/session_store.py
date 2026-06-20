from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
import shutil
from threading import Lock
from typing import Any
from uuid import uuid4


@dataclass
class TracesBrowserSession:
    session_id: str
    browser: Any
    playwright: Any
    context: Any
    page: Any
    client_id: int
    login_type: str
    identifier: str
    created_at: datetime
    expires_at: datetime
    browser_process: Any | None = None
    browser_user_data_dir: str | None = None
    status: str = "WAITING_FOR_MANUAL_LOGIN"
    captcha_image: str | None = None
    last_step: str | None = None

    def close(self) -> None:
        try:
            if self.context:
                self.context.close()
        finally:
            try:
                if self.browser:
                    self.browser.close()
            finally:
                try:
                    if self.playwright:
                        self.playwright.stop()
                finally:
                    try:
                        if self.browser_process and self.browser_process.poll() is None:
                            self.browser_process.terminate()
                            self.browser_process.wait(timeout=5)
                    except Exception:
                        try:
                            if self.browser_process and self.browser_process.poll() is None:
                                self.browser_process.kill()
                        except Exception:
                            pass
                    finally:
                        if self.browser_user_data_dir:
                            try:
                                shutil.rmtree(Path(self.browser_user_data_dir), ignore_errors=True)
                            except Exception:
                                pass


class SessionStore:
    def __init__(self, ttl_minutes: int = 20) -> None:
        self.ttl_minutes = ttl_minutes
        self._sessions: dict[str, TracesBrowserSession] = {}
        self._lock = Lock()

    def _now(self) -> datetime:
        return datetime.now(timezone.utc)

    def _build_expiry(self) -> datetime:
        return self._now() + timedelta(minutes=self.ttl_minutes)

    def create(
        self,
        *,
        browser: Any,
        playwright: Any,
        context: Any,
        page: Any,
        browser_process: Any | None = None,
        browser_user_data_dir: str | None = None,
        client_id: int,
        login_type: str,
        identifier: str,
    ) -> TracesBrowserSession:
        with self._lock:
            self.cleanup_expired()
            session = TracesBrowserSession(
                session_id=str(uuid4()),
                browser=browser,
                playwright=playwright,
                context=context,
                page=page,
                browser_process=browser_process,
                browser_user_data_dir=browser_user_data_dir,
                client_id=client_id,
                login_type=login_type,
                identifier=identifier,
                created_at=self._now(),
                expires_at=self._build_expiry(),
            )
            self._sessions[session.session_id] = session
            return session

    def get(self, session_id: str) -> TracesBrowserSession | None:
        with self._lock:
            self.cleanup_expired()
            session = self._sessions.get(session_id)
            if not session:
                return None
            if session.expires_at <= self._now():
                self._close_and_delete(session_id)
                return None
            session.expires_at = self._build_expiry()
            return session

    def set_status(self, session_id: str, status: str) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session:
                session.status = status
                session.expires_at = self._build_expiry()

    def update_session(
        self,
        session_id: str,
        *,
        status: str | None = None,
        captcha_image: str | None = None,
        last_step: str | None = None,
    ) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if not session:
                return
            if status is not None:
                session.status = status
            if captcha_image is not None:
                session.captcha_image = captcha_image
            if last_step is not None:
                session.last_step = last_step
            session.expires_at = self._build_expiry()

    def remove(self, session_id: str) -> None:
        with self._lock:
            self._close_and_delete(session_id)

    def cleanup_expired(self) -> None:
        now = self._now()
        expired = [key for key, value in self._sessions.items() if value.expires_at <= now]
        for key in expired:
            self._close_and_delete(key)

    def _close_and_delete(self, session_id: str) -> None:
        session = self._sessions.pop(session_id, None)
        if session:
            try:
                session.close()
            except Exception:
                pass


session_store = SessionStore(ttl_minutes=20)
