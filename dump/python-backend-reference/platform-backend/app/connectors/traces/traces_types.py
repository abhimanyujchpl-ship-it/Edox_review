from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


@dataclass
class TracesLoginInput:
    login_type: Literal["PAN", "TAN"]
    pan: str | None
    username: str | None
    password: str
    tan: str | None


@dataclass
class TracesFetchInput:
    login_type: str
    pan: str | None
    username: str | None
    password: str
    tan: str | None
    data_type: str
    financial_year: str | None
    quarter: str | None
