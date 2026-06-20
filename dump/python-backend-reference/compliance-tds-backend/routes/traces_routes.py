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
    skip_captcha_capture: bool = Field(default=False, alias="skipCaptchaCapture")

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
    navigation_target: str = Field(default="", alias="navigationTarget", max_length=64)


class TracesSessionOnlyRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    session_id: str = Field(alias="sessionId", min_length=8, max_length=256)
    skip_captcha_capture: bool = Field(default=False, alias="skipCaptchaCapture")


class TracesPanVerificationUploadSubmitRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    session_id: str = Field(alias="sessionId", min_length=8, max_length=256)
    entity_id: int = Field(alias="entityId", ge=1)
    rows: list[dict[str, Any]] = Field(default_factory=list)


class TracesPanVerificationTokenDetailsRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    session_id: str = Field(alias="sessionId", min_length=8, max_length=256)
    entity_id: int = Field(alias="entityId", ge=1)
    token_number: str = Field(default="", alias="tokenNumber", max_length=128)
    status: str = Field(default="", max_length=32)


class TracesPanVerificationDownloadRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    session_id: str = Field(alias="sessionId", min_length=8, max_length=256)
    entity_id: int = Field(alias="entityId", ge=1)
    token_number: str = Field(default="", alias="tokenNumber", max_length=128)
    token_available_at: str = Field(default="", alias="tokenAvailableAt", max_length=80)


class TracesPanVerificationStoredDownloadRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entity_id: int = Field(alias="entityId", ge=1)
    token_number: str = Field(alias="tokenNumber", min_length=1, max_length=128)


class TracesPanVerificationStoredTokenDetailsRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entity_id: int = Field(alias="entityId", ge=1)
    token_number: str = Field(default="", alias="tokenNumber", max_length=128)
    status: str = Field(default="", max_length=32)


class TracesPanVerificationDeleteTokenRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entity_id: int = Field(alias="entityId", ge=1)
    token_number: str = Field(alias="tokenNumber", min_length=1, max_length=128)


class TracesPanVerificationConsolidatedStoredRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entity_id: int = Field(alias="entityId", ge=1)


@router.post("/start")
async def start_traces_session(
    req: TracesSessionStartRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.start_session(
        tan=req.tan,
        password=req.password,
        show_browser=req.show_browser,
        skip_captcha_capture=req.skip_captcha_capture,
        actor=_user_actor(user),
    )


@router.post("/warmup")
async def warmup_traces_browser_driver(
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.warmup_browser_driver()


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
        navigation_target=req.navigation_target,
        actor=_user_actor(user),
    )


@router.post("/refresh-captcha")
async def refresh_traces_session_captcha(
    req: TracesSessionOnlyRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.refresh_captcha(
        session_id=req.session_id,
        skip_captcha_capture=req.skip_captcha_capture,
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


@router.post("/pan-verification/upload-submit")
async def upload_and_submit_pan_verification(
    req: TracesPanVerificationUploadSubmitRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.upload_and_submit_pan_verification_csv(
        session_id=req.session_id,
        entity_id=req.entity_id,
        rows=req.rows,
        actor=_user_actor(user),
    )


@router.post("/pan-verification/token-details")
async def fetch_pan_verification_token_details(
    req: TracesPanVerificationTokenDetailsRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.fetch_pan_verification_token_details(
        session_id=req.session_id,
        entity_id=req.entity_id,
        token_number=req.token_number,
        status=req.status,
        actor=_user_actor(user),
    )


@router.post("/pan-verification/download-file")
async def download_pan_verification_file(
    req: TracesPanVerificationDownloadRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.download_pan_verification_file(
        session_id=req.session_id,
        entity_id=req.entity_id,
        token_number=req.token_number,
        token_available_at=req.token_available_at,
        actor=_user_actor(user),
    )


@router.post("/pan-verification/download-file/stored")
async def download_stored_pan_verification_file(
    req: TracesPanVerificationStoredDownloadRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.get_stored_pan_verification_file(
        entity_id=req.entity_id,
        token_number=req.token_number,
        actor=_user_actor(user),
    )


@router.post("/pan-verification/token-details/stored")
async def fetch_stored_pan_verification_token_details(
    req: TracesPanVerificationStoredTokenDetailsRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.list_pan_verification_token_details(
        entity_id=req.entity_id,
        token_number=req.token_number,
        status=req.status,
        actor=_user_actor(user),
    )


@router.post("/pan-verification/token-delete")
async def delete_pan_verification_token_detail(
    req: TracesPanVerificationDeleteTokenRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.delete_pan_verification_token_detail(
        entity_id=req.entity_id,
        token_number=req.token_number,
        actor=_user_actor(user),
    )


@router.post("/pan-verification/consolidated/stored")
async def fetch_stored_pan_verification_consolidated_rows(
    req: TracesPanVerificationConsolidatedStoredRequest,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _traces_service.list_pan_verification_consolidated_rows(
        entity_id=req.entity_id,
        actor=_user_actor(user),
    )
