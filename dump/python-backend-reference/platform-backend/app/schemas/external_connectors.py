from datetime import datetime
from typing import Any
from typing import Literal

from pydantic import BaseModel


class ExternalConnectorOut(BaseModel):
    id: int
    name: str
    slug: str
    status: str


class ConnectorClientOut(BaseModel):
    id: int
    display_name: str
    tally_company_name: str
    is_active: bool


class TracesAuthenticateRequest(BaseModel):
    clientId: int
    loginType: Literal["PAN", "TAN"]
    pan: str | None = None
    username: str | None = None
    password: str
    tan: str | None = None


class TracesFetchRequest(BaseModel):
    sessionId: str | None = None
    clientId: int
    loginType: Literal["PAN", "TAN"]
    dataType: str
    financialYear: str | None = None
    quarter: str | None = None


class ConnectorActionResponse(BaseModel):
    status: str
    message: str
    manualActionRequired: bool = False


class TracesStartLoginResponse(BaseModel):
    status: str
    message: str
    sessionId: str | None = None
    captchaImage: str | None = None
    debug: dict[str, Any] | None = None


class TracesSubmitCaptchaRequest(BaseModel):
    sessionId: str
    captcha: str


class TracesRefreshCaptchaRequest(BaseModel):
    sessionId: str


class TracesDataOut(BaseModel):
    id: int
    loginType: str
    dataType: str
    financialYear: str | None = None
    quarter: str | None = None
    payload: Any
    createdAt: datetime | None = None


class ConnectorFetchLogOut(BaseModel):
    id: int
    status: str
    message: str | None = None
    createdAt: datetime | None = None
