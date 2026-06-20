from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


CLAUSE_NUMBERS = {"34", "21B", "26"}


class Form3cdLoadRequest(BaseModel):
    financial_year: str = Field(min_length=4, max_length=16)
    assessment_year: str = Field(default="", max_length=16)
    force_refresh: bool = False

    @field_validator("financial_year")
    @classmethod
    def _norm_fy(cls, value: str) -> str:
        text = str(value or "").strip()
        if not text:
            raise ValueError("financial_year is required")
        return text

    @field_validator("assessment_year")
    @classmethod
    def _norm_ay(cls, value: str) -> str:
        return str(value or "").strip()


class Form3cdRowPayload(BaseModel):
    subsection: str = Field(min_length=1, max_length=120)
    row_order: int = Field(default=1, ge=1)
    source_type: Literal["AUTO", "MANUAL"] = "AUTO"
    row_data_json: dict[str, Any] = Field(default_factory=dict)
    totals_json: dict[str, Any] = Field(default_factory=dict)


class Form3cdSaveRequest(BaseModel):
    financial_year: str = Field(min_length=4, max_length=16)
    assessment_year: str = Field(default="", max_length=16)
    clause_no: str = Field(min_length=1, max_length=16)
    rows: list[Form3cdRowPayload] = Field(default_factory=list)

    @field_validator("clause_no")
    @classmethod
    def _norm_clause(cls, value: str) -> str:
        text = str(value or "").strip().upper().replace("(B)", "B")
        if text == "21(B)":
            text = "21B"
        if text not in CLAUSE_NUMBERS:
            raise ValueError("clause_no must be one of 34, 21B, 26")
        return text


class Form3cdRefreshRequest(BaseModel):
    financial_year: str = Field(min_length=4, max_length=16)
    assessment_year: str = Field(default="", max_length=16)
    clause_no: str | None = Field(default=None, max_length=16)

    @field_validator("clause_no")
    @classmethod
    def _norm_clause(cls, value: str | None) -> str | None:
        if value is None:
            return None
        text = str(value or "").strip().upper().replace("(B)", "B")
        if text == "21(B)":
            text = "21B"
        if text not in CLAUSE_NUMBERS:
            raise ValueError("clause_no must be one of 34, 21B, 26")
        return text


class Form3cdFinalizeRequest(BaseModel):
    financial_year: str = Field(min_length=4, max_length=16)
    assessment_year: str = Field(default="", max_length=16)
    target_status: Literal["Finalized", "Locked"] = "Locked"
    clause_no: str | None = Field(default=None, max_length=16)

    @field_validator("clause_no")
    @classmethod
    def _norm_clause(cls, value: str | None) -> str | None:
        if value is None:
            return None
        text = str(value or "").strip().upper().replace("(B)", "B")
        if text == "21(B)":
            text = "21B"
        if text not in CLAUSE_NUMBERS:
            raise ValueError("clause_no must be one of 34, 21B, 26")
        return text


class Form3cdUnlockRequest(BaseModel):
    financial_year: str = Field(min_length=4, max_length=16)
    assessment_year: str = Field(default="", max_length=16)
    clause_no: str | None = Field(default=None, max_length=16)

    @field_validator("clause_no")
    @classmethod
    def _norm_clause(cls, value: str | None) -> str | None:
        if value is None:
            return None
        text = str(value or "").strip().upper().replace("(B)", "B")
        if text == "21(B)":
            text = "21B"
        if text not in CLAUSE_NUMBERS:
            raise ValueError("clause_no must be one of 34, 21B, 26")
        return text
