from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol


@dataclass
class ConnectorAuthResult:
    status: str
    message: str
    manual_action_required: bool = False


@dataclass
class ConnectorFetchResult:
    status: str
    message: str
    payload: Any | None = None
    manual_action_required: bool = False


class ConnectorInterface(Protocol):
    slug: str

    def authenticate(self, credentials: dict[str, Any]) -> ConnectorAuthResult: ...

    def fetch(self, request_data: dict[str, Any]) -> ConnectorFetchResult: ...
