from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class FilingSetupSaveRequest(BaseModel):
    filing_id: str | None = None
    financial_year: str = Field(min_length=7, max_length=16)
    quarter: str = Field(min_length=2, max_length=8)
    form_type: Literal["24Q", "26Q", "27Q", "27EQ"]
    return_type: Literal["Original", "Correction"] = "Original"
    token_number: str = ""
    previous_token_number: str = ""
    correction_sequence: int = Field(default=0, ge=0)
    payload: dict[str, Any] = Field(default_factory=dict)

    @field_validator("financial_year")
    @classmethod
    def _normalize_fy(cls, value: str) -> str:
        return value.strip()

    @field_validator("quarter")
    @classmethod
    def _normalize_quarter(cls, value: str) -> str:
        txt = value.strip().upper()
        if txt not in {"Q1", "Q2", "Q3", "Q4"}:
            raise ValueError("Quarter must be one of Q1/Q2/Q3/Q4")
        return txt


class FilingStatusUpdateRequest(BaseModel):
    to_status: str = Field(min_length=2, max_length=40)
    notes: str = Field(default="", max_length=500)


class EntitySaveRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    record_key: str | None = Field(default=None, max_length=128)
    status: str = Field(default="active", max_length=32)
    payload: dict[str, Any] = Field(default_factory=dict)


class EntityBulkSaveRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    replace_existing: bool = False


class EntityImportCommitRequest(BaseModel):
    import_id: int = Field(ge=1)
    save_only_valid_rows: bool = True


class ValidationRunRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    include_entities: list[str] = Field(default_factory=list)
    clear_previous_open: bool = True


class ValidationResolveRequest(BaseModel):
    ids: list[int] = Field(default_factory=list)


class ReturnGenerationRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    form_type: Literal["24Q", "26Q", "27Q", "27EQ"]
    return_kind: Literal["Original", "Correction"] = "Original"
    force_generate: bool = False


class FvuGenerationRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    return_file_id: int | None = Field(default=None, ge=1)


class CorrectionSetupRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    correction_type: str = Field(min_length=2, max_length=64)
    original_token_number: str = Field(min_length=2, max_length=64)
    previous_token_number: str = Field(min_length=2, max_length=64)
    notes: str = Field(default="", max_length=1000)


class CorrectionDiffRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    correction_id: str = Field(min_length=2, max_length=64)
    entity_name: str = Field(min_length=2, max_length=64)


class CorrectionGenerateRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    correction_id: str = Field(min_length=2, max_length=64)
    correction_type: str = Field(min_length=2, max_length=64)


class ReportGenerateRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    report_type: str = Field(min_length=2, max_length=80)
    filters: dict[str, Any] = Field(default_factory=dict)


class FormCertificateGenerationRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    form: Literal["form16", "form16a"]
    codes: list[str] = Field(default_factory=list)
    bulk: bool = True


class PaginationFilter(BaseModel):
    search: str = ""
    status: str = ""
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=100, ge=1, le=500)


class DownloadRequest(BaseModel):
    filing_id: str = Field(min_length=2, max_length=64)
    format: Literal["xlsx", "pdf", "csv"] = "xlsx"
