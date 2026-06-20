from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel


class ConnectorClientOut(BaseModel):
    id: int
    display_name: str
    tally_company_name: str
    is_active: bool


class ConnectorFetchLogOut(BaseModel):
    id: int
    status: str
    message: str | None = None
    createdAt: datetime | None = None


class TracesStartBrowserLoginRequest(BaseModel):
    clientId: int
    loginType: Literal["PAN", "TAN"]
    identifier: str


class TracesSessionCreateRequest(BaseModel):
    clientId: int
    loginType: Literal["PAN", "TAN"]
    identifier: str


class TracesSessionRequest(BaseModel):
    sessionId: str


class TracesSubmitCaptchaRequest(BaseModel):
    sessionId: str
    captcha: str


class TracesRefreshCaptchaRequest(BaseModel):
    sessionId: str


class TracesFetchRequest(BaseModel):
    sessionId: str
    clientId: int
    loginType: Literal["PAN", "TAN"]
    dataType: str
    financialYear: str | None = None
    quarter: str | None = None


class ConnectorActionResponse(BaseModel):
    status: str
    message: str
    sessionId: str | None = None
    captchaImage: str | None = None
    step: str | None = None
    details: str | None = None
    hint: str | None = None
    debugScreenshot: str | None = None
    debug: dict[str, Any] | None = None


class TracesDataOut(BaseModel):
    id: int
    loginType: str
    identifier: str | None = None
    dataType: str
    financialYear: str | None = None
    quarter: str | None = None
    payload: Any
    createdAt: datetime | None = None


__all__ = [
    "ConnectorClientOut",
    "ConnectorFetchLogOut",
    "TracesStartBrowserLoginRequest",
    "TracesSessionCreateRequest",
    "TracesSessionRequest",
    "TracesSubmitCaptchaRequest",
    "TracesRefreshCaptchaRequest",
    "TracesFetchRequest",
    "ConnectorActionResponse",
    "TracesDataOut",
]
