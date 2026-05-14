from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.security import LocalAuthUser, get_current_user

from ..models.session_store import TracesSessionStore
from ..services.traces_service import TracesAutomationService

router = APIRouter(prefix="/api/traces/session", tags=["TRACES Session"])

_session_store = TracesSessionStore()
_traces_service = TracesAutomationService(_session_store)


def _user_actor(user: LocalAuthUser) -> str:
    return (
        str(getattr(user, "username", "") or "")
        or str(getattr(user, "email", "") or "")
        or str(getattr(user, "id", "") or "")
        or "anonymous"
    )


class TracesSessionStartRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tan: str = Field(min_length=4, max_length=64)
    password: str = Field(default="", max_length=256)
    show_browser: bool = Field(default=False, alias="showBrowser")

    @field_validator("tan")
    @classmethod
    def normalize_tan(cls, value: str) -> str:
        return str(value or "").strip().upper()


class TracesSessionSubmitCaptchaRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    session_id: str = Field(alias="sessionId", min_length=8, max_length=256)
    captcha: str = Field(min_length=1, max_length=64)
    password: str = Field(default="", max_length=256)
    auto_login: bool = Field(default=True, alias="autoLogin")


class TracesSessionOnlyRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    session_id: str = Field(alias="sessionId", min_length=8, max_length=256)


@router.post("/start")
async def start_traces_session(
    req: TracesSessionStartRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.start_session(
        tan=req.tan,
        password=req.password,
        show_browser=req.show_browser,
        actor=_user_actor(user),
    )


@router.post("/submit-captcha")
async def submit_traces_session_captcha(
    req: TracesSessionSubmitCaptchaRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.submit_captcha(
        session_id=req.session_id,
        captcha=req.captcha,
        password=req.password,
        auto_login=req.auto_login,
        actor=_user_actor(user),
    )


@router.post("/refresh-captcha")
async def refresh_traces_session_captcha(
    req: TracesSessionOnlyRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.refresh_captcha(
        session_id=req.session_id,
        actor=_user_actor(user),
    )


@router.get("/status")
async def get_traces_session_status(
    sessionId: str,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.get_status(
        session_id=sessionId,
        actor=_user_actor(user),
    )


@router.post("/stop")
async def stop_traces_session(
    req: TracesSessionOnlyRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.stop_session(
        session_id=req.session_id,
        actor=_user_actor(user),
    )
